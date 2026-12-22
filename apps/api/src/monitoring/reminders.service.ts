import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { MailService } from '../mail/mail.service';
import { AuditService } from '../common/audit.service';
import type { RequestContext } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import { EVENT_LABELS, ExpiryService, type ExpiryRow } from './expiry.service';
import { addDays, bankTime, bankToday, bdDate, daysBetween } from './dates';

type Recipient = { type: 'rm' } | { type: 'branch_manager' } | { type: 'email'; address: string } | { type: 'group'; code: string };

interface Planned {
  rule: Record<string, unknown> & { id: number; name: string; event_type: string };
  row: ExpiryRow;
  lead: number;
  to: string[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The daily reminder run. For each enabled, verified rule it finds the dates falling within
 * the rule's largest lead time and sends one reminder at each lead time it has reached
 * (for example 30, 15 and 7 days before). Each reminder is logged, so a rerun on the same
 * day, or a missed day, never sends the same reminder twice.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly expiry: ExpiryService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private async recipients(rule: Record<string, unknown>, row: ExpiryRow, cache: Map<string, string[]>): Promise<string[]> {
    const list = (Array.isArray(rule.recipients) ? rule.recipients : []) as Recipient[];
    const out = new Set<string>();
    for (const r of list) {
      const key = r.type === 'email' ? '' : `${r.type}:${r.type === 'group' ? r.code : r.type === 'rm' ? row.rm_user_id : row.branch_id}`;
      if (r.type === 'email') {
        if (EMAIL.test(r.address ?? '')) out.add(r.address.trim());
        continue;
      }
      if (!cache.has(key)) {
        const q = this.knex('app_user as u').where('u.is_active', true).whereNotNull('u.email');
        if (r.type === 'rm') {
          if (!row.rm_user_id) { cache.set(key, []); continue; }
          q.where('u.id', row.rm_user_id);
        } else {
          const code = r.type === 'branch_manager' ? 'BRANCH_MANAGER' : r.code;
          q.whereExists(this.knex('user_group_member as m').join('user_group as g', 'g.id', 'm.group_id').whereRaw('m.user_id = u.id').where('g.code', code));
          if (r.type === 'branch_manager') {
            q.where((w) => w.where('u.home_branch_id', row.branch_id).orWhereExists(this.knex('user_branch as ub').whereRaw('ub.user_id = u.id').where('ub.branch_id', row.branch_id)));
          }
        }
        cache.set(key, (await q.pluck('u.email')) as string[]);
      }
      for (const e of cache.get(key)!) out.add(e);
    }
    return [...out].sort();
  }

  /** What a run on `date` would send, without sending it. */
  async plan(date: string): Promise<Planned[]> {
    const rules = await this.knex('reminder_rule').where({ is_enabled: true, is_active: true }).whereNotNull('verified_at').orderBy('id');
    const planned: Planned[] = [];
    const cache = new Map<string, string[]>();
    for (const rule of rules) {
      const leads = [...new Set(((rule.lead_days ?? []) as number[]).map(Number).filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => b - a);
      if (!leads.length) continue;
      const rows = await this.expiry.find({
        events: [rule.event_type], from: date, to: addDays(date, leads[0]), user: null,
        titleCodes: rule.event_type === 'document_expiry' ? (rule.title_codes as string[]) : undefined,
      });
      if (!rows.length) continue;
      const sent = await this.knex('reminder_log').where({ rule_id: rule.id }).whereIn('entity_id', [...new Set(rows.map((r) => r.entity_id))]).select('entity_kind', 'entity_id', 'lead_days', this.knex.raw('due_date::text as due_date'));
      const done = new Set(sent.map((s) => `${s.entity_kind}:${s.entity_id}:${s.due_date}:${s.lead_days}`));
      for (const row of rows) {
        const left = daysBetween(date, row.due_date);
        // the smallest lead time already reached; earlier ones that were missed are not sent late
        const lead = [...leads].reverse().find((l) => left <= l);
        if (lead === undefined || done.has(`${row.kind}:${row.entity_id}:${row.due_date}:${lead}`)) continue;
        if (leads.some((l) => l < lead && done.has(`${row.kind}:${row.entity_id}:${row.due_date}:${l}`))) continue;
        const to = await this.recipients(rule, row, cache);
        planned.push({ rule, row, lead, to });
      }
    }
    return planned;
  }

  async run(trigger: 'schedule' | 'manual', date = bankToday(), ctx?: RequestContext) {
    const [run] = await this.knex('reminder_run').insert({ run_date: date, trigger, run_by: ctx?.user?.id ?? null }).returning('*');
    try {
      const planned = await this.plan(date);
      const bank = await this.settings.get('bank.short_name', 'eDoc');
      // one email per recipient and rule, listing every item
      const byMail = new Map<string, { rule: Planned['rule']; to: string; items: Planned[] }>();
      let unaddressed = 0;
      for (const p of planned) {
        if (!p.to.length) unaddressed++;
        for (const to of p.to) {
          const k = `${p.rule.id}|${to}`;
          if (!byMail.has(k)) byMail.set(k, { rule: p.rule, to, items: [] });
          byMail.get(k)!.items.push(p);
        }
      }
      for (const m of byMail.values()) {
        const lines = m.items.map((p) => {
          const left = daysBetween(date, p.row.due_date);
          return `- ${bdDate(p.row.due_date)} (${left === 0 ? 'today' : `in ${left} day${left === 1 ? '' : 's'}`}): ${p.row.customer_name} (${p.row.customer_no})`
            + `${p.row.sanction_no ? `, sanction ${p.row.sanction_no}` : ''}: ${p.row.what}`;
        });
        await this.mail.send(
          [m.to],
          `[${bank} eDoc] ${m.rule.name}: ${m.items.length} item${m.items.length === 1 ? '' : 's'} due`,
          `${EVENT_LABELS[m.rule.event_type] ?? m.rule.name} reminder for ${bdDate(date)}.\n\n${lines.join('\n')}\n\nThis is an automatic reminder from eDoc. Reminder rule: ${m.rule.name}.`,
        );
      }
      for (const p of planned) {
        await this.knex('reminder_log').insert({
          rule_id: p.rule.id, entity_kind: p.row.kind, entity_id: p.row.entity_id, due_date: p.row.due_date, lead_days: p.lead,
          recipients: p.to.join(', ') || '(no recipient found)', subject_line: `${p.row.customer_name}: ${p.row.what}`, customer_id: p.row.customer_id,
        }).onConflict(['rule_id', 'entity_kind', 'entity_id', 'due_date', 'lead_days']).ignore();
      }
      if (unaddressed) this.logger.warn(`${unaddressed} reminder(s) had no recipient with an email address`);
      await this.knex('reminder_run').where({ id: run.id }).update({ finished_at: this.knex.fn.now(), reminders: planned.length, emails: byMail.size });
      if (ctx) await this.audit.log(ctx, 'run', 'reminders', run.id, null, { date, reminders: planned.length, emails: byMail.size });
      return { run_id: run.id, date, reminders: planned.length, emails: byMail.size, unaddressed };
    } catch (e) {
      await this.knex('reminder_run').where({ id: run.id }).update({ finished_at: this.knex.fn.now(), error: (e as Error).message });
      throw e;
    }
  }

  /** Runs today's reminders once, at or after the configured time. Called by the worker every few minutes. */
  async runIfDue(now = new Date()) {
    const date = bankToday(now);
    const at = String(await this.settings.get('reminders.run_time', '08:00'));
    if (bankTime(now) < at) return null;
    const done = await this.knex('reminder_run').where({ run_date: date, trigger: 'schedule' }).whereNull('error').whereNotNull('finished_at').first();
    if (done) return null;
    return this.run('schedule', date);
  }

  async preview(date?: string) {
    const d = date ?? bankToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new BadRequestException('Give a date as YYYY-MM-DD');
    return (await this.plan(d)).map((p) => ({
      rule: p.rule.name, event: p.rule.event_type, lead_days: p.lead, due_date: p.row.due_date, customer: `${p.row.customer_no} · ${p.row.customer_name}`,
      sanction_no: p.row.sanction_no, what: p.row.what, recipients: p.to,
    }));
  }

  async log(f: { from?: string; to?: string; limit?: number }) {
    const q = this.knex('reminder_log as l').join('reminder_rule as r', 'r.id', 'l.rule_id').leftJoin('customer as c', 'c.id', 'l.customer_id');
    if (f.from) q.where('l.sent_at', '>=', f.from);
    if (f.to) q.where('l.sent_at', '<', addDays(f.to, 1));
    const rows = await q.orderBy('l.id', 'desc').limit(Math.min(f.limit ?? 500, 2000))
      .select('l.id', 'l.sent_at', this.knex.raw('l.due_date::text as due_date'), 'l.lead_days', 'l.recipients', 'l.subject_line', 'r.name as rule', 'r.event_type', 'c.customer_no');
    const runs = await this.knex('reminder_run as x').leftJoin('app_user as u', 'u.id', 'x.run_by').orderBy('x.id', 'desc').limit(20)
      .select('x.*', this.knex.raw('x.run_date::text as run_date'), 'u.full_name as run_by_name');
    return { rows, runs };
  }
}
