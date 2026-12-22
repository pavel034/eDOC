/**
 * The setup lists: every bank-specific list the rest of eDoc reads from.
 * One generic controller serves them all, with maker/checker, so adding a list
 * is a migration plus an entry here.
 */
export type FieldType = 'string' | 'text' | 'int' | 'boolean' | 'json' | 'enum' | 'ref';

export interface FieldSpec {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: string[]; // for enum
  ref?: string; // setup list key, for ref
  maxLength?: number;
  /** Stored when the field is left empty. */
  default?: unknown;
}

export interface SetupListSpec {
  key: string; // URL segment and permission suffix
  table: string;
  label: string;
  fields: FieldSpec[];
  /** Fields that must be unique among records (besides id). */
  unique: string[];
}

export const REMINDER_EVENTS = [
  'insurance_expiry', 'trade_license_expiry', 'deferral_due', 'cib_expiry', 'rating_expiry',
  'covenant_due', 'document_expiry', 'sanction_expiry', 'valuation_due', 'vault_return_due',
];

export const SETUP_LISTS: SetupListSpec[] = [
  {
    key: 'branches', table: 'branch', label: 'Branches', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 20 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'address', label: 'Address', type: 'string', maxLength: 500 },
      { name: 'is_head_office', label: 'Head office', type: 'boolean' },
    ],
  },
  {
    key: 'workflow-templates', table: 'workflow_template', label: 'Approval workflows', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'module', label: 'Used for', type: 'enum', options: ['document', 'outgoing', 'incoming'], default: 'document' },
      { name: 'description', label: 'Description', type: 'text' },
      { name: 'steps', label: 'Steps', type: 'json', required: true },
    ],
  },
  {
    key: 'departments', table: 'department', label: 'Departments', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'description', label: 'Description', type: 'text' },
    ],
  },
  {
    key: 'document-categories', table: 'document_category', label: 'Document categories', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'parent_id', label: 'Under category', type: 'ref', ref: 'document-categories' },
      { name: 'default_confidentiality', label: 'Default confidentiality', type: 'enum', options: ['public', 'internal', 'confidential', 'restricted'], required: true },
      { name: 'retention_years', label: 'Keep for (years)', type: 'int' },
      { name: 'description', label: 'Description', type: 'text' },
      { name: 'sort_order', label: 'Sort order', type: 'int' },
    ],
  },
  {
    key: 'customer-groups', table: 'customer_group', label: 'Group concerns', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'description', label: 'Description', type: 'text' },
    ],
  },
  {
    key: 'code-types', table: 'code_type', label: 'Code types', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'applies_to', label: 'Applies to', type: 'enum', options: ['customer', 'facility', 'security'], required: true },
      { name: 'description', label: 'Description', type: 'text' },
    ],
  },
  {
    key: 'code-values', table: 'code_value', label: 'Code values', unique: ['code_type_id', 'code'],
    fields: [
      { name: 'code_type_id', label: 'Code type', type: 'ref', ref: 'code-types', required: true },
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 500 },
      { name: 'group_path', label: 'Group', type: 'string', maxLength: 500 },
      { name: 'parent_code', label: 'Parent code', type: 'string', maxLength: 50 },
      { name: 'notes', label: 'Notes', type: 'text' },
      { name: 'sort_order', label: 'Sort order', type: 'int' },
    ],
  },
  {
    key: 'rating-types', table: 'rating_type', label: 'Rating types', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'grades', label: 'Grades', type: 'json' },
      { name: 'validity_months', label: 'Valid for (months)', type: 'int' },
    ],
  },
  {
    key: 'security-types', table: 'security_type', label: 'Security types', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'category', label: 'Category', type: 'enum', options: ['cash', 'property', 'charge', 'other'], required: true },
      { name: 'description', label: 'Description', type: 'text' },
    ],
  },
  {
    key: 'facility-types', table: 'facility_type', label: 'Facility types', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'category', label: 'Category', type: 'enum', options: ['funded', 'non_funded'], required: true },
      { name: 'banking_mode', label: 'Banking', type: 'enum', options: ['conventional', 'islamic', 'both'], required: true },
    ],
  },
  {
    key: 'covenant-types', table: 'covenant_type', label: 'Covenant types', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 300 },
      { name: 'default_frequency', label: 'Usual frequency', type: 'enum', options: ['one_time', 'monthly', 'quarterly', 'half_yearly', 'yearly'], required: true },
    ],
  },
  {
    key: 'document-titles', table: 'document_title', label: 'Document titles', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 300 },
      { name: 'category', label: 'Category', type: 'enum', options: ['general', 'charge', 'security', 'insurance', 'legal', 'customer', 'other'], required: true },
      { name: 'has_expiry', label: 'Has expiry date', type: 'boolean' },
      { name: 'allows_sub_items', label: 'Allows sub-items', type: 'boolean' },
      { name: 'source_ref', label: 'Source (guideline reference)', type: 'string', maxLength: 100 },
    ],
  },
  {
    key: 'checklist-templates', table: 'checklist_template', label: 'Checklist templates', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'description', label: 'Description', type: 'text' },
      { name: 'applies_to', label: 'Added automatically for', type: 'enum', options: ['manual', 'always', 'customer_type', 'facility_type', 'security_type'], default: 'manual' },
      { name: 'applies_codes', label: 'Customer / facility / security type codes', type: 'json', default: [] },
      { name: 'items', label: 'Lines', type: 'json' },
    ],
  },
  {
    key: 'reminder-rules', table: 'reminder_rule', label: 'Reminder rules', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'event_type', label: 'Event', type: 'enum', options: REMINDER_EVENTS, required: true },
      { name: 'lead_days', label: 'Days before', type: 'json' },
      { name: 'recipients', label: 'Recipients', type: 'json' },
      { name: 'title_codes', label: 'Document titles (codes)', type: 'json' },
      { name: 'is_enabled', label: 'Enabled', type: 'boolean' },
    ],
  },
  {
    key: 'ssc-templates', table: 'ssc_template', label: 'SSC templates', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'kind', label: 'Kind', type: 'enum', options: ['clean', 'conditional'], required: true },
      { name: 'body', label: 'Wording', type: 'text', required: true },
    ],
  },
  {
    key: 'vault-locations', table: 'vault_location', label: 'Vault locations', unique: ['code'],
    fields: [
      { name: 'code', label: 'Code', type: 'string', required: true, maxLength: 50 },
      { name: 'name', label: 'Name', type: 'string', required: true, maxLength: 200 },
      { name: 'branch_id', label: 'Branch', type: 'ref', ref: 'branches' },
      { name: 'description', label: 'Description', type: 'text' },
    ],
  },
];

export function findList(key: string): SetupListSpec | undefined {
  return SETUP_LISTS.find((l) => l.key === key);
}
