import { Tag } from 'antd';
import type { CustomerStatus } from '../api';

export function LifecycleTag({ lifecycle }: { lifecycle: string }) {
  const color = { sanctioned: 'blue', active: 'green', closed: 'default' }[lifecycle] ?? 'default';
  const label = { sanctioned: 'Sanctioned', active: 'Active', closed: 'Closed' }[lifecycle] ?? lifecycle;
  return <Tag color={color}>{label}</Tag>;
}

const ACTION: Record<string, string> = { create: '', update: 'change', activate: 'activation', close: 'closing' };

export function SanctionStatusTag({ status, verifiedAt, action }: { status: CustomerStatus; verifiedAt: string | null; action: string | null }) {
  if (status === 'verified') return <Tag color="green">Verified</Tag>;
  const what = verifiedAt && action ? ACTION[action] : '';
  if (status === 'submitted') return <Tag color="gold">{what ? `${what[0].toUpperCase()}${what.slice(1)} waiting for checker` : 'Waiting for checker'}</Tag>;
  if (status === 'rejected') return <Tag color="red">{what ? `${what[0].toUpperCase()}${what.slice(1)} rejected` : 'Rejected'}</Tag>;
  return <Tag color="blue">{what ? `${what[0].toUpperCase()}${what.slice(1)} in draft` : 'Draft'}</Tag>;
}
