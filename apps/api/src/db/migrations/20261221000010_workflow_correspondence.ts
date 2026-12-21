import type { Knex } from 'knex';

/**
 * EDMS phase 2: a configurable approval workflow engine (templates, instances, tasks, an append-only history,
 * delegations) and incoming / outgoing correspondence registers.
 */
const TEMPLATES = [
  {
    code: 'DOC_STANDARD', name: 'Document approval: standard', module: 'document',
    description: 'Initial review by a CAD checker, then the department head, then final authorization by a DM.',
    steps: [
      { name: 'Initial review', kind: 'initial_review', assignees: ['group:CAD_CHECKER'], mode: 'any', sla_hours: 24 },
      { name: 'Department head', kind: 'department_head', assignees: ['department_head'], mode: 'any', sla_hours: 48, escalate_to: 'group:DM' },
      { name: 'Final authorization', kind: 'final_authorization', assignees: ['group:DM'], mode: 'any', sla_hours: 48 },
    ],
  },
  {
    code: 'OUTGOING_LETTER', name: 'Outgoing letter', module: 'outgoing',
    description: 'Supervisor, department head and senior management sign off, then the letter is issued.',
    steps: [
      { name: 'Supervisor', kind: 'supervisor', assignees: ['supervisor'], mode: 'any', sla_hours: 24, escalate_to: 'department_head' },
      { name: 'Department head', kind: 'department_head', assignees: ['department_head'], mode: 'any', sla_hours: 24, escalate_to: 'group:DM' },
      { name: 'Senior management', kind: 'senior_management', assignees: ['group:DM'], mode: 'any', sla_hours: 48 },
    ],
  },
  {
    code: 'BOARD_PAPER', name: 'Board or committee paper', module: 'document',
    description: 'Credit Risk Management and Internal Control review in parallel (both must agree), then a DM authorizes.',
    steps: [
      { name: 'Departmental verification', kind: 'departmental_verification', assignees: ['department:CRM', 'department:ICC'], mode: 'all', sla_hours: 72, escalate_to: 'group:DM' },
      { name: 'Final authorization', kind: 'final_authorization', assignees: ['group:DM'], mode: 'any', sla_hours: 48 },
    ],
  },
];

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('app_user', (t) => t.integer('supervisor_id').references('app_user.id'));
  await knex.schema.alterTable('department', (t) => t.integer('head_user_id').references('app_user.id'));

  await knex.schema.createTable('workflow_template', (t) => {
    t.increments('id');
    t.string('code', 50).notNullable().unique();
    t.string('name', 200).notNullable();
    t.text('description');
    t.string('module', 20).notNullable().defaultTo('document'); // document | outgoing | incoming
    t.jsonb('steps').notNullable().defaultTo('[]');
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

  await knex.schema.createTable('workflow_instance', (t) => {
    t.increments('id');
    t.string('entity_type', 30).notNullable(); // edms_document | correspondence
    t.integer('entity_id').notNullable();
    t.integer('template_id').notNullable().references('workflow_template.id');
    t.jsonb('steps').notNullable(); // copy of the template's steps when started
    t.string('status', 20).notNullable().defaultTo('in_progress'); // in_progress | approved | rejected | returned | cancelled
    t.integer('current_step').notNullable().defaultTo(0);
    t.string('title', 500).notNullable();
    t.string('link', 300).notNullable();
    t.integer('department_id').references('department.id');
    t.integer('started_by').notNullable().references('app_user.id');
    t.timestamp('started_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('finished_at', { useTz: true });
    t.index(['entity_type', 'entity_id']);
    t.index(['status']);
  });

  await knex.schema.createTable('workflow_task', (t) => {
    t.increments('id');
    t.integer('instance_id').notNullable().references('workflow_instance.id').onDelete('CASCADE');
    t.integer('step_no').notNullable();
    t.string('step_name', 200).notNullable();
    t.integer('assignee_user_id').references('app_user.id');
    t.integer('assignee_group_id').references('user_group.id');
    t.integer('assignee_department_id').references('department.id');
    t.string('status', 20).notNullable().defaultTo('pending'); // pending | approved | rejected | returned | skipped | cancelled
    t.timestamp('due_at', { useTz: true });
    t.timestamp('escalated_at', { useTz: true });
    t.integer('acted_by').references('app_user.id');
    t.integer('acted_for').references('app_user.id'); // set when a delegate acted
    t.timestamp('acted_at', { useTz: true });
    t.text('comment');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['status', 'assignee_user_id']);
    t.index(['instance_id']);
  });

  await knex.schema.createTable('workflow_history', (t) => {
    t.bigIncrements('id');
    t.integer('instance_id').notNullable().references('workflow_instance.id').onDelete('CASCADE');
    t.integer('task_id').references('workflow_task.id');
    t.integer('step_no');
    t.string('action', 20).notNullable(); // submit | approve | reject | return | forward | comment | escalate | cancel | complete
    t.integer('user_id').references('app_user.id');
    t.integer('on_behalf_of').references('app_user.id');
    t.string('detail', 500);
    t.text('comment');
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  // The approval history is append-only: the database refuses changes and deletes.
  await knex.raw(`
    CREATE OR REPLACE FUNCTION workflow_history_immutable() RETURNS trigger AS $$
    BEGIN
      IF TG_OP = 'DELETE' AND current_setting('edms.allow_history_delete', true) = 'on' THEN RETURN OLD; END IF;
      RAISE EXCEPTION 'workflow_history is append-only';
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER workflow_history_no_change BEFORE UPDATE OR DELETE ON workflow_history FOR EACH ROW EXECUTE FUNCTION workflow_history_immutable();
  `);

  await knex.schema.createTable('delegation', (t) => {
    t.increments('id');
    t.integer('from_user_id').notNullable().references('app_user.id');
    t.integer('to_user_id').notNullable().references('app_user.id');
    t.date('starts_on').notNullable();
    t.date('ends_on').notNullable();
    t.string('reason', 500);
    t.boolean('is_active').notNullable().defaultTo(true);
    t.integer('created_by').references('app_user.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.raw('CREATE SEQUENCE IF NOT EXISTS corr_in_seq');
  await knex.raw('CREATE SEQUENCE IF NOT EXISTS corr_out_seq');
  await knex.schema.createTable('correspondence', (t) => {
    t.increments('id');
    t.string('direction', 3).notNullable(); // in | out
    t.string('ref_no', 40).notNullable().unique();
    t.string('external_ref', 200); // the sender's own reference, for incoming
    t.string('subject', 1000).notNullable();
    t.string('organization', 300); // sender (in) or recipient (out) organization
    t.string('person', 200); // sender (in) or recipient (out) name
    t.string('address', 1000);
    t.date('letter_date');
    t.date('received_on'); // in
    t.date('sent_on'); // out
    t.string('mode', 30); // courier | post | email | hand | fax | portal
    t.string('priority', 10).notNullable().defaultTo('normal'); // low | normal | high | urgent
    t.integer('department_id').references('department.id');
    t.integer('responsible_user_id').references('app_user.id');
    t.date('due_date');
    t.integer('related_id').references('correspondence.id'); // outgoing reply -> incoming letter
    t.integer('prepared_by').references('app_user.id');
    t.integer('approved_by').references('app_user.id');
    t.string('dispatch_ref', 200); // courier tracking or email message id
    t.text('remarks');
    t.text('body'); // outgoing letter text, optional
    t.string('status', 30).notNullable();
    t.string('confidentiality', 20).notNullable().defaultTo('internal');
    t.integer('branch_id').references('branch.id');
    t.integer('created_by').references('app_user.id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer('updated_by').references('app_user.id');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('closed_at', { useTz: true });
    t.index(['direction', 'status']);
    t.index(['due_date']);
  });
  await knex.schema.createTable('correspondence_document', (t) => {
    t.integer('correspondence_id').notNullable().references('correspondence.id').onDelete('CASCADE');
    t.integer('document_id').notNullable().references('edms_document.id').onDelete('CASCADE');
    t.primary(['correspondence_id', 'document_id']);
  });
  await knex.schema.createTable('correspondence_log', (t) => {
    t.bigIncrements('id');
    t.integer('correspondence_id').notNullable().references('correspondence.id').onDelete('CASCADE');
    t.integer('user_id').references('app_user.id');
    t.string('action', 30).notNullable();
    t.string('detail', 1000);
    t.timestamp('at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  const verified = { status: 'verified', verified_at: knex.fn.now() };
  for (const tpl of TEMPLATES) {
    await knex('workflow_template').insert({ ...tpl, steps: JSON.stringify(tpl.steps), ...verified }).onConflict('code').ignore();
  }

  const perms: Array<[string, string, string]> = [
    ['workflow.submit', 'Workflow', 'submit'], ['workflow.view_all', 'Workflow', 'view_all'], ['workflow.cancel', 'Workflow', 'cancel'],
    ['workflow.delegate_any', 'Workflow', 'delegate_any'],
    ['correspondence.view', 'Correspondence', 'view'], ['correspondence.register', 'Correspondence', 'register'],
    ['correspondence.assign', 'Correspondence', 'assign'], ['correspondence.dispatch', 'Correspondence', 'dispatch'],
  ];
  for (const [code, menu, action] of perms) await knex('permission').insert({ code, menu, action }).onConflict('code').ignore();
  for (const action of ['view', 'maker', 'checker']) {
    await knex('permission').insert({ code: `setup.workflow-templates.${action}`, menu: 'Setup: workflow-templates', action }).onConflict('code').ignore();
  }
  const rights: Record<string, string[]> = {
    SYSADMIN: ['workflow.submit', 'workflow.view_all', 'workflow.cancel', 'workflow.delegate_any', 'correspondence.view', 'correspondence.register', 'correspondence.assign', 'correspondence.dispatch', 'setup.workflow-templates.view', 'setup.workflow-templates.maker'],
    CAD_MAKER: ['workflow.submit', 'correspondence.view', 'correspondence.register', 'correspondence.dispatch'],
    CAD_CHECKER: ['workflow.submit', 'correspondence.view', 'correspondence.register', 'correspondence.assign', 'correspondence.dispatch', 'setup.workflow-templates.view', 'setup.workflow-templates.checker'],
    BRANCH_RM: ['workflow.submit', 'correspondence.view', 'correspondence.register'],
    BRANCH_MANAGER: ['workflow.submit', 'correspondence.view', 'correspondence.register', 'correspondence.assign'],
    DM: ['workflow.view_all', 'workflow.cancel', 'correspondence.view', 'correspondence.assign'],
    AUDITOR: ['workflow.view_all', 'correspondence.view'],
  };
  for (const [group, codes] of Object.entries(rights)) {
    const g = await knex('user_group').where({ code: group, is_system: true }).first();
    if (g) await knex('group_permission').insert(codes.map((p) => ({ group_id: g.id, permission_code: p }))).onConflict().ignore();
  }
  for (const [key, value] of Object.entries({ 'correspondence.in_prefix': 'IN', 'correspondence.out_prefix': 'OUT', 'workflow.default_sla_hours': 48 })) {
    await knex('setting').insert({ key, value: JSON.stringify(value) }).onConflict('key').ignore();
  }
}

export async function down(knex: Knex): Promise<void> {
  for (const t of ['correspondence_log', 'correspondence_document', 'correspondence', 'delegation']) await knex.schema.dropTableIfExists(t);
  await knex.raw('DROP TRIGGER IF EXISTS workflow_history_no_change ON workflow_history');
  for (const t of ['workflow_history', 'workflow_task', 'workflow_instance', 'workflow_template']) await knex.schema.dropTableIfExists(t);
  await knex.raw('DROP FUNCTION IF EXISTS workflow_history_immutable()');
  await knex.raw('DROP SEQUENCE IF EXISTS corr_in_seq; DROP SEQUENCE IF EXISTS corr_out_seq');
  await knex.schema.alterTable('department', (t) => t.dropColumn('head_user_id'));
  await knex.schema.alterTable('app_user', (t) => t.dropColumn('supervisor_id'));
}
