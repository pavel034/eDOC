import { Tag } from 'antd';
import type { DocStatus } from '../api';

export const DOC_STATUS: Record<DocStatus, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'default' },
  obtained: { label: 'Obtained', color: 'green' },
  deferred: { label: 'Deferred', color: 'orange' },
  waived: { label: 'Waived', color: 'purple' },
  inadequate: { label: 'Inadequate', color: 'red' },
};

export function DocStatusTag({ status }: { status: DocStatus }) {
  const s = DOC_STATUS[status] ?? { label: status, color: 'default' };
  return <Tag color={s.color}>{s.label}</Tag>;
}

export function SscTag({ kind, status }: { kind: string; status: string }) {
  const k = kind === 'clean' ? 'Clean' : 'Conditional';
  const map: Record<string, [string, string]> = {
    submitted: ['gold', 'waiting for checker'], verified: ['green', 'issued'], rejected: ['red', 'rejected'],
    cancelled: ['default', 'cancelled'], superseded: ['default', 'replaced'],
  };
  const [color, word] = map[status] ?? ['default', status];
  return <Tag color={color}>{k} SSC {word}</Tag>;
}
