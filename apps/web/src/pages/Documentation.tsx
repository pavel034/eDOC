import { useState } from 'react';
import { App, Button, Card, Input, Modal, Progress, Segmented, Space, Table, Tag } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api, type DocumentationRow, type EditRequest } from '../api';
import { useAuth } from '../auth';
import { SanctionStatusTag } from '../components/SanctionTags';
import { SscTag } from '../components/DocTags';

export function DocumentationPage() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  const { data, isLoading } = useQuery({
    queryKey: ['documentation', params.toString()],
    queryFn: () => api<{ total: number; rows: DocumentationRow[] }>(`/documentation?${params}`),
  });
  return (
    <Card title="Documentation" extra={
      <Space>
        <Segmented value={status} onChange={(v) => { setStatus(v as string); setPage(1); }} options={[
          { value: '', label: 'All' }, { value: 'pending', label: 'Waiting for checker' }, { value: 'incomplete', label: 'Documents outstanding' }, { value: 'unverified', label: 'Not verified yet' },
        ]} />
        <Input.Search placeholder="Sanction, customer" allowClear onSearch={(v) => { setQ(v); setPage(1); }} style={{ width: 240 }} />
      </Space>
    }>
      <p style={{ marginTop: 0, color: '#888' }}>To prepare a checklist, open a verified sanction and use its Documentation tab.</p>
      <Table<DocumentationRow>
        rowKey="id" size="small" loading={isLoading} dataSource={data?.rows ?? []}
        pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true }}
        onRow={(r) => ({ onClick: () => navigate(`/documentation/${r.id}`), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Sanction', render: (_, r) => <span>{r.sanction_no}<br /><small style={{ color: '#888' }}>{r.sanction_ref}</small></span> },
          { title: 'Customer', render: (_, r) => `${r.customer_no} · ${r.customer_name}` },
          { title: 'Branch', dataIndex: 'branch_name' },
          { title: 'Documents', width: 200, render: (_, r) => (
            <Space orientation="vertical" size={0} style={{ width: '100%' }}>
              <Progress percent={r.total_items ? Math.round((r.done_items / r.total_items) * 100) : 0} size="small" format={() => `${r.done_items}/${r.total_items}`} />
              {r.deferred_items > 0 && <small style={{ color: '#d46b08' }}>{r.deferred_items} deferred</small>}
            </Space>
          ) },
          { title: 'Checklist', render: (_, r) => <SanctionStatusTag status={r.status} verifiedAt={r.verified_at} action={r.has_pending ? 'update' : null} /> },
          { title: 'SSC', render: (_, r) => r.latest_ssc ? <SscTag kind={r.latest_ssc.split(':')[0]} status={r.latest_ssc.split(':')[1]} /> : <Tag>None</Tag> },
        ]}
      />
    </Card>
  );
}

export function EditRequestsPage() {
  const { can, me } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [status, setStatus] = useState('requested');
  const [declining, setDeclining] = useState<EditRequest | null>(null);
  const [note, setNote] = useState('');
  const { data = [], isLoading } = useQuery({
    queryKey: ['edit-requests', status],
    queryFn: () => api<EditRequest[]>(`/documentation/edit-requests${status ? `?status=${status}` : ''}`),
  });
  const decide = useMutation({
    mutationFn: ({ id, approve, note: n }: { id: number; approve: boolean; note?: string }) =>
      api(`/documentation/edit-requests/${id}/${approve ? 'approve' : 'decline'}`, { body: { note: n } }),
    onSuccess: (_, v) => {
      message.success(v.approve ? 'Approved. The requester can now change the checklist.' : 'Declined');
      setDeclining(null);
      qc.invalidateQueries({ queryKey: ['edit-requests'] });
    },
    onError: (e: Error) => message.error(e.message),
  });
  const canDecide = can('documentation.approve_edit');
  return (
    <Card title="Edit requests" extra={
      <Segmented value={status} onChange={(v) => setStatus(v as string)} options={[
        { value: 'requested', label: 'Waiting for decision' }, { value: 'approved', label: 'Approved' }, { value: '', label: 'All' },
      ]} />
    }>
      <p style={{ marginTop: 0, color: '#888' }}>
        A verified checklist is locked. To change it, the maker sends an edit request; {canDecide ? 'you' : 'a DM'} approve{canDecide ? '' : 's'} it here, and the change then goes to a checker.
      </p>
      <Table<EditRequest>
        rowKey="id" size="small" loading={isLoading} dataSource={data} pagination={false}
        columns={[
          { title: 'Sanction', render: (_, r) => <Link to={`/documentation/${r.documentation_id}`}>{r.sanction_no}</Link> },
          { title: 'Customer', render: (_, r) => `${r.customer_no} · ${r.customer_name}` },
          { title: 'Reason', dataIndex: 'reason' },
          { title: 'Asked by', render: (_, r) => <span>{r.requested_by_name}<br /><small style={{ color: '#888' }}>{new Date(r.requested_at).toLocaleString()}</small></span> },
          { title: 'Status', render: (_, r) => <Tag color={{ requested: 'gold', approved: 'green', declined: 'red', completed: 'default', cancelled: 'default' }[r.status]}>{r.status}</Tag> },
          { title: 'Decision', render: (_, r) => r.decided_by_name ? <span>{r.decided_by_name}{r.decision_note ? `: ${r.decision_note}` : ''}</span> : null },
          ...(canDecide ? [{
            title: '', width: 170, render: (_: unknown, r: EditRequest) => r.status === 'requested' && r.requested_by !== me?.id && (
              <Space>
                <Button size="small" type="primary" loading={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true })}>Approve</Button>
                <Button size="small" danger onClick={() => { setNote(''); setDeclining(r); }}>Decline</Button>
              </Space>
            ),
          }] : []),
        ]}
      />
      <Modal open={!!declining} title="Decline edit request" okText="Decline" okButtonProps={{ danger: true, disabled: !note.trim() }} onCancel={() => setDeclining(null)}
        onOk={() => declining && decide.mutate({ id: declining.id, approve: false, note })}>
        <Input.TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason" autoFocus />
      </Modal>
    </Card>
  );
}
