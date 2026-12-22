import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import type { RequestContext } from '../common/auth-user';
import { AuditService } from '../common/audit.service';
import { config } from '../config';
import { KNEX } from '../db/knex';
import { MailService } from '../mail/mail.service';
import { InboxService } from '../edms/inbox.service';

type Row = Record<string, any>;
type Db = Knex | Knex.Transaction;

export type EntityType = 'edms_document' | 'correspondence';
export type TaskAction = 'approve' | 'reject' | 'return' | 'forward' | 'comment';

export interface StepSpec {
  name: string;
  kind?: string;
  /** supervisor | department_head | group:CODE | department:CODE | user:USERNAME */
  assignees: string[];
  /** any: the first approval completes the step; all: every assignee must approve. */
  mode?: 'any' | 'all';
  sla_hours?: number;
  /** Who hears about an overdue step, in the same form as an assignee. */
  escalate_to?: string;
}

const STEP_KINDS = ['submission', 'initial_review', 'departmental_verification', 'supervisor', 'department_head', 'senior_management', 'final_authorization', 'issuance'];

/** Checks a template's steps, so a broken template is refused when it is saved or started. */
export function validateSteps(raw: unknown): StepSpec[] {
  const fail = (m: string): never => { throw new BadRequestException(`Workflow steps: ${m}`); };
  if (!Array.isArray(raw) || !raw.length) fail('give at least one step');
  const steps = raw as StepSpec[];
  steps.forEach((s, i) => {
    if (!s || typeof s !== 'object') fail(`step ${i + 1} is not an object`);
    if (!s.name || typeof s.name !== 'string') fail(`step ${i + 1} needs a name`);
    if (s.kind && !STEP_KINDS.includes(s.kind)) fail(`step ${i + 1}: kind must be one of ${STEP_KINDS.join(', ')}`);
    if (!Array.isArray(s.assignees) || !s.assignees.length) fail(`step ${i + 1} needs at least one assignee`);
    for (const a of [...s.assignees, ...(s.escalate_to ? [s.escalate_to] : [])]) {
      if (!/^(supervisor|department_head|(group|department|user):[A-Za-z0-9_.\-]+)$/.test(String(a))) fail(`step ${i + 1}: "${a}" is not a valid assignee`);
    }
    if (s.mode && !['any', 'all'].includes(s.mode)) fail(`step ${i + 1}: mode must be any or all`);
    if (s.sla_hours !== undefined && !(Number(s.sla_hours) > 0)) fail(`step ${i + 1}: sla_hours must be positive`);
  });
  return steps;
}

interface EntityInfo {
  title: string;
  link: string;
  department_id: number | null;
  /** People who may never approve it: who created it and who uploaded or prepared its current content. */
  conflicted: number[];
  module: 'document' | 'outgoing' | 'incoming';
}

/**
 * The approval engine. A template's steps are copied onto each instance when it starts, so later template edits never
 * change an approval already under way. Each step creates one task per assignee; the history is append-only.
 */
@Injectable()
export class WorkflowService {
  private readonly logger = new Logger(WorkflowService.name);
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly inbox: InboxService,
  ) {}

  // ------------------------------------------------------------ entities

  private async entity(db: Db, type: EntityType, id: number): Promise<EntityInfo & { row: Row }> {
    if (type === 'edms_document') {
      const d = await db('edms_document').where({ id }).first();
      if (!d) throw new NotFoundException('Document not found');
      const v = await db('edms_version').where({ document_id: id }).orderBy('version_no', 'desc').first('uploaded_by');
      return { row: d, title: `${d.doc_no}: ${d.title}`, link: `/repository/${id}`, department_id: d.department_id, conflicted: [d.created_by, v?.uploaded_by].filter(Boolean), module: 'document' };
    }
    const c = await db('correspondence').where({ id }).first();
    if (!c) throw new NotFoundException('Letter not found');
    const uploaders = await db('correspondence_document as cd').join('edms_version as v', 'v.document_id', 'cd.document_id').where('cd.correspondence_id', id).pluck('v.uploaded_by');
    return {
      row: c, title: `${c.ref_no}: ${c.subject}`, link: `/correspondence/${c.direction}/${id}`, department_id: c.department_id,
      conflicted: [c.created_by, c.prepared_by, ...uploaders].filter(Boolean), module: c.direction === 'out' ? 'outgoing' : 'incoming',
    };
  }

  /** Puts the workflow's outcome on the document or letter itself. */
  private async setEntityStatus(trx: Db, type: EntityType, id: number, outcome: 'submitted' | 'approved' | 'rejected' | 'returned' | 'cancelled', ctx: RequestContext) {
    if (type === 'edms_document') {
      const status = { submitted: 'pending_approval', approved: 'approved', rejected: 'rejected', returned: 'draft', cancelled: 'draft' }[outcome];
      await trx('edms_document').where({ id }).update({ status, updated_by: ctx.user!.id, updated_at: trx.fn.now() });
      await trx('edms_activity').insert({ document_id: id, user_id: ctx.user!.id, action: 'workflow', detail: `Approval ${outcome}`, ip: ctx.ip ?? null });
    } else {
      const status = { submitted: 'pending_approval', approved: 'approved', rejected: 'rejected', returned: 'draft', cancelled: 'draft' }[outcome];
      await trx('correspondence').where({ id }).update({
        status, updated_by: ctx.user!.id, updated_at: trx.fn.now(), ...(outcome === 'approved' ? { approved_by: ctx.user!.id } : {}),
      });
      await trx('correspondence_log').insert({ correspondence_id: id, user_id: ctx.user!.id, action: 'workflow', detail: `Approval ${outcome}` });
    }
  }

  // ------------------------------------------------------------ assignees

  /** Turns an assignee rule into a task target. */
  private async resolve(db: Db, rule: string, inst: Row) {
    if (rule === 'supervisor') {
      const u = await db('app_user').where({ id: inst.started_by }).first('supervisor_id', 'full_name');
      if (!u?.supervisor_id) throw new BadRequestException(`${u?.full_name ?? 'The submitter'} has no supervisor set. Set one in User & Access Management > Organisation.`);
      return { assignee_user_id: u.supervisor_id as number };
    }
    if (rule === 'department_head') {
      let deptId = inst.department_id;
      if (!deptId) deptId = (await db('app_user').where({ id: inst.started_by }).first('department_id'))?.department_id ?? null;
      if (!deptId) throw new BadRequestException('Choose a department for it first: the department head approves this step.');
      const d = await db('department').where({ id: deptId }).first('head_user_id', 'name');
      if (!d?.head_user_id) throw new BadRequestException(`${d?.name ?? 'The department'} has no head set. Set one in User & Access Management > Organisation.`);
      return { assignee_user_id: d.head_user_id as number };
    }
    const [kind, code] = rule.split(':');
    if (kind === 'group') {
      const g = await db('user_group').where({ code }).first('id');
      if (!g) throw new BadRequestException(`Workflow role ${code} does not exist`);
      return { assignee_group_id: g.id as number };
    }
    if (kind === 'department') {
      const d = await db('department').where({ code }).first('id');
      if (!d) throw new BadRequestException(`Workflow department ${code} does not exist`);
      return { assignee_department_id: d.id as number };
    }
    const u = await db('app_user').where({ username: code, is_active: true }).first('id');
    if (!u) throw new BadRequestException(`Workflow user ${code} does not exist or is inactive`);
    return { assignee_user_id: u.id as number };
  }

  /** Users a task reaches: the assignee, members of its role or department, and anyone the assignee delegated to today. */
  private async reach(db: Db, task: Row): Promise<number[]> {
    let ids: number[] = [];
    if (task.assignee_user_id) ids = [task.assignee_user_id];
    else if (task.assignee_group_id) ids = await db('user_group_member as m').join('app_user as u', 'u.id', 'm.user_id').where({ 'm.group_id': task.assignee_group_id, 'u.is_active': true }).pluck('u.id');
    else if (task.assignee_department_id) ids = await db('app_user').where({ department_id: task.assignee_department_id, is_active: true }).pluck('id');
    const delegates = ids.length ? await this.activeDelegations(db).whereIn('from_user_id', ids).pluck('to_user_id') : [];
    return [...new Set([...ids, ...delegates])];
  }

  private activeDelegations(db: Db) {
    return db('delegation').where({ is_active: true }).where('starts_on', '<=', db.raw('current_date')).where('ends_on', '>=', db.raw('current_date'));
  }

  /**
   * Whether the user may act on the task, and on whose behalf. Never someone who created or uploaded the item,
   * started the approval, or already decided another task of the same step.
   */
  private async authority(db: Db, ctx: RequestContext, task: Row, inst: Row, conflicted: number[]): Promise<{ ok: true; onBehalfOf: number | null } | { ok: false; reason: string }> {
    const me = ctx.user!.id;
    let onBehalfOf: number | null = null;
    let direct = false;
    if (task.assignee_user_id) direct = task.assignee_user_id === me;
    else if (task.assignee_group_id) direct = !!(await db('user_group_member').where({ user_id: me, group_id: task.assignee_group_id }).first());
    else if (task.assignee_department_id) direct = !!(await db('app_user').where({ id: me, department_id: task.assignee_department_id }).first());
    if (!direct) {
      const from = await this.activeDelegations(db).where({ to_user_id: me }).pluck('from_user_id');
      const covered = task.assignee_user_id
        ? from.includes(task.assignee_user_id)
        : from.length > 0 && !!(task.assignee_group_id
          ? await db('user_group_member').whereIn('user_id', from).where({ group_id: task.assignee_group_id }).first()
          : await db('app_user').whereIn('id', from).where({ department_id: task.assignee_department_id }).first());
      if (!covered) return { ok: false, reason: 'This step is not assigned to you' };
      onBehalfOf = task.assignee_user_id ?? (task.assignee_group_id
        ? (await db('user_group_member').whereIn('user_id', from).where({ group_id: task.assignee_group_id }).first('user_id')).user_id
        : (await db('app_user').whereIn('id', from).where({ department_id: task.assignee_department_id }).first('id')).id);
    }
    if (conflicted.includes(me) || inst.started_by === me) return { ok: false, reason: 'You prepared, uploaded or submitted this item, so someone else must decide' };
    if (onBehalfOf && (conflicted.includes(onBehalfOf) || inst.started_by === onBehalfOf)) return { ok: false, reason: 'The person you act for prepared or submitted this item' };
    const already = await db('workflow_task').where({ instance_id: inst.id }).whereNot({ id: task.id }).where((w) => w.where({ acted_by: me }).orWhere({ acted_for: me }))
      .whereIn('status', ['approved']).first();
    if (already) return { ok: false, reason: 'You already approved an earlier or parallel step of this approval' };
    return { ok: true, onBehalfOf };
  }

  // ------------------------------------------------------------ notifications

  private async announce(db: Db, userIds: number[], title: string, body: string, link: string) {
    const ids = [...new Set(userIds)].filter(Boolean);
    if (!ids.length) return;
    await this.inbox.notify(ids, { kind: 'approval', title, body, link }, db);
    const emails = (await db('app_user').whereIn('id', ids).whereNotNull('email').pluck('email')) as string[];
    if (emails.length) {
      // Email is best effort: an outage of the mail gateway never blocks an approval.
      this.mail.send(emails, `[EDMS] ${title}`, `${body}\n\nOpen: ${config.appUrl}${link}`).catch((e: Error) => this.logger.warn(`Approval email failed: ${e.message}`));
    }
  }

  private async history(db: Db, h: { instance_id: number; task_id?: number | null; step_no?: number | null; action: string; user_id?: number | null; on_behalf_of?: number | null; detail?: string | null; comment?: string | null }) {
    await db('workflow_history').insert({ ...h, detail: h.detail?.slice(0, 500) ?? null });
  }

  /** Creates the tasks of a step and tells the people they reach. */
  private async openStep(trx: Db, inst: Row, stepNo: number) {
    const step = (inst.steps as StepSpec[])[stepNo];
    const due = step.sla_hours ? trx.raw(`now() + (? || ' hours')::interval`, [step.sla_hours]) : null;
    const tasks: Row[] = [];
    for (const rule of step.assignees) {
      const target = await this.resolve(trx, rule, inst);
      const [t] = await trx('workflow_task').insert({ instance_id: inst.id, step_no: stepNo, step_name: step.name, due_at: due, ...target }).returning('*');
      tasks.push(t);
    }
    await trx('workflow_instance').where({ id: inst.id }).update({ current_step: stepNo });
    for (const t of tasks) {
      await this.announce(trx, await this.reach(trx, t), `Approval needed: ${inst.title}`, `Step ${stepNo + 1} of ${inst.steps.length}: ${step.name}`, inst.link);
    }
  }

  // ------------------------------------------------------------ public API

  async templates(module?: string) {
    const q = this.knex('workflow_template').whereNotNull('verified_at').where('is_active', true).orderBy('name');
    if (module) q.where({ module });
    return q.select('id', 'code', 'name', 'description', 'module', 'steps');
  }

  async start(ctx: RequestContext, entityType: EntityType, entityId: number, templateId: number, comment?: string) {
    if (!ctx.user!.permissions.has('workflow.submit')) throw new ForbiddenException('You cannot send items for approval');
    const tpl = await this.knex('workflow_template').where({ id: templateId, is_active: true }).whereNotNull('verified_at').first();
    if (!tpl) throw new BadRequestException('Choose an approval workflow');
    const steps = validateSteps(tpl.steps);
    return this.knex.transaction(async (trx) => {
      const info = await this.entity(trx, entityType, entityId);
      if (info.module !== tpl.module) throw new BadRequestException(`${tpl.name} is not for this kind of item`);
      const running = await trx('workflow_instance').where({ entity_type: entityType, entity_id: entityId, status: 'in_progress' }).forUpdate().first();
      if (running) throw new ConflictException('This item is already in an approval');
      if (entityType === 'edms_document' && info.row.archived_at) throw new BadRequestException('Restore the document from the archive first');
      if (entityType === 'correspondence' && !['draft', 'rejected'].includes(info.row.status)) throw new BadRequestException('Only a draft letter can be sent for approval');
      const [inst] = await trx('workflow_instance').insert({
        entity_type: entityType, entity_id: entityId, template_id: tpl.id, steps: JSON.stringify(steps), title: info.title.slice(0, 500), link: info.link,
        department_id: info.department_id, started_by: ctx.user!.id,
      }).returning('*');
      await this.history(trx, { instance_id: inst.id, action: 'submit', user_id: ctx.user!.id, detail: tpl.name, comment: comment ?? null });
      await this.openStep(trx, inst, 0);
      await this.setEntityStatus(trx, entityType, entityId, 'submitted', ctx);
      await this.audit.log(ctx, 'workflow_start', entityType, entityId, null, { instance: inst.id, template: tpl.code }, trx);
      return inst.id as number;
    }).then((id) => this.instance(ctx, id));
  }

  async act(ctx: RequestContext, taskId: number, action: TaskAction, comment?: string, forwardTo?: number) {
    const text = comment?.trim() || null;
    if ((action === 'reject' || action === 'return' || action === 'comment') && !text) throw new BadRequestException('Add a comment to say why');
    const instanceId = await this.knex.transaction(async (trx) => {
      const task = await trx('workflow_task').where({ id: taskId }).forUpdate().first();
      if (!task) throw new NotFoundException('Task not found');
      const inst = await trx('workflow_instance').where({ id: task.instance_id }).forUpdate().first();
      if (inst.status !== 'in_progress' || task.status !== 'pending') throw new ConflictException('This step has already been decided');
      const info = await this.entity(trx, inst.entity_type, inst.entity_id);
      const who = await this.authority(trx, ctx, task, inst, info.conflicted);
      if (!who.ok) throw new ForbiddenException(who.reason);
      const base = { instance_id: inst.id, task_id: task.id, step_no: task.step_no, user_id: ctx.user!.id, on_behalf_of: who.onBehalfOf, comment: text };

      if (action === 'comment') {
        await this.history(trx, { ...base, action: 'comment' });
        await this.announce(trx, [inst.started_by], `Comment on ${inst.title}`, `${ctx.user!.fullName}: ${text}`, inst.link);
        return inst.id;
      }
      if (action === 'forward') {
        const to = await trx('app_user').where({ id: forwardTo ?? 0, is_active: true }).first('id', 'full_name');
        if (!to) throw new BadRequestException('Choose an active user to forward to');
        if (info.conflicted.includes(to.id) || inst.started_by === to.id) throw new BadRequestException(`${to.full_name} prepared or submitted this item and cannot decide it`);
        await trx('workflow_task').where({ id: task.id }).update({ assignee_user_id: to.id, assignee_group_id: null, assignee_department_id: null });
        await this.history(trx, { ...base, action: 'forward', detail: `to ${to.full_name}` });
        await this.announce(trx, [to.id], `Approval forwarded to you: ${inst.title}`, `${ctx.user!.fullName} forwarded step "${task.step_name}"${text ? `: ${text}` : ''}`, inst.link);
        return inst.id;
      }

      const status = { approve: 'approved', reject: 'rejected', return: 'returned' }[action];
      await trx('workflow_task').where({ id: task.id }).update({ status, acted_by: ctx.user!.id, acted_for: who.onBehalfOf, acted_at: trx.fn.now(), comment: text });
      await this.history(trx, { ...base, action });

      if (action !== 'approve') {
        await trx('workflow_task').where({ instance_id: inst.id, status: 'pending' }).update({ status: 'cancelled' });
        await trx('workflow_instance').where({ id: inst.id }).update({ status, finished_at: trx.fn.now() });
        await this.setEntityStatus(trx, inst.entity_type, inst.entity_id, status as 'rejected' | 'returned', ctx);
        await this.announce(trx, [inst.started_by], `${action === 'reject' ? 'Rejected' : 'Returned to you'}: ${inst.title}`, `${ctx.user!.fullName} at "${task.step_name}": ${text}`, inst.link);
        await this.audit.log(ctx, `workflow_${action}`, inst.entity_type, inst.entity_id, null, { instance: inst.id, step: task.step_name, comment: text }, trx);
        return inst.id;
      }

      const step = (inst.steps as StepSpec[])[task.step_no];
      if ((step.mode ?? 'any') === 'any') await trx('workflow_task').where({ instance_id: inst.id, step_no: task.step_no, status: 'pending' }).update({ status: 'skipped' });
      const open = await trx('workflow_task').where({ instance_id: inst.id, step_no: task.step_no, status: 'pending' }).first();
      await this.audit.log(ctx, 'workflow_approve', inst.entity_type, inst.entity_id, null, { instance: inst.id, step: task.step_name, on_behalf_of: who.onBehalfOf }, trx);
      if (open) return inst.id;
      if (task.step_no + 1 < inst.steps.length) {
        await this.openStep(trx, inst, task.step_no + 1);
      } else {
        await trx('workflow_instance').where({ id: inst.id }).update({ status: 'approved', finished_at: trx.fn.now() });
        await this.history(trx, { instance_id: inst.id, action: 'complete', user_id: ctx.user!.id, detail: 'All steps approved' });
        await this.setEntityStatus(trx, inst.entity_type, inst.entity_id, 'approved', ctx);
        await this.announce(trx, [inst.started_by], `Approved: ${inst.title}`, `Final approval by ${ctx.user!.fullName}`, inst.link);
      }
      return inst.id;
    });
    return this.instance(ctx, instanceId);
  }

  async cancel(ctx: RequestContext, instanceId: number, comment?: string) {
    await this.knex.transaction(async (trx) => {
      const inst = await trx('workflow_instance').where({ id: instanceId }).forUpdate().first();
      if (!inst) throw new NotFoundException('Approval not found');
      if (inst.status !== 'in_progress') throw new ConflictException('This approval has already finished');
      if (inst.started_by !== ctx.user!.id && !ctx.user!.permissions.has('workflow.cancel')) throw new ForbiddenException('Only the person who submitted it can withdraw it');
      await trx('workflow_task').where({ instance_id: inst.id, status: 'pending' }).update({ status: 'cancelled' });
      await trx('workflow_instance').where({ id: inst.id }).update({ status: 'cancelled', finished_at: trx.fn.now() });
      await this.history(trx, { instance_id: inst.id, action: 'cancel', user_id: ctx.user!.id, comment: comment?.trim() || null });
      await this.setEntityStatus(trx, inst.entity_type, inst.entity_id, 'cancelled', ctx);
      await this.audit.log(ctx, 'workflow_cancel', inst.entity_type, inst.entity_id, null, { instance: inst.id }, trx);
    });
    return this.instance(ctx, instanceId);
  }

  /** One approval with its steps, tasks and history, and what the user may do now. */
  async instance(ctx: RequestContext, id: number) {
    const inst = await this.knex('workflow_instance as i').join('workflow_template as t', 't.id', 'i.template_id').leftJoin('app_user as u', 'u.id', 'i.started_by')
      .where('i.id', id).first('i.*', 't.name as template_name', 'u.full_name as started_by_name');
    if (!inst) throw new NotFoundException('Approval not found');
    const info = await this.entity(this.knex, inst.entity_type, inst.entity_id);
    const tasks = await this.knex('workflow_task as k')
      .leftJoin('app_user as au', 'au.id', 'k.assignee_user_id').leftJoin('user_group as g', 'g.id', 'k.assignee_group_id').leftJoin('department as d', 'd.id', 'k.assignee_department_id')
      .leftJoin('app_user as by', 'by.id', 'k.acted_by').leftJoin('app_user as f', 'f.id', 'k.acted_for')
      .where('k.instance_id', id).orderBy(['k.step_no', 'k.id'])
      .select('k.*', this.knex.raw(`coalesce(au.full_name, g.name, d.name) AS assignee`), this.knex.raw(`CASE WHEN k.assignee_user_id IS NOT NULL THEN 'user' WHEN k.assignee_group_id IS NOT NULL THEN 'role' ELSE 'department' END AS assignee_type`),
        'by.full_name as acted_by_name', 'f.full_name as acted_for_name');
    for (const t of tasks) {
      if (t.status === 'pending' && inst.status === 'in_progress') {
        const a = await this.authority(this.knex, ctx, t, inst, info.conflicted);
        t.can_act = a.ok;
        t.blocked_reason = a.ok ? null : a.reason;
        t.on_behalf_of = a.ok ? a.onBehalfOf : null;
      } else t.can_act = false;
    }
    const history = await this.knex('workflow_history as h').leftJoin('app_user as u', 'u.id', 'h.user_id').leftJoin('app_user as b', 'b.id', 'h.on_behalf_of')
      .where('h.instance_id', id).orderBy('h.id').select('h.*', 'u.full_name as user', 'b.full_name as on_behalf_of_name');
    return {
      ...inst, tasks, history,
      can_cancel: inst.status === 'in_progress' && (inst.started_by === ctx.user!.id || ctx.user!.permissions.has('workflow.cancel')),
    };
  }

  /** The latest approval of an item, if any, plus earlier ones in brief. */
  async forEntity(ctx: RequestContext, entityType: EntityType, entityId: number) {
    const all = await this.knex('workflow_instance').where({ entity_type: entityType, entity_id: entityId }).orderBy('id', 'desc').select('id', 'status', 'started_at', 'finished_at');
    return { current: all.length ? await this.instance(ctx, all[0].id) : null, earlier: all.slice(1) };
  }

  async isRunning(db: Db, entityType: EntityType, entityId: number) {
    return !!(await db('workflow_instance').where({ entity_type: entityType, entity_id: entityId, status: 'in_progress' }).first());
  }

  /** Pending tasks the user can reach directly or as a delegate. */
  async myTasks(ctx: RequestContext) {
    const me = ctx.user!.id;
    const from = await this.activeDelegations(this.knex).where({ to_user_id: me }).pluck('from_user_id');
    const people = [me, ...from];
    const groups = await this.knex('user_group_member').whereIn('user_id', people).pluck('group_id');
    const depts = (await this.knex('app_user').whereIn('id', people).whereNotNull('department_id').pluck('department_id')) as number[];
    const rows = await this.knex('workflow_task as k').join('workflow_instance as i', 'i.id', 'k.instance_id').leftJoin('app_user as s', 's.id', 'i.started_by')
      .where({ 'k.status': 'pending', 'i.status': 'in_progress' })
      .where((w) => {
        w.whereIn('k.assignee_user_id', people);
        if (groups.length) w.orWhereIn('k.assignee_group_id', groups);
        if (depts.length) w.orWhereIn('k.assignee_department_id', depts);
      })
      .orderByRaw('k.due_at NULLS LAST').orderBy('k.id')
      .select('k.id', 'k.step_no', 'k.step_name', 'k.due_at', 'k.created_at', 'k.escalated_at', 'i.id as instance_id', 'i.title', 'i.link', 'i.entity_type', 'i.entity_id', 'i.steps', 's.full_name as submitted_by', 'i.started_at');
    const out = [];
    for (const r of rows) {
      const inst = await this.knex('workflow_instance').where({ id: r.instance_id }).first();
      const task = await this.knex('workflow_task').where({ id: r.id }).first();
      const info = await this.entity(this.knex, inst.entity_type, inst.entity_id);
      const a = await this.authority(this.knex, ctx, task, inst, info.conflicted);
      out.push({ ...r, steps_total: r.steps.length, steps: undefined, overdue: r.due_at ? new Date(r.due_at) < new Date() : false, can_act: a.ok, blocked_reason: a.ok ? null : a.reason, on_behalf_of: a.ok ? a.onBehalfOf : null });
    }
    return out;
  }

  async list(ctx: RequestContext, f: { scope?: 'mine' | 'all' | 'decided'; status?: string; page?: number; pageSize?: number }) {
    const size = Math.min(100, Math.max(1, f.pageSize ?? 25));
    const page = Math.max(1, f.page ?? 1);
    const q = this.knex('workflow_instance as i').join('workflow_template as t', 't.id', 'i.template_id').leftJoin('app_user as u', 'u.id', 'i.started_by');
    if (f.scope === 'all') {
      if (!ctx.user!.permissions.has('workflow.view_all')) throw new ForbiddenException('You cannot see every approval');
    } else if (f.scope === 'decided') {
      q.whereExists((e) => e.select(this.knex.raw('1')).from('workflow_task as k').whereRaw('k.instance_id = i.id').where((w) => w.where('k.acted_by', ctx.user!.id).orWhere('k.acted_for', ctx.user!.id)));
    } else q.where('i.started_by', ctx.user!.id);
    if (f.status) q.where('i.status', f.status);
    const [{ count }] = await q.clone().count<{ count: string }[]>('* as count');
    const rows = await q.orderBy('i.id', 'desc').limit(size).offset((page - 1) * size)
      .select('i.id', 'i.title', 'i.link', 'i.status', 'i.current_step', 'i.started_at', 'i.finished_at', 't.name as template_name', 'u.full_name as started_by_name',
        this.knex.raw('jsonb_array_length(i.steps) AS steps_total'),
        this.knex.raw(`(SELECT string_agg(DISTINCT k.step_name, ', ') FROM workflow_task k WHERE k.instance_id = i.id AND k.status = 'pending') AS waiting_at`));
    return { total: Number(count), page, pageSize: size, rows };
  }

  /** Counts for the dashboard. */
  async counts(ctx: RequestContext) {
    const tasks = await this.myTasks(ctx);
    const [{ overdue }] = await this.knex('workflow_task as k').join('workflow_instance as i', 'i.id', 'k.instance_id')
      .where({ 'k.status': 'pending', 'i.status': 'in_progress' }).where('k.due_at', '<', this.knex.fn.now()).count<{ overdue: string }[]>('* as overdue');
    const [{ running }] = await this.knex('workflow_instance').where({ status: 'in_progress' }).count<{ running: string }[]>('* as running');
    return { my_tasks: tasks.filter((t) => t.can_act).length, my_overdue: tasks.filter((t) => t.can_act && t.overdue).length, overdue_all: Number(overdue), in_progress: Number(running) };
  }

  /** Tells the escalation target about each overdue step, once. Run by the worker every few minutes. */
  async escalate() {
    const due = await this.knex('workflow_task as k').join('workflow_instance as i', 'i.id', 'k.instance_id')
      .where({ 'k.status': 'pending', 'i.status': 'in_progress' }).whereNull('k.escalated_at').where('k.due_at', '<', this.knex.fn.now())
      .select('k.*', 'i.steps', 'i.title', 'i.link', 'i.started_by', 'i.department_id');
    let n = 0;
    for (const t of due) {
      await this.knex.transaction(async (trx) => {
        const step = (t.steps as StepSpec[])[t.step_no];
        const told = new Set(await this.reach(trx, t));
        if (step.escalate_to) {
          try {
            const target = await this.resolve(trx, step.escalate_to, t);
            for (const u of await this.reach(trx, target)) told.add(u);
          } catch (e) {
            this.logger.warn(`Escalation target for task ${t.id} not found: ${(e as Error).message}`);
          }
        }
        await trx('workflow_task').where({ id: t.id }).update({ escalated_at: trx.fn.now() });
        await this.history(trx, { instance_id: t.instance_id, task_id: t.id, step_no: t.step_no, action: 'escalate', detail: `Overdue at "${t.step_name}"${step.escalate_to ? `, escalated to ${step.escalate_to}` : ''}` });
        await this.announce(trx, [...told], `Overdue approval: ${t.title}`, `Step "${t.step_name}" was due ${new Date(t.due_at).toISOString().slice(0, 16).replace('T', ' ')} UTC`, t.link);
      });
      n++;
    }
    return n;
  }

  // ------------------------------------------------------------ delegations and organisation

  async delegations(ctx: RequestContext) {
    const q = this.knex('delegation as d').join('app_user as f', 'f.id', 'd.from_user_id').join('app_user as t', 't.id', 'd.to_user_id').orderBy('d.id', 'desc')
      .select('d.*', 'f.full_name as from_name', 't.full_name as to_name', this.knex.raw(`(d.is_active AND d.starts_on <= current_date AND d.ends_on >= current_date) AS in_force`));
    if (!ctx.user!.permissions.has('workflow.delegate_any')) q.where((w) => w.where('d.from_user_id', ctx.user!.id).orWhere('d.to_user_id', ctx.user!.id));
    return q;
  }

  async delegate(ctx: RequestContext, b: { from_user_id?: number; to_user_id: number; starts_on: string; ends_on: string; reason?: string }) {
    const from = b.from_user_id ?? ctx.user!.id;
    if (from !== ctx.user!.id && !ctx.user!.permissions.has('workflow.delegate_any')) throw new ForbiddenException('You can only delegate your own approvals');
    if (from === b.to_user_id) throw new BadRequestException('Choose someone else to act for you');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.starts_on ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(b.ends_on ?? '') || b.ends_on < b.starts_on) throw new BadRequestException('Give a valid date range');
    if (!(await this.knex('app_user').where({ id: b.to_user_id, is_active: true }).first())) throw new BadRequestException('Choose an active user');
    const [row] = await this.knex('delegation').insert({ from_user_id: from, to_user_id: b.to_user_id, starts_on: b.starts_on, ends_on: b.ends_on, reason: b.reason?.slice(0, 500) ?? null, created_by: ctx.user!.id }).returning('*');
    await this.audit.log(ctx, 'delegate', 'delegation', row.id, null, row);
    await this.inbox.notify([b.to_user_id], { kind: 'info', title: `You can approve for someone from ${b.starts_on} to ${b.ends_on}`, link: '/workflow' });
    return row;
  }

  async endDelegation(ctx: RequestContext, id: number) {
    const d = await this.knex('delegation').where({ id }).first();
    if (!d) throw new NotFoundException('Delegation not found');
    if (d.from_user_id !== ctx.user!.id && !ctx.user!.permissions.has('workflow.delegate_any')) throw new ForbiddenException('Only the person who delegated can end it');
    await this.knex('delegation').where({ id }).update({ is_active: false });
    await this.audit.log(ctx, 'end_delegation', 'delegation', id, d, { is_active: false });
  }

  async organisation() {
    return {
      departments: await this.knex('department as d').leftJoin('app_user as h', 'h.id', 'd.head_user_id').whereNotNull('d.verified_at').where('d.is_active', true).orderBy('d.name')
        .select('d.id', 'd.code', 'd.name', 'd.head_user_id', 'h.full_name as head_name'),
      users: await this.knex('app_user as u').leftJoin('app_user as s', 's.id', 'u.supervisor_id').leftJoin('department as d', 'd.id', 'u.department_id').where('u.is_active', true).orderBy('u.full_name')
        .select('u.id', 'u.username', 'u.full_name', 'u.department_id', 'd.name as department_name', 'u.supervisor_id', 's.full_name as supervisor_name'),
    };
  }

  async setDepartmentHead(ctx: RequestContext, deptId: number, userId: number | null) {
    const d = await this.knex('department').where({ id: deptId }).first();
    if (!d) throw new NotFoundException('Department not found');
    if (userId && !(await this.knex('app_user').where({ id: userId, is_active: true }).first())) throw new BadRequestException('Choose an active user');
    await this.knex('department').where({ id: deptId }).update({ head_user_id: userId });
    await this.audit.log(ctx, 'set_head', 'department', deptId, { head_user_id: d.head_user_id }, { head_user_id: userId });
    return this.organisation();
  }

  async setPerson(ctx: RequestContext, userId: number, b: { department_id?: number | null; supervisor_id?: number | null }) {
    const u = await this.knex('app_user').where({ id: userId }).first();
    if (!u) throw new NotFoundException('User not found');
    if (b.supervisor_id === userId) throw new BadRequestException('A person cannot supervise themselves');
    if (b.department_id && !(await this.knex('department').where({ id: b.department_id }).first())) throw new BadRequestException('Unknown department');
    if (b.supervisor_id && !(await this.knex('app_user').where({ id: b.supervisor_id, is_active: true }).first())) throw new BadRequestException('Choose an active supervisor');
    const patch: Row = {};
    if (b.department_id !== undefined) patch.department_id = b.department_id;
    if (b.supervisor_id !== undefined) patch.supervisor_id = b.supervisor_id;
    if (Object.keys(patch).length) await this.knex('app_user').where({ id: userId }).update(patch);
    await this.audit.log(ctx, 'set_organisation', 'app_user', userId, { department_id: u.department_id, supervisor_id: u.supervisor_id }, patch);
    return this.organisation();
  }
}
