import { Controller, Get, Inject } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from './db/knex';
import { Public } from './common/decorators';

@Controller('health')
export class HealthController {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  @Public()
  @Get()
  async health() {
    await this.knex.raw('select 1');
    return { status: 'ok' };
  }
}
