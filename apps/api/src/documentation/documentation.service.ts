import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { config } from '../config';
import { AuditService } from '../common/audit.service';
import type { AuthUser, RequestContext } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import type { CreateDocumentationDto, DocItemDto, DocSection, DocStatus, DocumentationDto } from './documentation.dto';

type Row = Record<string, unknown>;

export interface DocSubItem {
  key: string; label: string; mandatory: boolean; status: DocStatus;
  obtained_date: string | null; expiry_date: string | null; deferred_until: string | null; remarks: string | null;
}
export interface DocItem extends Omit<DocSubItem, 'label'> {
  document_title_id: number;
  section: DocSection;
  section_ref: string | null;
  facility_keys: string[];
  carried_from_item_id: number | null;
  sub_items: DocSubItem[];
}
export interface DocAggregate {
  checklist_template_id: number | null;
  remarks: string | null;
  items: DocItem[];
}

/** yields: the template picked on the sanction gives way to facility and collateral templates for titles they also list. */
interface TemplatePart { template: Row; facilityKeys: string[]; section: DocSection; ref: string | null; yields?: boolean }

/** Lines that are done for SSC purposes. */
const SATISFIED: DocStatus[] = ['obtained', 'waived'];

function nul<T>(v: T | undefined | ''): T | null {
  return v === undefined || v === '' ? null : (v as T);
}

/** A line with sub-items takes its status from them: it is obtained only when every sub-item is. */
function rollUp(subs: DocSubItem[]): Pick<DocItem, 'status' | 'deferred_until'> {
  const needed = subs.filter((s) => s.mandatory);
  const list = needed.length ? needed : subs;
  if (list.every((s) => SATISFIED.includes(s.status))) return { status: list.some((s) => s.status === 'obtained') ? 'obtained' : 'waived', deferred_until: null };
  if (list.some((s) => s.status === 'inadequate')) return { status: 'inadequate', deferred_until: null };
  const deferred = list.filter((s) => s.status === 'deferred');
  if (deferred.length && list.every((s) => s.status === 'deferred' || SATISFIED.includes(s.status))) {
    return { status: 'deferred', deferred_until: deferred.map((s) => s.deferred_until!).sort()[0] };
  }
  return { status: 'pending', deferred_until: null };
}

@Injectable()
export class DocumentationService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ------------------------------------------------------------ scope and loading

  private scope(q: Knex.QueryBuilder, user: AuthUser) {
    if (user.branchIds === 'all') return q;
    const ids = user.branchIds.length ? user.branchIds : [-1];
    return q.where((w) =>
      w.whereIn('c.branch_id', ids).orWhereExists(this.knex('customer_branch as cb').whereRaw('cb.customer_id = c.id').whereIn('cb.branch_id', ids)),
    );
  }

  private async findVisible(ctx: RequestContext, id: number, trx: Knex | Knex.Transaction = this.knex) {
    const q = trx('documentation as d').join('sanction as s', 's.id', 'd.sanction_id').join('customer as c', 'c.id', 's.customer_id').where('d.id', id);
    this.scope(q, ctx.user!);
    const row = await q.first('d.*', 's.customer_id', 's.lifecycle as sanction_lifecycle');
    if (!row) throw new NotFoundException('Checklist not found');
    return row;
  }

  private async visibleSanction(ctx: RequestContext, sanctionId: number, trx: Knex | Knex.Transaction = this.knex) {
    const q = trx('sanction as s').join('customer as c', 'c.id', 's.customer_id').where('s.id', sanctionId);
    this.scope(q, ctx.user!);
    const row = await q.first('s.*', 'c.banking_mode', 'c.name as customer_name');
    if (!row) throw new NotFoundException('Sanction not found');
    return row;
  }

  async list(ctx: RequestContext, f: { q?: string; status?: string; page?: number; pageSize?: number }) {
    const size = Math.min(Math.max(f.pageSize ?? 50, 1), 200);
    const page = Math.max(f.page ?? 1, 1);
    const q = this.knex('documentation as d')
      .join('sanction as s', 's.id', 'd.sanction_id')
      .join('customer as c', 'c.id', 's.customer_id')
      .leftJoin('branch as b', 'b.id', 'c.branch_id');
    this.scope(q, ctx.user!);
    if (f.q) {
      const like = `%${f.q}%`;
      q.where((w) => w.whereILike('s.sanction_no', like).orWhereILike('s.sanction_ref', like).orWhereILike('c.name', like).orWhereILike('c.customer_no', like));
    }
    if (f.status === 'pending') {
      q.where((w) => w.where('d.status', 'submitted').orWhereExists(this.knex('ssc').whereRaw('ssc.documentation_id = d.id').where('ssc.status', 'submitted')));
    } else if (f.status === 'unverified') q.whereNull('d.verified_at');
    else if (f.status === 'incomplete') {
      q.whereExists(this.knex('doc_item as i').whereRaw('i.documentation_id = d.id').whereNull('i.parent_item_id').where('i.mandatory', true).whereNotIn('i.status', SATISFIED));
    } else if (f.status) q.where('d.status', f.status);
    const [{ count }] = await q.clone().count<{ count: string }[]>('d.id as count');
    const rows = await q
      .select(
        'd.id', 'd.status', 'd.verified_at', 'd.updated_by', 'd.submitted_by', 's.id as sanction_id', 's.sanction_no', 's.sanction_ref', 's.sanction_date',
        'c.id as customer_id', 'c.customer_no', 'c.name as customer_name', 'b.name as branch_name',
        this.knex.raw('d.pending IS NOT NULL AS has_pending'),
        this.knex.raw(`(SELECT count(*)::int FROM doc_item i WHERE i.documentation_id = d.id AND i.parent_item_id IS NULL) AS total_items`),
        this.knex.raw(`(SELECT count(*)::int FROM doc_item i WHERE i.documentation_id = d.id AND i.parent_item_id IS NULL AND i.status IN ('obtained','waived')) AS done_items`),
        this.knex.raw(`(SELECT count(*)::int FROM doc_item i WHERE i.documentation_id = d.id AND i.parent_item_id IS NULL AND i.status = 'deferred') AS deferred_items`),
        this.knex.raw(`(SELECT kind || ':' || status FROM ssc WHERE ssc.documentation_id = d.id AND ssc.status IN ('submitted','verified') ORDER BY id DESC LIMIT 1) AS latest_ssc`),
      )
      .orderBy('d.updated_at', 'desc')
      .limit(size)
      .offset((page - 1) * size);
    return { total: Number(count), page, pageSize: size, rows };
  }

  private async loadAggregate(trx: Knex | Knex.Transaction, row: Row): Promise<DocAggregate> {
    const id = row.id as number;
    const items = await trx('doc_item').where({ documentation_id: id }).orderBy(['sort_order', 'id']);
    const mains = items.filter((i) => !i.parent_item_id);
    const links = mains.length
      ? await trx('doc_item_facility as l').join('facility as f', 'f.id', 'l.facility_id').whereIn('l.doc_item_id', mains.map((i) => i.id)).select('l.doc_item_id', 'f.key')
      : [];
    const sub = (i: Row): DocSubItem => ({
      key: i.key as string, label: i.label as string, mandatory: i.mandatory as boolean, status: i.status as DocStatus,
      obtained_date: i.obtained_date as string | null, expiry_date: i.expiry_date as string | null,
      deferred_until: i.deferred_until as string | null, remarks: i.remarks as string | null,
    });
    return {
      checklist_template_id: (row.checklist_template_id as number) ?? null,
      remarks: (row.remarks as string) ?? null,
      items: mains.map((i) => {
        const { label: _l, ...base } = sub(i);
        return {
          ...base,
          document_title_id: i.document_title_id,
          section: (i.section as DocSection) ?? 'general',
          section_ref: (i.section_ref as string) ?? null,
          facility_keys: links.filter((l) => l.doc_item_id === i.id).map((l) => l.key).sort(),
          carried_from_item_id: i.carried_from_item_id ?? null,
          sub_items: items.filter((s) => s.parent_item_id === i.id).map(sub),
        };
      }),
    };
  }

  async get(ctx: RequestContext, id: number) {
    const row = await this.findVisible(ctx, id);
    const live = await this.loadAggregate(this.knex, row);
    const info = await this.knex('documentation as d')
      .join('sanction as s', 's.id', 'd.sanction_id')
      .join('customer as c', 'c.id', 's.customer_id')
      .leftJoin('app_user as mk', 'mk.id', 'd.updated_by')
      .leftJoin('app_user as vb', 'vb.id', 'd.verified_by')
      .where('d.id', id)
      .first(
        's.sanction_no', 's.sanction_ref', 's.sanction_date', 's.lifecycle as sanction_lifecycle', 'c.id as customer_id', 'c.customer_no',
        'c.name as customer_name', 'c.banking_mode', 'mk.full_name as updated_by_name', 'vb.full_name as verified_by_name',
      );
    const facilities = await this.knex('facility as f')
      .join('facility_type as t', 't.id', 'f.facility_type_id')
      .where('f.sanction_id', row.sanction_id)
      .orderBy(['f.sort_order', 'f.id'])
      .select('f.key', 'f.parent_facility_id', 'f.limit_amount', 'f.cbs_account_no', 't.name as type_name');
    const securities = await this.knex('security as s').join('security_type as t', 't.id', 's.security_type_id')
      .where('s.sanction_id', row.sanction_id).orderBy(['s.sort_order', 's.id']).select('s.key', 's.description', 't.name as type_name');
    const files = await this.knex('doc_file as df')
      .leftJoin('app_user as u', 'u.id', 'df.uploaded_by')
      .where('df.documentation_id', id)
      .orderBy('df.id')
      .select('df.id', 'df.item_key', 'df.file_name', 'df.mime_type', 'df.size_bytes', 'df.is_verified', 'df.uploaded_at', 'df.uploaded_by', 'u.full_name as uploaded_by_name');
    const editRequests = await this.knex('doc_edit_request as r')
      .leftJoin('app_user as rq', 'rq.id', 'r.requested_by')
      .leftJoin('app_user as dc', 'dc.id', 'r.decided_by')
      .where('r.documentation_id', id)
      .orderBy('r.id', 'desc')
      .select('r.*', 'rq.full_name as requested_by_name', 'dc.full_name as decided_by_name');
    const sscs = await this.knex('ssc as x')
      .leftJoin('app_user as cb', 'cb.id', 'x.created_by')
      .leftJoin('app_user as vb', 'vb.id', 'x.verified_by')
      .where('x.documentation_id', id)
      .orderBy('x.id', 'desc')
      .select('x.id', 'x.ssc_no', 'x.kind', 'x.ssc_date', 'x.status', 'x.reject_reason', 'x.outstanding', 'x.created_by', 'x.created_at', 'x.verified_at', 'x.version',
        'cb.full_name as created_by_name', 'vb.full_name as verified_by_name');
    return {
      id: row.id, sanction_id: row.sanction_id, status: row.status, reject_reason: row.reject_reason, version: row.version,
      updated_by: row.updated_by, submitted_by: row.submitted_by, verified_at: row.verified_at, updated_at: row.updated_at,
      carried_from_documentation_id: row.carried_from_documentation_id,
      ...info,
      facilities: facilities.map((f) => ({ ...f, is_inner: !!f.parent_facility_id, parent_facility_id: undefined })),
      securities,
      live,
      pending: row.pending,
      files,
      edit_requests: editRequests,
      approved_edit_request: editRequests.find((r) => r.status === 'approved') ?? null,
      sscs,
      ssc_check: await this.sscCheck(row, live),
    };
  }

  async getBySanction(ctx: RequestContext, sanctionId: number) {
    await this.visibleSanction(ctx, sanctionId);
    const row = await this.knex('documentation').where({ sanction_id: sanctionId }).first('id');
    return row ? this.get(ctx, row.id) : null;
  }

  /** Lines that keep a clean SSC from being issued, worked out from the verified checklist. */
  private async sscCheck(row: Row, live: DocAggregate) {
    const titles = await this.titleNames(live.items.map((i) => i.document_title_id));
    const outstanding = live.items
      .filter((i) => i.mandatory && !SATISFIED.includes(i.status))
      .map((i) => ({ key: i.key, title: titles.get(i.document_title_id) ?? '', status: i.status, deferred_until: i.deferred_until }));
    const ready = row.status === 'verified' && !row.pending && row.sanction_lifecycle !== 'closed';
    return {
      ready,
      reason: !row.verified_at ? 'Verify the checklist first' : row.pending ? 'Finish the open change to the checklist first'
        : row.status !== 'verified' ? 'Finish the open change to the checklist first' : row.sanction_lifecycle === 'closed' ? 'The sanction is closed' : null,
      clean_allowed: ready && outstanding.length === 0,
      conditional_allowed: ready && outstanding.length > 0,
      outstanding,
    };
  }

  private async titleNames(ids: number[]) {
    const rows = ids.length ? await this.knex('document_title').whereIn('id', [...new Set(ids)]).select('id', 'name') : [];
    return new Map<number, string>(rows.map((r) => [r.id, r.name]));
  }

  // ------------------------------------------------------------ validation

  private async validate(trx: Knex.Transaction, sanctionId: number, customerId: number, dto: DocumentationDto, templateId: number | null): Promise<DocAggregate> {
    const fail = (m: string): never => { throw new BadRequestException(m); };
    const facilityKeys = new Set<string>((await trx('facility').where({ sanction_id: sanctionId }).select('key')).map((f) => f.key));
    const securityKeys = new Set<string>((await trx('security').where({ sanction_id: sanctionId }).select('key')).map((f) => f.key));
    const keys = new Set<string>();
    const useKey = (k: string) => {
      if (keys.has(k)) fail(`Line key ${k} is used twice`);
      keys.add(k);
    };
    const titlesSeen = new Set<string>();
    const items: DocItem[] = [];
    for (const it of dto.items) {
      useKey(it.key);
      const title = await trx('document_title').where({ id: it.document_title_id }).whereNotNull('verified_at').where('is_active', true).first();
      if (!title) fail('Unknown document title');
      const name = title.name as string;
      const section: DocSection = it.section ?? 'general';
      const ref = section === 'facility' || section === 'security' ? it.section_ref ?? null : null;
      if (section === 'facility' && (!ref || !facilityKeys.has(ref))) fail(`${name}: choose which facility it is for`);
      if (section === 'security' && (!ref || !securityKeys.has(ref))) fail(`${name}: choose which collateral it is for`);
      const seen = `${title.id}|${section}|${ref ?? ''}`;
      if (titlesSeen.has(seen)) fail(`${name} is twice in the same part of the checklist. Use sub-items for several copies.`);
      titlesSeen.add(seen);
      if (!it.facility_keys.length) fail(`${name}: pick the facilities it covers`);
      for (const k of it.facility_keys) if (!facilityKeys.has(k)) fail(`${name}: refers to a facility that is not in this sanction`);
      if (it.carried_from_item_id) {
        const src = await trx('doc_item as i').join('documentation as d', 'd.id', 'i.documentation_id').join('sanction as s', 's.id', 'd.sanction_id')
          .where('i.id', it.carried_from_item_id).first('s.customer_id', 'd.verified_at', 'd.sanction_id');
        if (!src || src.customer_id !== customerId || !src.verified_at || src.sanction_id === sanctionId) fail(`${name}: can only be carried forward from another verified checklist of the same customer`);
      }
      const subs = it.sub_items ?? [];
      if (subs.length && !title.allows_sub_items) fail(`${name} does not take sub-items`);
      const subItems: DocSubItem[] = [];
      for (const s of subs) {
        useKey(s.key);
        if (!s.label?.trim()) fail(`${name}: give each sub-item a name`);
        subItems.push(this.checkLine(`${name} (${s.label})`, s, !!title.has_expiry, s.label.trim()) as DocSubItem);
      }
      // A line with sub-items takes its status from them, so its own status rules do not apply.
      const line = this.checkLine(name, subs.length ? { ...it, status: 'pending' } : it, !!title.has_expiry && !subs.length, null);
      const { label: _l, ...base } = line;
      const rolled = subItems.length ? rollUp(subItems) : {};
      items.push({
        ...base, ...rolled,
        ...(subItems.length ? { obtained_date: null, remarks: base.remarks } : {}),
        document_title_id: title.id,
        section, section_ref: ref,
        facility_keys: [...new Set(it.facility_keys)].sort(),
        carried_from_item_id: it.carried_from_item_id ?? null,
        sub_items: subItems,
      } as DocItem);
    }
    return { checklist_template_id: templateId, remarks: nul(dto.remarks?.trim()), items };
  }

  /** Rules for one line or sub-item, by status. */
  private checkLine(name: string, l: Partial<DocItemDto> & { status: DocStatus }, needsExpiry: boolean, label: string | null): DocSubItem {
    const fail = (m: string): never => { throw new BadRequestException(`${name}: ${m}`); };
    const remarks = nul(l.remarks?.trim());
    const out: DocSubItem = {
      key: l.key!, label: label as string, mandatory: l.mandatory ?? true, status: l.status,
      obtained_date: nul(l.obtained_date), expiry_date: nul(l.expiry_date), deferred_until: null, remarks,
    };
    switch (l.status) {
      case 'obtained':
        if (!out.obtained_date) fail('give the date it was obtained');
        if (needsExpiry && !out.expiry_date) fail('give its expiry date');
        if (out.expiry_date && out.expiry_date < out.obtained_date!) fail('it cannot expire before it was obtained');
        break;
      case 'deferred':
        if (!l.deferred_until) fail('give the date it is deferred until');
        if (!remarks) fail('give the reason and approval for the deferral');
        out.deferred_until = l.deferred_until!;
        out.obtained_date = null;
        break;
      case 'waived':
        if (!remarks) fail('give the reason and approval for the waiver');
        out.obtained_date = null;
        out.expiry_date = null;
        break;
      case 'inadequate':
        if (!remarks) fail('say what is wrong with it');
        break;
      default:
        out.obtained_date = null;
    }
    return out;
  }

  // ------------------------------------------------------------ writing

  private async writeAggregate(trx: Knex.Transaction, id: number, sanctionId: number, agg: DocAggregate) {
    await trx('documentation').where({ id }).update({ checklist_template_id: agg.checklist_template_id, remarks: agg.remarks });
    const existing = await trx('doc_item').where({ documentation_id: id });
    const idByKey = new Map<string, number>(existing.map((i) => [i.key, i.id]));
    const facilityIds = new Map<string, number>((await trx('facility').where({ sanction_id: sanctionId }).select('id', 'key')).map((f) => [f.key, f.id]));
    const keep = new Set<string>();
    const save = async (data: Row, key: string) => {
      keep.add(key);
      const iid = idByKey.get(key);
      if (iid) {
        await trx('doc_item').where({ id: iid }).update(data);
        return iid;
      }
      const [{ id: nid }] = await trx('doc_item').insert({ ...data, key, documentation_id: id }).returning('id');
      idByKey.set(key, nid);
      return nid as number;
    };
    for (const [i, it] of agg.items.entries()) {
      const { sub_items, facility_keys, key, ...fields } = it;
      const iid = await save({ ...fields, label: null, parent_item_id: null, sort_order: i }, key);
      await trx('doc_item_facility').where({ doc_item_id: iid }).delete();
      if (facility_keys.length) await trx('doc_item_facility').insert(facility_keys.map((k) => ({ doc_item_id: iid, facility_id: facilityIds.get(k) })));
      for (const [j, s] of sub_items.entries()) {
        const { key: skey, ...sfields } = s;
        await save({ ...sfields, document_title_id: null, carried_from_item_id: null, parent_item_id: iid, sort_order: j }, skey);
      }
    }
    const gone = existing.filter((e) => !keep.has(e.key)).map((e) => e.id);
    if (gone.length) await trx('doc_item').whereIn('id', gone).delete();
  }

  /** Brings the files of carried-forward lines along, as unverified copies that point at the same stored file. */
  private async copyCarriedFiles(trx: Knex.Transaction, ctx: RequestContext, id: number, agg: DocAggregate) {
    for (const it of agg.items) {
      if (!it.carried_from_item_id) continue;
      const already = await trx('doc_file').where({ documentation_id: id, item_key: it.key }).whereNotNull('carried_from_file_id').first();
      if (already) continue;
      const src = await trx('doc_item').where({ id: it.carried_from_item_id }).first();
      if (!src) continue;
      const srcSubs = await trx('doc_item').where({ parent_item_id: src.id });
      const keyMap = new Map<string, string>([[src.key, it.key]]);
      // sub-items are matched by name
      for (const s of srcSubs) {
        const match = it.sub_items.find((x) => x.label === s.label);
        if (match) keyMap.set(s.key, match.key);
      }
      const files = await trx('doc_file').where({ documentation_id: src.documentation_id, is_verified: true }).whereIn('item_key', [...keyMap.keys()]);
      for (const f of files) {
        await trx('doc_file').insert({
          documentation_id: id, item_key: keyMap.get(f.item_key), file_name: f.file_name, mime_type: f.mime_type, size_bytes: f.size_bytes,
          sha256: f.sha256, storage_path: f.storage_path, is_verified: false, carried_from_file_id: f.id, uploaded_by: ctx.user!.id,
        });
      }
    }
  }

  private checkVersion(row: { version: number }, version?: number) {
    if (version !== undefined && version !== row.version) throw new ConflictException('Someone else changed this checklist. Reload it and try again.');
  }

  /** Who may change the checklist right now, and whether the change is held for a verified checklist. */
  private async assertEditable(trx: Knex | Knex.Transaction, ctx: RequestContext, row: Row) {
    if (row.sanction_lifecycle === 'closed') throw new BadRequestException('The sanction is closed');
    if (row.status === 'submitted') throw new ConflictException('This checklist is waiting for verification. Withdraw it first, or ask the checker to reject it.');
    if (!row.verified_at) return { held: false, request: null as Row | null };
    const request = await trx('doc_edit_request').where({ documentation_id: row.id, status: 'approved' }).first();
    if (!request) throw new ForbiddenException('This checklist is verified. Send an edit request and have it approved first.');
    if (request.requested_by !== ctx.user!.id) throw new ForbiddenException('The edit request was approved for another user');
    return { held: true, request };
  }

  private async template(trx: Knex.Transaction, templateId: number | null) {
    if (!templateId) return null;
    const t = await trx('checklist_template').where({ id: templateId }).whereNotNull('verified_at').where('is_active', true).first();
    if (!t) throw new BadRequestException('Unknown checklist template');
    return t;
  }

  /**
   * Turns templates into checklist lines, each labelled with the part of the CRM policy it comes from: general,
   * borrower type, a facility, or a collateral.
   */
  private async linesFromTemplates(trx: Knex.Transaction, parts: TemplatePart[]): Promise<DocItemDto[]> {
    const out: DocItemDto[] = [];
    const resolved: Array<TemplatePart & { lines: Array<{ title: Row; mandatory?: boolean }> }> = [];
    for (const part of parts) {
      if (!part.facilityKeys.length) continue;
      const lines = (Array.isArray(part.template.items) ? part.template.items : []) as Array<{ document_title_id?: number; title_code?: string; mandatory?: boolean }>;
      const found: Array<{ title: Row; mandatory?: boolean }> = [];
      for (const l of lines) {
        const title = l.document_title_id
          ? await trx('document_title').where({ id: l.document_title_id }).whereNotNull('verified_at').where('is_active', true).first()
          : await trx('document_title').where({ code: l.title_code }).whereNotNull('verified_at').where('is_active', true).first();
        if (title) found.push({ title, mandatory: l.mandatory });
      }
      resolved.push({ ...part, lines: found });
    }
    // e.g. the mortgage deed of a "Mortgage-backed facilities" template belongs under each mortgaged property
    const specific = new Set(resolved.filter((p) => p.section === 'facility' || p.section === 'security').flatMap((p) => p.lines.map((l) => l.title.id)));
    for (const { facilityKeys, section, ref, yields, lines } of resolved) {
      for (const { title, ...l } of lines) {
        if (yields && specific.has(title.id)) continue;
        // A document already asked for in General or Borrower covers the borrower once; facilities and collateral
        // add their keys to it instead of repeating it. Otherwise a title repeats once per facility or collateral.
        const same = out.find((o) => o.document_title_id === title.id && (o.section === 'general' || o.section === 'borrower'))
          ?? out.find((o) => o.document_title_id === title.id && o.section === section && (o.section_ref ?? null) === ref);
        if (same) {
          same.facility_keys = [...new Set([...same.facility_keys, ...facilityKeys])];
          same.mandatory = same.mandatory || (l.mandatory ?? true);
          continue;
        }
        out.push({ key: `d${out.length + 1}`, document_title_id: title.id as number, section, section_ref: ref, mandatory: l.mandatory ?? true, facility_keys: [...facilityKeys], status: 'pending' });
      }
    }
    const order: Record<string, number> = { general: 0, borrower: 1, facility: 2, security: 3 };
    const refOrder = (x: DocItemDto) => parts.findIndex((p) => p.section === x.section && p.ref === (x.section_ref ?? null));
    return out
      .map((x, i) => ({ x, i }))
      .sort((p, q) => order[p.x.section ?? 'general'] - order[q.x.section ?? 'general'] || refOrder(p.x) - refOrder(q.x) || p.i - q.i)
      .map(({ x }, i) => ({ ...x, key: `d${i + 1}` }));
  }

  /**
   * The templates for a new checklist, as the CRM policy sets them out: the template picked on the sanction and the
   * "always" templates (general), the borrower's type, each facility by its type, and each collateral by its type.
   * Automatic templates can be switched off in Settings (checklist.auto_templates).
   */
  private async templatesFor(trx: Knex.Transaction, sanctionId: number, customerId: number, picked: Row | null): Promise<TemplatePart[]> {
    const facilities = await trx('facility as f').join('facility_type as t', 't.id', 'f.facility_type_id')
      .where('f.sanction_id', sanctionId).orderBy(['f.sort_order', 'f.id']).select('f.key', 'f.parent_facility_id', 't.code');
    const all = facilities.map((f) => f.key as string);
    const main = facilities.filter((f) => !f.parent_facility_id).map((f) => f.key as string);
    const parts: TemplatePart[] = [];
    const auto = await trx('setting').where({ key: 'checklist.auto_templates' }).first();
    const autoOn = !(auto && auto.value === false);
    // A policy list picked as the sanction's template (e.g. the individual borrower list) is applied where it belongs,
    // like the automatic ones; only a manual template (or any, with automatic templates off) goes under General.
    if (picked && (picked.applies_to === 'manual' || !autoOn)) parts.push({ template: picked, facilityKeys: all, section: 'general', ref: null, yields: true });
    if (!autoOn) return parts;
    const customer = await trx('customer').where({ id: customerId }).first('customer_type');
    const securities = await trx('security as s').join('security_type as t', 't.id', 's.security_type_id').where('s.sanction_id', sanctionId)
      .orderBy(['s.sort_order', 's.id']).select('s.id', 's.key', 't.code');
    const links = securities.length
      ? await trx('security_facility as sf').join('facility as f', 'f.id', 'sf.facility_id').whereIn('sf.security_id', securities.map((s) => s.id)).select('sf.security_id', 'f.key as facility_key')
      : [];
    const templates = await trx('checklist_template').whereNotNull('verified_at').where('is_active', true).whereNot('applies_to', 'manual').orderBy('code');
    const codesOf = (t: Row) => (Array.isArray(t.applies_codes) ? t.applies_codes : []) as string[];
    const others = templates.filter((t) => !(picked && t.id === picked.id && picked.applies_to === 'manual'));
    for (const t of others.filter((x) => x.applies_to === 'always')) parts.push({ template: t, facilityKeys: main, section: 'general', ref: null });
    for (const t of others.filter((x) => x.applies_to === 'customer_type' && codesOf(x).includes(customer?.customer_type))) {
      parts.push({ template: t, facilityKeys: main, section: 'borrower', ref: null });
    }
    for (const f of facilities) {
      for (const t of others.filter((x) => x.applies_to === 'facility_type' && codesOf(x).includes(f.code))) parts.push({ template: t, facilityKeys: [f.key], section: 'facility', ref: f.key });
    }
    for (const sec of securities) {
      const covered = [...new Set(links.filter((l) => l.security_id === sec.id).map((l) => l.facility_key as string))];
      for (const t of others.filter((x) => x.applies_to === 'security_type' && codesOf(x).includes(sec.code))) {
        // A collateral not yet linked to a facility still needs its documents: it then covers the main facilities.
        parts.push({ template: t, facilityKeys: covered.length ? covered : main, section: 'security', ref: sec.key });
      }
    }
    return parts;
  }

  /**
   * Policy documents (Annexure-1 templates) that this checklist does not have yet, for the sanction as it stands now.
   * Used to bring checklists made before the templates were loaded up to date: the maker adds them and saves, and the
   * checker verifies as usual. Nothing is saved here.
   */
  async missingPolicyLines(ctx: RequestContext, id: number) {
    const row = await this.findVisible(ctx, id);
    const current = row.pending ? (row.pending as DocAggregate) : await this.loadAggregate(this.knex, row);
    const policy = await this.knex.transaction(async (trx) =>
      this.linesFromTemplates(trx, await this.templatesFor(trx, row.sanction_id as number, row.customer_id as number, await this.template(trx, (row.checklist_template_id as number | null) ?? null))),
    { readOnly: true });
    const part = (i: { document_title_id: number; section?: string | null; section_ref?: string | null }) => `${i.document_title_id}|${i.section ?? 'general'}|${i.section_ref ?? ''}`;
    const isTop = (s?: string | null) => !s || s === 'general' || s === 'borrower';
    const have = new Set(current.items.map(part));
    const policyTop = new Set(policy.filter((l) => isTop(l.section)).map((l) => l.document_title_id));
    // Lines made before the groups existed sit under General. Where the policy wants that document under a facility or
    // collateral, the existing line moves to the first one that lacks it, keeping its status and files; the rest get new lines.
    // A line carried from an earlier sanction may be another property's document: it is never moved under a property.
    const movable = current.items.filter((i) => isTop(i.section) && !policyTop.has(i.document_title_id) && !i.carried_from_item_id);
    const move: Array<{ key: string; section: DocSection; section_ref: string | null; facility_keys: string[] }> = [];
    const add: Array<Omit<DocItemDto, 'key'>> = [];
    for (const { key: _key, ...l } of policy) {
      if (have.has(part(l))) continue;
      if (isTop(l.section)) {
        if (current.items.some((i) => i.document_title_id === l.document_title_id)) continue;
        add.push(l);
        continue;
      }
      const old = movable.findIndex((i) => i.document_title_id === l.document_title_id);
      if (old >= 0) {
        const [line] = movable.splice(old, 1);
        move.push({ key: line.key, section: l.section!, section_ref: l.section_ref ?? null, facility_keys: l.facility_keys });
      } else {
        add.push(l);
      }
    }
    return { add, move };
  }

  /** Property documents: titles the policy lists only under a security type (e.g. mortgage deed), never elsewhere. */
  private async propertyOnlyTitles(trx: Knex.Transaction) {
    const templates = await trx('checklist_template').whereNotNull('verified_at').where('is_active', true).whereIn('applies_to', ['facility_type', 'security_type', 'always', 'customer_type']);
    const ids = async (t: Row) => {
      const out: number[] = [];
      for (const l of (Array.isArray(t.items) ? t.items : []) as Array<{ document_title_id?: number; title_code?: string }>) {
        const row = l.document_title_id ? { id: l.document_title_id } : await trx('document_title').where({ code: l.title_code }).first('id');
        if (row) out.push(row.id as number);
      }
      return out;
    };
    const specific = new Set<number>();
    const general = new Set<number>();
    for (const t of templates) for (const id of await ids(t)) (t.applies_to === 'security_type' ? specific : general).add(id);
    const only = (id: number) => specific.has(id) && !general.has(id);
    // A manual template that asks for a property document (e.g. Mortgage-backed facilities: mortgage deed) makes its
    // other documents found nowhere else (e.g. valuation report) property documents too.
    const manual = await trx('checklist_template').whereNotNull('verified_at').where({ is_active: true, applies_to: 'manual' });
    const extra: number[] = [];
    for (const t of manual) {
      const list = await ids(t);
      if (list.some(only)) extra.push(...list.filter((id) => !general.has(id)));
    }
    return new Set([...specific].filter(only).concat(extra));
  }

  /**
   * Pairs facilities and collateral of an earlier sanction with those of the new one. A facility pairs with one of the
   * same type. A collateral pairs only when it is clearly the same property: same type and the same deed number, or
   * the same description and location. Map keys are `facility:<key>` / `security:<key>`, plus `label:...` for names.
   */
  private async carryRefMap(trx: Knex.Transaction, fromSanction: number, toSanction: number) {
    const map = new Map<string, { key: string }>();
    const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const fFrom = await trx('facility as f').join('facility_type as t', 't.id', 'f.facility_type_id').where('f.sanction_id', fromSanction).orderBy(['f.sort_order', 'f.id']).select('f.key', 'f.facility_type_id', 't.name');
    const fTo = await trx('facility').where({ sanction_id: toSanction }).orderBy(['sort_order', 'id']).select('key', 'facility_type_id');
    const usedF = new Set<string>();
    for (const f of fFrom) {
      map.set(`label:facility:${f.key}`, { key: f.name });
      // only when exactly one facility of that type is on each sanction: two term loans can't be told apart
      const m = fTo.filter((t) => t.facility_type_id === f.facility_type_id && !usedF.has(t.key));
      const rivals = fFrom.filter((y) => y !== f && y.facility_type_id === f.facility_type_id);
      if (m.length === 1 && rivals.length === 0) { usedF.add(m[0].key); map.set(`facility:${f.key}`, { key: m[0].key }); }
    }
    const sFrom = await trx('security').where({ sanction_id: fromSanction }).orderBy(['sort_order', 'id']);
    const sTo = await trx('security').where({ sanction_id: toSanction }).orderBy(['sort_order', 'id']);
    const usedS = new Set<string>();
    const deed = (x: Row) => norm(x.deed_no);
    const pair = (x: Row, t: Row) => { usedS.add(t.key as string); map.set(`security:${x.key}`, { key: t.key as string }); };
    for (const x of sFrom) map.set(`label:security:${x.key}`, { key: `${x.description}${x.deed_no ? `, deed ${x.deed_no}` : ''}` });
    // 1. same deed number, whatever the wording
    for (const x of sFrom) {
      if (!deed(x)) continue;
      const m = sTo.filter((t) => t.security_type_id === x.security_type_id && !usedS.has(t.key) && deed(t) === deed(x));
      if (m.length === 1) pair(x, m[0]);
    }
    // 2. same description and location, only when exactly one property on each side fits and no deed numbers conflict
    const descOf = (x: Row) => `${x.security_type_id}|${norm(x.description)}|${norm(x.location)}`;
    const fits = (x: Row, t: Row) => t.security_type_id === x.security_type_id && norm(t.description) === norm(x.description)
      && (norm(x.location) === '' || norm(t.location) === '' || norm(x.location) === norm(t.location))
      && !(deed(x) && deed(t) && deed(x) !== deed(t));
    for (const x of sFrom) {
      if (map.has(`security:${x.key}`)) continue;
      const m = sTo.filter((t) => !usedS.has(t.key) && fits(x, t));
      const rivals = sFrom.filter((y) => y !== x && !map.has(`security:${y.key}`) && (descOf(y) === descOf(x) || m.some((t) => fits(y, t))));
      if (m.length === 1 && rivals.length === 0) pair(x, m[0]);
    }
    return map;
  }

  async create(ctx: RequestContext, dto: CreateDocumentationDto) {
    const leftOut: Array<{ title: string; part: string; status: DocStatus; files: number }> = [];
    const id = await this.knex.transaction(async (trx) => {
      const sanction = await this.visibleSanction(ctx, dto.sanction_id, trx);
      if (!sanction.verified_at) throw new BadRequestException('Verify the sanction before preparing its checklist');
      if (sanction.lifecycle === 'closed') throw new BadRequestException('The sanction is closed');
      if (await trx('documentation').where({ sanction_id: sanction.id }).first()) throw new ConflictException('This sanction already has a checklist');
      const facilityKeys = (await trx('facility').where({ sanction_id: sanction.id }).orderBy(['sort_order', 'id'])).map((f) => f.key);

      let items: DocItemDto[];
      let templateId: number | null = dto.checklist_template_id ?? sanction.checklist_template_id ?? null;
      let carriedFrom: number | null = null;
      if (dto.carry_from_documentation_id) {
        const src = await this.findVisible(ctx, dto.carry_from_documentation_id, trx);
        if (src.customer_id !== sanction.customer_id || !src.verified_at) throw new BadRequestException('You can only carry forward a verified checklist of the same customer');
        const srcAgg = await this.loadAggregate(trx, src);
        const srcItems = await trx('doc_item').where({ documentation_id: src.id }).whereNull('parent_item_id');
        const refMap = await this.carryRefMap(trx, src.sanction_id as number, sanction.id);
        const rank: Record<string, number> = { obtained: 0, waived: 1, deferred: 2, inadequate: 3, pending: 4 };
        const byPart = new Map<string, DocItemDto>();
        const names = await this.titleNames(srcAgg.items.map((i) => i.document_title_id));
        const propertyTitles = await this.propertyOnlyTitles(trx);
        const fileCounts = new Map((await trx('doc_file').where({ documentation_id: src.id }).groupBy('item_key').select('item_key').count('* as n'))
          .map((r) => [r.item_key as string, Number(r.n)]));
        const links = await trx('security_facility as sf').join('security as x', 'x.id', 'sf.security_id').join('facility as f', 'f.id', 'sf.facility_id')
          .where('x.sanction_id', sanction.id).select('x.key as security_key', 'f.key as facility_key');
        for (const it of srcAgg.items) {
          const specific = it.section === 'facility' || it.section === 'security';
          const ref = specific ? refMap.get(`${it.section}:${it.section_ref}`)?.key ?? null : null;
          // Its facility or property is not on the new sanction (or can't be told apart): never carry it to another one.
          // A General line of a property document (made before the groups existed) has no known property either.
          const unknownProperty = !specific && (it.section ?? 'general') === 'general' && propertyTitles.has(it.document_title_id);
          if ((specific && !ref) || unknownProperty) {
            const files = [it.key, ...it.sub_items.map((x) => x.key)].reduce((n, k) => n + (fileCounts.get(k) ?? 0), 0);
            leftOut.push({
              title: names.get(it.document_title_id) ?? 'Document', status: it.status, files,
              part: unknownProperty ? 'General (property not recorded)' : refMap.get(`label:${it.section}:${it.section_ref}`)?.key ?? String(it.section_ref),
            });
            continue;
          }
          const section: DocSection = ref ? it.section : it.section === 'borrower' ? 'borrower' : 'general';
          const line: DocItemDto = {
            ...it, section, section_ref: ref,
            facility_keys: section === 'facility' && ref ? [ref]
              : section === 'security' && ref ? links.filter((l) => l.security_key === ref).map((l) => l.facility_key as string)
              : facilityKeys,
            carried_from_item_id: srcItems.find((s) => s.key === it.key)!.id,
          };
          const k = `${it.document_title_id}|${section}|${ref ?? ''}`;
          const seen = byPart.get(k);
          // the same document under two old facilities that both land in General: keep the one furthest along
          if (!seen || rank[line.status] < rank[seen.status]) byPart.set(k, line);
        }
        items = [...byPart.values()];
        templateId = srcAgg.checklist_template_id ?? templateId;
        carriedFrom = src.id;
      } else {
        items = await this.linesFromTemplates(trx, await this.templatesFor(trx, sanction.id, sanction.customer_id, await this.template(trx, templateId)));
      }
      const agg = await this.validate(trx, sanction.id, sanction.customer_id, { items }, templateId);
      const [row] = await trx('documentation')
        .insert({ sanction_id: sanction.id, carried_from_documentation_id: carriedFrom, status: 'draft', created_by: ctx.user!.id, updated_by: ctx.user!.id })
        .returning('*');
      await this.writeAggregate(trx, row.id, sanction.id, agg);
      await this.copyCarriedFiles(trx, ctx, row.id, agg);
      await this.audit.log(ctx, 'create', 'documentation', row.id, null, { sanction_id: sanction.id, carried_from: carriedFrom, ...agg }, trx);
      return row.id as number;
    });
    return { ...(await this.get(ctx, id)), carry_left_out: leftOut };
  }

  async update(ctx: RequestContext, id: number, dto: DocumentationDto) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      await trx('documentation').where({ id }).forUpdate().first();
      this.checkVersion(row, dto.version);
      const { held } = await this.assertEditable(trx, ctx, row);
      const agg = await this.validate(trx, row.sanction_id, row.customer_id, dto, row.checklist_template_id);
      const before = held ? row.pending ?? (await this.loadAggregate(trx, row)) : await this.loadAggregate(trx, row);
      if (held) {
        await trx('documentation').where({ id }).update({ pending: JSON.stringify(agg), status: 'draft', updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1 });
      } else {
        await this.writeAggregate(trx, id, row.sanction_id, agg);
        await trx('documentation').where({ id }).update({ status: 'draft', updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1 });
      }
      // files on lines that were removed and never verified go too
      const keys = new Set(agg.items.flatMap((i) => [i.key, ...i.sub_items.map((s) => s.key)]));
      const orphans = await trx('doc_file').where({ documentation_id: id, is_verified: false }).whereNotIn('item_key', [...keys, '']);
      for (const f of orphans) await this.deleteFileRow(trx, f);
      await this.copyCarriedFiles(trx, ctx, id, agg);
      await this.audit.log(ctx, 'update', 'documentation', id, before, agg, trx);
    });
    return this.get(ctx, id);
  }

  async submit(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (row.status !== 'draft' && row.status !== 'rejected') throw new BadRequestException('Nothing to submit');
      if (row.verified_at && !row.pending) throw new BadRequestException('Nothing to submit');
      const count = await trx('doc_item').where({ documentation_id: id }).count<{ count: string }[]>('id as count');
      if (!row.pending && Number(count[0].count) === 0) throw new BadRequestException('Add at least one document line');
      await trx('documentation').where({ id }).update({ status: 'submitted', submitted_by: ctx.user!.id, submitted_at: trx.fn.now(), version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'submit', 'documentation', id, { status: row.status }, { status: 'submitted' }, trx);
    });
    return this.get(ctx, id);
  }

  async withdraw(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (row.status !== 'submitted') throw new BadRequestException('This checklist is not waiting for verification');
      if (row.submitted_by !== ctx.user!.id) throw new ForbiddenException('Only the user who submitted it can withdraw it');
      await trx('documentation').where({ id }).update({ status: 'draft', version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'withdraw', 'documentation', id, { status: 'submitted' }, { status: 'draft' }, trx);
    });
    return this.get(ctx, id);
  }

  private assertChecker(ctx: RequestContext, row: Row) {
    if (row.status !== 'submitted') throw new BadRequestException('This checklist is not waiting for verification');
    if (row.updated_by === ctx.user!.id || row.submitted_by === ctx.user!.id) throw new ForbiddenException('The maker of a change cannot verify or reject it');
  }

  async verify(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      await trx('documentation').where({ id }).forUpdate().first();
      this.checkVersion(row, version);
      this.assertChecker(ctx, row);
      const before = await this.loadAggregate(trx, row);
      const after = row.pending ? (row.pending as DocAggregate) : before;
      if (row.pending) await this.writeAggregate(trx, id, row.sanction_id, after);

      // Status history: every line whose status changed (or is new), as of this verification.
      const oldStatus = new Map<string, DocSubItem>();
      if (row.verified_at) for (const i of before.items) for (const l of [i, ...i.sub_items]) oldStatus.set(l.key, l as DocSubItem);
      for (const i of after.items) {
        for (const l of [i, ...i.sub_items] as DocSubItem[]) {
          const prev = oldStatus.get(l.key);
          if (prev && prev.status === l.status && prev.deferred_until === l.deferred_until && prev.remarks === l.remarks) continue;
          await trx('doc_status_history').insert({
            documentation_id: id, item_key: l.key, from_status: prev?.status ?? null, to_status: l.status, deferred_until: l.deferred_until,
            remarks: l.remarks, made_by: row.updated_by, verified_by: ctx.user!.id,
          });
        }
      }
      await trx('doc_file').where({ documentation_id: id }).update({ is_verified: true });
      await trx('doc_edit_request').where({ documentation_id: id, status: 'approved' }).update({ status: 'completed', completed_at: trx.fn.now() });
      await trx('documentation').where({ id }).update({
        status: 'verified', pending: null, reject_reason: null, verified_by: ctx.user!.id, verified_at: trx.fn.now(), version: row.version + 1, updated_at: trx.fn.now(),
      });
      await this.audit.log(ctx, 'verify', 'documentation', id, row.verified_at ? before : null, after, trx);
    });
    return this.get(ctx, id);
  }

  async reject(ctx: RequestContext, id: number, reason: string, version?: number) {
    if (!reason?.trim()) throw new BadRequestException('Give a reason for rejecting');
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      this.assertChecker(ctx, row);
      await trx('documentation').where({ id }).update({ status: 'rejected', reject_reason: reason.trim(), version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'reject', 'documentation', id, { status: row.status }, { status: 'rejected', reason: reason.trim() }, trx);
    });
    return this.get(ctx, id);
  }

  /** Drops a held change to a verified checklist, and the files uploaded for it. The edit request stays approved. */
  async discard(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (!row.verified_at || !row.pending || row.status === 'submitted') throw new BadRequestException('There is no open change to discard');
      if (row.updated_by !== ctx.user!.id) throw new ForbiddenException('Only the maker of the change can discard it');
      for (const f of await trx('doc_file').where({ documentation_id: id, is_verified: false })) await this.deleteFileRow(trx, f);
      await trx('documentation').where({ id }).update({ status: 'verified', pending: null, reject_reason: null, version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'discard_change', 'documentation', id, row.pending, null, trx);
    });
    return this.get(ctx, id);
  }

  async remove(ctx: RequestContext, id: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      if (row.verified_at) throw new BadRequestException('A verified checklist cannot be deleted');
      if (row.status === 'submitted') throw new BadRequestException('Withdraw it from the checker first');
      const before = await this.loadAggregate(trx, row);
      for (const f of await trx('doc_file').where({ documentation_id: id })) await this.deleteFileRow(trx, f);
      await trx('documentation').where({ id }).delete();
      await this.audit.log(ctx, 'delete', 'documentation', id, { sanction_id: row.sanction_id, ...before }, null, trx);
    });
    return { deleted: true };
  }

  async history(ctx: RequestContext, id: number) {
    await this.findVisible(ctx, id);
    return this.knex('doc_status_history as h')
      .leftJoin('app_user as mb', 'mb.id', 'h.made_by')
      .leftJoin('app_user as vb', 'vb.id', 'h.verified_by')
      .where('h.documentation_id', id)
      .orderBy('h.id', 'desc')
      .select('h.*', 'mb.full_name as made_by_name', 'vb.full_name as verified_by_name');
  }

  /** Verified checklists of the same customer, to carry lines forward from. */
  async carryForwardOptions(ctx: RequestContext, sanctionId: number) {
    const sanction = await this.visibleSanction(ctx, sanctionId);
    const docs = await this.knex('documentation as d')
      .join('sanction as s', 's.id', 'd.sanction_id')
      .where('s.customer_id', sanction.customer_id)
      .whereNot('s.id', sanctionId)
      .whereNotNull('d.verified_at')
      .orderBy('s.sanction_date', 'desc')
      .select('d.id', 's.sanction_no', 's.sanction_ref', 's.sanction_date', 's.lifecycle');
    const out = [];
    for (const d of docs) {
      const items = await this.knex('doc_item as i')
        .join('document_title as t', 't.id', 'i.document_title_id')
        .where('i.documentation_id', d.id)
        .whereNull('i.parent_item_id')
        .orderBy(['i.sort_order', 'i.id'])
        .select('i.id', 'i.key', 'i.document_title_id', 't.name as title', 'i.status', 'i.obtained_date', 'i.expiry_date', 'i.deferred_until', 'i.remarks', 'i.mandatory',
          this.knex.raw('(SELECT count(*)::int FROM doc_file f WHERE f.documentation_id = i.documentation_id AND f.item_key = i.key AND f.is_verified) AS file_count'));
      const subs = items.length ? await this.knex('doc_item').whereIn('parent_item_id', items.map((i) => i.id)).orderBy(['sort_order', 'id']) : [];
      out.push({
        ...d,
        items: items.map((i) => ({
          ...i,
          sub_items: subs.filter((s) => s.parent_item_id === i.id).map((s) => ({
            key: s.key, label: s.label, mandatory: s.mandatory, status: s.status, obtained_date: s.obtained_date, expiry_date: s.expiry_date, deferred_until: s.deferred_until, remarks: s.remarks,
          })),
        })),
      });
    }
    return out;
  }

  // ------------------------------------------------------------ files

  private async deleteFileRow(trx: Knex | Knex.Transaction, f: Row) {
    await trx('doc_file').where({ id: f.id }).delete();
    const stillUsed = await trx('doc_file').where({ storage_path: f.storage_path }).first();
    if (!stillUsed) await fs.rm(path.join(config.uploadDir, f.storage_path as string), { force: true });
  }

  async upload(ctx: RequestContext, id: number, itemKey: string, file: { originalname: string; mimetype: string; size: number; buffer: Buffer } | undefined) {
    if (!file) throw new BadRequestException('Choose a file to upload');
    const maxMb = Number(await this.settings.get('documents.max_file_mb', 20));
    const allowed = (await this.settings.get<string[]>('documents.allowed_types', ['pdf'])).map((t) => t.toLowerCase());
    const ext = path.extname(file.originalname).slice(1).toLowerCase();
    if (!allowed.includes(ext)) throw new BadRequestException(`Files of type .${ext || '?'} are not allowed. Allowed: ${allowed.join(', ')}`);
    if (file.size > maxMb * 1024 * 1024) throw new BadRequestException(`The file is larger than ${maxMb} MB`);
    if (file.size === 0) throw new BadRequestException('The file is empty');

    const saved = await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      await this.assertEditable(trx, ctx, row);
      const agg = (row.pending as DocAggregate | null) ?? (await this.loadAggregate(trx, row));
      const keys = new Set(agg.items.flatMap((i) => [i.key, ...i.sub_items.map((s) => s.key)]));
      if (!keys.has(itemKey)) throw new BadRequestException('Save the checklist line before attaching files to it');
      const sha256 = createHash('sha256').update(file.buffer).digest('hex');
      const rel = path.join(String(row.id), `${randomUUID()}.${ext}`);
      const abs = path.join(config.uploadDir, rel);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, file.buffer, { flag: 'wx' });
      const name = path.basename(file.originalname).replace(/[\r\n"]/g, '_').slice(0, 255);
      const [f] = await trx('doc_file')
        .insert({ documentation_id: id, item_key: itemKey, file_name: name, mime_type: (file.mimetype || 'application/octet-stream').slice(0, 100), size_bytes: file.size, sha256, storage_path: rel, uploaded_by: ctx.user!.id })
        .returning('*');
      await this.audit.log(ctx, 'upload', 'documentation', id, null, { file_id: f.id, item_key: itemKey, file_name: name, size_bytes: file.size, sha256 }, trx);
      return f;
    });
    return { id: saved.id, item_key: saved.item_key, file_name: saved.file_name, size_bytes: saved.size_bytes, is_verified: false };
  }

  async fileForDownload(ctx: RequestContext, fileId: number) {
    const f = await this.knex('doc_file').where({ id: fileId }).first();
    if (!f) throw new NotFoundException('File not found');
    await this.findVisible(ctx, f.documentation_id);
    const abs = path.resolve(config.uploadDir, f.storage_path);
    if (!abs.startsWith(path.resolve(config.uploadDir) + path.sep)) throw new NotFoundException('File not found');
    try {
      await fs.access(abs);
    } catch {
      throw new NotFoundException('The stored file is missing. Ask the administrator to check the upload folder.');
    }
    await this.audit.log(ctx, 'download', 'documentation', f.documentation_id, null, { file_id: f.id, file_name: f.file_name });
    return { abs, name: f.file_name as string, mime: f.mime_type as string };
  }

  async deleteFile(ctx: RequestContext, fileId: number) {
    await this.knex.transaction(async (trx) => {
      const f = await trx('doc_file').where({ id: fileId }).first();
      if (!f) throw new NotFoundException('File not found');
      const row = await this.findVisible(ctx, f.documentation_id, trx);
      if (f.is_verified) throw new BadRequestException('A verified file is archived and cannot be deleted');
      await this.assertEditable(trx, ctx, row);
      await this.deleteFileRow(trx, f);
      await this.audit.log(ctx, 'delete_file', 'documentation', row.id, { file_id: f.id, item_key: f.item_key, file_name: f.file_name }, null, trx);
    });
    return { deleted: true };
  }

  // ------------------------------------------------------------ edit requests

  async requestEdit(ctx: RequestContext, id: number, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('Say what needs to change and why');
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      if (!row.verified_at) throw new BadRequestException('This checklist is not verified yet, so it can be changed directly');
      if (row.sanction_lifecycle === 'closed') throw new BadRequestException('The sanction is closed');
      const open = await trx('doc_edit_request').where({ documentation_id: id }).whereIn('status', ['requested', 'approved']).first();
      if (open) throw new ConflictException('An edit request is already open on this checklist');
      const [r] = await trx('doc_edit_request').insert({ documentation_id: id, reason: reason.trim(), requested_by: ctx.user!.id }).returning('*');
      await this.audit.log(ctx, 'request_edit', 'documentation', id, null, { request_id: r.id, reason: r.reason }, trx);
    });
    return this.get(ctx, id);
  }

  async editRequests(ctx: RequestContext, status?: string) {
    const q = this.knex('doc_edit_request as r')
      .join('documentation as d', 'd.id', 'r.documentation_id')
      .join('sanction as s', 's.id', 'd.sanction_id')
      .join('customer as c', 'c.id', 's.customer_id')
      .leftJoin('app_user as rq', 'rq.id', 'r.requested_by')
      .leftJoin('app_user as dc', 'dc.id', 'r.decided_by');
    this.scope(q, ctx.user!);
    if (status) q.where('r.status', status);
    return q
      .orderBy('r.id', 'desc')
      .limit(200)
      .select('r.*', 'd.sanction_id', 's.sanction_no', 'c.customer_no', 'c.name as customer_name', 'rq.full_name as requested_by_name', 'dc.full_name as decided_by_name');
  }

  async decideEdit(ctx: RequestContext, requestId: number, approve: boolean, note?: string) {
    const docId = await this.knex.transaction(async (trx) => {
      const r = await trx('doc_edit_request').where({ id: requestId }).forUpdate().first();
      if (!r) throw new NotFoundException('Edit request not found');
      await this.findVisible(ctx, r.documentation_id, trx);
      if (r.status !== 'requested') throw new BadRequestException('This request has already been decided');
      if (r.requested_by === ctx.user!.id) throw new ForbiddenException('You cannot decide your own edit request');
      if (!approve && !note?.trim()) throw new BadRequestException('Give a reason for declining');
      const status = approve ? 'approved' : 'declined';
      await trx('doc_edit_request').where({ id: requestId }).update({ status, decided_by: ctx.user!.id, decided_at: trx.fn.now(), decision_note: note?.trim() || null });
      await this.audit.log(ctx, approve ? 'approve_edit' : 'decline_edit', 'documentation', r.documentation_id, { request_id: r.id, status: r.status }, { status, note: note?.trim() || null }, trx);
      return r.documentation_id as number;
    });
    return this.get(ctx, docId);
  }

  async cancelEdit(ctx: RequestContext, requestId: number) {
    const docId = await this.knex.transaction(async (trx) => {
      const r = await trx('doc_edit_request').where({ id: requestId }).forUpdate().first();
      if (!r) throw new NotFoundException('Edit request not found');
      const row = await this.findVisible(ctx, r.documentation_id, trx);
      if (r.requested_by !== ctx.user!.id) throw new ForbiddenException('Only the user who asked can cancel the request');
      if (!['requested', 'approved'].includes(r.status)) throw new BadRequestException('This request is already closed');
      if (row.pending) throw new ConflictException('Discard the open change first');
      await trx('doc_edit_request').where({ id: requestId }).update({ status: 'cancelled', completed_at: trx.fn.now() });
      await this.audit.log(ctx, 'cancel_edit', 'documentation', r.documentation_id, { request_id: r.id, status: r.status }, { status: 'cancelled' }, trx);
      return r.documentation_id as number;
    });
    return this.get(ctx, docId);
  }
}
