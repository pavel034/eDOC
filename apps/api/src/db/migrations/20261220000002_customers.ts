import type { Knex } from 'knex';

/**
 * Milestone 2 (Customers): the customer record and everything on its tabs.
 *
 * A customer is verified as one unit: profile, branches, people, guarantors, codes,
 * ratings and CIB reports. Until the first verification the maker edits the live rows.
 * After that the record is locked: a change is held as a whole snapshot in
 * `customer.pending` and replaces the live rows only when a different user verifies it.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw('CREATE SEQUENCE customer_no_seq START 1');

  await knex.schema.createTable('customer_group', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.text('description');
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
  });

  await knex.schema.createTable('customer', (t) => {
    t.increments('id');
    t.string('customer_no', 30).notNullable().unique(); // eDoc's own unique ID, never changes
    t.string('cbs_id', 50); // core banking customer ID; empty while the customer has a temporary ID
    t.string('name', 300).notNullable();
    t.string('customer_type', 30).notNullable(); // individual | proprietorship | partnership | company | other
    t.string('banking_mode', 20).notNullable().defaultTo('conventional'); // conventional | islamic
    t.integer('branch_id').notNullable().references('branch.id'); // home branch
    t.integer('rm_user_id').references('app_user.id');
    t.integer('customer_group_id').references('customer_group.id');
    t.string('address', 500);
    t.string('phone', 50);
    t.string('email', 200);
    t.string('tin', 50);
    t.string('bin_vat', 50);
    t.string('trade_license_no', 100);
    t.date('trade_license_expiry');
    t.string('registration_no', 100);
    t.date('incorporation_date');
    t.string('business_nature', 300);
    t.text('remarks');
    // workflow
    t.string('status', 20).notNullable().defaultTo('draft'); // draft | submitted | verified | rejected
    t.string('pending_action', 20); // create | update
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
    t.index(['branch_id']);
    t.index(['status']);
  });
  await knex.raw('CREATE UNIQUE INDEX customer_cbs_id_uq ON customer (cbs_id) WHERE cbs_id IS NOT NULL');
  await knex.raw('CREATE INDEX customer_name_idx ON customer (lower(name))');

  // Other branches the customer banks with.
  await knex.schema.createTable('customer_branch', (t) => {
    t.integer('customer_id').notNullable().references('customer.id').onDelete('CASCADE');
    t.integer('branch_id').notNullable().references('branch.id');
    t.primary(['customer_id', 'branch_id']);
    t.index(['branch_id']);
  });

  await knex.schema.createTable('customer_person', (t) => {
    t.increments('id');
    t.integer('customer_id').notNullable().references('customer.id').onDelete('CASCADE');
    t.string('role', 30).notNullable(); // proprietor | owner | director | partner | signatory | nominee
    t.string('name', 300).notNullable();
    t.string('nid', 30);
    t.string('passport_no', 30);
    t.date('date_of_birth');
    t.string('father_name', 300);
    t.string('mother_name', 300);
    t.string('designation', 100);
    t.decimal('share_percent', 6, 2);
    t.string('address', 500);
    t.string('phone', 50);
    t.boolean('is_signatory').notNullable().defaultTo(false);
    t.integer('sort_order').notNullable().defaultTo(0);
    t.index(['customer_id']);
    t.index(['nid']);
  });

  await knex.schema.createTable('guarantor', (t) => {
    t.increments('id');
    t.integer('customer_id').notNullable().references('customer.id').onDelete('CASCADE');
    t.string('kind', 20).notNullable().defaultTo('personal'); // personal | corporate
    t.string('name', 300).notNullable();
    t.string('nid', 30);
    t.string('relationship', 100);
    t.string('address', 500);
    t.string('phone', 50);
    t.decimal('net_worth', 18, 2);
    t.integer('sort_order').notNullable().defaultTo(0);
    t.index(['customer_id']);
  });

  await knex.schema.createTable('customer_code', (t) => {
    t.integer('customer_id').notNullable().references('customer.id').onDelete('CASCADE');
    t.integer('code_type_id').notNullable().references('code_type.id');
    t.integer('code_value_id').notNullable().references('code_value.id');
    t.primary(['customer_id', 'code_type_id']);
  });

  await knex.schema.createTable('customer_rating', (t) => {
    t.increments('id');
    t.integer('customer_id').notNullable().references('customer.id').onDelete('CASCADE');
    t.integer('rating_type_id').notNullable().references('rating_type.id');
    t.string('grade', 50).notNullable();
    t.decimal('score', 8, 2);
    t.date('rated_on').notNullable();
    t.date('valid_until');
    t.index(['customer_id']);
    t.index(['valid_until']);
  });

  await knex.schema.createTable('cib_report', (t) => {
    t.increments('id');
    t.integer('customer_id').notNullable().references('customer.id').onDelete('CASCADE');
    t.string('subject_name', 300).notNullable(); // the customer or one of its people
    t.date('inquiry_date');
    t.date('report_date').notNullable();
    t.string('classification', 10).notNullable(); // STD | SMA | SS | DF | BL | NIL
    t.decimal('outstanding', 18, 2);
    t.decimal('overdue', 18, 2);
    t.date('expiry_date');
    t.text('remarks');
    t.index(['customer_id']);
    t.index(['expiry_date']);
  });

  // Installations seeded before this milestone: give the installed groups the new customer rights.
  // (New installations get them from the bank seed.)
  const rights: Record<string, string[]> = {
    CAD_MAKER: ['customers.view', 'customers.maker', 'customers.cbs_lookup'],
    CAD_CHECKER: ['customers.view', 'customers.checker'],
    BRANCH_RM: ['customers.view', 'customers.maker', 'customers.cbs_lookup'],
    BRANCH_MANAGER: ['customers.view', 'customers.checker'],
    DM: ['customers.view'],
    AUDITOR: ['customers.view'],
    SYSADMIN: ['customers.view'],
  };
  const codes = [...new Set(Object.values(rights).flat())];
  await knex('permission')
    .insert(codes.map((code) => ({ code, menu: 'Customers', action: code.split('.')[1] })))
    .onConflict('code')
    .ignore();
  for (const [group, perms] of Object.entries(rights)) {
    const g = await knex('user_group').where({ code: group, is_system: true }).first();
    if (g) await knex('group_permission').insert(perms.map((p) => ({ group_id: g.id, permission_code: p }))).onConflict().ignore();
  }
  // The new "Group concerns" setup list: same rights as each group already has on Branches.
  for (const action of ['view', 'maker', 'checker']) {
    const code = `setup.customer-groups.${action}`;
    await knex('permission').insert({ code, menu: 'Setup: Group concerns', action }).onConflict('code').ignore();
    await knex.raw(
      `INSERT INTO group_permission (group_id, permission_code)
       SELECT group_id, ? FROM group_permission WHERE permission_code = ? ON CONFLICT DO NOTHING`,
      [code, `setup.branches.${action}`],
    );
  }
  await knex('setting').insert({ key: 'customer.number_prefix', value: JSON.stringify('CUS') }).onConflict('key').ignore();
}

export async function down(knex: Knex): Promise<void> {
  for (const t of ['cib_report', 'customer_rating', 'customer_code', 'guarantor', 'customer_person', 'customer_branch', 'customer', 'customer_group']) {
    await knex.schema.dropTableIfExists(t);
  }
  await knex.raw('DROP SEQUENCE IF EXISTS customer_no_seq');
}
