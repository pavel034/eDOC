import type { Knex } from 'knex';

/**
 * Milestone 4 (Documentation and SSC).
 *
 * Each verified sanction gets one documentation record: its checklist, one line per
 * required document title (with optional sub-items, e.g. one per guarantor or policy),
 * linked to the facilities it covers. The checklist goes through maker/checker as one unit.
 * Once verified it is locked: a maker needs an edit request approved by a DM before
 * changing it, and the change is held until a checker verifies it.
 *
 * Files are stored on disk (UPLOAD_DIR); only their details are in the database.
 * Verified files are never deleted, so the archive stays complete.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('documentation', (t) => {
    t.increments('id');
    t.integer('sanction_id').notNullable().unique().references('sanction.id').onDelete('CASCADE');
    t.integer('checklist_template_id').references('checklist_template.id');
    t.integer('carried_from_documentation_id').references('documentation.id');
    t.text('remarks');
    t.string('status', 20).notNullable().defaultTo('draft'); // draft | submitted | verified | rejected
    t.jsonb('pending'); // a change to a verified checklist, held until verified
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
    t.index(['status']);
  });

  await knex.schema.createTable('doc_item', (t) => {
    t.increments('id');
    t.integer('documentation_id').notNullable().references('documentation.id').onDelete('CASCADE');
    t.string('key', 40).notNullable();
    t.integer('parent_item_id').references('doc_item.id').onDelete('CASCADE'); // sub-item of
    t.integer('document_title_id').references('document_title.id'); // main lines only
    t.string('label', 300); // sub-items: e.g. guarantor name or policy number
    t.boolean('mandatory').notNullable().defaultTo(true);
    t.string('status', 20).notNullable().defaultTo('pending'); // pending | obtained | deferred | waived | inadequate
    t.date('obtained_date');
    t.date('expiry_date');
    t.date('deferred_until');
    t.text('remarks');
    t.integer('carried_from_item_id').references('doc_item.id').onDelete('SET NULL');
    t.integer('sort_order').notNullable().defaultTo(0);
    t.unique(['documentation_id', 'key']);
    t.index(['status']);
    t.index(['expiry_date']);
    t.index(['deferred_until']);
  });

  // One document line can cover several facilities.
  await knex.schema.createTable('doc_item_facility', (t) => {
    t.integer('doc_item_id').notNullable().references('doc_item.id').onDelete('CASCADE');
    t.integer('facility_id').notNullable().references('facility.id').onDelete('CASCADE');
    t.primary(['doc_item_id', 'facility_id']);
  });

  // Status changes as verified by a checker: the deferral, waiver and inadequacy history.
  await knex.schema.createTable('doc_status_history', (t) => {
    t.increments('id');
    t.integer('documentation_id').notNullable().references('documentation.id').onDelete('CASCADE');
    t.string('item_key', 40).notNullable();
    t.string('from_status', 20);
    t.string('to_status', 20).notNullable();
    t.date('deferred_until');
    t.text('remarks');
    t.integer('made_by').references('app_user.id');
    t.integer('verified_by').references('app_user.id');
    t.timestamp('verified_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['documentation_id', 'item_key']);
  });

  await knex.schema.createTable('doc_file', (t) => {
    t.increments('id');
    t.integer('documentation_id').notNullable().references('documentation.id').onDelete('CASCADE');
    t.string('item_key', 40).notNullable();
    t.string('file_name', 255).notNullable();
    t.string('mime_type', 100).notNullable();
    t.integer('size_bytes').notNullable();
    t.string('sha256', 64).notNullable();
    t.string('storage_path', 500).notNullable(); // relative to UPLOAD_DIR
    t.boolean('is_verified').notNullable().defaultTo(false); // verified files are archived, never deleted
    t.integer('carried_from_file_id').references('doc_file.id').onDelete('SET NULL');
    t.integer('uploaded_by').references('app_user.id');
    t.timestamp('uploaded_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['documentation_id', 'item_key']);
  });

  // RM asks to change a verified checklist; a DM approves; the change then goes to a checker.
  await knex.schema.createTable('doc_edit_request', (t) => {
    t.increments('id');
    t.integer('documentation_id').notNullable().references('documentation.id').onDelete('CASCADE');
    t.text('reason').notNullable();
    t.string('status', 20).notNullable().defaultTo('requested'); // requested | approved | declined | completed | cancelled
    t.integer('requested_by').notNullable().references('app_user.id');
    t.timestamp('requested_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('decided_by').references('app_user.id');
    t.timestamp('decided_at', { useTz: true });
    t.text('decision_note');
    t.timestamp('completed_at', { useTz: true });
    t.index(['status']);
  });

  await knex.raw('CREATE SEQUENCE ssc_no_seq START 1');

  // Security Satisfaction Certificate, per sanction. Maker generates, checker verifies (issues).
  await knex.schema.createTable('ssc', (t) => {
    t.increments('id');
    t.string('ssc_no', 30).notNullable().unique();
    t.integer('sanction_id').notNullable().references('sanction.id').onDelete('CASCADE');
    t.integer('documentation_id').notNullable().references('documentation.id').onDelete('CASCADE');
    t.string('kind', 20).notNullable(); // clean | conditional
    t.integer('ssc_template_id').notNullable().references('ssc_template.id');
    t.date('ssc_date').notNullable();
    t.text('body').notNullable(); // wording as issued
    t.jsonb('outstanding').notNullable().defaultTo('[]'); // conditional: titles not obtained, with due dates
    t.string('status', 20).notNullable().defaultTo('submitted'); // submitted | verified | rejected | cancelled | superseded
    t.text('reject_reason');
    t.integer('version').notNullable().defaultTo(1);
    t.integer('created_by').references('app_user.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('verified_by').references('app_user.id');
    t.timestamp('verified_at', { useTz: true });
    t.index(['sanction_id']);
    t.index(['status']);
  });

  const perms: Array<[string, string]> = [
    ['documentation.view', 'view'], ['documentation.maker', 'maker'], ['documentation.checker', 'checker'],
    ['documentation.approve_edit', 'approve_edit'], ['ssc.maker', 'maker'], ['ssc.checker', 'checker'],
  ];
  for (const [code, action] of perms) {
    await knex('permission').insert({ code, menu: code.startsWith('ssc') ? 'SSC' : 'Documentation', action }).onConflict('code').ignore();
  }
  // Rights for installations seeded before this milestone.
  const rights: Record<string, string[]> = {
    CAD_MAKER: ['documentation.view', 'documentation.maker', 'ssc.maker'],
    CAD_CHECKER: ['documentation.view', 'documentation.checker', 'ssc.checker'],
    BRANCH_RM: ['documentation.view', 'documentation.maker'],
    BRANCH_MANAGER: ['documentation.view', 'documentation.checker'],
    DM: ['documentation.view', 'documentation.approve_edit'],
    AUDITOR: ['documentation.view'],
    SYSADMIN: ['documentation.view'],
  };
  for (const [group, codes] of Object.entries(rights)) {
    const g = await knex('user_group').where({ code: group, is_system: true }).first();
    if (g) await knex('group_permission').insert(codes.map((p) => ({ group_id: g.id, permission_code: p }))).onConflict().ignore();
  }
  for (const [key, value] of Object.entries({
    'ssc.number_prefix': 'SSC',
    'documents.max_file_mb': 20,
    'documents.allowed_types': ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff', 'doc', 'docx', 'xls', 'xlsx'],
  })) {
    await knex('setting').insert({ key, value: JSON.stringify(value) }).onConflict('key').ignore();
  }
}

export async function down(knex: Knex): Promise<void> {
  for (const t of ['ssc', 'doc_edit_request', 'doc_file', 'doc_status_history', 'doc_item_facility', 'doc_item', 'documentation']) {
    await knex.schema.dropTableIfExists(t);
  }
  await knex.raw('DROP SEQUENCE IF EXISTS ssc_no_seq');
}
