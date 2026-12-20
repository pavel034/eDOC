import { Badge, Card, Col, Empty, Row, Segmented, Statistic, Table, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type DashboardData, type ExpiryRow } from '../api';
import { useAuth } from '../auth';

const WAITING: Record<string, [string, string]> = {
  customers: ['Customers waiting for a checker', '/customers'],
  sanctions: ['Sanctions waiting for a checker', '/sanctions'],
  documentation: ['Checklists waiting for a checker', '/documentation'],
  ssc: ['SSCs waiting for a checker', '/documentation'],
  edit_requests: ['Edit requests waiting for a DM', '/edit-requests'],
  vault_movements: ['Vault movements waiting for a checker', '/vault'],
  vault_requisitions: ['File requisitions open', '/vault'],
};
const UNVERIFIED: Record<string, [string, string]> = {
  customers: ['Customers not verified', '/customers'],
  customer_changes: ['Customer changes not verified', '/customers'],
  sanctions: ['Sanctions not verified', '/sanctions'],
  sanctions_without_checklist: ['Verified sanctions without a checklist', '/sanctions'],
  documentation: ['Checklists not verified', '/documentation'],
};

function link(r: ExpiryRow) {
  if (r.kind === 'vault_file') return `/vault/${r.entity_id}`;
  if (r.documentation_id) return `/documentation/${r.documentation_id}`;
  if (r.sanction_id) return `/sanctions/${r.sanction_id}`;
  return `/customers/${r.customer_id}`;
}

export function DashboardPage() {
  const { me } = useAuth();
  const [window, setWindow] = useState(30);
  const { data, isLoading } = useQuery({ queryKey: ['dashboard', window], queryFn: () => api<DashboardData>(`/dashboard?window=${window}`) });
  const today = data?.today ?? '';
  const tiles = (src: Record<string, number> | undefined, labels: Record<string, [string, string]>) =>
    Object.entries(src ?? {}).filter(([k]) => labels[k]).map(([k, n]) => (
      <Col key={k} xs={12} md={8} xl={6} style={{ marginBottom: 12 }}>
        <Link to={labels[k][1]}><Card size="small" hoverable><Statistic title={labels[k][0]} value={n} styles={{ content: { color: n ? '#d46b08' : undefined } }} /></Card></Link>
      </Col>
    ));
  const lists = (data?.expiry ?? []).filter((e) => e.rows.length);
  return (
    <>
      <Typography.Title level={4}>Welcome, {me?.full_name}</Typography.Title>
      <Typography.Text type="secondary">Work waiting</Typography.Text>
      <Row gutter={12} style={{ marginTop: 8 }}>{tiles(data?.waiting, WAITING)}</Row>
      <Typography.Text type="secondary">Not verified yet</Typography.Text>
      <Row gutter={12} style={{ marginTop: 8 }}>{tiles(data?.unverified, UNVERIFIED)}</Row>
      <Card loading={isLoading} title="Expiring and due" style={{ marginTop: 4 }} extra={
        <Segmented value={window} onChange={(v) => setWindow(v as number)} options={[{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }]} />
      }>
        {lists.length === 0 ? <Empty description={`Nothing overdue or due in the next ${window} days`} /> : (
          <Tabs items={lists.map((e) => ({
            key: e.event,
            label: <span>{e.label} <Badge count={e.overdue} color="red" size="small" /> <Badge count={e.upcoming} color="orange" size="small" /></span>,
            children: (
              <Table<ExpiryRow> size="small" rowKey={(r) => `${r.kind}-${r.entity_id}-${r.due_date}`} dataSource={e.rows} pagination={{ pageSize: 20, hideOnSinglePage: true }}
                columns={[
                  { title: 'Due', width: 110, render: (_, r) => <span style={{ color: r.due_date < today ? '#cf1322' : undefined, fontWeight: r.due_date < today ? 600 : undefined }}>{r.due_date}{r.due_date < today ? ' (overdue)' : ''}</span> },
                  { title: 'Customer', render: (_, r) => <Link to={`/customers/${r.customer_id}`}>{r.customer_no} · {r.customer_name}</Link> },
                  { title: 'Branch', dataIndex: 'branch_name' },
                  { title: 'What', render: (_, r) => <Link to={link(r)}>{r.what}</Link> },
                  { title: 'Sanction', dataIndex: 'sanction_no' },
                ]} />
            ),
          }))} />
        )}
        {lists.length > 0 && <Typography.Text type="secondary" style={{ fontSize: 12 }}>Red: overdue. Orange: due within {window} days. The full list with export is the Total Expiry report.</Typography.Text>}
      </Card>
    </>
  );
}
