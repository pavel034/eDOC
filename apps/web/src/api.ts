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
