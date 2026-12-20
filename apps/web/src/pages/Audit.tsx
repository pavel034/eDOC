import { useState } from 'react';
import { Card, DatePicker, Input, Space, Table } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { api } from '../api';

interface AuditRow {
  id: number; at: string; username: string | null; action: string; entity: string; entity_id: string | null;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null; ip: string | null;
}

function changes(before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
  if (!before || !after) return null;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (k) => !['updated_at', 'version'].includes(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]),
  );
  return keys.map((k) => ({ k, from: JSON.stringify(before[k]), to: JSON.stringify(after[k]) }));
}

export function AuditPage() {
  const [page, setPage] = useState(1);
  const [entity, setEntity] = useState('');
  const [action, setAction] = useState('');
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const params = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (entity) params.set('entity', entity);
  if (action) params.set('action', action);
  if (range?.[0]) params.set('from', range[0].format('YYYY-MM-DD'));
  if (range?.[1]) params.set('to', range[1].format('YYYY-MM-DD'));
  const { data, isLoading } = useQuery({
    queryKey: ['audit', params.toString()],
    queryFn: () => api<{ total: number; rows: AuditRow[] }>(`/audit?${params}`),
  });

  return (
    <Card title="Audit log" extra={
      <Space>
        <Input placeholder="Record type, e.g. app_user" allowClear onChange={(e) => { setEntity(e.target.value); setPage(1); }} style={{ width: 200 }} />
        <Input placeholder="Action, e.g. login_failed" allowClear onChange={(e) => { setAction(e.target.value); setPage(1); }} style={{ width: 200 }} />
        <DatePicker.RangePicker onChange={(v) => { setRange(v as never); setPage(1); }} />
      </Space>
    }>
      <Table<AuditRow>
        rowKey="id" size="small" loading={isLoading} dataSource={data?.rows ?? []}
        pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false }}
        expandable={{
          rowExpandable: (r) => !!(r.before || r.after),
          expandedRowRender: (r) => {
            const diff = changes(r.before, r.after);
            return diff ? (
              <Table size="small" pagination={false} rowKey="k" dataSource={diff}
                columns={[{ title: 'Field', dataIndex: 'k' }, { title: 'Before', dataIndex: 'from' }, { title: 'After', dataIndex: 'to' }]} />
            ) : <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{JSON.stringify(r.after ?? r.before, null, 2)}</pre>;
          },
        }}
        columns={[
          { title: 'When', dataIndex: 'at', render: (v) => dayjs(v).format('DD MMM YYYY HH:mm:ss'), width: 180 },
          { title: 'User', dataIndex: 'username' },
          { title: 'Action', dataIndex: 'action' },
          { title: 'Record', render: (_, r) => `${r.entity}${r.entity_id ? ` #${r.entity_id}` : ''}` },
          { title: 'IP', dataIndex: 'ip' },
        ]}
      />
    </Card>
  );
}
