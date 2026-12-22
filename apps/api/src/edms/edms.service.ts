import { createHash, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import type { RequestContext } from '../common/auth-user';
import { AuditService } from '../common/audit.service';
import { config } from '../config';
import { KNEX } from '../db/knex';
import { SettingsService } from '../settings/settings.service';
import { extractText } from './text-extract';

type Row = Record<string, any>;
export type UploadedFile = { originalname: string; mimetype: string; size: number; buffer: Buffer };

export const CONFIDENTIALITY = ['public', 'internal', 'confidential', 'restricted'] as const;
export const DOC_STATUSES = ['draft', 'under_review', 'pending_approval', 'approved', 'rejected', 'archived'] as const;

export interface DocumentMeta {
  title?: string;
  subject?: string | null;
  description?: string | null;
  category_id?: number;
  tags?: string[];
  department_id?: number | null;
  branch_id?: number | null;
  responsible_user_id?: number | null;
  owner_id?: number;
  document_date?: string | null;
  reference_no?: string | null;
  status?: string;
  confidentiality?: string;
  retention_until?: string | null;
  expiry_date?: string | null;
}

export interface DocumentFilter {
  q?: string; category_id?: number; department_id?: number; branch_id?: number; status?: string; confidentiality?: string;
  owner_id?: number; tag?: string; from?: string; to?: string; archived?: 'only' | 'include'; mine?: boolean;
  page?: number; pageSize?: number; sort?: string;
}

/**
 * The document repository: numbering, metadata, versions with extracted text, full-text search,
 * and document-level access for confidential and restricted documents.
 */
@Injectable()
export class EdmsService {
  private readonly logger = new Logger(EdmsService.name);
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ------------------------------------------------------------ access

  private async principals(ctx: RequestContext) {
    const u = ctx.user!;
    const groups = (await this.knex('user_group_member').where({ user_id: u.id }).pluck('group_id')) as number[];
    const dept = (await this.knex('app_user').where({ id: u.id }).first('department_id'))?.department_id as number | null;
    return { userId: u.id, groups, dept, all: u.permissions.has('edms.confidential') };
  }

  /** Restricts a query on `d` (edms_document) to what the user may see. */
  private async visible(ctx: RequestContext, q: Knex.QueryBuilder) {
    const p = await this.principals(ctx);
    if (p.all) return q;
    return q.where((w) => {
      w.whereIn('d.confidentiality', ['public', 'internal'])
        .orWhere('d.owner_id', p.userId).orWhere('d.created_by', p.userId).orWhere('d.responsible_user_id', p.userId)
        .orWhereExists((e) => e.select(this.knex.raw('1')).from('edms_access as a').whereRaw('a.document_id = d.id').andWhere((g) => {
          g.where({ 'a.principal_type': 'user', 'a.principal_id': p.userId });
          if (p.groups.length) g.orWhere((x) => x.where('a.principal_type', 'group').whereIn('a.principal_id', p.groups));
          if (p.dept) g.orWhere({ 'a.principal_type': 'department', 'a.principal_id': p.dept });
        }));
    });
  }

  private async findVisible(ctx: RequestContext, id: number): Promise<Row> {
    const q = this.knex('edms_document as d').where('d.id', id).first('d.*');
    await this.visible(ctx, q);
    const row = await q;
    if (!row) throw new NotFoundException('Document not found, or you do not have access to it');
    return row;
  }

  /** Throws unless the user may see the document. */
  async assertVisible(ctx: RequestContext, id: number) {
    await this.findVisible(ctx, id);
  }

  /** Download right: edms.download, and for restricted documents an explicit grant that allows downloading (or ownership). */
  private async canDownload(ctx: RequestContext, d: Row): Promise<boolean> {
    if (!ctx.user!.permissions.has('edms.download')) return false;
    if (d.confidentiality !== 'restricted') return true;
    const p = await this.principals(ctx);
    if (p.all || [d.owner_id, d.created_by, d.responsible_user_id].includes(p.userId)) return true;
    const grant = await this.knex('edms_access').where({ document_id: d.id, can_download: true }).andWhere((g) => {
      g.where({ principal_type: 'user', principal_id: p.userId });
      if (p.groups.length) g.orWhere((x) => x.where('principal_type', 'group').whereIn('principal_id', p.groups));
      if (p.dept) g.orWhere({ principal_type: 'department', principal_id: p.dept });
    }).first();
    return !!grant;
  }

  private async activity(ctx: RequestContext, documentId: number, action: string, detail?: string, trx: Knex | Knex.Transaction = this.knex) {
    await trx('edms_activity').insert({ document_id: documentId, user_id: ctx.user?.id ?? null, action, detail: detail?.slice(0, 1000) ?? null, ip: ctx.ip ?? null });
  }

  // ------------------------------------------------------------ list and read

  async list(ctx: RequestContext, f: DocumentFilter) {
    const page = Math.max(1, f.page ?? 1);
    const size = Math.min(200, Math.max(1, f.pageSize ?? 25));
    const q = this.knex('edms_document as d');
    await this.visible(ctx, q);
    if (f.archived === 'only') q.whereNotNull('d.archived_at');
    else if (f.archived !== 'include') q.whereNull('d.archived_at');
    if (f.category_id) {
      q.whereRaw(`d.category_id IN (WITH RECURSIVE c AS (SELECT id FROM document_category WHERE id = ? UNION SELECT k.id FROM document_category k JOIN c ON k.parent_id = c.id) SELECT id FROM c)`, [f.category_id]);
    }
    if (f.department_id) q.where('d.department_id', f.department_id);
    if (f.branch_id) q.where('d.branch_id', f.branch_id);
    if (f.status) q.where('d.status', f.status);
    if (f.confidentiality) q.where('d.confidentiality', f.confidentiality);
    if (f.owner_id) q.where('d.owner_id', f.owner_id);
    if (f.mine) q.where((w) => w.where('d.owner_id', ctx.user!.id).orWhere('d.responsible_user_id', ctx.user!.id).orWhere('d.created_by', ctx.user!.id));
    if (f.tag) q.whereRaw("d.tags @> ?::jsonb", [JSON.stringify([f.tag.toLowerCase()])]);
    if (f.from) q.where('d.created_at', '>=', f.from);
    if (f.to) q.where('d.created_at', '<', this.knex.raw(`?::date + 1`, [f.to]));
    const text = f.q?.trim();
    if (text) {
      q.where((w) => w.whereRaw(`d.search @@ websearch_to_tsquery('simple', ?)`, [text]).orWhereILike('d.doc_no', `%${text}%`).orWhereILike('d.reference_no', `%${text}%`));
    }
    const [{ count }] = await q.clone().count<{ count: string }[]>('* as count');
    const rank = text ? this.knex.raw(`ts_rank(d.search, websearch_to_tsquery('simple', ?)) AS rank`, [text]) : this.knex.raw('0 AS rank');
    const snippet = text
      ? this.knex.raw(`ts_headline('simple', coalesce((SELECT v.text_content FROM edms_version v WHERE v.document_id = d.id ORDER BY v.version_no DESC LIMIT 1), d.subject, ''), websearch_to_tsquery('simple', ?), 'MaxFragments=1,MaxWords=25,MinWords=10,StartSel=«,StopSel=»') AS snippet`, [text])
      : this.knex.raw('NULL AS snippet');
    const sorts: Record<string, string[]> = { newest: ['d.created_at', 'desc'], oldest: ['d.created_at', 'asc'], title: ['d.title', 'asc'], updated: ['d.updated_at', 'desc'] };
    const [col, dir] = sorts[f.sort ?? ''] ?? (text ? ['rank', 'desc'] : sorts.newest);
    const rows = await q
      .leftJoin('document_category as c', 'c.id', 'd.category_id')
      .leftJoin('department as dp', 'dp.id', 'd.department_id')
      .leftJoin('branch as b', 'b.id', 'd.branch_id')
      .leftJoin('app_user as o', 'o.id', 'd.owner_id')
      .select('d.id', 'd.doc_no', 'd.title', 'd.subject', 'd.status', 'd.confidentiality', 'd.tags', 'd.document_date', 'd.created_at', 'd.updated_at', 'd.archived_at',
        'd.reference_no', 'd.current_version', 'c.name as category', 'dp.name as department', 'b.name as branch', 'o.full_name as owner', rank, snippet,
        this.knex.raw(`(SELECT json_build_object('file_name', v.file_name, 'mime_type', v.mime_type, 'size_bytes', v.size_bytes) FROM edms_version v WHERE v.document_id = d.id ORDER BY v.version_no DESC LIMIT 1) AS file`))
      .orderBy(col, dir as 'asc' | 'desc').orderBy('d.id', 'desc')
      .limit(size).offset((page - 1) * size);
    return { total: Number(count), page, pageSize: size, rows };
  }

  async get(ctx: RequestContext, id: number) {
    const d = await this.findVisible(ctx, id);
    const [cat, dept, branch, owner, resp, creator] = [
      await this.knex('document_category').where({ id: d.category_id }).first('id', 'code', 'name'),
      d.department_id ? await this.knex('department').where({ id: d.department_id }).first('id', 'name') : null,
      d.branch_id ? await this.knex('branch').where({ id: d.branch_id }).first('id', 'name') : null,
      await this.knex('app_user').where({ id: d.owner_id }).first('id', 'full_name'),
      d.responsible_user_id ? await this.knex('app_user').where({ id: d.responsible_user_id }).first('id', 'full_name') : null,
      d.created_by ? await this.knex('app_user').where({ id: d.created_by }).first('id', 'full_name') : null,
    ];
    const versions = await this.knex('edms_version as v').leftJoin('app_user as u', 'u.id', 'v.uploaded_by').where('v.document_id', id).orderBy('v.version_no', 'desc')
      .select('v.id', 'v.version_no', 'v.file_name', 'v.mime_type', 'v.size_bytes', 'v.sha256', 'v.text_status', 'v.note', 'v.uploaded_at', 'u.full_name as uploaded_by',
        this.knex.raw('length(coalesce(v.text_content, \'\')) AS text_length'));
    const access = await this.knex('edms_access as a')
      .leftJoin('app_user as u', function () { this.on('u.id', '=', 'a.principal_id').andOnVal('a.principal_type', '=', 'user'); })
      .leftJoin('user_group as g', function () { this.on('g.id', '=', 'a.principal_id').andOnVal('a.principal_type', '=', 'group'); })
      .leftJoin('department as dp', function () { this.on('dp.id', '=', 'a.principal_id').andOnVal('a.principal_type', '=', 'department'); })
      .where('a.document_id', id)
      .select('a.id', 'a.principal_type', 'a.principal_id', 'a.can_download', this.knex.raw('coalesce(u.full_name, g.name, dp.name) AS principal_name'));
    const activity = await this.knex('edms_activity as a').leftJoin('app_user as u', 'u.id', 'a.user_id').where('a.document_id', id).orderBy('a.id', 'desc').limit(100)
      .select('a.id', 'a.action', 'a.detail', 'a.at', 'u.full_name as user');
    await this.activity(ctx, id, 'view');
    const { search: _s, ...rest } = d;
    void _s;
    return {
      ...rest, category: cat, department: dept, branch, owner, responsible: resp, created_by_user: creator, versions, access, activity,
      can: {
        download: await this.canDownload(ctx, d),
        edit: ctx.user!.permissions.has('edms.edit') || d.owner_id === ctx.user!.id,
        upload: ctx.user!.permissions.has('edms.upload'),
        archive: ctx.user!.permissions.has('edms.archive'),
        approve: ctx.user!.permissions.has('edms.approve') && !!(await this.settings.get('edms.manual_approval', false)),
        delete: ctx.user!.permissions.has('edms.delete'),
        manage_access: ctx.user!.permissions.has('edms.manage_access') || d.owner_id === ctx.user!.id,
      },
    };
  }

  // ------------------------------------------------------------ create and change

  private async checkFile(file: UploadedFile) {
    const maxMb = Number(await this.settings.get('edms.max_file_mb', 50));
    const allowed = (await this.settings.get<string[]>('edms.allowed_types', ['pdf'])).map((t) => t.toLowerCase());
    const ext = path.extname(file.originalname).slice(1).toLowerCase();
    if (!allowed.includes(ext)) throw new BadRequestException(`${file.originalname}: files of type .${ext || '?'} are not allowed. Allowed: ${allowed.join(', ')}`);
    if (file.size > maxMb * 1024 * 1024) throw new BadRequestException(`${file.originalname} is larger than ${maxMb} MB`);
    if (file.size === 0) throw new BadRequestException(`${file.originalname} is empty`);
    return ext;
  }

  private async validateMeta(m: DocumentMeta, partial: boolean) {
    const fail = (msg: string): never => { throw new BadRequestException(msg); };
    const live = (table: string, id: number) => this.knex(table).where({ id }).whereNotNull('verified_at').where('is_active', true).first();
    if (!partial && !m.category_id) fail('Choose a category');
    if (m.category_id && !(await live('document_category', m.category_id))) fail('Unknown category');
    if (m.department_id && !(await live('department', m.department_id))) fail('Unknown department');
    if (m.branch_id && !(await live('branch', m.branch_id))) fail('Unknown branch');
    for (const u of [m.responsible_user_id, m.owner_id]) if (u && !(await this.knex('app_user').where({ id: u, is_active: true }).first())) fail('The owner and responsible officer must be active users');
    if (m.confidentiality && !(CONFIDENTIALITY as readonly string[]).includes(m.confidentiality)) fail('Unknown confidentiality');
    if (m.status && !(DOC_STATUSES as readonly string[]).includes(m.status)) fail('Unknown status');
    if (m.title !== undefined && !m.title?.trim()) fail('Give the document a title');
    for (const d of [m.document_date, m.retention_until, m.expiry_date]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) fail('Dates must be YYYY-MM-DD');
  }

  private tags(t?: string[]) {
    return [...new Set((t ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean).map((x) => x.slice(0, 50)))].slice(0, 30);
  }

  private async inApproval(id: number) {
    return !!(await this.knex('workflow_instance').where({ entity_type: 'edms_document', entity_id: id, status: 'in_progress' }).first());
  }

  /** Approved and rejected are decisions: only holders of edms.approve may set them. */
  private checkStatus(ctx: RequestContext, status?: string) {
    if (status && ['approved', 'rejected'].includes(status) && !ctx.user!.permissions.has('edms.approve')) {
      throw new ForbiddenException('Only an approver can mark a document approved or rejected');
    }
  }

  /** Refreshes the full-text index of a document from its details and its newest version's text. */
  private async reindex(trx: Knex | Knex.Transaction, id: number) {
    await trx.raw(`
      UPDATE edms_document d SET search =
        setweight(to_tsvector('simple', coalesce(d.doc_no, '') || ' ' || coalesce(d.title, '') || ' ' || coalesce(d.reference_no, '')), 'A') ||
        setweight(to_tsvector('simple', coalesce(d.subject, '') || ' ' || coalesce((SELECT string_agg(value, ' ') FROM jsonb_array_elements_text(d.tags)), '')), 'B') ||
        setweight(to_tsvector('simple', coalesce(d.description, '')), 'C') ||
        setweight(to_tsvector('simple', left(coalesce((SELECT v.text_content FROM edms_version v WHERE v.document_id = d.id ORDER BY v.version_no DESC LIMIT 1), ''), 1000000)), 'D')
      WHERE d.id = ?`, [id]);
  }

  private async store(documentId: number, ext: string, buffer: Buffer) {
    const rel = path.join('edms', String(documentId), `${randomUUID()}.${ext}`);
    const abs = path.join(config.uploadDir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, buffer, { flag: 'wx' });
    return rel;
  }

  private async textOf(name: string, buffer: Buffer): Promise<{ text: string | null; status: string }> {
    try {
      const text = await extractText(name, buffer);
      if (text) return { text, status: 'done' };
      return { text: null, status: /\.(pdf|png|jpe?g|tiff?)$/i.test(name) ? 'ocr_pending' : 'none' };
    } catch (e) {
      this.logger.warn(`Text extraction failed for ${name}: ${(e as Error).message}`);
      return { text: null, status: 'failed' };
    }
  }

  /** Files already in the repository with the same content, by SHA-256. */
  async duplicates(ctx: RequestContext, hashes: string[]) {
    if (!hashes.length) return [];
    const q = this.knex('edms_version as v').join('edms_document as d', 'd.id', 'v.document_id').whereIn('v.sha256', hashes);
    await this.visible(ctx, q);
    return q.select('v.sha256', 'd.id', 'd.doc_no', 'd.title', 'v.version_no');
  }

  /**
   * One document per file, all with the same details. A file whose content is already in the repository is refused
   * unless allowDuplicates is set, so the user decides.
   */
  async upload(ctx: RequestContext, files: UploadedFile[], meta: DocumentMeta, allowDuplicates: boolean) {
    if (!files.length) throw new BadRequestException('Choose at least one file');
    if (files.length > 1 && meta.title) meta = { ...meta, title: undefined };
    await this.validateMeta({ ...meta, title: undefined }, false);
    if (meta.status && ['approved', 'rejected'].includes(meta.status)) throw new BadRequestException('A new document starts unapproved; approve it after upload');
    const exts: string[] = [];
    for (const f of files) exts.push(await this.checkFile(f));
    const hashes = files.map((f) => createHash('sha256').update(f.buffer).digest('hex'));
    if (!allowDuplicates) {
      const dup = await this.knex('edms_version as v').join('edms_document as d', 'd.id', 'v.document_id').whereIn('v.sha256', hashes).select('v.sha256', 'd.doc_no', 'd.title');
      if (dup.length) {
        throw new ConflictException({
          message: `Already in the repository: ${dup.map((x) => `${files[hashes.indexOf(x.sha256)].originalname} = ${x.doc_no}`).join('; ')}. Upload anyway to keep a second copy.`,
          duplicates: dup.map((x) => ({ file: files[hashes.indexOf(x.sha256)].originalname, doc_no: x.doc_no, title: x.title })),
        });
      }
    }
    const category = await this.knex('document_category').where({ id: meta.category_id }).first();
    const prefix = String(await this.settings.get('edms.doc_prefix', 'EDMS'));
    const year = new Date().getFullYear();
    const created: Row[] = [];
    for (const [i, file] of files.entries()) {
      const { text, status } = await this.textOf(file.originalname, file.buffer);
      const name = path.basename(file.originalname).replace(/[\r\n"]/g, '_').slice(0, 255);
      const doc = await this.knex.transaction(async (trx) => {
        const seq = (await trx.raw(`SELECT nextval('edms_doc_no_seq') AS n`)).rows[0].n;
        const docNo = `${prefix}-${year}-${String(seq).padStart(6, '0')}`;
        const [d] = await trx('edms_document').insert({
          doc_no: docNo, title: (meta.title?.trim() || name.replace(/\.[^.]+$/, '')).slice(0, 500), subject: meta.subject ?? null, description: meta.description ?? null,
          category_id: meta.category_id, tags: JSON.stringify(this.tags(meta.tags)), department_id: meta.department_id ?? null, branch_id: meta.branch_id ?? ctx.user!.homeBranchId,
          owner_id: meta.owner_id ?? ctx.user!.id, responsible_user_id: meta.responsible_user_id ?? null, document_date: meta.document_date ?? null, reference_no: meta.reference_no ?? null,
          status: meta.status ?? 'draft', confidentiality: meta.confidentiality ?? category.default_confidentiality,
          retention_until: meta.retention_until ?? (category.retention_years ? this.knex.raw(`(current_date + (? || ' years')::interval)::date`, [category.retention_years]) : null),
          expiry_date: meta.expiry_date ?? null, created_by: ctx.user!.id, updated_by: ctx.user!.id,
        }).returning('*');
        const rel = await this.store(d.id, exts[i], file.buffer);
        await trx('edms_version').insert({
          document_id: d.id, version_no: 1, file_name: name, mime_type: (file.mimetype || 'application/octet-stream').slice(0, 100), size_bytes: file.size,
          sha256: hashes[i], storage_path: rel, text_content: text, text_status: status, uploaded_by: ctx.user!.id,
        });
        await this.reindex(trx, d.id);
        await this.activity(ctx, d.id, 'upload', name, trx);
        await this.audit.log(ctx, 'upload', 'edms_document', d.id, null, { doc_no: docNo, file_name: name, sha256: hashes[i], size_bytes: file.size }, trx);
        return d;
      });
      created.push({ id: doc.id, doc_no: doc.doc_no, title: doc.title });
    }
    return { created };
  }

  async newVersion(ctx: RequestContext, id: number, file: UploadedFile | undefined, note?: string) {
    if (!file) throw new BadRequestException('Choose a file');
    if (!ctx.user!.permissions.has('edms.upload')) throw new ForbiddenException('You cannot upload documents');
    const d = await this.findVisible(ctx, id);
    if (d.archived_at) throw new BadRequestException('Restore the document from the archive first');
    if (await this.inApproval(id)) throw new ConflictException('The document is in an approval. Withdraw it or have it returned before changing the file.');
    const letter = await this.knex('correspondence_document as cd').join('correspondence as c', 'c.id', 'cd.correspondence_id')
      .where('cd.document_id', id)
      .where((w) => w.where((o) => o.where('c.direction', 'out').whereNotIn('c.status', ['draft', 'rejected'])).orWhere((i) => i.where('c.direction', 'in').where('c.status', 'closed')))
      .first('c.ref_no', 'c.status');
    if (letter) throw new ConflictException(`This file belongs to letter ${letter.ref_no}, which is ${letter.status.replace('_', ' ')}. Its files can no longer change.`);
    const ext = await this.checkFile(file);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const last = await this.knex('edms_version').where({ document_id: id }).orderBy('version_no', 'desc').first();
    if (last?.sha256 === sha256) throw new ConflictException('This file is the same as the current version');
    const { text, status } = await this.textOf(file.originalname, file.buffer);
    const name = path.basename(file.originalname).replace(/[\r\n"]/g, '_').slice(0, 255);
    await this.knex.transaction(async (trx) => {
      const no = (last?.version_no ?? 0) + 1;
      const rel = await this.store(id, ext, file.buffer);
      await trx('edms_version').insert({
        document_id: id, version_no: no, file_name: name, mime_type: (file.mimetype || 'application/octet-stream').slice(0, 100), size_bytes: file.size,
        sha256, storage_path: rel, text_content: text, text_status: status, note: note?.slice(0, 1000) ?? null, uploaded_by: ctx.user!.id,
      });
      // A changed file needs a fresh decision.
      const docStatus = ['approved', 'rejected'].includes(d.status) ? 'under_review' : d.status;
      await trx('edms_document').where({ id }).update({ current_version: no, status: docStatus, updated_by: ctx.user!.id, updated_at: trx.fn.now() });
      await this.reindex(trx, id);
      await this.activity(ctx, id, 'version', `v${no}: ${name}${note ? ` (${note})` : ''}`, trx);
      await this.audit.log(ctx, 'new_version', 'edms_document', id, { version: last?.version_no }, { version: no, file_name: name, sha256 }, trx);
    });
    return this.get(ctx, id);
  }

  async update(ctx: RequestContext, id: number, meta: DocumentMeta) {
    const d = await this.findVisible(ctx, id);
    if (!ctx.user!.permissions.has('edms.edit') && d.owner_id !== ctx.user!.id) throw new ForbiddenException('You cannot change this document');
    await this.validateMeta(meta, true);
    const patch: Row = {};
    for (const k of ['title', 'subject', 'description', 'category_id', 'department_id', 'branch_id', 'responsible_user_id', 'owner_id', 'document_date', 'reference_no', 'status', 'confidentiality', 'retention_until', 'expiry_date'] as const) {
      if (meta[k] !== undefined) patch[k] = meta[k];
    }
    if (meta.tags !== undefined) patch.tags = JSON.stringify(this.tags(meta.tags));
    if (patch.status === 'archived') throw new BadRequestException('Use Archive to archive a document');
    if (patch.status !== undefined && patch.status !== d.status) {
      if (await this.inApproval(id)) throw new ConflictException('The document is in an approval: its status follows the approval');
      this.checkStatus(ctx, patch.status);
      if (['approved', 'rejected'].includes(patch.status) && !(await this.settings.get('edms.manual_approval', false))) {
        throw new ForbiddenException('Documents are approved through an approval workflow. Use "Send for approval".');
      }
      const lastUploader = (await this.knex('edms_version').where({ document_id: id }).orderBy('version_no', 'desc').first('uploaded_by'))?.uploaded_by;
      if (['approved', 'rejected'].includes(patch.status) && (d.created_by === ctx.user!.id || lastUploader === ctx.user!.id)) {
        throw new ForbiddenException('A different person must approve or reject a document or version you uploaded');
      }
    }
    if ((patch.confidentiality || patch.owner_id) && !ctx.user!.permissions.has('edms.manage_access') && d.owner_id !== ctx.user!.id) {
      throw new ForbiddenException('Only the owner or an access manager can change confidentiality or ownership');
    }
    await this.knex.transaction(async (trx) => {
      await trx('edms_document').where({ id }).update({ ...patch, updated_by: ctx.user!.id, updated_at: trx.fn.now() });
      await this.reindex(trx, id);
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, d[k]]));
      await this.activity(ctx, id, 'update', Object.keys(patch).join(', '), trx);
      await this.audit.log(ctx, 'update', 'edms_document', id, before, patch, trx);
    });
    return this.get(ctx, id);
  }

  async archive(ctx: RequestContext, id: number, restore: boolean) {
    const d = await this.findVisible(ctx, id);
    if (restore && !d.archived_at) throw new BadRequestException('The document is not archived');
    if (!restore && d.archived_at) throw new BadRequestException('The document is already archived');
    if (!restore && (await this.inApproval(id))) throw new ConflictException('The document is in an approval. Withdraw it first.');
    await this.knex.transaction(async (trx) => {
      await trx('edms_document').where({ id }).update(restore
        ? { archived_at: null, archived_by: null, status: d.status_before_archive ?? 'approved', status_before_archive: null, updated_by: ctx.user!.id, updated_at: trx.fn.now() }
        : { archived_at: trx.fn.now(), archived_by: ctx.user!.id, status: 'archived', status_before_archive: d.status, updated_by: ctx.user!.id, updated_at: trx.fn.now() });
      await this.activity(ctx, id, restore ? 'restore' : 'archive', undefined, trx);
      await this.audit.log(ctx, restore ? 'restore' : 'archive', 'edms_document', id, { status: d.status }, null, trx);
    });
    return this.get(ctx, id);
  }

  async remove(ctx: RequestContext, id: number) {
    const d = await this.findVisible(ctx, id);
    if (await this.knex('workflow_instance').where({ entity_type: 'edms_document', entity_id: id }).first()) {
      throw new ConflictException('This document has an approval record, which must be kept. Archive it instead.');
    }
    if (await this.knex('correspondence_document').where({ document_id: id }).first()) throw new ConflictException('This document is attached to a letter. Archive it instead.');
    const versions = await this.knex('edms_version').where({ document_id: id });
    await this.knex.transaction(async (trx) => {
      await this.audit.log(ctx, 'delete', 'edms_document', id, { doc_no: d.doc_no, title: d.title, versions: versions.map((v) => ({ file_name: v.file_name, sha256: v.sha256 })) }, null, trx);
      await trx('edms_document').where({ id }).delete();
    });
    for (const v of versions) await fs.rm(path.join(config.uploadDir, v.storage_path), { force: true });
  }

  async setAccess(ctx: RequestContext, id: number, grants: Array<{ principal_type: string; principal_id: number; can_download?: boolean }>) {
    const d = await this.findVisible(ctx, id);
    if (!ctx.user!.permissions.has('edms.manage_access') && d.owner_id !== ctx.user!.id) throw new ForbiddenException('Only the owner or an access manager can grant access');
    for (const g of grants) {
      const table = { user: 'app_user', group: 'user_group', department: 'department' }[g.principal_type];
      if (!table || !(await this.knex(table).where({ id: g.principal_id }).first())) throw new BadRequestException('Unknown user, group or department');
    }
    await this.knex.transaction(async (trx) => {
      const before = await trx('edms_access').where({ document_id: id }).select('principal_type', 'principal_id', 'can_download');
      await trx('edms_access').where({ document_id: id }).delete();
      if (grants.length) {
        await trx('edms_access').insert(grants.map((g) => ({ document_id: id, principal_type: g.principal_type, principal_id: g.principal_id, can_download: g.can_download ?? true, granted_by: ctx.user!.id })));
      }
      await this.activity(ctx, id, 'access', `${grants.length} grant(s)`, trx);
      await this.audit.log(ctx, 'access', 'edms_document', id, before, grants, trx);
    });
    return this.get(ctx, id);
  }

  async fileForDownload(ctx: RequestContext, versionId: number, inline: boolean) {
    const v = await this.knex('edms_version').where({ id: versionId }).first();
    if (!v) throw new NotFoundException('File not found');
    const d = await this.findVisible(ctx, v.document_id);
    if (!(await this.canDownload(ctx, d))) throw new ForbiddenException('You may see this document but not open or download its file');
    await this.activity(ctx, d.id, inline ? 'preview' : 'download', `v${v.version_no}: ${v.file_name}`);
    return { abs: path.join(config.uploadDir, v.storage_path), name: v.file_name as string, mime: v.mime_type as string };
  }

  // ------------------------------------------------------------ workspace helpers

  /** The pick lists the repository's forms need, for users who cannot open the setup lists themselves. */
  async lookups() {
    const live = (t: string) => this.knex(t).whereNotNull('verified_at').where('is_active', true);
    return {
      categories: await live('document_category').orderByRaw('sort_order NULLS LAST, name').select('id', 'code', 'name', 'parent_id', 'default_confidentiality', 'retention_years'),
      departments: await live('department').orderBy('name').select('id', 'code', 'name'),
      branches: await live('branch').orderBy('name').select('id', 'code', 'name'),
      users: await this.knex('app_user').where({ is_active: true }).orderBy('full_name').select('id', 'full_name', 'username', 'department_id'),
      groups: await this.knex('user_group').orderBy('name').select('id', 'code', 'name'),
      allowed_types: await this.settings.get<string[]>('edms.allowed_types', []),
      max_file_mb: Number(await this.settings.get('edms.max_file_mb', 50)),
    };
  }

  async recent(ctx: RequestContext) {
    const q = this.knex('edms_document as d')
      .join(this.knex('edms_activity').where({ user_id: ctx.user!.id }).groupBy('document_id').select('document_id', this.knex.raw('max(at) AS last_at')).as('r'), 'r.document_id', 'd.id');
    await this.visible(ctx, q);
    return q.leftJoin('document_category as c', 'c.id', 'd.category_id').orderBy('r.last_at', 'desc').limit(15)
      .select('d.id', 'd.doc_no', 'd.title', 'd.status', 'd.confidentiality', 'c.name as category', 'r.last_at');
  }

  savedSearches(ctx: RequestContext) {
    return this.knex('saved_search').where({ user_id: ctx.user!.id }).orderBy('name');
  }

  async saveSearch(ctx: RequestContext, name: string, query: Record<string, unknown>) {
    const [row] = await this.knex('saved_search').insert({ user_id: ctx.user!.id, name: name.slice(0, 200), query: JSON.stringify(query) }).returning('*');
    return row;
  }

  async deleteSearch(ctx: RequestContext, id: number) {
    await this.knex('saved_search').where({ id, user_id: ctx.user!.id }).delete();
  }

  /** Counts for the repository's side panel and the dashboard. */
  async stats(ctx: RequestContext) {
    const base = () => { const q = this.knex('edms_document as d'); return q; };
    const q = base();
    await this.visible(ctx, q);
    const byCategory = await q.clone().whereNull('d.archived_at').groupBy('d.category_id').select('d.category_id', this.knex.raw('count(*)::int AS n'));
    const byStatus = await q.clone().groupBy('d.status').select('d.status', this.knex.raw('count(*)::int AS n'));
    const byDepartment = await q.clone().whereNull('d.archived_at').leftJoin('department as dp', 'dp.id', 'd.department_id').groupBy('dp.name').select(this.knex.raw(`coalesce(dp.name, 'No department') AS department`), this.knex.raw('count(*)::int AS n'));
    const monthly = await q.clone().where('d.created_at', '>=', this.knex.raw(`date_trunc('month', now()) - interval '11 months'`))
      .groupByRaw(`date_trunc('month', d.created_at)`).orderByRaw(`date_trunc('month', d.created_at)`).select(this.knex.raw(`to_char(date_trunc('month', d.created_at), 'YYYY-MM') AS month`), this.knex.raw('count(*)::int AS n'));
    const [{ total, today, archived }] = await q.clone().select(
      this.knex.raw('count(*)::int AS total'),
      this.knex.raw(`count(*) FILTER (WHERE d.created_at >= current_date)::int AS today`),
      this.knex.raw('count(*) FILTER (WHERE d.archived_at IS NOT NULL)::int AS archived'),
    );
    return { total, today, archived, byCategory, byStatus, byDepartment, monthly };
  }
}
