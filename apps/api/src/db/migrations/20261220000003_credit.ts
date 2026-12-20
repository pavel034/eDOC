import type { Knex } from 'knex';

function makerChecker(t: Knex.CreateTableBuilder, knex: Knex) {
  t.string('status', 20).notNullable().defaultTo('submitted');
  t.string('pending_action', 20);
  t.jsonb('pending');
  t.text('reject_reason');
  t.boolean('is_active').notNullable().defaultTo(true);
  t.integer('version').notNullable().defaultTo(1);
  t.integer('created_by').references('app_user.id');
  t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  t.integer('updated_by').references('app_user.id');
  t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  t.integer('verified_by').references('app_user.id');
  t.timestamp('verified_at', { useTz: true });
}

/**
 * Milestone 3 (Credit): a sanction carries its approval details, all its facilities
 * (main and inner limits), facility guarantors, securities and covenants, and goes
 * through maker/checker as one unit, like a customer.
 *
 * Children keep a `key` that is stable across changes, so later records (documents,
 * vault items) can point at a facility or security without breaking when a change is verified.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('facility_type', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.string('category', 20).notNullable(); // funded | non_funded
    t.string('banking_mode', 20).notNullable().defaultTo('both'); // conventional | islamic | both
    makerChecker(t, knex);
  });

  await knex.schema.createTable('covenant_type', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 300).notNullable();
    t.string('default_frequency', 20).notNullable().defaultTo('one_time');
    makerChecker(t, knex);
  });

  await knex.raw('CREATE SEQUENCE sanction_no_seq START 1');

  await knex.schema.createTable('sanction', (t) => {
    t.increments('id');
    t.string('sanction_no', 30).notNullable().unique(); // eDoc's own ID
    t.integer('customer_id').notNullable().references('customer.id');
    // approval
    t.string('approval_ref', 100);
    t.date('approval_date');
    t.string('approving_authority', 100);
    t.string('proposal_type', 20).notNullable().defaultTo('new'); // new | renewal | enhancement | reduction
    // sanction letter
    t.string('sanction_ref', 100).notNullable();
    t.date('sanction_date').notNullable();
    t.date('expiry_date');
    t.string('currency', 3).notNullable().defaultTo('BDT');
    t.integer('checklist_template_id').references('checklist_template.id');
    t.text('remarks');
    // lifecycle: sanctioned -> active -> closed
    t.string('lifecycle', 20).notNullable().defaultTo('sanctioned');
    t.date('activation_date');
    t.date('close_date');
    t.text('close_reason');
    // workflow
    t.string('status', 20).notNullable().defaultTo('draft'); // draft | submitted | verified | rejected
    t.string('pending_action', 20); // create | update | activate | close
    t.jsonb('pending');
    t.text('reject_reason');
    t.integer('version').notNullable().defaultTo(1);
    t.integer('created_by').references('app_user.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('updated_by').references('app_user.id');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('submitted_by').references('app_user.id');
    t.timestamp('submitted_at', { useTz: true });
    t.integer('verified_by').references('app_user.id');
    t.timestamp('verified_at', { useTz: true });
    t.index(['customer_id']);
    t.index(['status']);
    t.index(['expiry_date']);
  });

  await knex.schema.createTable('facility', (t) => {
    t.increments('id');
    t.integer('sanction_id').notNullable().references('sanction.id').onDelete('CASCADE');
    t.string('key', 40).notNullable();
    t.integer('parent_facility_id').references('facility.id').onDelete('CASCADE'); // inner limit of
    t.integer('facility_type_id').notNullable().references('facility_type.id');
    t.decimal('limit_amount', 18, 2).notNullable();
    t.decimal('rate_percent', 7, 3);
    t.decimal('margin_percent', 6, 2);
    t.integer('tenor_months');
    t.date('expiry_date');
    t.boolean('is_revolving').notNullable().defaultTo(false);
    t.string('purpose', 500);
    t.string('cbs_account_no', 50); // set at activation
    t.integer('sort_order').notNullable().defaultTo(0);
    t.unique(['sanction_id', 'key']);
  });

  await knex.schema.createTable('facility_guarantor', (t) => {
    t.increments('id');
    t.integer('facility_id').notNullable().references('facility.id').onDelete('CASCADE');
    t.string('kind', 20).notNullable().defaultTo('personal');
    t.string('name', 300).notNullable();
    t.string('nid', 30);
    t.decimal('guaranteed_amount', 18, 2);
  });

  await knex.schema.createTable('security', (t) => {
    t.increments('id');
    t.integer('sanction_id').notNullable().references('sanction.id').onDelete('CASCADE');
    t.integer('customer_id').notNullable().references('customer.id');
    t.string('key', 40).notNullable();
    t.integer('security_type_id').notNullable().references('security_type.id');
    t.string('charge_type', 30).notNullable(); // lien | hypothecation | registered_mortgage | equitable_mortgage | pledge | assignment | other
    t.string('description', 1000).notNullable();
    t.string('owner_name', 300);
    t.decimal('market_value', 18, 2);
    t.decimal('forced_sale_value', 18, 2);
    t.date('valuation_date');
    t.string('valuer', 200);
    t.string('location', 500);
    t.string('deed_no', 100);
    t.integer('sort_order').notNullable().defaultTo(0);
    t.unique(['sanction_id', 'key']);
    t.index(['customer_id']);
  });

  // A security can back several facilities.
  await knex.schema.createTable('security_facility', (t) => {
    t.integer('security_id').notNullable().references('security.id').onDelete('CASCADE');
    t.integer('facility_id').notNullable().references('facility.id').onDelete('CASCADE');
    t.primary(['security_id', 'facility_id']);
  });

  await knex.schema.createTable('covenant', (t) => {
    t.increments('id');
    t.integer('sanction_id').notNullable().references('sanction.id').onDelete('CASCADE');
    t.string('key', 40).notNullable();
    t.integer('covenant_type_id').notNullable().references('covenant_type.id');
    t.integer('facility_id').references('facility.id').onDelete('SET NULL');
    t.text('description');
    t.string('frequency', 20).notNullable(); // one_time | monthly | quarterly | half_yearly | yearly
    t.date('first_due_date');
    t.integer('sort_order').notNullable().defaultTo(0);
    t.unique(['sanction_id', 'key']);
  });

  // Rights for installations seeded before this milestone.
  const rights: Record<string, string[]> = {
    CAD_MAKER: ['sanctions.view', 'sanctions.maker'],
    CAD_CHECKER: ['sanctions.view', 'sanctions.checker'],
    BRANCH_RM: ['sanctions.view', 'sanctions.maker'],
    BRANCH_MANAGER: ['sanctions.view', 'sanctions.checker'],
    DM: ['sanctions.view'],
    AUDITOR: ['sanctions.view'],
    SYSADMIN: ['sanctions.view'],
  };
  for (const code of ['sanctions.view', 'sanctions.maker', 'sanctions.checker']) {
    await knex('permission').insert({ code, menu: 'Sanctions', action: code.split('.')[1] }).onConflict('code').ignore();
  }
  for (const [group, perms] of Object.entries(rights)) {
    const g = await knex('user_group').where({ code: group, is_system: true }).first();
    if (g) await knex('group_permission').insert(perms.map((p) => ({ group_id: g.id, permission_code: p }))).onConflict().ignore();
  }
  for (const list of ['facility-types', 'covenant-types']) {
    for (const action of ['view', 'maker', 'checker']) {
      const code = `setup.${list}.${action}`;
      await knex('permission').insert({ code, menu: `Setup: ${list}`, action }).onConflict('code').ignore();
      await knex.raw(
        `INSERT INTO group_permission (group_id, permission_code)
         SELECT group_id, ? FROM group_permission WHERE permission_code = ? ON CONFLICT DO NOTHING`,
        [code, `setup.branches.${action}`],
      );
    }
  }
  await knex('setting').insert({ key: 'sanction.number_prefix', value: JSON.stringify('SAN') }).onConflict('key').ignore();
}

export async function down(knex: Knex): Promise<void> {
  for (const t of ['covenant', 'security_facility', 'security', 'facility_guarantor', 'facility', 'sanction', 'covenant_type', 'facility_type']) {
    await knex.schema.dropTableIfExists(t);
  }
  await knex.raw('DROP SEQUENCE IF EXISTS sanction_no_seq');
}
