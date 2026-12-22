import { SETUP_LISTS } from '../setup/registry';

/**
 * The catalogue of rights: one per menu and action. It is synced into the
 * `permission` table on every start, so groups can be granted rights from the admin screens.
 */
export interface PermissionDef {
  code: string;
  menu: string;
  action: string;
  description: string;
}

const fixed: PermissionDef[] = [
  { code: 'dashboard.view', menu: 'Dashboard', action: 'view', description: 'See the dashboard' },
  { code: 'customers.view', menu: 'Customers', action: 'view', description: 'See customers of your branches' },
  { code: 'customers.maker', menu: 'Customers', action: 'maker', description: 'Add and change customers (maker)' },
  { code: 'customers.checker', menu: 'Customers', action: 'checker', description: 'Verify or reject customers (checker)' },
  { code: 'customers.cbs_lookup', menu: 'Customers', action: 'cbs_lookup', description: 'Fetch customer details from core banking' },
  { code: 'sanctions.view', menu: 'Sanctions', action: 'view', description: 'See sanctions of your branches\' customers' },
  { code: 'sanctions.maker', menu: 'Sanctions', action: 'maker', description: 'Enter sanctions, request activation and closing (maker)' },
  { code: 'sanctions.checker', menu: 'Sanctions', action: 'checker', description: 'Verify or reject sanctions, activations and closings (checker)' },
  { code: 'documentation.view', menu: 'Documentation', action: 'view', description: 'See documentation checklists and files' },
  { code: 'documentation.maker', menu: 'Documentation', action: 'maker', description: 'Prepare checklists, upload files, request edits (maker)' },
  { code: 'documentation.checker', menu: 'Documentation', action: 'checker', description: 'Verify or reject checklists (checker)' },
  { code: 'documentation.approve_edit', menu: 'Documentation', action: 'approve_edit', description: 'Approve or decline edit requests on verified checklists (DM)' },
  { code: 'ssc.maker', menu: 'SSC', action: 'maker', description: 'Generate clean and conditional SSCs (maker)' },
  { code: 'ssc.checker', menu: 'SSC', action: 'checker', description: 'Verify and issue SSCs (checker)' },
  { code: 'vault.view', menu: 'Vault', action: 'view', description: 'See vault files and their movements' },
  { code: 'vault.request', menu: 'Vault', action: 'request', description: 'Request a file out of the vault (requisition)' },
  { code: 'vault.maker', menu: 'Vault', action: 'maker', description: 'Record safe-in, temporary out, return and final release (maker)' },
  { code: 'vault.checker', menu: 'Vault', action: 'checker', description: 'Verify or reject vault movements (checker)' },
  { code: 'reports.view', menu: 'Reports', action: 'view', description: 'Run and export reports for your branches' },
  { code: 'reminders.view', menu: 'Reminders', action: 'view', description: 'See reminder runs and the reminders sent' },
  { code: 'reminders.run', menu: 'Reminders', action: 'run', description: 'Run the reminders now' },
  { code: 'users.view', menu: 'Users', action: 'view', description: 'See users' },
  { code: 'users.create', menu: 'Users', action: 'create', description: 'Create users' },
  { code: 'users.edit', menu: 'Users', action: 'edit', description: 'Edit users, their groups, branches and rights' },
  { code: 'users.unlock', menu: 'Users', action: 'unlock', description: 'Unlock locked users' },
  { code: 'users.reset_password', menu: 'Users', action: 'reset_password', description: "Reset a user's password" },
  { code: 'groups.view', menu: 'User groups', action: 'view', description: 'See user groups and their rights' },
  { code: 'groups.manage', menu: 'User groups', action: 'manage', description: 'Create and edit user groups and their rights' },
  { code: 'settings.view', menu: 'Settings', action: 'view', description: 'See system settings' },
  { code: 'settings.edit', menu: 'Settings', action: 'edit', description: 'Change system settings' },
  { code: 'audit.view', menu: 'Audit log', action: 'view', description: 'See the audit log' },
  { code: 'edms.view', menu: 'Documents', action: 'view', description: 'See documents in the repository (confidential ones only when allowed)' },
  { code: 'edms.upload', menu: 'Documents', action: 'upload', description: 'Upload documents and new versions' },
  { code: 'edms.edit', menu: 'Documents', action: 'edit', description: "Change a document's details" },
  { code: 'edms.delete', menu: 'Documents', action: 'delete', description: 'Delete documents' },
  { code: 'edms.download', menu: 'Documents', action: 'download', description: 'Download and preview document files' },
  { code: 'edms.approve', menu: 'Documents', action: 'approve', description: 'Mark documents approved or rejected' },
  { code: 'edms.archive', menu: 'Documents', action: 'archive', description: 'Archive and restore documents' },
  { code: 'edms.confidential', menu: 'Documents', action: 'confidential', description: 'See every confidential and restricted document' },
  { code: 'edms.manage_access', menu: 'Documents', action: 'manage_access', description: 'Grant access to confidential and restricted documents' },
  { code: 'workflow.submit', menu: 'Workflow', action: 'submit', description: 'Send documents and letters for approval' },
  { code: 'workflow.view_all', menu: 'Workflow', action: 'view_all', description: 'See every approval in progress' },
  { code: 'workflow.cancel', menu: 'Workflow', action: 'cancel', description: "Cancel someone else's approval in progress" },
  { code: 'workflow.delegate_any', menu: 'Workflow', action: 'delegate_any', description: 'Set up delegations for other users' },
  { code: 'correspondence.view', menu: 'Correspondence', action: 'view', description: 'See incoming and outgoing letters' },
  { code: 'correspondence.register', menu: 'Correspondence', action: 'register', description: 'Register incoming letters and draft outgoing ones' },
  { code: 'correspondence.assign', menu: 'Correspondence', action: 'assign', description: 'Assign incoming letters to a department and officer' },
  { code: 'correspondence.dispatch', menu: 'Correspondence', action: 'dispatch', description: 'Record approved outgoing letters as sent' },
  { code: 'system.check', menu: 'System check', action: 'view', description: 'See go-live readiness and test email, AD and core banking' },
];

const setup: PermissionDef[] = SETUP_LISTS.flatMap((l) => [
  { code: `setup.${l.key}.view`, menu: `Setup: ${l.label}`, action: 'view', description: `See ${l.label.toLowerCase()}` },
  { code: `setup.${l.key}.maker`, menu: `Setup: ${l.label}`, action: 'maker', description: `Add and change ${l.label.toLowerCase()} (maker)` },
  { code: `setup.${l.key}.checker`, menu: `Setup: ${l.label}`, action: 'checker', description: `Verify or reject changes to ${l.label.toLowerCase()} (checker)` },
]);

export const PERMISSIONS: PermissionDef[] = [...fixed, ...setup];
export const PERMISSION_CODES = new Set(PERMISSIONS.map((p) => p.code));
