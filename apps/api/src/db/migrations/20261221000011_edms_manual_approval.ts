import type { Knex } from 'knex';

/** Approving a document by hand (setting its status) is off by default: approvals go through a workflow. */
export async function up(knex: Knex): Promise<void> {
  await knex('setting').insert({ key: 'edms.manual_approval', value: JSON.stringify(false) }).onConflict('key').ignore();
}

export async function down(knex: Knex): Promise<void> {
  await knex('setting').where({ key: 'edms.manual_approval' }).delete();
}
