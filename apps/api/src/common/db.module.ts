import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX, createKnex } from '../db/knex';

@Global()
@Module({
  providers: [{ provide: KNEX, useFactory: () => createKnex() }],
  exports: [KNEX],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}
  async onApplicationShutdown() {
    await this.knex.destroy();
  }
}
