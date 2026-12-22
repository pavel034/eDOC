import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import type { RequestContext } from '../common/auth-user';

/** Settings the sign-in page may show before anyone signs in. */
const PUBLIC_KEYS = ['bank.product_name', 'bank.tagline', 'bank.name', 'bank.short_name', 'bank.logo_url', 'bank.terminology', 'bank.banking_modes', 'auth.ad_enabled'];

@Injectable()
export class SettingsService {
  constructor(@Inject(KNEX) private readonly knex: Knex, private readonly audit: AuditService) {}

  async get<T>(key: string, fallback: T): Promise<T> {
    const row = await this.knex('setting').where({ key }).first();
    return row ? (row.value as T) : fallback;
  }

  async all(): Promise<Array<{ key: string; value: unknown; description: string | null; updated_at: string }>> {
    return this.knex('setting').orderBy('key');
  }

  async publicSettings(): Promise<Record<string, unknown>> {
    const rows = await this.knex('setting').whereIn('key', PUBLIC_KEYS);
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  async set(ctx: RequestContext, key: string, value: unknown) {
    const before = await this.knex('setting').where({ key }).first();
    if (!before) throw new NotFoundException(`No setting called ${key}`);
    const [after] = await this.knex('setting')
      .where({ key })
      .update({ value: JSON.stringify(value), updated_by: ctx.user?.id, updated_at: this.knex.fn.now() })
      .returning('*');
    await this.audit.log(ctx, 'update', 'setting', key, before, after);
    return after;
  }
}
