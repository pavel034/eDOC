import { App, Card, Col, Row, Select, Table, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../auth';

interface Org {
  departments: Array<{ id: number; code: string; name: string; head_user_id: number | null; head_name: string | null }>;
  users: Array<{ id: number; username: string; full_name: string; department_id: number | null; department_name: string | null; supervisor_id: number | null; supervisor_name: string | null }>;
}

/** Department heads and supervisors: the approval engine sends "department head" and "supervisor" steps to them. */
export function OrganisationPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['organisation'], queryFn: () => api<Org>('/workflow/organisation') });
  const ok = (d: Org) => { qc.setQueryData(['organisation'], d); qc.invalidateQueries({ queryKey: ['edms', 'lookups'] }); message.success('Saved'); };
  const head = useMutation({ mutationFn: (v: { id: number; head_user_id: number | null }) => api<Org>(`/workflow/organisation/departments/${v.id}`, { method: 'PUT', body: { head_user_id: v.head_user_id } }), onSuccess: ok, onError: (e: Error) => message.error(e.message) });
  const person = useMutation({ mutationFn: (v: { id: number; department_id?: number | null; supervisor_id?: number | null }) => api<Org>(`/workflow/organisation/users/${v.id}`, { method: 'PUT', body: v }), onSuccess: ok, onError: (e: Error) => message.error(e.message) });
  const edit = can('users.edit');
  const users = data?.users.map((u) => ({ value: u.id, label: u.full_name }));
  const depts = data?.departments.map((d) => ({ value: d.id, label: d.name }));
  return (
    <Row gutter={16}>
      <Col xs={24} xl={9} style={{ marginBottom: 16 }}>
        <Card title="Department heads">
          <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>Approval steps marked "department head" go to the head of the item's department.</Typography.Paragraph>
          <Table rowKey="id" size="small" loading={isLoading} dataSource={data?.departments ?? []} pagination={false} columns={[
            { title: 'Department', dataIndex: 'name' },
            { title: 'Head', width: 220, render: (_, d) => (edit ? <Select allowClear showSearch optionFilterProp="label" style={{ width: '100%' }} value={d.head_user_id ?? undefined} options={users} placeholder="Not set" onChange={(v) => head.mutate({ id: d.id, head_user_id: v ?? null })} /> : d.head_name ?? '-') },
          ]} />
        </Card>
      </Col>
      <Col xs={24} xl={15}>
        <Card title="People">
          <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>A person's department decides which departmental steps and confidential documents reach them. Steps marked "supervisor" go to the submitter's supervisor.</Typography.Paragraph>
          <Table rowKey="id" size="small" loading={isLoading} dataSource={data?.users ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true }} columns={[
            { title: 'Name', render: (_, u) => <span>{u.full_name}<br /><small style={{ color: '#888' }}>{u.username}</small></span> },
            { title: 'Department', width: 240, render: (_, u) => (edit ? <Select allowClear showSearch optionFilterProp="label" style={{ width: '100%' }} value={u.department_id ?? undefined} options={depts} placeholder="None" onChange={(v) => person.mutate({ id: u.id, department_id: v ?? null })} /> : u.department_name ?? '-') },
            { title: 'Supervisor', width: 240, render: (_, u) => (edit ? <Select allowClear showSearch optionFilterProp="label" style={{ width: '100%' }} value={u.supervisor_id ?? undefined} options={users?.filter((x) => x.value !== u.id)} placeholder="None" onChange={(v) => person.mutate({ id: u.id, supervisor_id: v ?? null })} /> : u.supervisor_name ?? '-') },
          ]} />
        </Card>
      </Col>
    </Row>
  );
}
