import { useState } from 'react';
import { Button, Card, Input, Select, Space, Table } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, type CustomerRow, type SetupRecord } from '../api';
import { useAuth } from '../auth';
import { CustomerStatusTag } from '../components/CustomerStatusTag';

export const CUSTOMER_TYPE_LABEL: Record<string, string> = {
  individual: 'Individual', proprietorship: 'Proprietorship', partnership: 'Partnership', company: 'Limited company', other: 'Other',
};

export function CustomersPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [branchId, setBranchId] = useState<number | undefined>();
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (branchId) params.set('branchId', String(branchId));

  const { data, isLoading } = useQuery({ queryKey: ['customers', params.toString()], queryFn: () => api<{ total: number; rows: CustomerRow[] }>(`/customers?${params}`) });
  const { data: branches = [] } = useQuery({ queryKey: ['setup', 'branches', 'live'], queryFn: () => api<SetupRecord[]>('/setup/branches?live=true') });

  return (
    <Card
      title="Customers"
      extra={
        <Space>
          <Input.Search placeholder="Name, customer ID, CBS ID or TIN" allowClear onSearch={(v) => { setQ(v); setPage(1); }} style={{ width: 300 }} />
          <Select placeholder="Branch" allowClear value={branchId} onChange={(v) => { setBranchId(v); setPage(1); }} style={{ width: 180 }}
            showSearch={{ optionFilterProp: 'label' }} options={branches.map((b) => ({ value: b.id, label: b.name }))} />
          <Select placeholder="Status" allowClear value={status} onChange={(v) => { setStatus(v); setPage(1); }} style={{ width: 200 }}
            options={[
              { value: 'unverified', label: 'Not verified yet' },
              { value: 'pending', label: 'Waiting for checker' },
              { value: 'changes', label: 'Verified, with a change' },
              { value: 'verified', label: 'Verified' },
              { value: 'rejected', label: 'Rejected' },
            ]} />
          {can('customers.maker') && <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/customers/new')}>Add customer</Button>}
        </Space>
      }
    >
      <Table<CustomerRow>
        rowKey="id" size="small" loading={isLoading} dataSource={data?.rows ?? []}
        pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true }}
        onRow={(r) => ({ onClick: () => navigate(`/customers/${r.id}`), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Customer ID', dataIndex: 'customer_no', width: 130 },
          { title: 'CBS ID', dataIndex: 'cbs_id', width: 130, render: (v) => v ?? <span style={{ color: '#999' }}>Temporary</span> },
          { title: 'Name', dataIndex: 'name' },
          { title: 'Type', dataIndex: 'customer_type', render: (v) => CUSTOMER_TYPE_LABEL[v] ?? v },
          { title: 'Branch', dataIndex: 'branch_name' },
          { title: 'RM', dataIndex: 'rm_name' },
          { title: 'Status', render: (_, r) => <CustomerStatusTag status={r.status} verifiedAt={r.verified_at} /> },
        ]}
      />
    </Card>
  );
}
