import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import type { RequestContext } from './auth-user';

const SECRET_FIELDS = new Set(['password_hash', 'password', 'token_hash', 'temporary_password']);

function scrub(value: unknown): unknown {
  if (value == null || typeof value !== 'object') return value ?? null;
  if (Array.isArray(value)) return value.map(scrub);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_FIELDS.has(k) ? '***' : v;
  }
  return out;
}

/** Writes who did what, when, from where, with the record before and after as JSON. */
@Injectable()
export class AuditService {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async log(
    ctx: RequestContext,
    action: string,
    entity: string,
    entityId: string | number | null,
    before: unknown,
    after: unknown,
    trx?: Knex.Transaction,
    username?: string,
  ): Promise<void> {
    await (trx ?? this.knex)('audit_log').insert({
      user_id: ctx.user?.id ?? null,
      username: ctx.user?.username ?? username ?? null,
      action,
      entity,
      entity_id: entityId == null ? null : String(entityId),
      before: before == null ? null : JSON.stringify(scrub(before)),
      after: after == null ? null : JSON.stringify(scrub(after)),
      ip: ctx.ip ?? null,
      user_agent: ctx.userAgent ?? null,
    });
  }
}
