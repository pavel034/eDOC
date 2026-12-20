import { Tag } from 'antd';

export const FILE_STATUS: Record<string, [string, string]> = {
  pending_in: ['gold', 'Safe-in waiting'], in_vault: ['green', 'In vault'], temp_out: ['orange', 'Temporarily out'], released: ['default', 'Released'],
};
export const MOVEMENT: Record<string, string> = { safe_in: 'Safe-in', requisition: 'Requisition', temp_out: 'Temporary out', return: 'Return', final_release: 'Final release' };
const MSTATUS: Record<string, [string, string]> = {
  submitted: ['gold', 'waiting for checker'], requested: ['blue', 'requested'], verified: ['green', 'verified'], rejected: ['red', 'rejected'],
  declined: ['red', 'declined'], fulfilled: ['green', 'fulfilled'], cancelled: ['default', 'cancelled'],
};

export function FileStatusTag({ status }: { status: string }) {
  const [c, l] = FILE_STATUS[status] ?? ['default', status];
  return <Tag color={c}>{l}</Tag>;
}

export function MovementTag({ type, status }: { type: string; status: string }) {
  const [c, l] = MSTATUS[status] ?? ['default', status];
  return <Tag color={c}>{MOVEMENT[type] ?? type} {l}</Tag>;
}
