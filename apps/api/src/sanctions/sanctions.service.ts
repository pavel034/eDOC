import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import type { AuthUser, RequestContext } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import type { ActivateDto, CloseDto, SanctionDto } from './sanctions.dto';

const HEADER_FIELDS = [
  'customer_id', 'approval_ref', 'approval_date', 'approving_authority', 'proposal_type', 'sanction_ref', 'sanction_date',
  'expiry_date', 'currency', 'checklist_template_id', 'remarks',
] as const;
const FACILITY_FIELDS = ['key', 'parent_key', 'facility_type_id', 'limit_amount', 'rate_percent', 'margin_percent', 'tenor_months', 'expiry_date', 'is_revolving', 'purpose'];
const GUARANTOR_FIELDS = ['kind', 'name', 'nid', 'guaranteed_amount'];
const SECURITY_FIELDS = ['key', 'security_type_id', 'charge_type', 'description', 'owner_name', 'market_value', 'forced_sale_value', 'valuation_date', 'valuer', 'location', 'deed_no'];
const COVENANT_FIELDS = ['key', 'covenant_type_id', 'facility_key', 'description', 'frequency', 'first_due_date'];

type Row = Record<string, unknown>;
export interface SanctionAggregate {
  [field: string]: unknown;
  facilities: Array<Row & { key: string; parent_key: string | null; guarantors: Row[]; cbs_account_no?: string | null }>;
  securities: Array<Row & { key: string; facility_keys: string[] }>;
  covenants: Array<Row & { key: string }>;
}

function pick(src: Row, fields: readonly string[]): Row {
  return Object.fromEntries(fields.map((f) => [f, src[f] === undefined || src[f] === '' ? null : src[f]]));
}

@Injectable()
export class SanctionsService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** A sanction is visible to whoever can see its customer. */
  private scope(q: Knex.QueryBuilder, user: AuthUser) {
    if (user.branchIds === 'all') return q;
    const ids = user.branchIds.length ? user.branchIds : [-1];
    return q.where((w) =>
      w.whereIn('c.branch_id', ids).orWhereExists(this.knex('customer_branch as cb').whereRaw('cb.customer_id = c.id').whereIn('cb.branch_id', ids)),
    );
  }

  private async findVisible(ctx: RequestContext, id: number, trx: Knex | Knex.Transaction = this.knex) {
    const q = trx('sanction as s').join('customer as c', 'c.id', 's.customer_id').where('s.id', id);
    this.scope(q, ctx.user!);
    const row = await q.first('s.*');
    if (!row) throw new NotFoundException('Sanction not found');
    return row;
  }

  async list(ctx: RequestContext, f: { q?: string; customerId?: number; status?: string; lifecycle?: string; page?: number; pageSize?: number }) {
    const size = Math.min(Math.max(f.pageSize ?? 50, 1), 200);
    const page = Math.max(f.page ?? 1, 1);
    const q = this.knex('sanction as s').join('customer as c', 'c.id', 's.customer_id').leftJoin('branch as b', 'b.id', 'c.branch_id');
    this.scope(q, ctx.user!);
    if (f.q) {
      const like = `%${f.q}%`;
      q.where((w) => w.whereILike('s.sanction_no', like).orWhereILike('s.sanction_ref', like).orWhereILike('c.name', like).orWhereILike('c.customer_no', like));
    }
    if (f.customerId) q.where('s.customer_id', f.customerId);
    if (f.lifecycle) q.where('s.lifecycle', f.lifecycle);
    if (f.status === 'unverified') q.whereNull('s.verified_at');
    else if (f.status === 'pending') q.where('s.status', 'submitted');
    else if (f.status) q.where('s.status', f.status);
    const [{ count }] = await q.clone().count<{ count: string }[]>('s.id as count');
    const rows = await q
      .select(
        's.id', 's.sanction_no', 's.sanction_ref', 's.sanction_date', 's.expiry_date', 's.currency', 's.lifecycle', 's.status', 's.pending_action',
        's.verified_at', 's.updated_by', 's.submitted_by', 'c.id as customer_id', 'c.customer_no', 'c.name as customer_name', 'b.name as branch_name',
        this.knex.raw('(SELECT coalesce(sum(limit_amount),0)::float FROM facility f WHERE f.sanction_id = s.id AND f.parent_facility_id IS NULL) AS total_limit'),
      )
      .orderBy('s.sanction_date', 'desc')
      .orderBy('s.id', 'desc')
      .limit(size)
      .offset((page - 1) * size);
    return { total: Number(count), page, pageSize: size, rows };
  }

  private async loadAggregate(trx: Knex | Knex.Transaction, row: Row): Promise<SanctionAggregate> {
    const id = row.id as number;
    const facilities = await trx('facility').where({ sanction_id: id }).orderBy(['sort_order', 'id']);
    const keyById = new Map(facilities.map((f) => [f.id, f.key]));
    const guarantors = facilities.length ? await trx('facility_guarantor').whereIn('facility_id', facilities.map((f) => f.id)).orderBy('id') : [];
    const securities = await trx('security').where({ sanction_id: id }).orderBy(['sort_order', 'id']);
    const links = securities.length ? await trx('security_facility').whereIn('security_id', securities.map((s) => s.id)) : [];
    const covenants = await trx('covenant').where({ sanction_id: id }).orderBy(['sort_order', 'id']);
    return {
      ...pick(row, HEADER_FIELDS),
      facilities: facilities.map((f) => ({
        ...pick({ ...f, parent_key: f.parent_facility_id ? keyById.get(f.parent_facility_id) : null }, FACILITY_FIELDS),
        cbs_account_no: f.cbs_account_no,
        guarantors: guarantors.filter((g) => g.facility_id === f.id).map((g) => pick(g, GUARANTOR_FIELDS)),
      })) as SanctionAggregate['facilities'],
      securities: securities.map((s) => ({
        ...pick(s, SECURITY_FIELDS),
        facility_keys: links.filter((l) => l.security_id === s.id).map((l) => keyById.get(l.facility_id)).sort(),
      })) as SanctionAggregate['securities'],
      covenants: covenants.map((c) => pick({ ...c, facility_key: c.facility_id ? keyById.get(c.facility_id) : null }, COVENANT_FIELDS)) as SanctionAggregate['covenants'],
    };
  }

  async get(ctx: RequestContext, id: number) {
    const row = await this.findVisible(ctx, id);
    const live = await this.loadAggregate(this.knex, row);
    const names = await this.knex('sanction as s')
      .join('customer as c', 'c.id', 's.customer_id')
      .leftJoin('branch as b', 'b.id', 'c.branch_id')
      .leftJoin('app_user as mk', 'mk.id', 's.updated_by')
      .leftJoin('app_user as vb', 'vb.id', 's.verified_by')
      .where('s.id', id)
      .first(
        'c.customer_no', 'c.name as customer_name', 'c.cbs_id as customer_cbs_id', 'c.verified_at as customer_verified_at', 'c.banking_mode',
        'b.name as branch_name', 'mk.full_name as updated_by_name', 'vb.full_name as verified_by_name',
      );
    return {
      id: row.id, sanction_no: row.sanction_no, lifecycle: row.lifecycle, activation_date: row.activation_date,
      close_date: row.close_date, close_reason: row.close_reason, status: row.status, pending_action: row.pending_action,
      reject_reason: row.reject_reason, version: row.version, updated_by: row.updated_by, submitted_by: row.submitted_by,
      verified_at: row.verified_at, updated_at: row.updated_at, ...names, live, pending: row.pending,
    };
  }

  // ------------------------------------------------------------ validation

  private async validate(ctx: RequestContext, dto: SanctionDto, trx: Knex.Transaction): Promise<SanctionAggregate> {
    const fail = (m: string): never => { throw new BadRequestException(m); };
    const live = (table: string, id: number) => trx(table).where({ id }).whereNotNull('verified_at').where('is_active', true).first();

    const cq = trx('customer as c').where('c.id', dto.customer_id);
    this.scope(cq, ctx.user!);
    const customer = await cq.first('c.*');
    if (!customer) fail('Unknown customer');
    if (dto.expiry_date && dto.expiry_date < dto.sanction_date) fail('The sanction cannot expire before its date');
    if (dto.approval_date && dto.approval_date > dto.sanction_date) fail('The approval date cannot be after the sanction date');
    if (dto.checklist_template_id && !(await live('checklist_template', dto.checklist_template_id))) fail('Unknown checklist template');

    if (!dto.facilities.length) fail('Add at least one facility');
    const keys = new Set<string>();
    for (const f of dto.facilities) {
      if (keys.has(f.key)) fail(`Facility key ${f.key} is used twice`);
      keys.add(f.key);
    }
    const byKey = new Map(dto.facilities.map((f) => [f.key, f]));
    for (const f of dto.facilities) {
      const type = await live('facility_type', f.facility_type_id);
      if (!type) fail('Unknown facility type');
      if (type.banking_mode !== 'both' && type.banking_mode !== customer.banking_mode) {
        fail(`${type.name} is for ${type.banking_mode} banking, but the customer is ${customer.banking_mode}`);
      }
      if (f.expiry_date && f.expiry_date < dto.sanction_date) fail(`${type.name}: expiry is before the sanction date`);
      if (f.parent_key) {
        const parent = byKey.get(f.parent_key);
        if (!parent) fail(`${type.name}: its main facility is missing`);
        if (parent!.parent_key) fail('An inner limit cannot have inner limits of its own');
        if (f.limit_amount > parent!.limit_amount) fail(`${type.name}: an inner limit cannot be more than its main limit`);
      }
      const guaranteed = (f.guarantors ?? []).reduce((s, g) => s + Number(g.guaranteed_amount ?? 0), 0);
      if (guaranteed < 0) fail('Guaranteed amounts must be positive');
    }

    const secKeys = new Set<string>();
    for (const s of dto.securities ?? []) {
      if (secKeys.has(s.key)) fail(`Security key ${s.key} is used twice`);
      secKeys.add(s.key);
      if (!(await live('security_type', s.security_type_id))) fail('Unknown security type');
      if (!s.facility_keys.length) fail(`Security "${s.description}" must back at least one facility`);
      for (const k of s.facility_keys) if (!keys.has(k)) fail(`Security "${s.description}" refers to a facility that is not in this sanction`);
      if (s.forced_sale_value != null && s.market_value != null && s.forced_sale_value > s.market_value) fail('Forced sale value cannot be more than market value');
    }

    const covKeys = new Set<string>();
    for (const c of dto.covenants ?? []) {
      if (covKeys.has(c.key)) fail(`Covenant key ${c.key} is used twice`);
      covKeys.add(c.key);
      if (!(await live('covenant_type', c.covenant_type_id))) fail('Unknown covenant type');
      if (c.facility_key && !keys.has(c.facility_key)) fail('A covenant refers to a facility that is not in this sanction');
    }

    return {
      ...pick({ ...dto, currency: dto.currency ?? 'BDT' } as unknown as Row, HEADER_FIELDS),
      facilities: dto.facilities.map((f) => ({
        ...pick({ ...f, is_revolving: f.is_revolving ?? false } as unknown as Row, FACILITY_FIELDS),
        guarantors: (f.guarantors ?? []).map((g) => pick(g as unknown as Row, GUARANTOR_FIELDS)),
      })) as SanctionAggregate['facilities'],
      securities: (dto.securities ?? []).map((s) => ({ ...pick(s as unknown as Row, SECURITY_FIELDS), facility_keys: [...new Set(s.facility_keys)].sort() })) as SanctionAggregate['securities'],
      covenants: (dto.covenants ?? []).map((c) => pick(c as unknown as Row, COVENANT_FIELDS)) as SanctionAggregate['covenants'],
    };
  }

  /**
   * Writes an aggregate into the live rows. Children are matched by key, so a facility
   * or security keeps its id across changes; rows whose key disappeared are deleted.
   */
  private async writeAggregate(trx: Knex.Transaction, id: number, agg: SanctionAggregate) {
    await trx('sanction').where({ id }).update(pick(agg, HEADER_FIELDS));

    const existing = await trx('facility').where({ sanction_id: id });
    const idByKey = new Map<string, number>(existing.map((f) => [f.key, f.id]));
    // Mains first, so inner limits can point at their parent's id.
    const ordered = [...agg.facilities.filter((f) => !f.parent_key), ...agg.facilities.filter((f) => f.parent_key)];
    for (const f of ordered) {
      const { parent_key, guarantors, cbs_account_no: _acc, ...fields } = f;
      const data = {
        ...fields,
        parent_facility_id: parent_key ? idByKey.get(parent_key as string) : null,
        sort_order: agg.facilities.indexOf(f),
      };
      let fid = idByKey.get(f.key);
      if (fid) await trx('facility').where({ id: fid }).update(data);
      else {
        [{ id: fid }] = await trx('facility').insert({ ...data, sanction_id: id }).returning('id');
        idByKey.set(f.key, fid!);
      }
      await trx('facility_guarantor').where({ facility_id: fid }).delete();
      if (guarantors.length) await trx('facility_guarantor').insert(guarantors.map((g) => ({ ...g, facility_id: fid })));
    }
    const keep = new Set(agg.facilities.map((f) => f.key));
    const gone = existing.filter((f) => !keep.has(f.key)).map((f) => f.id);
    if (gone.length) await trx('facility').whereIn('id', gone).delete();

    const sanction = await trx('sanction').where({ id }).first('customer_id');
    const existingSec = await trx('security').where({ sanction_id: id });
    const secIdByKey = new Map<string, number>(existingSec.map((s) => [s.key, s.id]));
    for (const [i, s] of agg.securities.entries()) {
      const { facility_keys, ...fields } = s;
      const data = { ...fields, customer_id: sanction.customer_id, sort_order: i };
      let sid = secIdByKey.get(s.key);
      if (sid) await trx('security').where({ id: sid }).update(data);
      else [{ id: sid }] = await trx('security').insert({ ...data, sanction_id: id }).returning('id');
      await trx('security_facility').where({ security_id: sid }).delete();
      await trx('security_facility').insert(facility_keys.map((k) => ({ security_id: sid, facility_id: idByKey.get(k) })));
    }
    const keepSec = new Set(agg.securities.map((s) => s.key));
    const goneSec = existingSec.filter((s) => !keepSec.has(s.key)).map((s) => s.id);
    if (goneSec.length) await trx('security').whereIn('id', goneSec).delete();

    const existingCov = await trx('covenant').where({ sanction_id: id });
    const covIdByKey = new Map<string, number>(existingCov.map((c) => [c.key, c.id]));
    for (const [i, c] of agg.covenants.entries()) {
      const { facility_key, ...fields } = c;
      const data = { ...fields, facility_id: facility_key ? idByKey.get(facility_key as string) : null, sort_order: i };
      const cid = covIdByKey.get(c.key);
      if (cid) await trx('covenant').where({ id: cid }).update(data);
      else await trx('covenant').insert({ ...data, sanction_id: id });
    }
    const keepCov = new Set(agg.covenants.map((c) => c.key));
    const goneCov = existingCov.filter((c) => !keepCov.has(c.key)).map((c) => c.id);
    if (goneCov.length) await trx('covenant').whereIn('id', goneCov).delete();
  }

  private checkVersion(row: { version: number }, version?: number) {
    if (version !== undefined && version !== row.version) throw new ConflictException('Someone else changed this sanction. Reload it and try again.');
  }

  // ------------------------------------------------------------ write

  async create(ctx: RequestContext, dto: SanctionDto) {
    const id = await this.knex.transaction(async (trx) => {
      const agg = await this.validate(ctx, dto, trx);
      const prefix = await this.settings.get('sanction.number_prefix', 'SAN');
      const { rows } = await trx.raw("SELECT nextval('sanction_no_seq') AS n");
      const sanction_no = `${prefix}${String(rows[0].n).padStart(7, '0')}`;
      const [row] = await trx('sanction')
        .insert({ ...pick(agg, HEADER_FIELDS), sanction_no, status: 'draft', pending_action: 'create', created_by: ctx.user!.id, updated_by: ctx.user!.id })
        .returning('*');
      await this.writeAggregate(trx, row.id, agg);
      await this.audit.log(ctx, 'create', 'sanction', row.id, null, { sanction_no, ...agg }, trx);
      return row.id as number;
    });
    return this.get(ctx, id);
  }

  async update(ctx: RequestContext, id: number, dto: SanctionDto) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      await trx('sanction').where({ id }).forUpdate().first();
      this.checkVersion(row, dto.version);
      if (row.lifecycle !== 'sanctioned') throw new BadRequestException('An activated or closed sanction cannot be changed. Enter a renewal or enhancement as a new sanction.');
      if (row.status === 'submitted') throw new ConflictException('This sanction is waiting for verification. Withdraw it first, or ask the checker to reject it.');
      if (row.pending && row.pending_action !== 'update' && row.verified_at) throw new ConflictException('Another request is open on this sanction');
      if (row.verified_at && row.pending && row.updated_by !== ctx.user!.id) throw new ConflictException('Another user has an unfinished change to this sanction');
      if (dto.customer_id !== row.customer_id) throw new BadRequestException('A sanction cannot move to another customer');
      const agg = await this.validate(ctx, dto, trx);
      const before = row.verified_at ? row.pending ?? (await this.loadAggregate(trx, row)) : await this.loadAggregate(trx, row);
      if (!row.verified_at) {
        await this.writeAggregate(trx, id, agg);
        await trx('sanction').where({ id }).update({ status: 'draft', updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1 });
      } else {
        await trx('sanction').where({ id }).update({
          pending: JSON.stringify(agg), pending_action: 'update', status: 'draft', updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1,
        });
      }
      await this.audit.log(ctx, 'update', 'sanction', id, before, agg, trx);
    });
    return this.get(ctx, id);
  }

  /** Maker asks to activate a verified sanction: the customer's real CBS ID must be in place, and each facility gets its CBS account. */
  async requestActivation(ctx: RequestContext, id: number, dto: ActivateDto) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, dto.version);
      if (!row.verified_at || row.lifecycle !== 'sanctioned') throw new BadRequestException('Only a verified sanction that is not active yet can be activated');
      if (row.status !== 'verified') throw new ConflictException('Finish or discard the open change first');
      const customer = await trx('customer').where({ id: row.customer_id }).first();
      if (!customer.verified_at) throw new BadRequestException('Verify the customer first');
      if (!customer.cbs_id) throw new BadRequestException('The customer still has a temporary ID. Add the real CBS customer ID to the customer and have it verified first.');
      if (dto.activation_date < row.sanction_date) throw new BadRequestException('Activation cannot be before the sanction date');
      const facilities = await trx('facility').where({ sanction_id: id });
      const accounts: Record<string, string> = {};
      for (const f of facilities) {
        const acc = (dto.accounts[f.key] ?? '').trim();
        if (!acc && !f.parent_facility_id) throw new BadRequestException('Give the CBS account number of every main facility');
        if (acc && !/^[A-Za-z0-9-]{1,50}$/.test(acc)) throw new BadRequestException(`Account number ${acc} is not valid`);
        if (acc) accounts[f.key] = acc;
      }
      const pending = { activation_date: dto.activation_date, accounts, customer_cbs_id: customer.cbs_id };
      await trx('sanction').where({ id }).update({
        status: 'draft', pending_action: 'activate', pending: JSON.stringify(pending), updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1,
      });
      await this.audit.log(ctx, 'request_activation', 'sanction', id, null, pending, trx);
    });
    return this.get(ctx, id);
  }

  async requestClose(ctx: RequestContext, id: number, dto: CloseDto) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, dto.version);
      if (!row.verified_at || row.lifecycle === 'closed') throw new BadRequestException('Only a verified, open sanction can be closed');
      if (row.status !== 'verified') throw new ConflictException('Finish or discard the open change first');
      if (!dto.reason.trim()) throw new BadRequestException('Give a reason for closing');
      if (dto.close_date < row.sanction_date) throw new BadRequestException('Closing cannot be before the sanction date');
      const pending = { close_date: dto.close_date, reason: dto.reason.trim() };
      await trx('sanction').where({ id }).update({
        status: 'draft', pending_action: 'close', pending: JSON.stringify(pending), updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1,
      });
      await this.audit.log(ctx, 'request_close', 'sanction', id, null, pending, trx);
    });
    return this.get(ctx, id);
  }

  async submit(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (row.status !== 'draft' && row.status !== 'rejected') throw new BadRequestException('Nothing to submit');
      if (row.verified_at && !row.pending) throw new BadRequestException('Nothing to submit');
      await trx('sanction').where({ id }).update({ status: 'submitted', submitted_by: ctx.user!.id, submitted_at: trx.fn.now(), version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'submit', 'sanction', id, { status: row.status }, { status: 'submitted', action: row.pending_action }, trx);
    });
    return this.get(ctx, id);
  }

  async withdraw(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (row.status !== 'submitted') throw new BadRequestException('This sanction is not waiting for verification');
      if (row.submitted_by !== ctx.user!.id) throw new ForbiddenException('Only the user who submitted it can withdraw it');
      await trx('sanction').where({ id }).update({ status: 'draft', version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'withdraw', 'sanction', id, { status: 'submitted' }, { status: 'draft' }, trx);
    });
    return this.get(ctx, id);
  }

  private assertChecker(ctx: RequestContext, row: Row) {
    if (row.status !== 'submitted') throw new BadRequestException('This sanction is not waiting for verification');
    if (row.updated_by === ctx.user!.id || row.submitted_by === ctx.user!.id) throw new ForbiddenException('The maker of a change cannot verify or reject it');
  }

  async verify(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      await trx('sanction').where({ id }).forUpdate().first();
      this.checkVersion(row, version);
      this.assertChecker(ctx, row);
      const customer = await trx('customer').where({ id: row.customer_id }).first();
      if (!customer.verified_at) throw new BadRequestException('Verify the customer before its sanction');
      const before = await this.loadAggregate(trx, row);
      const patch: Row = {};
      let action = 'verify';
      if (row.pending_action === 'update' && row.pending) {
        await this.writeAggregate(trx, id, row.pending as SanctionAggregate);
      } else if (row.pending_action === 'activate') {
        const p = row.pending as { activation_date: string; accounts: Record<string, string>; customer_cbs_id: string };
        if (customer.cbs_id !== p.customer_cbs_id) throw new ConflictException('The customer\'s CBS ID changed since activation was requested. Ask the maker to request it again.');
        for (const [key, acc] of Object.entries(p.accounts)) await trx('facility').where({ sanction_id: id, key }).update({ cbs_account_no: acc });
        Object.assign(patch, { lifecycle: 'active', activation_date: p.activation_date });
        action = 'verify_activation';
      } else if (row.pending_action === 'close') {
        const p = row.pending as { close_date: string; reason: string };
        Object.assign(patch, { lifecycle: 'closed', close_date: p.close_date, close_reason: p.reason });
        action = 'verify_close';
      }
      await trx('sanction').where({ id }).update({
        ...patch, status: 'verified', pending: null, pending_action: null, reject_reason: null,
        verified_by: ctx.user!.id, verified_at: trx.fn.now(), version: row.version + 1, updated_at: trx.fn.now(),
      });
      const afterRow = await trx('sanction').where({ id }).first();
      await this.audit.log(ctx, action, 'sanction', id, { lifecycle: row.lifecycle, ...before }, { lifecycle: afterRow.lifecycle, ...(await this.loadAggregate(trx, afterRow)) }, trx);
    });
    return this.get(ctx, id);
  }

  async reject(ctx: RequestContext, id: number, reason: string, version?: number) {
    if (!reason?.trim()) throw new BadRequestException('Give a reason for rejecting');
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      this.assertChecker(ctx, row);
      await trx('sanction').where({ id }).update({ status: 'rejected', reject_reason: reason.trim(), version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'reject', 'sanction', id, { status: row.status, action: row.pending_action }, { status: 'rejected', reason: reason.trim() }, trx);
    });
    return this.get(ctx, id);
  }

  /** Drops an open request (change, activation or closing) on a verified sanction. */
  async discard(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (!row.verified_at || !row.pending || row.status === 'submitted') throw new BadRequestException('There is no open request to discard');
      if (row.updated_by !== ctx.user!.id && !ctx.user!.permissions.has('sanctions.checker')) throw new ForbiddenException('Only the maker of the request can discard it');
      await trx('sanction').where({ id }).update({ status: 'verified', pending: null, pending_action: null, reject_reason: null, version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'discard_request', 'sanction', id, { action: row.pending_action, pending: row.pending }, null, trx);
    });
    return this.get(ctx, id);
  }

  async remove(ctx: RequestContext, id: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      if (row.verified_at) throw new BadRequestException('A verified sanction cannot be deleted; close it instead');
      if (row.status === 'submitted') throw new BadRequestException('Withdraw it from the checker first');
      const before = await this.loadAggregate(trx, row);
      await trx('sanction').where({ id }).delete();
      await this.audit.log(ctx, 'delete', 'sanction', id, { sanction_no: row.sanction_no, ...before }, null, trx);
    });
    return { deleted: true };
  }
}
