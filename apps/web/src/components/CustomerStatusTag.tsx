import { Tag, Tooltip } from 'antd';
import type { CustomerStatus } from '../api';

export function CustomerStatusTag({ status, verifiedAt, rejectReason }: { status: CustomerStatus; verifiedAt: string | null; rejectReason?: string | null }) {
  const changing = !!verifiedAt && status !== 'verified';
  if (status === 'verified') return <Tag color="green">Verified</Tag>;
  if (status === 'submitted') return <Tag color="gold">{changing ? 'Change waiting for checker' : 'Waiting for checker'}</Tag>;
  if (status === 'rejected') return <Tooltip title={rejectReason}><Tag color="red">{changing ? 'Change rejected' : 'Rejected'}</Tag></Tooltip>;
  return <Tag color="blue">{changing ? 'Verified, change in draft' : 'Draft'}</Tag>;
}
