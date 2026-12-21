import { useState } from 'react';
import { App, Badge, Button, Card, DatePicker, Form, Input, Modal, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api, type WfMyTask } from '../api';
import { useAuth } from '../auth';
import { useEdmsLookups } from '../components/EdmsTags';
import { WF_STATUS } from '../components/WorkflowPanel';

interface InstanceRow { id: number; title: string; link: string; status: string; current_step: number; steps_total: number; started_at: string; finished_at: string | null; template_name: string; started_by_name: string; waiting_at: string | null }
interface Delegation { id: number; from_user_id: number; to_user_id: number; from_name: string; to_name: string; starts_on: string; ends_on: string; reason: string | null; is_active: boolean; in_force: boolean }

function Instances({ scope }: { scope: 'mine' | 'decided' | 'all' }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<string | undefined>(scope === 'all' ? 'in_progress' : undefined);
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({
    queryKey: ['wf', 'instances', scope, status, page],
    queryFn: () => api<{ total: number; rows: InstanceRow[] }>(`/workflow/instances?scope=${scope}&page=${page}${status ? `&status=${status}` : ''}`),
  });
  return (
    <>
      <Select allowClear placeholder="Any status" style={{ width: 180, marginBottom: 12 }} value={status} onChange={(v) => { setStatus(v); setPage(1); }}
        options={Object.entries(WF_STATUS).map(([value, [label]]) => ({ value, label }))} />
      <Table<InstanceRow> rowKey="id" size="middle" loading={isLoading} dataSource={data?.rows ?? []} scroll={{ x: 900 }}
        pagination={{ current: page, pageSize: 25, total: data?.total ?? 0, onChange: setPage, hideOnSinglePage: true }}
        onRow={(r) => ({ onClick: () => navigate(r.link), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Item', dataIndex: 'title', width: 380 },
          { title: 'Workflow', dataIndex: 'template_name', width: 200 },
          { title: 'Submitted', width: 190, render: (_, r) => <span>{r.started_by_name}<br /><small style={{ color: '#888' }}>{dayjs(r.started_at).format('D MMM YYYY, HH:mm')}</small></span> },
          { title: 'Status', width: 220, render: (_, r) => <span><Tag color={WF_STATUS[r.status]?.[1]}>{WF_STATUS[r.status]?.[0] ?? r.status}</Tag>{r.status === 'in_progress' && <small style={{ color: '#888' }}>step {r.current_step + 1} of {r.steps_total}{r.waiting_at ? `: ${r.waiting_at}` : ''}</small>}</span> },
        ]} />
    </>
  );
}

function Delegations() {
  const { message } = App.useApp();
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const lookups = useEdmsLookups();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const { data = [], isLoading } = useQuery({ queryKey: ['wf', 'delegations'], queryFn: () => api<Delegation[]>('/workflow/delegations') });
  const add = useMutation({
    mutationFn: async () => {
      const v = await form.validateFields();
      return api('/workflow/delegations', { body: { from_user_id: v.from_user_id, to_user_id: v.to_user_id, starts_on: v.range[0].format('YYYY-MM-DD'), ends_on: v.range[1].format('YYYY-MM-DD'), reason: v.reason } });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['wf', 'delegations'] }); setOpen(false); form.resetFields(); message.success('Delegation saved'); },
    onError: (e: Error) => message.error(e.message),
  });
  const end = useMutation({ mutationFn: (id: number) => api(`/workflow/delegations/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['wf', 'delegations'] }) });
  const users = lookups.data?.users.map((u) => ({ value: u.id, label: `${u.full_name} (${u.username})` }));
  return (
    <>
      <p style={{ marginTop: 0, color: '#5b6b73' }}>While you are away, a delegate can approve the steps assigned to you. Their decisions are recorded as made for you. A delegate can never approve something you prepared or uploaded.</p>
      <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)} style={{ marginBottom: 12 }}>New delegation</Button>
      <Table<Delegation> rowKey="id" size="small" loading={isLoading} dataSource={data} pagination={false}
        columns={[
          { title: 'From', dataIndex: 'from_name' }, { title: 'To', dataIndex: 'to_name' },
          { title: 'Dates', render: (_, d) => `${dayjs(d.starts_on).format('D MMM YYYY')} to ${dayjs(d.ends_on).format('D MMM YYYY')}` },
          { title: 'Reason', dataIndex: 'reason' },
          { title: '', render: (_, d) => (d.is_active ? (d.in_force ? <Tag color="green">In force</Tag> : <Tag>Scheduled or past</Tag>) : <Tag>Ended</Tag>) },
          { width: 90, render: (_, d) => d.is_active && (d.from_user_id === me?.id || can('workflow.delegate_any')) && <Button size="small" onClick={() => end.mutate(d.id)}>End</Button> },
        ]} />
      <Modal open={open} title="New delegation" onCancel={() => setOpen(false)} onOk={() => add.mutate()} confirmLoading={add.isPending}>
        <Form form={form} layout="vertical">
          {can('workflow.delegate_any') && <Form.Item name="from_user_id" label="Approvals of" tooltip="Left blank, your own"><Select allowClear showSearch optionFilterProp="label" options={users} /></Form.Item>}
          <Form.Item name="to_user_id" label="Delegate to" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={users} /></Form.Item>
          <Form.Item name="range" label="From and to" rules={[{ required: true }]}><DatePicker.RangePicker style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="reason" label="Reason"><Input maxLength={500} placeholder="e.g. Annual leave" /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

export function WorkflowPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { data: tasks = [], isLoading } = useQuery({ queryKey: ['wf', 'tasks'], queryFn: () => api<WfMyTask[]>('/workflow/tasks') });
  const actionable = tasks.filter((t) => t.can_act);
  return (
    <Card title="Workflow & Approvals">
      <Tabs items={[
        {
          key: 'mine', label: <span>Waiting for me <Badge count={actionable.length} color="#146152" size="small" /></span>, children: (
            <Table<WfMyTask> rowKey="id" size="middle" loading={isLoading} dataSource={tasks} pagination={false} scroll={{ x: 820 }}
              onRow={(r) => ({ onClick: () => navigate(r.link), style: { cursor: 'pointer', opacity: r.can_act ? 1 : 0.6 } })}
              locale={{ emptyText: 'Nothing waiting for you' }}
              columns={[
                { title: 'Item', width: 360, render: (_, r) => <span><Link to={r.link}>{r.title}</Link><br /><small style={{ color: '#888' }}>{r.entity_type === 'edms_document' ? 'Document' : 'Letter'} · submitted by {r.submitted_by}, {dayjs(r.started_at).format('D MMM')}</small></span> },
                { title: 'Step', width: 190, render: (_, r) => <span>{r.step_name}<br /><small style={{ color: '#888' }}>step {r.step_no + 1} of {r.steps_total}</small></span> },
                { title: 'Due', width: 150, render: (_, r) => (r.due_at ? <Tag color={r.overdue ? 'red' : 'gold'}>{r.overdue ? 'Overdue · ' : ''}{dayjs(r.due_at).format('D MMM, HH:mm')}</Tag> : '-') },
                { title: '', width: 150, render: (_, r) => (r.can_act ? <Tag color="green">You can decide</Tag> : <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.blocked_reason}</Typography.Text>) },
              ]} />
          ),
        },
        { key: 'submitted', label: 'Submitted by me', children: <Instances scope="mine" /> },
        { key: 'decided', label: 'Decided by me', children: <Instances scope="decided" /> },
        ...(can('workflow.view_all') ? [{ key: 'all', label: 'All approvals', children: <Instances scope="all" /> }] : []),
        { key: 'delegations', label: 'Delegations', children: <Delegations /> },
      ]} />
    </Card>
  );
}
