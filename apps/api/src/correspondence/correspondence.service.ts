import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import type { RequestContext } from '../common/auth-user';
import { AuditService } from '../common/audit.service';
import { KNEX } from '../db/knex';
import { EdmsService, type UploadedFile } from '../edms/edms.service';
import { InboxService } from '../edms/inbox.service';
import { SettingsService } from '../settings/settings.service';
import { WorkflowService } from '../workflow/workflow.service';

type Row = Record<string, any>;
export type Direction = 'in' | 'out';

export const IN_STATUSES = ['received', 'assigned', 'in_progress', 'awaiting_response', 'responded', 'closed'] as const;
export const OUT_STATUSES = ['draft', 'pending_approval', 'approved', 'rejected', 'dispatched', 'cancelled'] as const;
export const MODES = ['courier', 'post', 'email', 'hand', 'fax', 'portal'] as const;
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
const OPEN_IN = ['received', 'assigned', 'in_progress', 'awaiting_response'];

export interface LetterInput {
  subject?: string; external_ref?: string | null; organization?: string | null; person?: string | null; address?: string | null;
  letter_date?: string | null; received_on?: string | null; sent_on?: string | null; mode?: string | null; priority?: string;
  department_id?: number | null; responsible_user_id?: number | null; due_date?: string | null; related_id?: number | null;
  remarks?: string | null; body?: string | null; confidentiality?: string; branch_id?: number | null;
}

const FIELDS: Array<keyof LetterInput> = [
  'subject', 'external_ref', 'organization', 'person', 'address', 'letter_date', 'received_on', 'sent_on', 'mode', 'priority', 'department_id',
  'responsible_user_id', 'due_date', 'related_id', 'remarks', 'body', 'confidentiality', 'branch_id',
];

/** Incoming and outgoing letters. Their files live in the document repository; outgoing letters are approved through the workflow engine. */
@Injectable()
export class CorrespondenceService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly edms: EdmsService,
    private readonly inbox: InboxService,
    private readonly workflow: WorkflowService,
  ) {}

  private async visible(ctx: RequestContext, q: Knex.QueryBuilder) {
    if (ctx.user!.permissions.has('edms.confidential')) return q;
    const me = ctx.user!.id;
    const dept = (await this.knex('app_user').where({ id: me }).first('department_id'))?.department_id ?? null;
    return q.where((w) => {
      w.whereIn('c.confidentiality', ['public', 'internal']).orWhere('c.created_by', me).orWhere('c.responsible_user_id', me).orWhere('c.prepared_by', me);
      if (dept) w.orWhere('c.department_id', dept);
      w.orWhereExists((e) => e.select(this.knex.raw('1')).from('workflow_instance as i').join('workflow_task as k', 'k.instance_id', 'i.id')
        .whereRaw(`i.entity_type = 'correspondence' AND i.entity_id = c.id`).where((x) => x.where('k.assignee_user_id', me).orWhere('k.acted_by', me)));
    });
  }

  async find(ctx: RequestContext, id: number, direction?: Direction) {
    const q = this.knex('correspondence as c').where('c.id', id).first('c.*');
    if (direction) q.where('c.direction', direction);
    await this.visible(ctx, q);
    const row = await q;
    if (!row) throw new NotFoundException('Letter not found, or you do not have access to it');
    return row as Row;
  }

  private validate(direction: Direction, b: LetterInput, partial: boolean) {
    const fail = (m: string): never => { throw new BadRequestException(m); };
    if (!partial && !b.subject?.trim()) fail('Give the subject');
    if (b.subject !== undefined && !b.subject?.trim()) fail('Give the subject');
    if (!partial && !b.organization?.trim()) fail(direction === 'in' ? 'Give the sender organization' : 'Give the recipient organization');
    if (b.mode && !(MODES as readonly string[]).includes(b.mode)) fail(`Mode must be one of ${MODES.join(', ')}`);
    if (b.priority && !(PRIORITIES as readonly string[]).includes(b.priority)) fail(`Priority must be one of ${PRIORITIES.join(', ')}`);
    if (b.confidentiality && !['public', 'internal', 'confidential', 'restricted'].includes(b.confidentiality)) fail('Unknown confidentiality');
    for (const k of ['letter_date', 'received_on', 'sent_on', 'due_date'] as const) if (b[k] && !/^\d{4}-\d{2}-\d{2}$/.test(b[k]!)) fail('Dates must be YYYY-MM-DD');
  }

  private pick(b: LetterInput) {
    const out: Row = {};
    for (const k of FIELDS) if (b[k] !== undefined) out[k] = typeof b[k] === 'string' ? (b[k] as string).trim() || null : b[k];
    return out;
  }

  private async log(db: Knex | Knex.Transaction, ctx: RequestContext, id: number, action: string, detail?: string) {
    await db('correspondence_log').insert({ correspondence_id: id, user_id: ctx.user?.id ?? null, action, detail: detail?.slice(0, 1000) ?? null });
  }

  async list(ctx: RequestContext, direction: Direction, f: { q?: string; status?: string; department_id?: number; priority?: string; overdue?: boolean; mine?: boolean; page?: number; pageSize?: number }) {
    const size = Math.min(100, Math.max(1, f.pageSize ?? 25));
    const page = Math.max(1, f.page ?? 1);
    const q = this.knex('correspondence as c').where('c.direction', direction);
    await this.visible(ctx, q);
    if (f.q?.trim()) {
      const like = `%${f.q.trim()}%`;
      q.where((w) => w.whereILike('c.ref_no', like).orWhereILike('c.subject', like).orWhereILike('c.organization', like).orWhereILike('c.external_ref', like).orWhereILike('c.person', like));
    }
    if (f.status === 'open') q.whereIn('c.status', OPEN_IN);
    else if (f.status) q.where('c.status', f.status);
    if (f.department_id) q.where('c.department_id', f.department_id);
    if (f.priority) q.where('c.priority', f.priority);
    if (f.overdue) q.whereIn('c.status', OPEN_IN).where('c.due_date', '<', this.knex.raw('current_date'));
    if (f.mine) q.where((w) => w.where('c.responsible_user_id', ctx.user!.id).orWhere('c.prepared_by', ctx.user!.id).orWhere('c.created_by', ctx.user!.id));
    const [{ count }] = await q.clone().count<{ count: string }[]>('* as count');
    const rows = await q.leftJoin('department as d', 'd.id', 'c.department_id').leftJoin('app_user as r', 'r.id', 'c.responsible_user_id').leftJoin('app_user as p', 'p.id', 'c.prepared_by')
      .leftJoin('correspondence as rel', 'rel.id', 'c.related_id')
      .orderBy('c.id', 'desc').limit(size).offset((page - 1) * size)
      .select('c.id', 'c.direction', 'c.ref_no', 'c.external_ref', 'c.subject', 'c.organization', 'c.person', 'c.letter_date', 'c.received_on', 'c.sent_on', 'c.mode', 'c.priority',
        'c.due_date', 'c.status', 'c.confidentiality', 'c.created_at', 'd.name as department', 'r.full_name as responsible', 'p.full_name as prepared_by_name', 'rel.ref_no as related_ref',
        this.knex.raw(`(c.direction = 'in' AND c.status IN (${OPEN_IN.map(() => '?').join(',')}) AND c.due_date < current_date) AS overdue`, OPEN_IN),
        this.knex.raw('(SELECT count(*)::int FROM correspondence_document cd WHERE cd.correspondence_id = c.id) AS attachments'));
    return { total: Number(count), page, pageSize: size, rows };
  }

  async get(ctx: RequestContext, id: number, direction?: Direction) {
    const c = await this.find(ctx, id, direction);
    const name = async (uid: number | null) => (uid ? (await this.knex('app_user').where({ id: uid }).first('id', 'full_name')) ?? null : null);
    const docIds = await this.knex('correspondence_document').where({ correspondence_id: id }).pluck('document_id');
    const documents = [];
    for (const d of docIds) {
      try {
        const doc: Row = await this.edms.get(ctx, d);
        documents.push({ id: doc.id, doc_no: doc.doc_no, title: doc.title, status: doc.status, confidentiality: doc.confidentiality, version: doc.versions[0], can_download: doc.can.download });
      } catch {
        documents.push({ id: d, hidden: true });
      }
    }
    const related = await this.knex('correspondence').where((w) => w.where({ id: c.related_id ?? 0 }).orWhere({ related_id: id })).select('id', 'direction', 'ref_no', 'subject', 'status');
    const log = await this.knex('correspondence_log as l').leftJoin('app_user as u', 'u.id', 'l.user_id').where('l.correspondence_id', id).orderBy('l.id', 'desc').select('l.*', 'u.full_name as user');
    const p = ctx.user!.permissions;
    const isResponsible = c.responsible_user_id === ctx.user!.id;
    return {
      ...c,
      department: c.department_id ? await this.knex('department').where({ id: c.department_id }).first('id', 'name') : null,
      branch: c.branch_id ? await this.knex('branch').where({ id: c.branch_id }).first('id', 'name') : null,
      responsible: await name(c.responsible_user_id), prepared_by_user: await name(c.prepared_by), approved_by_user: await name(c.approved_by), created_by_user: await name(c.created_by),
      overdue: c.direction === 'in' && OPEN_IN.includes(c.status) && c.due_date && c.due_date < new Date().toISOString().slice(0, 10),
      documents, related, log,
      workflow: c.direction === 'out' ? await this.workflow.forEntity(ctx, 'correspondence', id) : null,
      can: {
        edit: p.has('correspondence.register') && (c.direction === 'in' ? c.status !== 'closed' : ['draft', 'rejected'].includes(c.status)),
        assign: c.direction === 'in' && p.has('correspondence.assign') && c.status !== 'closed',
        progress: c.direction === 'in' && (isResponsible || p.has('correspondence.assign')) && c.status !== 'closed',
        submit: c.direction === 'out' && p.has('workflow.submit') && ['draft', 'rejected'].includes(c.status),
        dispatch: c.direction === 'out' && p.has('correspondence.dispatch') && c.status === 'approved',
        reply: c.direction === 'in' && p.has('correspondence.register') && c.status !== 'closed',
        attach: p.has('edms.upload') && (c.direction === 'in' ? c.status !== 'closed' : ['draft', 'rejected'].includes(c.status)),
      },
    };
  }

  private async attachFiles(ctx: RequestContext, c: Row, files: UploadedFile[], allowDuplicates: boolean) {
    if (!files.length) return [];
    const category = await this.knex('document_category').where({ code: c.direction === 'in' ? 'INCOMING' : 'OUTGOING' }).first('id');
    if (!category) throw new BadRequestException('The Incoming/Outgoing Correspondence document categories are missing');
    const { created } = await this.edms.upload(ctx, files, {
      category_id: category.id, subject: c.subject, department_id: c.department_id, branch_id: c.branch_id, reference_no: c.ref_no,
      responsible_user_id: c.responsible_user_id, confidentiality: c.confidentiality, document_date: c.letter_date, tags: [c.direction === 'in' ? 'incoming' : 'outgoing'],
      title: files.length === 1 ? `${c.ref_no}: ${c.subject}`.slice(0, 500) : undefined,
    }, allowDuplicates);
    return created.map((d) => d.id as number);
  }

  async create(ctx: RequestContext, direction: Direction, b: LetterInput, files: UploadedFile[], allowDuplicates: boolean) {
    this.validate(direction, b, false);
    const data = this.pick(b);
    if (direction === 'in') { delete data.sent_on; delete data.body; }
    else { delete data.received_on; }
    if (data.related_id) {
      const rel = await this.knex('correspondence').where({ id: data.related_id }).first();
      if (!rel || rel.direction === direction) throw new BadRequestException(direction === 'out' ? 'A reply must refer to an incoming letter' : 'Unknown related letter');
    }
    const prefix = String(await this.settings.get(direction === 'in' ? 'correspondence.in_prefix' : 'correspondence.out_prefix', direction === 'in' ? 'IN' : 'OUT'));
    const year = new Date().getFullYear();
    const row = await this.knex.transaction(async (trx) => {
      const seq = (await trx.raw(`SELECT nextval('${direction === 'in' ? 'corr_in_seq' : 'corr_out_seq'}') AS n`)).rows[0].n;
      const [c] = await trx('correspondence').insert({
        ...data, direction, ref_no: `${prefix}-${year}-${String(seq).padStart(6, '0')}`,
        status: direction === 'in' ? (data.department_id || data.responsible_user_id ? 'assigned' : 'received') : 'draft',
        priority: data.priority ?? 'normal', confidentiality: data.confidentiality ?? 'internal', branch_id: data.branch_id ?? ctx.user!.homeBranchId,
        received_on: direction === 'in' ? data.received_on ?? trx.raw('current_date') : null,
        prepared_by: direction === 'out' ? ctx.user!.id : null, created_by: ctx.user!.id, updated_by: ctx.user!.id,
      }).returning('*');
      await this.log(trx, ctx, c.id, 'register', direction === 'in' ? `Received from ${c.organization}` : `Drafted to ${c.organization}`);
      await this.audit.log(ctx, 'create', 'correspondence', c.id, null, { ref_no: c.ref_no, direction, subject: c.subject }, trx);
      return c;
    });
    try {
      const docs = await this.attachFiles(ctx, row, files, allowDuplicates);
      if (docs.length) await this.knex('correspondence_document').insert(docs.map((document_id) => ({ correspondence_id: row.id, document_id })));
    } catch (e) {
      // Keep the letter; tell the user the files were not stored.
      await this.log(this.knex, ctx, row.id, 'attach_failed', (e as Error).message);
      throw e;
    }
    if (direction === 'in' && row.responsible_user_id) {
      await this.inbox.notify([row.responsible_user_id], { kind: 'task', title: `Letter assigned to you: ${row.ref_no}`, body: `${row.subject}${row.due_date ? ` (reply by ${row.due_date})` : ''}`, link: `/correspondence/in/${row.id}` });
    }
    return this.get(ctx, row.id);
  }

  async update(ctx: RequestContext, id: number, b: LetterInput) {
    const c = await this.find(ctx, id);
    if (!ctx.user!.permissions.has('correspondence.register')) throw new ForbiddenException('You cannot change letters');
    if (c.direction === 'out' && !['draft', 'rejected'].includes(c.status)) throw new ConflictException('An outgoing letter can only be changed while it is a draft');
    if (c.direction === 'in' && c.status === 'closed') throw new ConflictException('This letter is closed');
    this.validate(c.direction, b, true);
    const patch = this.pick(b);
    delete patch.related_id;
    if (c.direction === 'in') { delete patch.responsible_user_id; delete patch.department_id; delete patch.due_date; } // use Assign
    await this.knex.transaction(async (trx) => {
      await trx('correspondence').where({ id }).update({ ...patch, updated_by: ctx.user!.id, updated_at: trx.fn.now() });
      await this.log(trx, ctx, id, 'update', Object.keys(patch).join(', '));
      await this.audit.log(ctx, 'update', 'correspondence', id, Object.fromEntries(Object.keys(patch).map((k) => [k, c[k]])), patch, trx);
    });
    return this.get(ctx, id);
  }

  async attach(ctx: RequestContext, id: number, files: UploadedFile[], allowDuplicates: boolean) {
    const c = await this.find(ctx, id);
    if (!ctx.user!.permissions.has('edms.upload')) throw new ForbiddenException('You cannot upload files');
    if (c.direction === 'out' && !['draft', 'rejected'].includes(c.status)) throw new ConflictException('Files can only be added to a draft letter');
    if (!files.length) throw new BadRequestException('Choose a file');
    const docs = await this.attachFiles(ctx, c, files, allowDuplicates);
    await this.knex('correspondence_document').insert(docs.map((document_id) => ({ correspondence_id: id, document_id }))).onConflict().ignore();
    await this.log(this.knex, ctx, id, 'attach', `${docs.length} file(s)`);
    return this.get(ctx, id);
  }

  async assign(ctx: RequestContext, id: number, b: { department_id?: number | null; responsible_user_id?: number | null; due_date?: string | null; note?: string }) {
    const c = await this.find(ctx, id, 'in');
    if (c.status === 'closed') throw new ConflictException('This letter is closed');
    if (!b.department_id && !b.responsible_user_id) throw new BadRequestException('Choose a department or an officer');
    if (b.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(b.due_date)) throw new BadRequestException('Dates must be YYYY-MM-DD');
    if (b.responsible_user_id && !(await this.knex('app_user').where({ id: b.responsible_user_id, is_active: true }).first())) throw new BadRequestException('Choose an active officer');
    if (b.department_id && !(await this.knex('department').where({ id: b.department_id }).first())) throw new BadRequestException('Unknown department');
    const patch = { department_id: b.department_id ?? c.department_id, responsible_user_id: b.responsible_user_id ?? null, due_date: b.due_date ?? c.due_date, status: c.status === 'received' ? 'assigned' : c.status };
    await this.knex.transaction(async (trx) => {
      await trx('correspondence').where({ id }).update({ ...patch, updated_by: ctx.user!.id, updated_at: trx.fn.now() });
      const who = patch.responsible_user_id ? (await trx('app_user').where({ id: patch.responsible_user_id }).first('full_name')).full_name : null;
      const dept = patch.department_id ? (await trx('department').where({ id: patch.department_id }).first('name')).name : null;
      await this.log(trx, ctx, id, 'assign', [dept, who, patch.due_date ? `reply by ${patch.due_date}` : null, b.note].filter(Boolean).join(' · '));
      await this.audit.log(ctx, 'assign', 'correspondence', id, { department_id: c.department_id, responsible_user_id: c.responsible_user_id, due_date: c.due_date }, patch, trx);
    });
    if (patch.responsible_user_id && patch.responsible_user_id !== c.responsible_user_id) {
      await this.inbox.notify([patch.responsible_user_id], { kind: 'task', title: `Letter assigned to you: ${c.ref_no}`, body: `${c.subject}${patch.due_date ? ` (reply by ${patch.due_date})` : ''}${b.note ? `. ${b.note}` : ''}`, link: `/correspondence/in/${id}` });
    }
    return this.get(ctx, id);
  }

  /** Moves an incoming letter along: in progress, awaiting a response from outside, or closed. */
  async progress(ctx: RequestContext, id: number, status: string, note?: string) {
    const c = await this.find(ctx, id, 'in');
    if (c.responsible_user_id !== ctx.user!.id && !ctx.user!.permissions.has('correspondence.assign')) throw new ForbiddenException('Only the responsible officer or an assigner can update this letter');
    if (!['in_progress', 'awaiting_response', 'closed', 'assigned'].includes(status)) throw new BadRequestException('Unknown status');
    if (c.status === 'closed') throw new ConflictException('This letter is closed');
    if (status === 'closed' && !note?.trim() && c.status !== 'responded') throw new BadRequestException('Say how it was dealt with before closing it');
    await this.knex.transaction(async (trx) => {
      await trx('correspondence').where({ id }).update({ status, updated_by: ctx.user!.id, updated_at: trx.fn.now(), closed_at: status === 'closed' ? trx.fn.now() : null });
      await this.log(trx, ctx, id, status, note);
      await this.audit.log(ctx, 'status', 'correspondence', id, { status: c.status }, { status, note }, trx);
    });
    return this.get(ctx, id);
  }

  async submit(ctx: RequestContext, id: number, templateId: number, comment?: string) {
    const c = await this.find(ctx, id, 'out');
    const docs = await this.knex('correspondence_document').where({ correspondence_id: id }).first();
    if (!docs && !c.body?.trim()) throw new BadRequestException('Attach the letter or write its text before sending it for approval');
    await this.workflow.start(ctx, 'correspondence', id, templateId, comment);
    return this.get(ctx, id);
  }

  async dispatch(ctx: RequestContext, id: number, b: { sent_on?: string; mode?: string; dispatch_ref?: string }) {
    const c = await this.find(ctx, id, 'out');
    if (c.status !== 'approved') throw new ConflictException('Only an approved letter can be dispatched');
    if (!b.mode || !(MODES as readonly string[]).includes(b.mode)) throw new BadRequestException('Choose how it was sent');
    const sentOn = b.sent_on ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sentOn)) throw new BadRequestException('Dates must be YYYY-MM-DD');
    await this.knex.transaction(async (trx) => {
      await trx('correspondence').where({ id }).update({ status: 'dispatched', sent_on: sentOn, mode: b.mode, dispatch_ref: b.dispatch_ref?.slice(0, 200) ?? null, updated_by: ctx.user!.id, updated_at: trx.fn.now() });
      await this.log(trx, ctx, id, 'dispatch', `${b.mode}${b.dispatch_ref ? ` · ${b.dispatch_ref}` : ''} on ${sentOn}`);
      await this.audit.log(ctx, 'dispatch', 'correspondence', id, { status: c.status }, { status: 'dispatched', sent_on: sentOn, mode: b.mode }, trx);
      if (c.related_id) {
        const inc = await trx('correspondence').where({ id: c.related_id, direction: 'in' }).first();
        if (inc && OPEN_IN.includes(inc.status)) {
          await trx('correspondence').where({ id: inc.id }).update({ status: 'responded', updated_by: ctx.user!.id, updated_at: trx.fn.now() });
          await this.log(trx, ctx, inc.id, 'responded', `Reply ${c.ref_no} sent on ${sentOn}`);
        }
      }
    });
    const people = [c.prepared_by, c.created_by].filter(Boolean);
    await this.inbox.notify(people, { kind: 'info', title: `Dispatched: ${c.ref_no}`, body: c.subject, link: `/correspondence/out/${id}` });
    return this.get(ctx, id);
  }

  async stats(ctx: RequestContext) {
    const q = this.knex('correspondence as c');
    await this.visible(ctx, q);
    const [r] = await q.select(
      this.knex.raw(`count(*) FILTER (WHERE c.direction = 'in' AND c.received_on = current_date)::int AS received_today`),
      this.knex.raw(`count(*) FILTER (WHERE c.direction = 'in' AND c.status IN ('received','assigned','in_progress'))::int AS incoming_open`),
      this.knex.raw(`count(*) FILTER (WHERE c.direction = 'in' AND c.status = 'awaiting_response')::int AS awaiting_response`),
      this.knex.raw(`count(*) FILTER (WHERE c.direction = 'in' AND c.status IN ('received','assigned','in_progress','awaiting_response') AND c.due_date < current_date)::int AS overdue`),
      this.knex.raw(`count(*) FILTER (WHERE c.direction = 'out' AND c.status = 'pending_approval')::int AS outgoing_pending`),
      this.knex.raw(`count(*) FILTER (WHERE c.direction = 'out' AND c.status = 'approved')::int AS ready_to_dispatch`),
    );
    return r;
  }
}
