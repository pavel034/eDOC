import { Card, Col, Row, Statistic, Table, Tag, Typography } from 'antd';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type CustomerRow, type SetupListInfo, type SetupRecord } from '../api';
import { CustomerStatusTag } from '../components/CustomerStatusTag';
import { useAuth } from '../auth';

/**
 * Milestone 1 dashboard: setup changes waiting for a checker. The expiry and
 * unverified-record lists arrive with the customer, credit and documentation milestones.
 */
export function DashboardPage() {
  const { me, can } = useAuth();
  const custWaiting = useQuery({
    queryKey: ['customers', 'dash-pending'], enabled: can('customers.view'),
    queryFn: () => api<{ total: number; rows: CustomerRow[] }>('/customers?status=pending&pageSize=20'),
  });
  const custUnverified = useQuery({
    queryKey: ['customers', 'dash-unverified'], enabled: can('customers.view'),
    queryFn: () => api<{ total: number; rows: CustomerRow[] }>('/customers?status=unverified&pageSize=1'),
  });
  const { data: lists = [] } = useQuery({ queryKey: ['setup-lists'], queryFn: () => api<SetupListInfo[]>('/setup') });
  const checkable = lists.filter((l) => l.rights.checker || l.rights.maker);
  const pending = useQueries({
    queries: checkable.map((l) => ({
      queryKey: ['setup', l.key, 'pending'],
      queryFn: () => api<SetupRecord[]>(`/setup/${l.key}?pending=true`),
    })),
  });
  const rows = checkable.map((l, i) => ({ list: l, records: pending[i]?.data ?? [] })).filter((r) => r.records.length);
  const total = rows.reduce((n, r) => n + r.records.length, 0);

  return (
    <>
      <Typography.Title level={4}>Welcome, {me?.full_name}</Typography.Title>
      <Row gutter={16}>
        <Col span={6}><Card><Statistic title="Setup changes waiting for verification" value={total} /></Card></Col>
        {can('customers.view') && <Col span={6}><Card><Statistic title="Customers waiting for a checker" value={custWaiting.data?.total ?? 0} /></Card></Col>}
        {can('customers.view') && <Col span={6}><Card><Statistic title="Customers not verified yet" value={custUnverified.data?.total ?? 0} /></Card></Col>}
        <Col span={6}><Card><Statistic title="Your groups" value={me?.groups.map((g) => g.name).join(', ') || 'None'} styles={{ content: { fontSize: 16 } }} /></Card></Col>
      </Row>
      {(custWaiting.data?.rows.length ?? 0) > 0 && (
        <Card title="Customers waiting for a checker" style={{ marginTop: 16 }}>
          <Table<CustomerRow>
            size="small" pagination={false} rowKey="id" dataSource={custWaiting.data!.rows}
            columns={[
              { title: 'Customer', render: (_, r) => <Link to={`/customers/${r.id}`}>{r.customer_no} · {r.name}</Link> },
              { title: 'Branch', dataIndex: 'branch_name' },
              { title: 'Status', render: (_, r) => <CustomerStatusTag status={r.status} verifiedAt={r.verified_at} /> },
              { title: 'Mine', render: (_, r) => (r.submitted_by === me?.id ? 'Yes, another user must check it' : '') },
            ]}
          />
        </Card>
      )}
      {rows.length > 0 && (
        <Card title="Setup changes waiting for a checker" style={{ marginTop: 16 }}>
          <Table
            size="small"
            pagination={false}
            rowKey={(r) => `${r.list.key}-${r.rec.id}`}
            dataSource={rows.flatMap((r) => r.records.map((rec) => ({ list: r.list, rec })))}
            columns={[
              { title: 'List', render: (_, { list }) => <Link to={`/setup/${list.key}`}>{list.label}</Link> },
              { title: 'Record', render: (_, { rec }) => `${rec.code} · ${String(rec.name ?? '')}` },
              { title: 'Change', render: (_, { rec }) => <Tag>{rec.pending_action}</Tag> },
              { title: 'Mine', render: (_, { rec }) => (rec.updated_by === me?.id ? 'Yes, another user must check it' : '') },
            ]}
          />
        </Card>
      )}
    </>
  );
}
