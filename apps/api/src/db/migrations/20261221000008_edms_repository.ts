import type { Knex } from 'knex';

const CATEGORIES: Array<[string, string, string]> = [
  ['INCOMING', 'Incoming Correspondence', 'internal'],
  ['OUTGOING', 'Outgoing Correspondence', 'internal'],
  ['OFFICE_ORDER', 'Internal Office Orders', 'internal'],
  ['CIRCULAR', 'Circulars and Notifications', 'public'],
  ['REGULATORY', 'Regulatory Instructions', 'internal'],
  ['BB_CORRESPONDENCE', 'Bangladesh Bank Correspondence', 'internal'],
  ['BOARD', 'Board and Committee Documents', 'confidential'],
  ['AUDIT', 'Audit and Compliance Reports', 'confidential'],
  ['CREDIT_CIB', 'Credit and CIB Documents', 'confidential'],
  ['FIN_MIS', 'Financial and MIS Reports', 'internal'],
  ['HR_ADMIN', 'HR and Administrative Documents', 'confidential'],
  ['LEGAL', 'Legal Documents', 'confidential'],
  ['POLICY', 'Policies and Procedures', 'internal'],
  ['RESTRICTED', 'Confidential and Restricted Documents', 'restricted'],
];

const DEPARTMENTS: Array<[string, string]> = [
  ['CAD', 'Credit Administration'], ['CRM', 'Credit Risk Management'], ['ICC', 'Internal Control and Compliance'],
  ['HR', 'Human Resources'], ['FAD', 'Finance and Accounts'], ['ITD', 'Information Technology'], ['LEGAL', 'Legal Affairs'],
  ['BOARD', 'Board Secretariat'], ['GSD', 'General Services'], ['TREASURY', 'Treasury'], ['IBD', 'International Banking'], ['AML', 'Anti-Money Laundering'],
];

/**
 * EDMS phase 1: departments, document categories, the document repository with versions, extracted text for full-text
 * search, document-level access for confidential and restricted documents, a view/download log, saved searches and
 * in-app notifications.
 */
export async function up(knex: Knex): Promise<void> {
  const mc = (t: Knex.CreateTableBuilder) => {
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
  };

  await knex.schema.createTable('department', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.text('description');
    mc(t);
  });
  await knex.schema.alterTable('app_user', (t) => t.integer('department_id').references('department.id'));

  await knex.schema.createTable('document_category', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.integer('parent_id').references('document_category.id');
    t.string('default_confidentiality', 20).notNullable().defaultTo('internal'); // public | internal | confidential | restricted
    t.integer('retention_years');
    t.text('description');
    t.integer('sort_order');
    mc(t);
  });

  await knex.raw('CREATE SEQUENCE IF NOT EXISTS edms_doc_no_seq');
  await knex.schema.createTable('edms_document', (t) => {
    t.increments('id');
    t.string('doc_no', 30).notNullable().unique();
    t.string('title', 500).notNullable();
    t.string('subject', 1000);
    t.text('description');
    t.integer('category_id').notNullable().references('document_category.id');
    t.jsonb('tags').notNullable().defaultTo('[]');
    t.integer('department_id').references('department.id');
    t.integer('branch_id').references('branch.id');
    t.integer('owner_id').notNullable().references('app_user.id');
    t.integer('responsible_user_id').references('app_user.id');
    t.date('document_date');
    t.string('reference_no', 200);
    t.string('status', 30).notNullable().defaultTo('draft'); // draft | under_review | pending_approval | approved | rejected | archived
    t.string('confidentiality', 20).notNullable().defaultTo('internal');
    t.date('retention_until');
    t.date('expiry_date');
    t.timestamp('archived_at', { useTz: true });
    t.integer('archived_by').references('app_user.id');
    t.integer('current_version').notNullable().defaultTo(1);
    t.specificType('search', 'tsvector');
    t.integer('created_by').references('app_user.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('updated_by').references('app_user.id');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['category_id']);
    t.index(['department_id']);
    t.index(['status']);
    t.index(['created_at']);
  });
  await knex.raw('CREATE INDEX edms_document_search_idx ON edms_document USING gin (search)');

  await knex.schema.createTable('edms_version', (t) => {
    t.increments('id');
    t.integer('document_id').notNullable().references('edms_document.id').onDelete('CASCADE');
    t.integer('version_no').notNullable();
    t.string('file_name', 255).notNullable();
    t.string('mime_type', 100).notNullable();
    t.bigInteger('size_bytes').notNullable();
    t.string('sha256', 64).notNullable();
    t.string('storage_path', 500).notNullable();
    t.text('text_content');
    t.string('text_status', 20).notNullable().defaultTo('pending'); // pending | done | none | failed | ocr_pending
    t.string('note', 1000);
    t.integer('uploaded_by').notNullable().references('app_user.id');
    t.timestamp('uploaded_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['document_id', 'version_no']);
    t.index(['sha256']);
  });

  await knex.schema.createTable('edms_access', (t) => {
    t.increments('id');
    t.integer('document_id').notNullable().references('edms_document.id').onDelete('CASCADE');
    t.string('principal_type', 20).notNullable(); // user | group | department
    t.integer('principal_id').notNullable();
    t.boolean('can_download').notNullable().defaultTo(true);
    t.integer('granted_by').references('app_user.id');
    t.timestamp('granted_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['document_id', 'principal_type', 'principal_id']);
  });

  await knex.schema.createTable('edms_activity', (t) => {
    t.bigIncrements('id');
    t.integer('document_id').notNullable().references('edms_document.id').onDelete('CASCADE');
    t.integer('user_id').references('app_user.id');
    t.string('action', 30).notNullable(); // view | download | upload | version | update | archive | restore | access
    t.string('detail', 1000);
    t.string('ip', 64);
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['document_id', 'at']);
    t.index(['user_id', 'at']);
  });

  await knex.schema.createTable('saved_search', (t) => {
    t.increments('id');
    t.integer('user_id').notNullable().references('app_user.id').onDelete('CASCADE');
    t.string('name', 200).notNullable();
    t.jsonb('query').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('inbox_notification', (t) => {
    t.bigIncrements('id');
    t.integer('user_id').notNullable().references('app_user.id').onDelete('CASCADE');
    t.string('kind', 30).notNullable().defaultTo('info');
    t.string('title', 300).notNullable();
    t.text('body');
    t.string('link', 500);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('read_at', { useTz: true });
    t.index(['user_id', 'read_at']);
  });

  // Starting values, verified, so an installation can file documents at once.
  const verified = { status: 'verified', verified_at: knex.fn.now() };
  for (const [code, name] of DEPARTMENTS) await knex('department').insert({ code, name, ...verified }).onConflict('code').ignore();
  let order = 0;
  for (const [code, name, conf] of CATEGORIES) {
    await knex('document_category').insert({ code, name, default_confidentiality: conf, sort_order: (order += 10), ...verified }).onConflict('code').ignore();
  }

  const perms: Array<[string, string]> = [
    ['edms.view', 'view'], ['edms.upload', 'upload'], ['edms.edit', 'edit'], ['edms.delete', 'delete'], ['edms.download', 'download'],
    ['edms.archive', 'archive'], ['edms.confidential', 'confidential'], ['edms.manage_access', 'manage_access'],
  ];
  for (const [code, action] of perms) await knex('permission').insert({ code, menu: 'Documents', action }).onConflict('code').ignore();
  for (const list of ['departments', 'document-categories']) {
    for (const action of ['view', 'maker', 'checker']) {
      const code = `setup.${list}.${action}`;
      await knex('permission').insert({ code, menu: `Setup: ${list}`, action }).onConflict('code').ignore();
      await knex.raw(`INSERT INTO group_permission (group_id, permission_code) SELECT group_id, ? FROM group_permission WHERE permission_code = ? ON CONFLICT DO NOTHING`, [code, `setup.branches.${action}`]);
    }
  }
  const rights: Record<string, string[]> = {
    SYSADMIN: ['edms.view', 'edms.upload', 'edms.edit', 'edms.download', 'edms.archive', 'edms.manage_access'],
    CAD_MAKER: ['edms.view', 'edms.upload', 'edms.edit', 'edms.download'],
    CAD_CHECKER: ['edms.view', 'edms.upload', 'edms.edit', 'edms.download', 'edms.archive'],
    BRANCH_RM: ['edms.view', 'edms.upload', 'edms.download'],
    BRANCH_MANAGER: ['edms.view', 'edms.upload', 'edms.edit', 'edms.download'],
    DM: ['edms.view', 'edms.download', 'edms.confidential'],
    AUDITOR: ['edms.view', 'edms.download', 'edms.confidential'],
  };
  for (const [group, codes] of Object.entries(rights)) {
    const g = await knex('user_group').where({ code: group, is_system: true }).first();
    if (g) await knex('group_permission').insert(codes.map((p) => ({ group_id: g.id, permission_code: p }))).onConflict().ignore();
  }
  for (const [key, value] of Object.entries({
    'bank.product_name': 'EDMS',
    'bank.tagline': 'One Platform. Every Document. Complete Control.',
    'edms.doc_prefix': 'EDMS',
    'edms.max_file_mb': 50,
    'edms.allowed_types': ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'jpg', 'jpeg', 'png', 'tif', 'tiff', 'txt', 'csv', 'msg', 'eml', 'zip'],
  })) {
    await knex('setting').insert({ key, value: JSON.stringify(value) }).onConflict('key').ignore();
  }
}

export async function down(knex: Knex): Promise<void> {
  for (const t of ['inbox_notification', 'saved_search', 'edms_activity', 'edms_access', 'edms_version', 'edms_document']) await knex.schema.dropTableIfExists(t);
  await knex.raw('DROP SEQUENCE IF EXISTS edms_doc_no_seq');
  await knex.schema.alterTable('app_user', (t) => t.dropColumn('department_id'));
  await knex.schema.dropTableIfExists('document_category');
  await knex.schema.dropTableIfExists('department');
}
