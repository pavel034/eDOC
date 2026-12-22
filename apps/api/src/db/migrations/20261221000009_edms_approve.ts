import type { Knex } from 'knex';

/** Marking a document approved or rejected becomes its own right; archive remembers the status to restore. */
export async function up(knex: Knex): Promise<void> {
  await knex('permission').insert({ code: 'edms.approve', menu: 'Documents', action: 'approve' }).onConflict('code').ignore();
  for (const group of ['SYSADMIN', 'CAD_CHECKER']) {
    const g = await knex('user_group').where({ code: group, is_system: true }).first();
    if (g) await knex('group_permission').insert({ group_id: g.id, permission_code: 'edms.approve' }).onConflict().ignore();
  }
  await knex.schema.alterTable('edms_document', (t) => t.string('status_before_archive', 30));
  await knex('edms_document').whereNotNull('archived_at').update({ status_before_archive: 'approved' });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('edms_document', (t) => t.dropColumn('status_before_archive'));
  await knex('group_permission').where({ permission_code: 'edms.approve' }).delete();
  await knex('permission').where({ code: 'edms.approve' }).delete();
}
