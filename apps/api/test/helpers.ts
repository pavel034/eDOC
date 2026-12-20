import './env';
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import type { Knex } from 'knex';
import request from 'supertest';
import { createKnex } from '../src/db/knex';
import { seedBank } from '../src/db/seed';
import { createApp } from '../src/bootstrap';

export const TEST_DB = process.env.DATABASE_URL!;

export interface TestEnv {
  app: INestApplication;
  knex: Knex;
  http: () => ReturnType<typeof request>;
  close: () => Promise<void>;
}

/** Fresh schema, migrations and the SBAC seed, then the app on a random port. */
export async function setupTestEnv(): Promise<TestEnv> {
  const knex = createKnex(TEST_DB);
  await knex.raw('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await knex.migrate.latest();
  await seedBank(knex, 'sbac');
  // Most tests check lines of one picked template; the Annexure-1 templates that add themselves are tested in reference.test.ts.
  await knex('setting').where({ key: 'checklist.auto_templates' }).update({ value: JSON.stringify(false) });
  const app = await createApp();
  await app.init();
  const server = app.getHttpServer();
  return {
    app,
    knex,
    http: () => request(server),
    close: async () => {
      await app.close();
      await knex.destroy();
    },
  };
}

export const PASSWORD = 'Passw0rd#1';

/** Creates a ready-to-use local user directly in the database. */
export async function makeUser(
  knex: Knex,
  username: string,
  groupCodes: string[],
  opts: { branchCode?: string; email?: string } = {},
): Promise<number> {
  const branch = await knex('branch').where({ code: opts.branchCode ?? 'HO' }).first();
  const [u] = await knex('app_user')
    .insert({
      username,
      full_name: username,
      email: opts.email ?? `${username}@example.com`,
      password_hash: await bcrypt.hash(PASSWORD, 4),
      must_change_password: false,
      password_changed_at: knex.fn.now(),
      home_branch_id: branch.id,
    })
    .returning('id');
  for (const code of groupCodes) {
    const g = await knex('user_group').where({ code }).first();
    await knex('user_group_member').insert({ user_id: u.id, group_id: g.id });
  }
  return u.id;
}

export async function login(env: TestEnv, username: string, password = PASSWORD): Promise<string> {
  const res = await env.http().post('/api/auth/login').send({ username, password });
  if (res.status !== 200) throw new Error(`login ${username} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token;
}

export async function addBranch(knex: Knex, code: string, name: string): Promise<number> {
  const [b] = await knex('branch').insert({ code, name, status: 'verified', verified_at: knex.fn.now() }).returning('id');
  return b.id;
}
