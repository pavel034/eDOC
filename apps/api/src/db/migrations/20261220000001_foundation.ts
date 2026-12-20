import type { Knex } from 'knex';

/**
 * Milestone 1 (Foundation): users and access, audit log, settings and setup lists.
 *
 * Setup lists share the maker/checker columns added by `makerChecker()`:
 * a new or changed record waits in `pending` until a different user verifies it,
 * so live values never change without a checker.
 */
function makerChecker(t: Knex.CreateTableBuilder, knex: Knex) {
  t.string('status', 20).notNullable().defaultTo('submitted'); // submitted | verified | rejected
  t.string('pending_action', 20); // create | update | deactivate | activate
  t.jsonb('pending'); // proposed values for an update, kept apart from live values
  t.text('reject_reason');
  t.boolean('is_active').notNullable().defaultTo(true);
  t.integer('version').notNullable().defaultTo(1);
  t.integer('created_by').references('app_user.id');
  t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  t.integer('updated_by').references('app_user.id'); // maker of the pending change
  t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  t.integer('verified_by').references('app_user.id');
  t.timestamp('verified_at', { useTz: true });
}

export async function up(knex: Knex): Promise<void> {
  // ---- Users and access -------------------------------------------------
  await knex.schema.createTable('app_user', (t) => {
    t.increments('id');
    t.string('username', 100).notNullable();
    t.string('full_name', 200).notNullable();
    t.string('email', 200);
    t.string('mobile', 30);
    t.string('employee_id', 50);
    t.string('designation', 100);
    t.string('division', 100);
    t.string('location', 100);
    t.string('auth_source', 10).notNullable().defaultTo('local'); // local | ad
    t.string('password_hash', 200);
    t.boolean('must_change_password').notNullable().defaultTo(true);
    t.integer('failed_attempts').notNullable().defaultTo(0);
    t.timestamp('locked_at', { useTz: true });
    t.boolean('is_active').notNullable().defaultTo(true);
    t.integer('home_branch_id'); // FK added after branch exists
    t.timestamp('last_login_at', { useTz: true });
    t.timestamp('password_changed_at', { useTz: true });
    t.integer('created_by');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('CREATE UNIQUE INDEX app_user_username_uq ON app_user (lower(username))');

  await knex.schema.createTable('branch', (t) => {
    t.increments('id');
    t.string('code', 20).notNullable().unique();
    t.string('name', 200).notNullable();
    t.string('address', 500);
    t.boolean('is_head_office').notNullable().defaultTo(false);
    makerChecker(t, knex);
  });
  await knex.schema.alterTable('app_user', (t) => {
    t.foreign('home_branch_id').references('branch.id');
  });

  await knex.schema.createTable('user_group', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.text('description');
    t.boolean('all_branches').notNullable().defaultTo(false);
    t.boolean('is_system').notNullable().defaultTo(false);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('permission', (t) => {
    t.string('code', 100).primary();
    t.string('menu', 100).notNullable();
    t.string('action', 50).notNullable();
    t.string('description', 300);
  });

  await knex.schema.createTable('user_group_member', (t) => {
    t.integer('user_id').notNullable().references('app_user.id').onDelete('CASCADE');
    t.integer('group_id').notNullable().references('user_group.id').onDelete('CASCADE');
    t.primary(['user_id', 'group_id']);
  });

  await knex.schema.createTable('user_branch', (t) => {
    t.integer('user_id').notNullable().references('app_user.id').onDelete('CASCADE');
    t.integer('branch_id').notNullable().references('branch.id');
    t.primary(['user_id', 'branch_id']);
  });

  await knex.schema.createTable('group_permission', (t) => {
    t.integer('group_id').notNullable().references('user_group.id').onDelete('CASCADE');
    t.string('permission_code', 100).notNullable().references('permission.code').onDelete('CASCADE');
    t.primary(['group_id', 'permission_code']);
  });

  // Per-user exceptions on top of the user's groups: grant=true adds a right, false removes it.
  await knex.schema.createTable('user_permission', (t) => {
    t.integer('user_id').notNullable().references('app_user.id').onDelete('CASCADE');
    t.string('permission_code', 100).notNullable().references('permission.code').onDelete('CASCADE');
    t.boolean('grant').notNullable().defaultTo(true);
    t.primary(['user_id', 'permission_code']);
  });

  await knex.schema.createTable('password_reset', (t) => {
    t.increments('id');
    t.integer('user_id').notNullable().references('app_user.id').onDelete('CASCADE');
    t.string('token_hash', 128).notNullable().unique();
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('used_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // ---- System -------------------------------------------------------------
  await knex.schema.createTable('setting', (t) => {
    t.string('key', 100).primary();
    t.jsonb('value').notNullable();
    t.string('description', 300);
    t.integer('updated_by').references('app_user.id');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('audit_log', (t) => {
    t.bigIncrements('id');
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('user_id').references('app_user.id');
    t.string('username', 100);
    t.string('action', 50).notNullable();
    t.string('entity', 100).notNullable();
    t.string('entity_id', 100);
    t.jsonb('before');
    t.jsonb('after');
    t.string('ip', 64);
    t.string('user_agent', 300);
    t.index(['entity', 'entity_id']);
    t.index(['user_id', 'at']);
    t.index(['at']);
  });

  // Every email the system sends (or would send), for troubleshooting and the reminder log.
  await knex.schema.createTable('notification', (t) => {
    t.bigIncrements('id');
    t.string('channel', 20).notNullable().defaultTo('email');
    t.text('recipients').notNullable();
    t.string('subject', 300).notNullable();
    t.text('body').notNullable();
    t.string('status', 20).notNullable(); // sent | logged | failed
    t.text('error');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // ---- Setup lists (bank-specific data) -------------------------------------
  await knex.schema.createTable('code_type', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.string('applies_to', 50).notNullable().defaultTo('customer'); // customer | facility | security
    t.text('description');
    makerChecker(t, knex);
  });

  await knex.schema.createTable('code_value', (t) => {
    t.increments('id');
    t.integer('code_type_id').notNullable().references('code_type.id');
    t.string('code', 50).notNullable();
    t.string('name', 200).notNullable();
    t.integer('sort_order').notNullable().defaultTo(0);
    makerChecker(t, knex);
    t.unique(['code_type_id', 'code']);
  });

  await knex.schema.createTable('rating_type', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.jsonb('grades').notNullable().defaultTo('[]');
    t.integer('validity_months');
    makerChecker(t, knex);
  });

  await knex.schema.createTable('security_type', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.string('category', 30).notNullable(); // cash | property | charge | other
    t.text('description');
    makerChecker(t, knex);
  });

  await knex.schema.createTable('document_title', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 300).notNullable();
    t.string('category', 50).notNullable().defaultTo('general');
    t.boolean('has_expiry').notNullable().defaultTo(false);
    t.boolean('allows_sub_items').notNullable().defaultTo(false);
    makerChecker(t, knex);
  });

  await knex.schema.createTable('checklist_template', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.text('description');
    /** Ordered lines: [{ document_title_id, mandatory, note }]. Kept as one value so maker/checker covers the whole template. */
    t.jsonb('items').notNullable().defaultTo('[]');
    makerChecker(t, knex);
  });

  await knex.schema.createTable('reminder_rule', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.string('event_type', 50).notNullable();
    t.jsonb('lead_days').notNullable().defaultTo('[30,15,7]');
    t.jsonb('recipients').notNullable().defaultTo('[]');
    t.boolean('is_enabled').notNullable().defaultTo(true);
    makerChecker(t, knex);
  });

  await knex.schema.createTable('ssc_template', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.string('kind', 20).notNullable(); // clean | conditional
    t.text('body').notNullable();
    makerChecker(t, knex);
  });
}

export async function down(knex: Knex): Promise<void> {
  for (const t of [
    'ssc_template', 'reminder_rule', 'checklist_template', 'document_title', 'security_type',
    'rating_type', 'code_value', 'code_type', 'notification', 'audit_log', 'setting',
    'password_reset', 'user_permission', 'group_permission', 'user_branch', 'user_group_member',
    'permission', 'user_group',
  ]) {
    await knex.schema.dropTableIfExists(t);
  }
  await knex.schema.alterTable('app_user', (t) => t.dropForeign(['home_branch_id']));
  await knex.schema.dropTableIfExists('branch');
  await knex.schema.dropTableIfExists('app_user');
}
