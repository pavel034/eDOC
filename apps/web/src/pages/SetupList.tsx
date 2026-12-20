import { useMemo, useState } from 'react';
import { App, Button, Card, Descriptions, Drawer, Form, Input, Modal, Popconfirm, Segmented, Space, Table, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useParams } from 'react-router-dom';
import { api, type FieldSpec, type SetupListInfo, type SetupRecord } from '../api';
import { useAuth } from '../auth';
import { FieldInput } from '../components/FieldInput';
import { StatusTag } from '../components/StatusTag';

function display(field: FieldSpec, value: unknown, refs: Record<string, SetupRecord[]>): string {
  if (value === null || value === undefined || value === '') return '';
  if (field.type === 'boolean') return value ? 'Yes' : 'No';
  if (field.type === 'ref') {
    const r = refs[field.ref!]?.find((x) => x.id === value);
    return r ? `${r.code} · ${r.name}` : String(value);
  }
  if (field.name === 'items' && Array.isArray(value)) {
    return value.map((i: { title_code: string; mandatory?: boolean }) => `${i.title_code}${i.mandatory === false ? ' (optional)' : ''}`).join(', ');
  }
  if (field.name === 'recipients' && Array.isArray(value)) {
    return value.map((r: { type: string; value?: string }) => (r.value ? `${r.type}: ${r.value}` : r.type.replace('_', ' '))).join(', ');
  }
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}

/** Turns form values into the API's shape (numbers in lead_days, etc). */
function toPayload(fields: FieldSpec[], v: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (!(f.name in v)) continue;
    let val = v[f.name];
    if (f.name === 'lead_days' && Array.isArray(val)) val = val.map((x) => Number(x));
    if (f.type === 'boolean') val = !!val;
    if ((f.type === 'string' || f.type === 'text') && val === undefined) val = null;
    out[f.name] = val;
  }
  return out;
}

export function SetupListPage() {
  const { list: key = '' } = useParams();
  const { me } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'pending'>('all');
  const [editing, setEditing] = useState<SetupRecord | 'new' | null>(null);
  const [viewing, setViewing] = useState<SetupRecord | null>(null);
  const [rejecting, setRejecting] = useState<SetupRecord | null>(null);
  const [form] = Form.useForm();
  const [rejectForm] = Form.useForm();

  const { data: lists } = useQuery({ queryKey: ['setup-lists'], queryFn: () => api<SetupListInfo[]>('/setup') });
  const spec = lists?.find((l) => l.key === key);
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['setup', key, filter],
    queryFn: () => api<SetupRecord[]>(`/setup/${key}${filter === 'pending' ? '?pending=true' : ''}`),
    enabled: !!spec?.rights.view,
  });
  const refLists = useMemo(() => [...new Set(spec?.fields.filter((f) => f.ref).map((f) => f.ref!) ?? [])], [spec]);
  const { data: refs = {} } = useQuery({
    queryKey: ['setup-refs', refLists],
    queryFn: async () => Object.fromEntries(await Promise.all(refLists.map(async (r) => [r, await api<SetupRecord[]>(`/setup/${r}`)]))),
    enabled: refLists.length > 0,
  });

  const done = (text: string) => {
    message.success(text);
    qc.invalidateQueries({ queryKey: ['setup', key] });
    setEditing(null);
    setViewing(null);
    setRejecting(null);
  };
  const onError = (e: Error) => message.error(e.message);

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) =>
      editing === 'new'
        ? api(`/setup/${key}`, { body: toPayload(spec!.fields, v) })
        : api(`/setup/${key}/${(editing as SetupRecord).id}`, { method: 'PUT', body: { ...toPayload(spec!.fields, v), version: (editing as SetupRecord).version } }),
    onSuccess: () => done('Saved and sent to a checker'),
    onError,
  });
  const action = useMutation({
    mutationFn: ({ r, act, body }: { r: SetupRecord; act: string; body?: unknown }) =>
      api(`/setup/${key}/${r.id}/${act}`, { body: body ?? { version: r.version } }),
    onSuccess: (_d, v) => done({ verify: 'Verified', reject: 'Rejected', deactivate: 'Deactivation sent to a checker', activate: 'Activation sent to a checker' }[v.act] ?? 'Done'),
    onError,
  });

  if (lists && !spec?.rights.view) return <Navigate to="/" replace />;
  if (!spec) return null;

  const openEdit = (r: SetupRecord | 'new') => setEditing(r);

  // The form shows the maker's pending values when a change is already waiting.
  const initialValues = (() => {
    if (!editing || editing === 'new') return {};
    const values = { ...editing, ...(editing.status === 'submitted' && editing.pending ? editing.pending : {}) };
    return Object.fromEntries(spec.fields.map((f) => [f.name, values[f.name]]));
  })();

  const mine = (r: SetupRecord) => r.updated_by === me?.id;
  const canEdit = (r: SetupRecord) => spec.rights.maker && (r.status !== 'submitted' || (mine(r) && (r.pending_action === 'create' || r.pending_action === 'update')));
  const canCheck = (r: SetupRecord) => spec.rights.checker && r.status === 'submitted' && !mine(r);

  const tableFields = spec.fields.filter((f) => f.type !== 'text' && f.name !== 'items' && f.name !== 'recipients').slice(0, 5);

  return (
    <Card
      title={spec.label}
      extra={
        <Space>
          <Segmented value={filter} onChange={(v) => setFilter(v as 'all' | 'pending')} options={[{ value: 'all', label: 'All' }, { value: 'pending', label: 'Waiting for checker' }]} />
          {spec.rights.maker && <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit('new')}>Add</Button>}
        </Space>
      }
    >
      <Table<SetupRecord>
        rowKey="id"
        loading={isLoading}
        dataSource={rows}
        size="small"
        pagination={{ pageSize: 25, hideOnSinglePage: true }}
        onRow={(r) => ({ onDoubleClick: () => setViewing(r) })}
        columns={[
          ...tableFields.map((f) => ({ title: f.label, dataIndex: f.name, render: (v: unknown) => display(f, v, refs) })),
          { title: 'Status', render: (_: unknown, r: SetupRecord) => <StatusTag r={r} /> },
          {
            title: '',
            align: 'right' as const,
            render: (_: unknown, r: SetupRecord) => (
              <Space size="small">
                <Button size="small" type="link" onClick={() => setViewing(r)}>View</Button>
                {canEdit(r) && <Button size="small" type="link" onClick={() => openEdit(r)}>Edit</Button>}
                {canCheck(r) && <Button size="small" type="link" onClick={() => setViewing(r)}>Check</Button>}
              </Space>
            ),
          },
        ]}
      />

      <Modal
        open={!!editing}
        title={editing === 'new' ? `Add to ${spec.label.toLowerCase()}` : `Edit ${(editing as SetupRecord | null)?.code ?? ''}`}
        onCancel={() => setEditing(null)}
        onOk={() => form.submit()}
        okText="Save and submit"
        confirmLoading={save.isPending}
        width={spec.key === 'checklist-templates' || spec.key === 'reminder-rules' ? 760 : 560}
        destroyOnHidden
      >
        <Form form={form} key={editing === 'new' ? 'new' : (editing as SetupRecord | null)?.id} layout="vertical" initialValues={initialValues} onFinish={(v) => save.mutate(v)}>
          {spec.fields.map((f) => (
            <FieldInput key={f.name} field={f} listKey={spec.key} locked={editing !== 'new' && !!(editing as SetupRecord | null)?.verified_at} />
          ))}
        </Form>
        <Typography.Text type="secondary">A different user with the checker right must verify this before it is used.</Typography.Text>
      </Modal>

      <Drawer open={!!viewing} size={560} title={viewing ? `${viewing.code} · ${viewing.name}` : ''} onClose={() => setViewing(null)}
        extra={viewing && (
          <Space>
            {canCheck(viewing) && <Button onClick={() => { rejectForm.resetFields(); setRejecting(viewing); }} danger>Reject</Button>}
            {canCheck(viewing) && <Button type="primary" loading={action.isPending} onClick={() => action.mutate({ r: viewing, act: 'verify' })}>Verify</Button>}
            {spec.rights.maker && viewing.verified_at && viewing.status !== 'submitted' && (
              <Popconfirm title={viewing.is_active ? 'Send deactivation to a checker?' : 'Send activation to a checker?'}
                onConfirm={() => action.mutate({ r: viewing, act: viewing.is_active ? 'deactivate' : 'activate', body: {} })}>
                <Button>{viewing.is_active ? 'Deactivate' : 'Activate'}</Button>
              </Popconfirm>
            )}
          </Space>
        )}
      >
        {viewing && (
          <>
            <div style={{ marginBottom: 12 }}><StatusTag r={viewing} /></div>
            {viewing.status === 'submitted' && mine(viewing) && (
              <Typography.Paragraph type="secondary">You made this change, so another user must verify it.</Typography.Paragraph>
            )}
            <Descriptions column={1} size="small" bordered>
              {spec.fields.map((f) => {
                const live = display(f, viewing[f.name], refs);
                const proposed = viewing.pending_action === 'update' && viewing.pending && f.name in viewing.pending ? display(f, viewing.pending[f.name], refs) : null;
                return (
                  <Descriptions.Item key={f.name} label={f.label}>
                    {proposed !== null && proposed !== live ? (
                      <>
                        <div><Typography.Text delete type="secondary">{live || '(empty)'}</Typography.Text></div>
                        <div><Typography.Text mark>{proposed || '(empty)'}</Typography.Text></div>
                      </>
                    ) : <span style={{ whiteSpace: 'pre-wrap' }}>{live}</span>}
                  </Descriptions.Item>
                );
              })}
              <Descriptions.Item label="Version">{viewing.version}</Descriptions.Item>
              {viewing.reject_reason && <Descriptions.Item label="Reject reason">{viewing.reject_reason}</Descriptions.Item>}
            </Descriptions>
          </>
        )}
      </Drawer>

      <Modal open={!!rejecting} title="Reject this change" onCancel={() => setRejecting(null)} onOk={() => rejectForm.submit()} okButtonProps={{ danger: true, loading: action.isPending }} okText="Reject">
        <Form form={rejectForm} layout="vertical" onFinish={(v) => action.mutate({ r: rejecting!, act: 'reject', body: { reason: v.reason, version: rejecting!.version } })}>
          <Form.Item name="reason" label="Reason" rules={[{ required: true }]}><Input.TextArea rows={3} autoFocus /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
