import { useState } from 'react';
import { Card, Input, Select, Space, Table } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, money, type SanctionRow } from '../api';
import { LifecycleTag, SanctionStatusTag } from '../components/SanctionTags';

export function SanctionsTable({ rows, loading, showCustomer = true, pagination }: {
  rows: SanctionRow[]; loading?: boolean; showCustomer?: boolean; pagination?: false | object;
}) {
  const navigate = useNavigate();
  return (
    <Table<SanctionRow>
      rowKey="id" size="small" loading={loading} dataSource={rows} pagination={pagination ?? false}
      onRow={(r) => ({ onClick: () => navigate(`/sanctions/${r.id}`), style: { cursor: 'pointer' } })}
      columns={[
        { title: 'Sanction ID', dataIndex: 'sanction_no', width: 130 },
        { title: 'Sanction ref.', dataIndex: 'sanction_ref' },
        ...(showCustomer ? [{ title: 'Customer', render: (_: unknown, r: SanctionRow) => `${r.customer_no} · ${r.customer_name}` }, { title: 'Branch', dataIndex: 'branch_name' }] : []),
        { title: 'Date', dataIndex: 'sanction_date', width: 110 },
        { title: 'Expiry', dataIndex: 'expiry_date', width: 110 },
        { title: 'Total limit', align: 'right' as const, render: (_: unknown, r: SanctionRow) => money(r.total_limit, r.currency) },
        { title: 'Stage', render: (_: unknown, r: SanctionRow) => <LifecycleTag lifecycle={r.lifecycle} /> },
        { title: 'Status', render: (_: unknown, r: SanctionRow) => <SanctionStatusTag status={r.status} verifiedAt={r.verified_at} action={r.pending_action} /> },
      ]}
    />
  );
}

export function SanctionsPage() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [lifecycle, setLifecycle] = useState<string | undefined>();
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (lifecycle) params.set('lifecycle', lifecycle);
  const { data, isLoading } = useQuery({ queryKey: ['sanctions', params.toString()], queryFn: () => api<{ total: number; rows: SanctionRow[] }>(`/sanctions?${params}`) });

  return (
    <Card title="Sanctions" extra={
      <Space>
        <Input.Search placeholder="Sanction ID or ref., customer" allowClear onSearch={(v) => { setQ(v); setPage(1); }} style={{ width: 280 }} />
        <Select placeholder="Stage" allowClear value={lifecycle} onChange={(v) => { setLifecycle(v); setPage(1); }} style={{ width: 140 }}
          options={[{ value: 'sanctioned', label: 'Sanctioned' }, { value: 'active', label: 'Active' }, { value: 'closed', label: 'Closed' }]} />
        <Select placeholder="Status" allowClear value={status} onChange={(v) => { setStatus(v); setPage(1); }} style={{ width: 190 }}
          options={[{ value: 'unverified', label: 'Not verified yet' }, { value: 'pending', label: 'Waiting for checker' }, { value: 'verified', label: 'Verified' }, { value: 'rejected', label: 'Rejected' }]} />
      </Space>
    }>
      <p style={{ marginTop: 0, color: '#888' }}>To enter a new sanction, open the customer and use the Sanctions tab.</p>
      <SanctionsTable rows={data?.rows ?? []} loading={isLoading}
        pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true }} />
    </Card>
  );
}
