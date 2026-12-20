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
