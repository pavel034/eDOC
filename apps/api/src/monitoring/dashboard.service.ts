import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import type { AuthUser, RequestContext } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import { EVENT_LABELS, ExpiryService } from './expiry.service';
import { addDays, bankToday } from './dates';

/**
 * The dashboard: expiry and due lists (overdue and within the window), records not verified
 * yet, and work waiting for the signed-in user. Everything respects the user's branches.
 */
@Injectable()
export class DashboardService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly expiry: ExpiryService,
    private readonly settings: SettingsService,
  ) {}

  private scope(q: Knex.QueryBuilder, user: AuthUser) {
    if (user.branchIds === 'all') return q;
    const ids = user.branchIds.length ? user.branchIds : [-1];
    return q.where((w) =>
      w.whereIn('c.branch_id', ids).orWhereExists(this.knex('customer_branch as cb').whereRaw('cb.customer_id = c.id').whereIn('cb.branch_id', ids)),
    );
  }

  private async count(q: Knex.QueryBuilder, user: AuthUser) {
    this.scope(q, user);
    const [{ n }] = await q.count<{ n: string }[]>('* as n');
    return Number(n);
  }

  async get(ctx: RequestContext, windowDays?: number) {
    const user = ctx.user!;
    const has = (p: string) => user.permissions.has(p);
    const today = bankToday();
    const window = windowDays ?? Number(await this.settings.get('dashboard.expiry_window_days', 30));
    const events = Object.keys(EVENT_LABELS).filter((e) => (e === 'vault_return_due' ? has('vault.view') : e.startsWith('sanction') || e === 'covenant_due' || e === 'valuation_due' ? has('sanctions.view') : e === 'cib_expiry' || e === 'rating_expiry' ? has('customers.view') : has('documentation.view')));
    const rows = events.length ? await this.expiry.find({ events, from: null, to: addDays(today, window), user }) : [];
    const expiry = events.map((e) => {
      const list = rows.filter((r) => r.event === e);
      return { event: e, label: EVENT_LABELS[e], overdue: list.filter((r) => r.due_date < today).length, upcoming: list.filter((r) => r.due_date >= today).length, rows: list.slice(0, 100) };
    });

    const unverified: Record<string, number> = {};
    const waiting: Record<string, number> = {};
    if (has('customers.view')) {
      unverified.customers = await this.count(this.knex('customer as c').whereNull('c.verified_at'), user);
      unverified.customer_changes = await this.count(this.knex('customer as c').whereNotNull('c.verified_at').whereNotNull('c.pending'), user);
      waiting.customers = await this.count(this.knex('customer as c').where('c.status', 'submitted'), user);
    }
    if (has('sanctions.view')) {
      unverified.sanctions = await this.count(this.knex('sanction as s').join('customer as c', 'c.id', 's.customer_id').whereNull('s.verified_at'), user);
      waiting.sanctions = await this.count(this.knex('sanction as s').join('customer as c', 'c.id', 's.customer_id').where('s.status', 'submitted'), user);
      unverified.sanctions_without_checklist = await this.count(
        this.knex('sanction as s').join('customer as c', 'c.id', 's.customer_id').whereNotNull('s.verified_at').whereNot('s.lifecycle', 'closed')
          .whereNotExists(this.knex('documentation as d').whereRaw('d.sanction_id = s.id')), user);
    }
    if (has('documentation.view')) {
      const docs = () => this.knex('documentation as d').join('sanction as s', 's.id', 'd.sanction_id').join('customer as c', 'c.id', 's.customer_id');
      unverified.documentation = await this.count(docs().whereNull('d.verified_at'), user);
      waiting.documentation = await this.count(docs().where('d.status', 'submitted'), user);
      waiting.edit_requests = await this.count(docs().join('doc_edit_request as r', 'r.documentation_id', 'd.id').where('r.status', 'requested'), user);
      waiting.ssc = await this.count(docs().join('ssc as x', 'x.documentation_id', 'd.id').where('x.status', 'submitted'), user);
    }
    if (has('vault.view')) {
      const files = () => this.knex('vault_file as v').join('documentation as d', 'd.id', 'v.documentation_id').join('sanction as s', 's.id', 'd.sanction_id').join('customer as c', 'c.id', 's.customer_id');
      waiting.vault_movements = await this.count(files().join('vault_movement as m', 'm.vault_file_id', 'v.id').where('m.status', 'submitted'), user);
      waiting.vault_requisitions = await this.count(files().join('vault_movement as m', 'm.vault_file_id', 'v.id').where('m.status', 'requested'), user);
    }
    return { today, window_days: window, expiry, unverified, waiting };
  }
}
