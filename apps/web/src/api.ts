/** Thin fetch wrapper. The token lives in sessionStorage so closing the browser signs the user out. */
const TOKEN_KEY = 'edoc.token';

export const tokenStore = {
  get: () => sessionStorage.getItem(TOKEN_KEY),
  set: (t: string) => sessionStorage.setItem(TOKEN_KEY, t),
  clear: () => sessionStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let onUnauthorized: () => void = () => undefined;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function api<T = unknown>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/auth/login')) onUnauthorized();
    const msg = Array.isArray(data?.message) ? data.message.join('. ') : data?.message ?? res.statusText;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export interface Me {
  id: number;
  username: string;
  full_name: string;
  email: string | null;
  home_branch_name: string | null;
  auth_source: 'local' | 'ad';
  groups: Array<{ id: number; code: string; name: string }>;
  permissions: string[];
  branchIds: number[] | 'all';
  mustChangePassword: boolean;
}

export interface FieldSpec {
  name: string;
  label: string;
  type: 'string' | 'text' | 'int' | 'boolean' | 'json' | 'enum' | 'ref';
  required?: boolean;
  options?: string[];
  ref?: string;
  maxLength?: number;
}

export interface SetupListInfo {
  key: string;
  label: string;
  fields: FieldSpec[];
  rights: { view: boolean; maker: boolean; checker: boolean };
}

export interface SetupRecord {
  id: number;
  code: string;
  name: string;
  status: 'submitted' | 'verified' | 'rejected';
  pending_action: 'create' | 'update' | 'activate' | 'deactivate' | null;
  pending: Record<string, unknown> | null;
  reject_reason: string | null;
  is_active: boolean;
  version: number;
  created_by: number | null;
  updated_by: number | null;
  verified_by: number | null;
  verified_at: string | null;
  updated_at: string;
  [key: string]: unknown;
}

export type CustomerStatus = 'draft' | 'submitted' | 'verified' | 'rejected';

export interface CustomerAggregate {
  cbs_id: string | null;
  name: string;
  customer_type: string;
  banking_mode: 'conventional' | 'islamic';
  branch_id: number;
  rm_user_id: number | null;
  customer_group_id: number | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  tin: string | null;
  bin_vat: string | null;
  trade_license_no: string | null;
  trade_license_expiry: string | null;
  registration_no: string | null;
  incorporation_date: string | null;
  business_nature: string | null;
  remarks: string | null;
  branch_ids: number[];
  people: Array<Record<string, unknown>>;
  guarantors: Array<Record<string, unknown>>;
  codes: Array<{ code_type_id: number; code_value_id: number }>;
  ratings: Array<Record<string, unknown>>;
  cib_reports: Array<Record<string, unknown>>;
}

export interface Customer {
  id: number;
  customer_no: string;
  status: CustomerStatus;
  pending_action: 'create' | 'update' | null;
  reject_reason: string | null;
  version: number;
  created_by: number;
  updated_by: number | null;
  submitted_by: number | null;
  verified_at: string | null;
  updated_at: string;
  branch_name: string;
  rm_name: string | null;
  updated_by_name: string | null;
  submitted_by_name: string | null;
  verified_by_name: string | null;
  live: CustomerAggregate;
  pending: CustomerAggregate | null;
}

export interface CustomerRow {
  id: number;
  customer_no: string;
  cbs_id: string | null;
  name: string;
  customer_type: string;
  banking_mode: string;
  branch_name: string;
  rm_name: string | null;
  status: CustomerStatus;
  pending_action: string | null;
  verified_at: string | null;
  updated_by: number | null;
  submitted_by: number | null;
}

export interface SanctionAggregate {
  customer_id: number;
  approval_ref: string | null;
  approval_date: string | null;
  approving_authority: string | null;
  proposal_type: string;
  sanction_ref: string;
  sanction_date: string;
  expiry_date: string | null;
  currency: string;
  checklist_template_id: number | null;
  remarks: string | null;
  facilities: Array<Record<string, unknown> & { key: string; parent_key: string | null; limit_amount: number; facility_type_id: number; cbs_account_no?: string | null }>;
  securities: Array<Record<string, unknown> & { key: string; facility_keys: string[] }>;
  covenants: Array<Record<string, unknown> & { key: string }>;
}

export interface Sanction {
  id: number;
  sanction_no: string;
  lifecycle: 'sanctioned' | 'active' | 'closed';
  activation_date: string | null;
  close_date: string | null;
  close_reason: string | null;
  status: CustomerStatus;
  pending_action: 'create' | 'update' | 'activate' | 'close' | null;
  reject_reason: string | null;
  version: number;
  updated_by: number | null;
  submitted_by: number | null;
  verified_at: string | null;
  customer_no: string;
  customer_name: string;
  customer_cbs_id: string | null;
  customer_verified_at: string | null;
  banking_mode: string;
  branch_name: string;
  updated_by_name: string | null;
  verified_by_name: string | null;
  live: SanctionAggregate;
  pending: (SanctionAggregate & Record<string, unknown>) | null;
}

export interface SanctionRow {
  id: number;
  sanction_no: string;
  sanction_ref: string;
  sanction_date: string;
  expiry_date: string | null;
  currency: string;
  lifecycle: string;
  status: CustomerStatus;
  pending_action: string | null;
  verified_at: string | null;
  submitted_by: number | null;
  customer_id: number;
  customer_no: string;
  customer_name: string;
  branch_name: string;
  total_limit: number;
}

export const money = (n: unknown, currency = 'BDT') =>
  n === null || n === undefined || n === '' ? '' : `${currency} ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------- documentation and SSC

export type DocStatus = 'pending' | 'obtained' | 'deferred' | 'waived' | 'inadequate';

export interface DocSubItem {
  key: string; label: string; mandatory: boolean; status: DocStatus;
  obtained_date: string | null; expiry_date: string | null; deferred_until: string | null; remarks: string | null;
}
export type DocSection = 'general' | 'borrower' | 'facility' | 'security';
export interface DocItem extends Omit<DocSubItem, 'label'> {
  document_title_id: number;
  /** The part of the CRM policy checklist the line belongs to; ref is the facility or collateral key. */
  section?: DocSection | null;
  section_ref?: string | null;
  facility_keys: string[];
  carried_from_item_id: number | null;
  sub_items: DocSubItem[];
}
export interface DocAggregate { checklist_template_id: number | null; remarks: string | null; items: DocItem[] }

export interface DocFile {
  id: number; item_key: string; file_name: string; mime_type: string; size_bytes: number; is_verified: boolean;
  uploaded_at: string; uploaded_by: number; uploaded_by_name: string | null;
}
export interface EditRequest {
  id: number; documentation_id: number; reason: string; status: 'requested' | 'approved' | 'declined' | 'completed' | 'cancelled';
  requested_by: number; requested_by_name: string | null; requested_at: string; decided_by: number | null; decided_by_name: string | null;
  decided_at: string | null; decision_note: string | null; completed_at: string | null;
  sanction_id?: number; sanction_no?: string; customer_no?: string; customer_name?: string;
}
export interface Outstanding { key: string; title: string; status: DocStatus; deferred_until: string | null }
export interface SscRow {
  id: number; ssc_no: string; kind: 'clean' | 'conditional'; ssc_date: string; status: 'submitted' | 'verified' | 'rejected' | 'cancelled' | 'superseded';
  reject_reason: string | null; outstanding: Outstanding[]; created_by: number; created_by_name: string | null; created_at: string;
  verified_at: string | null; verified_by_name: string | null; version: number; body?: string;
}
export interface Documentation {
  id: number; sanction_id: number; status: CustomerStatus; reject_reason: string | null; version: number;
  updated_by: number | null; submitted_by: number | null; verified_at: string | null; updated_at: string;
  carried_from_documentation_id: number | null;
  sanction_no: string; sanction_ref: string; sanction_date: string; sanction_lifecycle: string;
  customer_id: number; customer_no: string; customer_name: string; banking_mode: string;
  updated_by_name: string | null; verified_by_name: string | null;
  facilities: Array<{ key: string; is_inner: boolean; limit_amount: number; cbs_account_no: string | null; type_name: string }>;
  securities: Array<{ key: string; description: string | null; type_name: string }>;
  live: DocAggregate;
  pending: DocAggregate | null;
  files: DocFile[];
  edit_requests: EditRequest[];
  approved_edit_request: EditRequest | null;
  sscs: SscRow[];
  ssc_check: { ready: boolean; reason: string | null; clean_allowed: boolean; conditional_allowed: boolean; outstanding: Outstanding[] };
}
export interface DocumentationRow {
  id: number; status: CustomerStatus; verified_at: string | null; sanction_id: number; sanction_no: string; sanction_ref: string; sanction_date: string;
  customer_id: number; customer_no: string; customer_name: string; branch_name: string | null; has_pending: boolean;
  total_items: number; done_items: number; deferred_items: number; latest_ssc: string | null;
}

/** Fetches a protected file with the session token and hands it to the browser. */
export async function openFile(path: string, fileName: string, inline = false) {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.message ?? res.statusText);
  }
  const url = URL.createObjectURL(await res.blob());
  if (inline) window.open(url, '_blank', 'noopener');
  else {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function uploadFile<T>(path: string, fields: Record<string, string>, file: File): Promise<T> {
  const token = tokenStore.get();
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  body.append('file', file);
  const res = await fetch(`/api${path}`, { method: 'POST', body, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, Array.isArray(data?.message) ? data.message.join('. ') : data?.message ?? res.statusText);
  return data as T;
}

// ---------------------------------------------------------------- vault, dashboard, reports, reminders

export interface ExpiryRow {
  event: string; kind: string; entity_id: number; due_date: string; what: string; detail: string | null;
  customer_id: number; customer_no: string; customer_name: string; branch_name: string | null;
  sanction_id: number | null; sanction_no: string | null; documentation_id: number | null;
}
export interface DashboardData {
  today: string; window_days: number;
  expiry: Array<{ event: string; label: string; overdue: number; upcoming: number; rows: ExpiryRow[] }>;
  unverified: Record<string, number>;
  waiting: Record<string, number>;
}
export interface VaultMovement {
  id: number; type: 'safe_in' | 'requisition' | 'temp_out' | 'return' | 'final_release'; status: string; movement_date: string;
  purpose: string | null; handed_to: string | null; expected_return_date: string | null; requisition_id: number | null; remarks: string | null;
  reject_reason: string | null; created_by: number; created_by_name: string | null; created_at: string; verified_by_name: string | null; verified_at: string | null;
}
export interface VaultFile {
  id: number; file_no: string; documentation_id: number; location_id: number; location_name: string; shelf: string | null; description: string;
  item_keys: string[]; status: 'pending_in' | 'in_vault' | 'temp_out' | 'released'; holder: string | null; due_back_date: string | null;
  sanction_id: number; sanction_no: string; customer_id: number; customer_no: string; customer_name: string; branch_name: string | null;
  items?: Array<{ key: string; name: string; status: string }>; movements?: VaultMovement[]; open_movement?: string | null;
}
export interface ReportDef {
  key: string; title: string; description: string; filters: Array<'branch' | 'from' | 'to' | 'status' | 'q'>;
  statuses?: Array<{ value: string; label: string }>; dateNote?: string;
  columns: Array<{ key: string; title: string; type?: 'text' | 'date' | 'money' | 'number'; width?: number }>;
}

// ---------------------------------------------------------------- EDMS document repository

export type Confidentiality = 'public' | 'internal' | 'confidential' | 'restricted';
export interface EdmsRow {
  id: number; doc_no: string; title: string; subject: string | null; status: string; confidentiality: Confidentiality; tags: string[];
  document_date: string | null; created_at: string; updated_at: string; archived_at: string | null; reference_no: string | null; current_version: number;
  category: string | null; department: string | null; branch: string | null; owner: string | null; snippet: string | null;
  file: { file_name: string; mime_type: string; size_bytes: number } | null;
}
export interface EdmsVersion {
  id: number; version_no: number; file_name: string; mime_type: string; size_bytes: number; sha256: string; text_status: string; note: string | null;
  uploaded_at: string; uploaded_by: string | null; text_length: number;
}
export interface EdmsDocument {
  id: number; doc_no: string; title: string; subject: string | null; description: string | null; category_id: number; tags: string[];
  department_id: number | null; branch_id: number | null; owner_id: number; responsible_user_id: number | null; document_date: string | null;
  reference_no: string | null; status: string; confidentiality: Confidentiality; retention_until: string | null; expiry_date: string | null;
  archived_at: string | null; current_version: number; created_at: string; updated_at: string;
  category: { id: number; code: string; name: string } | null; department: { id: number; name: string } | null; branch: { id: number; name: string } | null;
  owner: { id: number; full_name: string } | null; responsible: { id: number; full_name: string } | null; created_by_user: { id: number; full_name: string } | null;
  versions: EdmsVersion[];
  access: Array<{ id: number; principal_type: 'user' | 'group' | 'department'; principal_id: number; can_download: boolean; principal_name: string | null }>;
  activity: Array<{ id: number; action: string; detail: string | null; at: string; user: string | null }>;
  can: { download: boolean; edit: boolean; upload: boolean; archive: boolean; approve: boolean; delete: boolean; manage_access: boolean };
}
export interface SavedSearch { id: number; name: string; query: Record<string, string> }
export interface EdmsStats {
  total: number; today: number; archived: number;
  byCategory: Array<{ category_id: number; n: number }>; byStatus: Array<{ status: string; n: number }>;
  byDepartment: Array<{ department: string; n: number }>; monthly: Array<{ month: string; n: number }>;
}
export interface InboxItem { id: number; kind: string; title: string; body: string | null; link: string | null; created_at: string; read_at: string | null }

/** Sends a multipart form; repeated keys (several files) are allowed. */
export async function postForm<T>(path: string, form: FormData): Promise<T> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, { method: 'POST', body: form, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new ApiError(res.status, Array.isArray(data?.message) ? data.message.join('. ') : data?.message ?? res.statusText) as ApiError & { data?: unknown };
    err.data = data;
    throw err;
  }
  return data as T;
}

/** A temporary local address for a protected file, for previews. Revoke it when done. */
export async function blobUrl(path: string): Promise<string> {
  const token = tokenStore.get();
  const res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.message ?? res.statusText);
  }
  return URL.createObjectURL(await res.blob());
}

// ---------------------------------------------------------------- workflow and correspondence

export interface WfStep { name: string; kind?: string; assignees: string[]; mode?: 'any' | 'all'; sla_hours?: number; escalate_to?: string }
export interface WfTemplate { id: number; code: string; name: string; description: string | null; module: string; steps: WfStep[] }
export interface WfTask {
  id: number; step_no: number; step_name: string; status: string; assignee: string; assignee_type: 'user' | 'role' | 'department'; due_at: string | null;
  escalated_at: string | null; acted_by_name: string | null; acted_for_name: string | null; acted_at: string | null; comment: string | null;
  can_act: boolean; blocked_reason: string | null; on_behalf_of: number | null;
}
export interface WfHistory { id: number; action: string; step_no: number | null; user: string | null; on_behalf_of_name: string | null; detail: string | null; comment: string | null; at: string }
export interface WfInstance {
  id: number; entity_type: string; entity_id: number; status: string; current_step: number; title: string; link: string; steps: WfStep[];
  template_name: string; started_by_name: string; started_at: string; finished_at: string | null; tasks: WfTask[]; history: WfHistory[]; can_cancel: boolean;
}
export interface WfMyTask {
  id: number; step_no: number; step_name: string; due_at: string | null; instance_id: number; title: string; link: string; entity_type: string;
  submitted_by: string; started_at: string; steps_total: number; overdue: boolean; can_act: boolean; blocked_reason: string | null; escalated_at: string | null;
}
export interface Letter {
  id: number; direction: 'in' | 'out'; ref_no: string; external_ref: string | null; subject: string; organization: string | null; person: string | null; address: string | null;
  letter_date: string | null; received_on: string | null; sent_on: string | null; mode: string | null; priority: string; department_id: number | null;
  responsible_user_id: number | null; due_date: string | null; related_id: number | null; remarks: string | null; body: string | null; status: string;
  confidentiality: Confidentiality; dispatch_ref: string | null; created_at: string; overdue: boolean;
  department?: { id: number; name: string } | null; responsible?: { id: number; full_name: string } | null; prepared_by_user?: { id: number; full_name: string } | null;
  approved_by_user?: { id: number; full_name: string } | null; created_by_user?: { id: number; full_name: string } | null;
  documents?: Array<{ id: number; doc_no?: string; title?: string; status?: string; hidden?: boolean; can_download?: boolean; version?: EdmsVersion }>;
  related?: Array<{ id: number; direction: 'in' | 'out'; ref_no: string; subject: string; status: string }>;
  log?: Array<{ id: number; action: string; detail: string | null; at: string; user: string | null }>;
  workflow?: { current: WfInstance | null; earlier: Array<{ id: number; status: string }> } | null;
  can?: { edit: boolean; assign: boolean; progress: boolean; submit: boolean; dispatch: boolean; reply: boolean; attach: boolean };
  // list extras
  department_name?: string; responsible_name?: string; related_ref?: string | null; attachments?: number; prepared_by_name?: string | null;
}
export interface LetterRow {
  id: number; direction: 'in' | 'out'; ref_no: string; external_ref: string | null; subject: string; organization: string | null; person: string | null;
  letter_date: string | null; received_on: string | null; sent_on: string | null; mode: string | null; priority: string; due_date: string | null; status: string;
  confidentiality: Confidentiality; created_at: string; department: string | null; responsible: string | null; prepared_by_name: string | null;
  related_ref: string | null; overdue: boolean; attachments: number;
}
