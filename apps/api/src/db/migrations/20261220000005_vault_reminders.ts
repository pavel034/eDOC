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
 * Milestone 5: vault, reminders, dashboard and reports.
 *
 * Vault: a vault file is one physical packet of a checklist's documents, kept at a vault
 * location. Every movement (safe-in, temporary out, return, final release) is made by a
 * maker and verified by a checker; a requisition is a branch's request to take a file out.
 *
 * Reminders: the worker scans expiry and due dates each morning against the reminder rules
 * and logs every reminder it sends, so none is sent twice.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('vault_location', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.integer('branch_id').references('branch.id');
    t.text('description');
    makerChecker(t, knex);
  });

  await knex.raw('CREATE SEQUENCE vault_file_no_seq START 1');

  await knex.schema.createTable('vault_file', (t) => {
    t.increments('id');
    t.string('file_no', 30).notNullable().unique();
    t.integer('documentation_id').notNullable().references('documentation.id').onDelete('CASCADE');
    t.integer('location_id').notNullable().references('vault_location.id');
    t.string('shelf', 100); // rack / shelf / box
    t.string('description', 500).notNullable();
    t.jsonb('item_keys').notNullable().defaultTo('[]'); // checklist lines kept in this packet
    t.string('status', 20).notNullable().defaultTo('pending_in'); // pending_in | in_vault | temp_out | released
    t.string('holder', 300); // who has it while out
    t.date('due_back_date');
    t.integer('created_by').references('app_user.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['documentation_id']);
    t.index(['status']);
  });

  await knex.schema.createTable('vault_movement', (t) => {
    t.increments('id');
    t.integer('vault_file_id').notNullable().references('vault_file.id').onDelete('CASCADE');
    t.string('type', 20).notNullable(); // safe_in | requisition | temp_out | return | final_release
    t.string('status', 20).notNullable(); // requested | submitted | verified | rejected | declined | fulfilled | cancelled
    t.date('movement_date').notNullable();
    t.string('purpose', 1000);
    t.string('handed_to', 300);
    t.date('expected_return_date');
    t.integer('requisition_id').references('vault_movement.id');
    t.text('remarks');
    t.text('reject_reason');
    t.integer('created_by').references('app_user.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('verified_by').references('app_user.id');
    t.timestamp('verified_at', { useTz: true });
    t.index(['vault_file_id']);
    t.index(['status']);
    t.index(['movement_date']);
  });

  // Reminder rules can name document titles, so the bank can add rules such as
  // "Fitness certificate expiry" or "Ground rent payment" without code changes.
  await knex.schema.alterTable('reminder_rule', (t) => {
    t.jsonb('title_codes').notNullable().defaultTo('[]');
  });

  await knex.schema.createTable('reminder_log', (t) => {
    t.bigIncrements('id');
    t.integer('rule_id').notNullable().references('reminder_rule.id').onDelete('CASCADE');
    t.string('entity_kind', 30).notNullable();
    t.integer('entity_id').notNullable();
    t.date('due_date').notNullable();
    t.integer('lead_days').notNullable();
    t.text('recipients').notNullable();
    t.string('subject_line', 500).notNullable();
    t.integer('customer_id').references('customer.id').onDelete('SET NULL');
    t.timestamp('sent_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['rule_id', 'entity_kind', 'entity_id', 'due_date', 'lead_days']);
    t.index(['sent_at']);
  });

  await knex.schema.createTable('reminder_run', (t) => {
    t.increments('id');
    t.date('run_date').notNullable();
    t.string('trigger', 20).notNullable(); // schedule | manual
    t.timestamp('started_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('finished_at', { useTz: true });
    t.integer('reminders').notNullable().defaultTo(0);
    t.integer('emails').notNullable().defaultTo(0);
    t.text('error');
    t.integer('run_by').references('app_user.id');
    t.index(['run_date']);
  });

  const perms: Array<[string, string, string]> = [
    ['vault.view', 'Vault', 'view'], ['vault.request', 'Vault', 'request'], ['vault.maker', 'Vault', 'maker'], ['vault.checker', 'Vault', 'checker'],
    ['reports.view', 'Reports', 'view'], ['reminders.view', 'Reminders', 'view'], ['reminders.run', 'Reminders', 'run'],
  ];
  for (const [code, menu, action] of perms) await knex('permission').insert({ code, menu, action }).onConflict('code').ignore();
  const rights: Record<string, string[]> = {
    CAD_MAKER: ['vault.view', 'vault.maker', 'reports.view', 'reminders.view'],
    CAD_CHECKER: ['vault.view', 'vault.checker', 'reports.view', 'reminders.view'],
    BRANCH_RM: ['vault.view', 'vault.request', 'reports.view'],
    BRANCH_MANAGER: ['vault.view', 'vault.request', 'reports.view'],
    DM: ['vault.view', 'reports.view'],
    AUDITOR: ['vault.view', 'reports.view', 'reminders.view'],
    SYSADMIN: ['reports.view', 'reminders.view', 'reminders.run'],
  };
  for (const [group, codes] of Object.entries(rights)) {
    const g = await knex('user_group').where({ code: group, is_system: true }).first();
    if (g) await knex('group_permission').insert(codes.map((p) => ({ group_id: g.id, permission_code: p }))).onConflict().ignore();
  }
  for (const action of ['view', 'maker', 'checker']) {
    const code = `setup.vault-locations.${action}`;
    await knex('permission').insert({ code, menu: 'Setup: vault-locations', action }).onConflict('code').ignore();
    await knex.raw(
      `INSERT INTO group_permission (group_id, permission_code)
       SELECT group_id, ? FROM group_permission WHERE permission_code = ? ON CONFLICT DO NOTHING`,
      [code, `setup.branches.${action}`],
    );
  }
  for (const [key, value] of Object.entries({
    'vault.file_prefix': 'VLT',
    'dashboard.expiry_window_days': 30,
    'security.revaluation_months': 36,
    'reminders.run_time': '08:00',
  })) {
    await knex('setting').insert({ key, value: JSON.stringify(value) }).onConflict('key').ignore();
  }
  // A starting vault location at Head Office, so installs seeded before this milestone can safe-in at once.
  const ho = await knex('branch').where({ is_head_office: true }).first();
  if (ho) {
    await knex('vault_location')
      .insert({ code: 'HO-VAULT', name: 'Head Office vault', branch_id: ho.id, status: 'verified', verified_at: knex.fn.now() })
      .onConflict('code').ignore();
  }
}

export async function down(knex: Knex): Promise<void> {
  for (const t of ['reminder_run', 'reminder_log', 'vault_movement', 'vault_file', 'vault_location']) await knex.schema.dropTableIfExists(t);
  await knex.schema.alterTable('reminder_rule', (t) => t.dropColumn('title_codes'));
  await knex.raw('DROP SEQUENCE IF EXISTS vault_file_no_seq');
}
