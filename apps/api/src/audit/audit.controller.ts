import { Controller, Get, Inject, Query } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { RequirePermissions } from '../common/decorators';

@Controller('audit')
export class AuditController {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  @RequirePermissions('audit.view')
  @Get()
  async list(
    @Query('entity') entity?: string,
    @Query('entityId') entityId?: string,
    @Query('userId') userId?: string,
    @Query('action') action?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    const size = Math.min(Math.max(parseInt(pageSize, 10) || 50, 1), 500);
    const p = Math.max(parseInt(page, 10) || 1, 1);
    const q = this.knex('audit_log');
    if (entity) q.where({ entity });
    if (entityId) q.where({ entity_id: entityId });
    if (userId) q.where({ user_id: Number(userId) });
    if (action) q.where({ action });
    if (from) q.where('at', '>=', from);
    if (to) q.where('at', '<', this.knex.raw("?::date + interval '1 day'", [to]));
    const [{ count }] = await q.clone().count<{ count: string }[]>('* as count');
    const rows = await q.orderBy('id', 'desc').limit(size).offset((p - 1) * size);
    return { total: Number(count), page: p, pageSize: size, rows };
  }
}
