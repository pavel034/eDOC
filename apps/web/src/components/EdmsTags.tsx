import { Tag } from 'antd';
import { EyeInvisibleOutlined, GlobalOutlined, LockOutlined, TeamOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { api, type Confidentiality } from '../api';

export const DOC_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft', under_review: 'Under review', pending_approval: 'Pending approval', approved: 'Approved', rejected: 'Rejected', archived: 'Archived',
};
const STATUS_COLORS: Record<string, string> = { draft: 'default', under_review: 'blue', pending_approval: 'gold', approved: 'green', rejected: 'red', archived: 'purple' };

export function DocStatusTag({ status }: { status: string }) {
  return <Tag color={STATUS_COLORS[status] ?? 'default'}>{DOC_STATUS_LABELS[status] ?? status}</Tag>;
}

const CONF: Record<Confidentiality, { color: string; icon: React.ReactNode; label: string }> = {
  public: { color: 'cyan', icon: <GlobalOutlined />, label: 'Public' },
  internal: { color: 'default', icon: <TeamOutlined />, label: 'Internal' },
  confidential: { color: 'orange', icon: <LockOutlined />, label: 'Confidential' },
  restricted: { color: 'red', icon: <EyeInvisibleOutlined />, label: 'Restricted' },
};
export function ConfidentialityTag({ value }: { value: Confidentiality }) {
  const c = CONF[value] ?? CONF.internal;
  return <Tag color={c.color} icon={c.icon}>{c.label}</Tag>;
}

export function fileSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export interface EdmsLookups {
  categories: Array<{ id: number; code: string; name: string; parent_id: number | null; default_confidentiality: Confidentiality; retention_years: number | null }>;
  departments: Array<{ id: number; code: string; name: string }>;
  branches: Array<{ id: number; code: string; name: string }>;
  users: Array<{ id: number; full_name: string; username: string; department_id: number | null }>;
  groups: Array<{ id: number; code: string; name: string }>;
  allowed_types: string[];
  max_file_mb: number;
}
export function useEdmsLookups() {
  return useQuery({ queryKey: ['edms', 'lookups'], queryFn: () => api<EdmsLookups>('/edms/lookups'), staleTime: 5 * 60_000 });
}
