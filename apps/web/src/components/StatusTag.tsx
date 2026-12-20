import { Tag, Tooltip } from 'antd';
import type { SetupRecord } from '../api';

const ACTION_LABEL: Record<string, string> = {
  create: 'New, waiting for checker',
  update: 'Change waiting for checker',
  deactivate: 'Deactivation waiting for checker',
  activate: 'Activation waiting for checker',
};

export function StatusTag({ r }: { r: SetupRecord }) {
  if (r.status === 'submitted') return <Tag color="gold">{ACTION_LABEL[r.pending_action ?? 'create']}</Tag>;
  if (r.status === 'rejected') return <Tooltip title={r.reject_reason}><Tag color="red">Rejected</Tag></Tooltip>;
  if (!r.is_active) return <Tag>Inactive</Tag>;
  return (
    <>
      <Tag color="green">Verified</Tag>
      {r.reject_reason && <Tooltip title={`Last change rejected: ${r.reject_reason}`}><Tag color="red">Change rejected</Tag></Tooltip>}
    </>
  );
}
