import { useState } from 'react';
import {
  Alert, App, Button, Card, Checkbox, Descriptions, Empty, Form, Input, Modal, Popconfirm, Segmented, Select, Space, Table, Timeline, Typography,
} from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type Documentation, type SetupRecord, type VaultFile, type VaultMovement } from '../api';
import { useAuth } from '../auth';
import { FileStatusTag, MOVEMENT, MovementTag } from '../components/VaultTags';

const today = () => new Date().toISOString().slice(0, 10);

export function VaultFilesTable({ rows, loading, pagination }: { rows: VaultFile[]; loading?: boolean; pagination?: false | object }) {
  const navigate = useNavigate();
  return (
    <Table<VaultFile> rowKey="id" size="small" loading={loading} dataSource={rows} pagination={pagination ?? false}
      onRow={(r) => ({ onClick: () => navigate(`/vault/${r.id}`), style: { cursor: 'pointer' } })}
      columns={[
        { title: 'File', dataIndex: 'file_no', width: 120 },
        { title: 'Customer', render: (_, r) => `${r.customer_no} · ${r.customer_name}` },
        { title: 'Sanction', dataIndex: 'sanction_no', width: 120 },
        { title: 'Contents', dataIndex: 'description' },
        { title: 'Location', render: (_, r) => `${r.location_name}${r.shelf ? ` / ${r.shelf}` : ''}` },
        { title: 'Status', render: (_, r) => <FileStatusTag status={r.status} /> },
        { title: 'Out with / due back', render: (_, r) => r.status === 'temp_out' ? (
          <span style={{ color: r.due_back_date && r.due_back_date < today() ? '#cf1322' : undefined }}>{r.holder} · {r.due_back_date}</span>
        ) : null },
        { title: 'Open', render: (_, r) => r.open_movement ? <MovementTag type={r.open_movement.split(':')[0]} status={r.open_movement.split(':')[1]} /> : null },
      ]} />
  );
}

export function VaultPage() {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page) });
  if (status) params.set('status', status);
  if (q) params.set('q', q);
  const { data, isLoading } = useQuery({ queryKey: ['vault', params.toString()], queryFn: () => api<{ total: number; rows: VaultFile[] }>(`/vault/files?${params}`) });
  return (
    <Card title="Vault" extra={
      <Space>
        <Segmented value={status} onChange={(v) => { setStatus(v as string); setPage(1); }} options={[
          { value: '', label: 'All' }, { value: 'waiting', label: 'Waiting for checker' }, { value: 'requested', label: 'Requisitions' },
          { value: 'temp_out', label: 'Out' }, { value: 'overdue', label: 'Overdue' }, { value: 'in_vault', label: 'In vault' }, { value: 'released', label: 'Released' },
        ]} />
        <Input.Search placeholder="File, customer, sanction" allowClear onSearch={(v) => { setQ(v); setPage(1); }} style={{ width: 220 }} />
      </Space>
    }>
      <p style={{ marginTop: 0, color: '#888' }}>To put documents in the vault, open a verified checklist and use its Vault tab.</p>
      <VaultFilesTable rows={data?.rows ?? []} loading={isLoading}
        pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true }} />
    </Card>
  );
}

type MoveKind = 'requisition' | 'temp_out' | 'return' | 'final_release' | 'safe_in';

export function VaultFilePage() {
  const id = Number(useParams().id);
  const { can, me } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [move, setMove] = useState<MoveKind | null>(null);
  const [reasonFor, setReasonFor] = useState<{ m: VaultMovement; action: 'reject' | 'decline' } | null>(null);
  const [reason, setReason] = useState('');
  const { data: f } = useQuery({ queryKey: ['vault-file', id], queryFn: () => api<VaultFile>(`/vault/files/${id}`) });
  const done = (v: VaultFile) => { qc.setQueryData(['vault-file', id], v); qc.invalidateQueries({ queryKey: ['vault'] }); };
  const onError = (e: Error) => message.error(e.message);
  const add = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<VaultFile>(`/vault/files/${id}/movements`, { body }),
    onSuccess: (v) => { done(v); setMove(null); message.success(move === 'requisition' ? 'Requisition sent to the vault' : 'Saved. A checker must verify it.'); },
    onError,
  });
  const act = useMutation({
    mutationFn: ({ mid, action, body }: { mid: number; action: string; body?: object }) => api<VaultFile>(`/vault/movements/${mid}/${action}`, { body: body ?? {} }),
    onSuccess: (v) => { done(v); setReasonFor(null); message.success('Done'); },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api(`/vault/files/${id}`, { method: 'DELETE' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['vault'] }); navigate('/vault'); },
    onError,
  });
  if (!f) return <Card loading />;
  const open = f.movements!.find((m) => m.status === 'submitted');
  const req = f.movements!.find((m) => m.type === 'requisition' && m.status === 'requested');
  const maker = can('vault.maker');
  const openMove = (k: MoveKind) => {
    form.resetFields();
    form.setFieldsValue({ movement_date: today(), purpose: k === 'temp_out' && req ? req.purpose : undefined, requisition_id: k === 'temp_out' && req ? req.id : undefined });
    setMove(k);
  };
  return (
    <Card title={<Space><span>Vault file {f.file_no}</span><FileStatusTag status={f.status} /></Space>} extra={
      <Space>
        {!open && f.status === 'in_vault' && (can('vault.request') || maker) && !req && <Button onClick={() => openMove('requisition')}>Request file</Button>}
        {!open && f.status === 'in_vault' && maker && <Button onClick={() => openMove('temp_out')}>{req ? 'Hand out (requisition)' : 'Temporary out'}</Button>}
        {!open && f.status === 'temp_out' && maker && <Button type="primary" onClick={() => openMove('return')}>Record return</Button>}
        {!open && f.status === 'in_vault' && maker && <Button danger onClick={() => openMove('final_release')}>Final release</Button>}
        {!open && f.status === 'pending_in' && maker && <Button type="primary" onClick={() => openMove('safe_in')}>Safe-in again</Button>}
        {!open && f.status === 'pending_in' && maker && <Popconfirm title="Delete this file record?" onConfirm={() => remove.mutate()}><Button danger>Delete</Button></Popconfirm>}
      </Space>
    }>
      <Descriptions size="small" column={3} bordered style={{ marginBottom: 16 }}>
        <Descriptions.Item label="Customer"><Link to={`/customers/${f.customer_id}`}>{f.customer_no} · {f.customer_name}</Link></Descriptions.Item>
        <Descriptions.Item label="Sanction"><Link to={`/sanctions/${f.sanction_id}`}>{f.sanction_no}</Link> · <Link to={`/documentation/${f.documentation_id}`}>checklist</Link></Descriptions.Item>
        <Descriptions.Item label="Location">{f.location_name}{f.shelf ? ` / ${f.shelf}` : ''}</Descriptions.Item>
        <Descriptions.Item label="Contents" span={2}>{f.description}</Descriptions.Item>
        <Descriptions.Item label="Out with">{f.status === 'temp_out' || f.status === 'released' ? `${f.holder ?? ''}${f.due_back_date ? `, due back ${f.due_back_date}` : ''}` : '-'}</Descriptions.Item>
        <Descriptions.Item label="Documents in the file" span={3}>{f.items!.length ? f.items!.map((i) => i.name).join(' · ') : 'Not listed'}</Descriptions.Item>
      </Descriptions>
      {open && (
        <Alert type="warning" showIcon style={{ marginBottom: 16 }} title={`${MOVEMENT[open.type]} by ${open.created_by_name} is waiting for a checker`}
          description={[open.handed_to && `To: ${open.handed_to}`, open.purpose, open.expected_return_date && `Due back ${open.expected_return_date}`].filter(Boolean).join(' · ')}
          action={can('vault.checker') && open.created_by !== me?.id ? (
            <Space orientation="vertical">
              <Button size="small" type="primary" loading={act.isPending} onClick={() => act.mutate({ mid: open.id, action: 'verify' })}>Verify</Button>
              <Button size="small" danger onClick={() => { setReason(''); setReasonFor({ m: open, action: 'reject' }); }}>Reject</Button>
            </Space>
          ) : open.created_by === me?.id ? <Button size="small" onClick={() => act.mutate({ mid: open.id, action: 'cancel' })}>Cancel</Button> : undefined} />
      )}
      {req && (
        <Alert type="info" showIcon style={{ marginBottom: 16 }} title={`Requisition by ${req.created_by_name}: ${req.purpose}`}
          action={maker ? <Button size="small" danger onClick={() => { setReason(''); setReasonFor({ m: req, action: 'decline' }); }}>Decline</Button>
            : req.created_by === me?.id ? <Button size="small" onClick={() => act.mutate({ mid: req.id, action: 'cancel' })}>Cancel</Button> : undefined} />
      )}
      <Typography.Title level={5}>Movement register</Typography.Title>
      <Timeline items={f.movements!.map((m) => ({
        color: m.status === 'verified' || m.status === 'fulfilled' ? 'green' : m.status === 'rejected' || m.status === 'declined' ? 'red' : m.status === 'cancelled' ? 'gray' : 'blue',
        content: (
          <div>
            <Space><b>{m.movement_date}</b><MovementTag type={m.type} status={m.status} /></Space>
            <div style={{ color: '#555' }}>
              {[m.handed_to && `To ${m.handed_to}`, m.purpose, m.expected_return_date && `due back ${m.expected_return_date}`, m.remarks].filter(Boolean).join(' · ')}
            </div>
            <small style={{ color: '#888' }}>By {m.created_by_name}{m.verified_by_name ? `, ${m.status === 'declined' ? 'declined' : 'checked'} by ${m.verified_by_name}` : ''}{m.reject_reason ? `: ${m.reject_reason}` : ''}</small>
          </div>
        ),
      }))} />

      <Modal open={!!move} title={move ? MOVEMENT[move] : ''} okText={move === 'requisition' ? 'Send request' : 'Save for checker'} confirmLoading={add.isPending}
        onCancel={() => setMove(null)} onOk={() => form.submit()}>
        <Form form={form} layout="vertical" onFinish={(v) => add.mutate({ ...v, type: move })}>
          <Form.Item name="requisition_id" hidden><Input /></Form.Item>
          <Form.Item name="movement_date" label="Date" rules={[{ required: true }]}><Input type="date" /></Form.Item>
          {(move === 'temp_out' || move === 'final_release') && (
            <Form.Item name="handed_to" label={move === 'final_release' ? 'Released to' : 'Handed to'} rules={[{ required: true }]}><Input placeholder="Name and designation" /></Form.Item>
          )}
          {(move === 'temp_out' || move === 'final_release' || move === 'requisition') && (
            <Form.Item name="purpose" label={move === 'final_release' ? 'Reason for release' : 'Purpose'} rules={[{ required: true }]}><Input.TextArea rows={2} placeholder={move === 'final_release' ? 'e.g. Loan fully adjusted, sanction closed' : undefined} /></Form.Item>
          )}
          {move === 'temp_out' && <Form.Item name="expected_return_date" label="Must come back by" rules={[{ required: true }]}><Input type="date" /></Form.Item>}
          <Form.Item name="remarks" label="Remarks"><Input /></Form.Item>
        </Form>
      </Modal>
      <Modal open={!!reasonFor} title={reasonFor?.action === 'decline' ? 'Decline requisition' : 'Reject movement'} okButtonProps={{ danger: true, disabled: !reason.trim() }}
        okText={reasonFor?.action === 'decline' ? 'Decline' : 'Reject'} onCancel={() => setReasonFor(null)}
        onOk={() => reasonFor && act.mutate({ mid: reasonFor.m.id, action: reasonFor.action, body: { reason } })}>
        <Input.TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" autoFocus />
      </Modal>
    </Card>
  );
}

/** The Vault tab on a checklist: its files, and safe-in of a new one. */
export function DocumentationVaultTab({ doc }: { doc: Documentation }) {
  const { can } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['vault', 'doc', doc.id], queryFn: () => api<{ rows: VaultFile[] }>(`/vault/files?documentationId=${doc.id}`) });
  const { data: locations = [] } = useQuery({ queryKey: ['setup', 'vault-locations', 'live'], queryFn: () => api<SetupRecord[]>('/setup/vault-locations?live=true'), enabled: open });
  const { data: titles = [] } = useQuery({ queryKey: ['setup', 'document-titles', 'live'], queryFn: () => api<SetupRecord[]>('/setup/document-titles?live=true') });
  const create = useMutation({
    mutationFn: (v: Record<string, unknown>) => api<VaultFile>('/vault/files', { body: { ...v, documentation_id: doc.id } }),
    onSuccess: (f) => { qc.invalidateQueries({ queryKey: ['vault'] }); message.success(`Vault file ${f.file_no} opened. A checker must verify the safe-in.`); navigate(`/vault/${f.id}`); },
    onError: (e: Error) => message.error(e.message),
  });
  const title = (id: number) => String(titles.find((t) => t.id === id)?.name ?? '');
  const options = doc.live.items.flatMap((i) => [
    { value: i.key, label: title(i.document_title_id) },
    ...i.sub_items.map((s) => ({ value: s.key, label: `${title(i.document_title_id)} · ${s.label}` })),
  ]);
  return (
    <>
      {can('vault.maker') && doc.verified_at && (
        <Button type="primary" style={{ marginBottom: 12 }} onClick={() => {
          form.resetFields();
          form.setFieldsValue({ movement_date: today(), item_keys: doc.live.items.filter((i) => i.status === 'obtained').map((i) => i.key), description: `Security documents of ${doc.sanction_no}` });
          setOpen(true);
        }}>Put documents in the vault</Button>
      )}
      {!doc.verified_at && <Alert type="info" showIcon style={{ marginBottom: 12 }} title="Documents go into the vault once the checklist is verified." />}
      {data?.rows.length ? <VaultFilesTable rows={data.rows} /> : <Empty description="No vault file yet" />}
      <Modal open={open} title="Safe-in" width={640} okText="Save for checker" confirmLoading={create.isPending} onCancel={() => setOpen(false)} onOk={() => form.submit()}>
        <Form form={form} layout="vertical" onFinish={(v) => create.mutate(v)}>
          <Form.Item name="location_id" label="Vault location" rules={[{ required: true }]}><Select options={locations.map((l) => ({ value: l.id, label: String(l.name) }))} /></Form.Item>
          <Form.Item name="shelf" label="Rack / shelf / box"><Input /></Form.Item>
          <Form.Item name="description" label="Contents" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="item_keys" label="Documents in this file"><Checkbox.Group options={options} style={{ display: 'grid', gap: 4 }} /></Form.Item>
          <Form.Item name="movement_date" label="Safe-in date" rules={[{ required: true }]}><Input type="date" /></Form.Item>
          <Form.Item name="remarks" label="Remarks"><Input /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
