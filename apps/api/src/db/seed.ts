import * as bcrypt from 'bcryptjs';
import * as fs from 'fs';
import * as path from 'path';
import type { Knex } from 'knex';
import { config } from '../config';
import { PERMISSIONS } from '../common/permissions';
import { SETUP_LISTS } from '../setup/registry';

/**
 * Bank seed file: everything that makes an installation belong to one bank.
 * See seeds/banks/sbac.json. A new bank copies that file and changes the values.
 */
export interface BankSeed {
  settings: Record<string, unknown>;
  branches: Array<Record<string, unknown>>;
  groups: Array<{ code: string; name: string; description?: string; all_branches?: boolean; permissions: string[] }>;
  lists?: Record<string, Array<Record<string, unknown>>>;
  codeValues?: Record<string, Array<{ code: string; name: string }>>;
}

/** Keep the permission table in step with the catalogue in code. Safe to run on every start. */
export async function syncPermissions(knex: Knex): Promise<void> {
  await knex('permission')
    .insert(PERMISSIONS.map(({ code, menu, action, description }) => ({ code, menu, action, description })))
    .onConflict('code')
    .merge();
}

function resolveSeedFile(bank: string): string {
  const candidates = [
    config.seedDir && path.join(config.seedDir, `${bank}.json`),
    path.resolve(process.cwd(), 'seeds/banks', `${bank}.json`),
    path.resolve(process.cwd(), '../../seeds/banks', `${bank}.json`),
    path.resolve(__dirname, '../../../../seeds/banks', `${bank}.json`),
  ].filter(Boolean) as string[];
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) throw new Error(`Bank seed "${bank}" not found. Looked in: ${candidates.join(', ')}`);
  return found;
}

/** Expand "setup.*.view" style wildcards against the permission catalogue. */
export function expandPermissions(patterns: string[]): string[] {
  const out = new Set<string>();
  for (const p of patterns) {
    const re = new RegExp('^' + p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    PERMISSIONS.filter((d) => re.test(d.code)).forEach((d) => out.add(d.code));
  }
  return [...out];
}

/**
 * Load a bank seed. Idempotent: existing rows (matched by code or key) are left alone,
 * so it is safe to re-run after an upgrade to pick up new defaults.
 */
export async function seedBank(knex: Knex, bank = config.bankSeed, file?: string): Promise<void> {
  const seed: BankSeed = JSON.parse(fs.readFileSync(file ?? resolveSeedFile(bank), 'utf8'));
  await syncPermissions(knex);
  const verified = { status: 'verified', verified_at: knex.fn.now() };

  for (const [key, value] of Object.entries(seed.settings)) {
    await knex('setting').insert({ key, value: JSON.stringify(value) }).onConflict('key').ignore();
  }

  for (const b of seed.branches) {
    await knex('branch').insert({ ...b, ...verified }).onConflict('code').ignore();
  }

  for (const [listKey, rows] of Object.entries(seed.lists ?? {})) {
    const spec = SETUP_LISTS.find((l) => l.key === listKey);
    if (!spec) throw new Error(`Unknown setup list in seed: ${listKey}`);
    for (const row of rows) {
      const data: Record<string, unknown> = { ...row, ...verified };
      for (const f of spec.fields) {
        if (f.type === 'json' && data[f.name] !== undefined) data[f.name] = JSON.stringify(data[f.name]);
      }
      await knex(spec.table).insert(data).onConflict(spec.unique).ignore();
    }
  }

  for (const [typeCode, values] of Object.entries(seed.codeValues ?? {})) {
    const type = await knex('code_type').where({ code: typeCode }).first();
    if (!type) throw new Error(`Seed code values refer to unknown code type ${typeCode}`);
    let order = 0;
    for (const v of values) {
      await knex('code_value')
        .insert({ code_type_id: type.id, code: v.code, name: v.name, sort_order: (order += 10), ...verified })
        .onConflict(['code_type_id', 'code'])
        .ignore();
    }
  }

  for (const g of seed.groups) {
    const [row] = await knex('user_group')
      .insert({ code: g.code, name: g.name, description: g.description ?? null, all_branches: !!g.all_branches, is_system: true })
      .onConflict('code')
      .ignore()
      .returning('id');
    if (row) {
      const perms = expandPermissions(g.permissions);
      if (perms.length) {
        await knex('group_permission').insert(perms.map((p) => ({ group_id: row.id, permission_code: p }))).onConflict().ignore();
      }
    }
  }

  // First administrator, who must change the password at first sign-in.
  const existing = await knex('app_user').whereRaw('lower(username) = lower(?)', [config.admin.username]).first();
  if (!existing) {
    const ho = await knex('branch').where({ is_head_office: true }).first();
    const [admin] = await knex('app_user')
      .insert({
        username: config.admin.username,
        full_name: 'System Administrator',
        email: config.admin.email,
        auth_source: 'local',
        password_hash: await bcrypt.hash(config.admin.password, 10),
        must_change_password: true,
        home_branch_id: ho?.id ?? null,
      })
      .returning('id');
    const adminGroup = await knex('user_group').where({ code: 'SYSADMIN' }).first();
    if (adminGroup) await knex('user_group_member').insert({ user_id: admin.id, group_id: adminGroup.id });
  }
}
