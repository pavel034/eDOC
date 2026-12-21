import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import type { RequestContext } from '../common/auth-user';
import { KNEX } from '../db/knex';
import { CustomersService } from '../customers/customers.service';
import { SanctionsService } from '../sanctions/sanctions.service';
import { EdmsService } from './edms.service';

/** In-app notifications, and the search box in the top bar that looks across documents, customers and sanctions. */
@Injectable()
export class InboxService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly edms: EdmsService,
    private readonly customers: CustomersService,
    private readonly sanctions: SanctionsService,
  ) {}

  async list(ctx: RequestContext, unreadOnly: boolean) {
    const q = this.knex('inbox_notification').where({ user_id: ctx.user!.id });
    if (unreadOnly) q.whereNull('read_at');
    const rows = await q.clone().orderBy('id', 'desc').limit(50);
    const [{ n }] = await this.knex('inbox_notification').where({ user_id: ctx.user!.id }).whereNull('read_at').count<{ n: string }[]>('* as n');
    return { unread: Number(n), rows };
  }

  async markRead(ctx: RequestContext, id?: number) {
    const q = this.knex('inbox_notification').where({ user_id: ctx.user!.id }).whereNull('read_at');
    if (id) q.where({ id });
    await q.update({ read_at: this.knex.fn.now() });
    return this.list(ctx, false);
  }

  /** Adds a notification for each user. Other modules call this. */
  async notify(userIds: number[], n: { kind?: string; title: string; body?: string; link?: string }, trx: Knex | Knex.Transaction = this.knex) {
    const ids = [...new Set(userIds)].filter(Boolean);
    if (!ids.length) return;
    await trx('inbox_notification').insert(ids.map((user_id) => ({ user_id, kind: n.kind ?? 'info', title: n.title.slice(0, 300), body: n.body ?? null, link: n.link ?? null })));
  }

  async globalSearch(ctx: RequestContext, q: string) {
    const text = q.trim();
    if (text.length < 2) return { documents: [], customers: [], sanctions: [] };
    const has = (p: string) => ctx.user!.permissions.has(p);
    const documents = has('edms.view') ? (await this.edms.list(ctx, { q: text, pageSize: 8 })).rows.map((r) => ({ id: r.id, doc_no: r.doc_no, title: r.title, category: r.category })) : [];
    const customers = has('customers.view') ? (await this.customers.list(ctx, { q: text, pageSize: 5 })).rows.map((r) => ({ id: r.id, customer_no: r.customer_no, name: r.name })) : [];
    const sanctions = has('sanctions.view') ? (await this.sanctions.list(ctx, { q: text, pageSize: 5 })).rows.map((r) => ({ id: r.id, sanction_no: r.sanction_no, customer_name: r.customer_name })) : [];
    return { documents, customers, sanctions };
  }
}
