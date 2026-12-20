import type { Knex } from 'knex';

/**
 * Reference lists from the bank's guidelines (CRM policy Annexure-1, Bangladesh Bank SBS 6th edition):
 * - code values get room for SBS names, their heading path and notes;
 * - document titles record where in the guidelines they come from;
 * - checklist templates can apply by themselves to a borrower type, facility type or security type,
 *   so a new checklist gathers the general, borrower, facility and security documents of Annexure-1.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('code_value', (t) => {
    t.string('name', 500).notNullable().alter();
    t.string('parent_code', 50);
    t.string('group_path', 500);
    t.text('notes');
  });
  await knex.schema.alterTable('document_title', (t) => {
    t.string('source_ref', 100);
  });
  await knex.schema.alterTable('checklist_template', (t) => {
    t.string('applies_to', 30).notNullable().defaultTo('manual'); // manual | always | customer_type | facility_type | security_type
    t.jsonb('applies_codes').notNullable().defaultTo('[]');
  });
  await knex('setting').insert({ key: 'checklist.auto_templates', value: JSON.stringify(true) }).onConflict('key').ignore();
}

export async function down(knex: Knex): Promise<void> {
  await knex('setting').where({ key: 'checklist.auto_templates' }).delete();
  await knex.schema.alterTable('checklist_template', (t) => { t.dropColumn('applies_to'); t.dropColumn('applies_codes'); });
  await knex.schema.alterTable('document_title', (t) => t.dropColumn('source_ref'));
  await knex.schema.alterTable('code_value', (t) => { t.dropColumn('parent_code'); t.dropColumn('group_path'); t.dropColumn('notes'); });
}
