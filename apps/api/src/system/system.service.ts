import { promises as fs, readFileSync } from 'fs';
import * as path from 'path';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { CBS_ADAPTER, type CbsAdapter } from '../cbs/cbs.adapter';
import type { RequestContext } from '../common/auth-user';
import { AuditService } from '../common/audit.service';
import { LdapService } from '../auth/ldap.service';
import { MailService } from '../mail/mail.service';
import { config } from '../config';
import { KNEX } from '../db/knex';
import { bankTime, bankToday } from '../monitoring/dates';

export type CheckLevel = 'ok' | 'warn' | 'fail' | 'info';
export interface Check { key: string; label: string; level: CheckLevel; detail: string }

/** The API package's version, found by walking up from this file (works from src, dist and dist-test). */
function appVersion(): string {
  let dir = __dirname;
  for (let i = 0; i < 5; i++) {
    try {
      const p = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string };
      if (p.name === '@edoc/api') return p.version ?? 'unknown';
    } catch { /* keep looking */ }
    dir = path.dirname(dir);
  }
  return 'unknown';
}
const VERSION = appVersion();
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** Go-live readiness: what an administrator checks before users start, and quick tests of each integration. */
@Injectable()
export class SystemService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    @Inject(CBS_ADAPTER) private readonly cbs: CbsAdapter,
    private readonly mail: MailService,
    private readonly ldap: LdapService,
    private readonly audit: AuditService,
  ) {}

  async status() {
    const prod = config.env === 'production';
    const checks: Check[] = [];
    const add = (key: string, label: string, level: CheckLevel, detail: string) => checks.push({ key, label, level, detail });

    const db = await this.knex.raw(`SELECT version() AS v, pg_size_pretty(pg_database_size(current_database())) AS size`);
    const [completed, pending] = (await this.knex.migrate.list()) as [unknown[], unknown[]];
    add('database', 'Database', pending.length ? 'fail' : 'ok',
      `${String(db.rows[0].v).split(' ').slice(0, 2).join(' ')}, ${db.rows[0].size}, ${completed.length} migrations applied${pending.length ? `, ${pending.length} not applied` : ''}`);

    try {
      await fs.mkdir(config.uploadDir, { recursive: true });
      const probe = path.join(config.uploadDir, `.write-test-${process.pid}`);
      await fs.writeFile(probe, 'ok');
      await fs.rm(probe);
      const files = await this.knex('doc_file').count<{ count: string }[]>('* as count').first();
      add('uploads', 'Document storage', 'ok', `${config.uploadDir} is writable; ${files?.count ?? 0} file(s) stored`);
    } catch (e) {
      add('uploads', 'Document storage', 'fail', `${config.uploadDir} is not writable: ${(e as Error).message}`);
    }

    add('secret', 'Sign-in token secret', config.jwtSecret === 'dev-only-change-me' ? (prod ? 'fail' : 'warn') : 'ok',
      config.jwtSecret === 'dev-only-change-me' ? 'JWT_SECRET is the development default; set a long random value' : 'Set');
    add('app_url', 'Address in emails', /localhost|127\.0\.0\.1/.test(config.appUrl) ? (prod ? 'warn' : 'info') : 'ok', `APP_URL is ${config.appUrl}`);

    const lastMail = await this.knex('notification').orderBy('id', 'desc').first('status', 'created_at', 'error');
    if (!config.smtp.host) add('smtp', 'Email gateway', prod ? 'warn' : 'info', 'SMTP_HOST is empty: emails are only logged, reminders do not reach anyone');
    else add('smtp', 'Email gateway', lastMail?.status === 'failed' ? 'warn' : 'ok',
      `${config.smtp.host}:${config.smtp.port}${lastMail ? `; last email ${lastMail.status}${lastMail.error ? ` (${lastMail.error})` : ''}` : '; no email sent yet'}`);

    const adOn = await this.setting('auth.ad_enabled');
    if (!config.ldap.url) add('ldap', 'Active Directory', adOn ? 'fail' : 'info', adOn ? 'AD sign-in is switched on in Settings but LDAP_URL is empty' : 'Not set up: users sign in with eDoc passwords');
    else add('ldap', 'Active Directory', adOn ? 'ok' : 'info', `${hostOf(config.ldap.url)}${adOn ? '' : '; AD sign-in is still off in Settings'}`);

    if (this.cbs.name === 'mock') add('cbs', 'Core banking', prod ? 'warn' : 'info', 'Mock adapter: lookups return made-up customers');
    else if (this.cbs.name === 'http') add('cbs', 'Core banking', 'ok', `REST API at ${hostOf(config.cbs.baseUrl)}${config.cbs.mappingFile ? `, mapping ${path.basename(config.cbs.mappingFile)}` : ', no mapping file (fields read by their eDoc names)'}`);
    else add('cbs', 'Core banking', 'fail', `Adapter "${this.cbs.name}" is not available`);

    const run = await this.knex('reminder_run').orderBy('id', 'desc').first('run_date', 'trigger', 'finished_at', 'error', 'reminders');
    const scheduled = await this.knex('reminder_run').where({ trigger: 'schedule' }).orderBy('id', 'desc').first('run_date');
    const stale = !scheduled || scheduled.run_date < (await this.knex.raw(`SELECT (?::date - 1)::text AS d`, [bankToday()])).rows[0].d;
    add('worker', 'Reminder worker', run?.error ? 'fail' : stale ? 'warn' : 'ok',
      run ? `Last run ${run.run_date} (${run.trigger})${run.error ? `, failed: ${run.error}` : `, ${run.reminders} reminders`}${stale ? '; no scheduled run since yesterday, check the worker container' : ''}`
        : 'Never ran: check that the worker container is up');

    const admin = await this.knex('app_user').where({ username: config.admin.username }).first('must_change_password', 'last_login_at');
    if (admin) add('admin', 'First administrator', admin.must_change_password ? 'warn' : 'ok', admin.must_change_password ? `${config.admin.username} still has the starting password` : `${config.admin.username} has its own password`);

    const demo = await this.setting('demo.loaded');
    add('demo', 'Demo data', demo ? (prod ? 'warn' : 'info') : 'ok', demo ? 'Demo customers and users are loaded: fine for Test/UAT, never for Production' : 'None');

    const branches = await this.knex('branch').whereNotNull('verified_at').count<{ count: string }[]>('* as count').first();
    const users = await this.knex('app_user').where({ is_active: true }).count<{ count: string }[]>('* as count').first();
    add('setup', 'Branches and users', 'info', `${branches?.count} branches, ${users?.count} active users`);

    return {
      version: process.env.EDOC_VERSION || VERSION,
      environment: config.env,
      bank_time: `${bankToday()} ${bankTime()} (${config.timeZone})`,
      ready: !checks.some((c) => c.level === 'fail'),
      checks,
    };
  }

  private async setting(key: string) {
    const row = await this.knex('setting').where({ key }).first('value');
    return row ? row.value : null;
  }

  async testEmail(ctx: RequestContext, to: string) {
    await this.mail.send([to], 'eDoc test email', `This is a test email from eDoc, sent by ${ctx.user!.username} from System check.\nIf you can read it, the email gateway works.`);
    const row = await this.knex('notification').orderBy('id', 'desc').first('status', 'error');
    await this.audit.log(ctx, 'test_email', 'system', null, null, { to, status: row?.status });
    return { status: row?.status as string, error: row?.error as string | null, configured: !!config.smtp.host };
  }

  async testAd(ctx: RequestContext, username: string, password: string) {
    if (!this.ldap.configured) throw new BadRequestException('Active Directory is not set up (LDAP_URL is empty)');
    const ok = await this.ldap.verify(username, password);
    await this.audit.log(ctx, 'test_ad', 'system', null, null, { username, ok });
    return { ok };
  }

  async testCbs(ctx: RequestContext, cbsId: string) {
    const started = Date.now();
    try {
      const c = await this.cbs.findCustomer(cbsId);
      const result = { adapter: this.cbs.name, found: !!c, ms: Date.now() - started, name: c?.name ?? null, customer_type: c?.customer_type ?? null,
        fields: c ? Object.keys(c).filter((k) => k !== 'people' && (c as unknown as Record<string, unknown>)[k] != null) : [], people: c?.people?.length ?? 0, error: null as string | null };
      await this.audit.log(ctx, 'test_cbs', 'system', null, null, { cbs_id: cbsId, found: result.found });
      return result;
    } catch (e) {
      await this.audit.log(ctx, 'test_cbs', 'system', null, null, { cbs_id: cbsId, error: (e as Error).message });
      return { adapter: this.cbs.name, found: false, ms: Date.now() - started, name: null, customer_type: null, fields: [], people: 0, error: (e as Error).message };
    }
  }
}
