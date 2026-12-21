import { Badge, Card, Col, Empty, Row, Segmented, Statistic, Table, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type DashboardData, type EdmsStats, type ExpiryRow } from '../api';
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
  const { me, can } = useAuth();
  const [window, setWindow] = useState(30);
  const credit = can('dashboard.view');
  const { data, isLoading } = useQuery({ queryKey: ['dashboard', window], queryFn: () => api<DashboardData>(`/dashboard?window=${window}`), enabled: credit });
  const { data: stats } = useQuery({ queryKey: ['edms', 'stats'], queryFn: () => api<EdmsStats>('/edms/stats'), enabled: can('edms.view') });
  const { data: wf } = useQuery({ queryKey: ['wf', 'counts'], queryFn: () => api<{ my_tasks: number; my_overdue: number; overdue_all: number; in_progress: number }>('/workflow/counts') });
  const { data: letters } = useQuery({ queryKey: ['letters', 'stats'], queryFn: () => api<{ received_today: number; incoming_open: number; awaiting_response: number; overdue: number; outgoing_pending: number; ready_to_dispatch: number }>('/correspondence/stats'), enabled: can('correspondence.view') });
  const byStatus = Object.fromEntries((stats?.byStatus ?? []).map((s) => [s.status, s.n]));
  const kpis: Array<[string, number, string, string?]> = stats ? [
    ['Total documents', stats.total - stats.archived, '/repository'],
    ['Received today', stats.today, '/repository?sort=newest'],
    ['Under review', byStatus.under_review ?? 0, '/repository?status=under_review'],
    ['Pending approval', byStatus.pending_approval ?? 0, '/repository?status=pending_approval', '#d48806'],
    ['Approved', byStatus.approved ?? 0, '/repository?status=approved', '#44803F'],
    ['Archived', stats.archived, '/archive'],
  ] : [];
  const work: Array<[string, number, string, string?]> = [
    ...(wf ? [['My approvals', wf.my_tasks, '/workflow', wf.my_tasks ? '#d48806' : undefined] as [string, number, string, string?], ['Overdue actions', wf.my_overdue, '/workflow', wf.my_overdue ? '#FF5A33' : undefined] as [string, number, string, string?]] : []),
    ...(letters ? [
      ['Letters received today', letters.received_today, '/correspondence/in'] as [string, number, string, string?],
      ['Letters to deal with', letters.incoming_open, '/correspondence/in?status=open'] as [string, number, string, string?],
      ['Awaiting response', letters.awaiting_response, '/correspondence/in?status=awaiting_response'] as [string, number, string, string?],
      ['Replies overdue', letters.overdue, '/correspondence/in?overdue=1', letters.overdue ? '#FF5A33' : undefined] as [string, number, string, string?],
    ] : []),
  ];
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
      <Typography.Title level={4} style={{ marginTop: 0 }}>Welcome, {me?.full_name}</Typography.Title>
      {work.length > 0 && (
        <Row gutter={12} style={{ marginBottom: 8 }}>
          {work.map(([label, n, to, color]) => (
            <Col key={label} xs={12} md={8} xl={4} style={{ marginBottom: 12 }}>
              <Link to={to}>
                <Card size="small" hoverable className="edms-kpi" style={{ borderTop: `3px solid ${color ?? '#44803F'}` }}>
                  <Statistic title={label} value={n} styles={{ content: { color: color ?? '#263238', fontWeight: 600 } }} />
                </Card>
              </Link>
            </Col>
          ))}
        </Row>
      )}
      {kpis.length > 0 && (
        <Row gutter={12} style={{ marginBottom: 8 }}>
          {kpis.map(([label, n, to, color]) => (
            <Col key={label} xs={12} md={8} xl={4} style={{ marginBottom: 12 }}>
              <Link to={to}>
                <Card size="small" hoverable className="edms-kpi" style={{ borderTop: `3px solid ${color ?? '#146152'}` }}>
                  <Statistic title={label} value={n} styles={{ content: { color: color ?? '#146152', fontWeight: 600 } }} />
                </Card>
              </Link>
            </Col>
          ))}
        </Row>
      )}
      {credit && <>
      <Typography.Text type="secondary">Credit administration: work waiting</Typography.Text>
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
      </>}
    </>
  );
}
