import type { Knex } from 'knex';

/** Milestone 6: the System check screen (go-live readiness and integration tests). */
export async function up(knex: Knex): Promise<void> {
  await knex('permission').insert({ code: 'system.check', menu: 'System check', action: 'view' }).onConflict('code').ignore();
  const g = await knex('user_group').where({ code: 'SYSADMIN', is_system: true }).first();
  if (g) await knex('group_permission').insert({ group_id: g.id, permission_code: 'system.check' }).onConflict().ignore();
}

export async function down(knex: Knex): Promise<void> {
  await knex('group_permission').where({ permission_code: 'system.check' }).delete();
  await knex('permission').where({ code: 'system.check' }).delete();
}
