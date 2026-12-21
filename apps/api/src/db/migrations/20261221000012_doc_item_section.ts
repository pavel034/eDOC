import type { Knex } from 'knex';

/**
 * CRM policy (Annexure-1): documentation is required in general, for the borrower, per facility and per collateral.
 * Each checklist line now records which of these it belongs to, and for a facility or collateral, which one.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('doc_item', (t) => {
    t.string('section', 20); // general | borrower | facility | security (null: older lines, shown as general)
    t.string('section_ref', 40); // facility or security key
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('doc_item', (t) => {
    t.dropColumn('section');
    t.dropColumn('section_ref');
  });
}
