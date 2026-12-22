import { useMemo, useState } from 'react';
import { App, Button, Card, Col, Empty, Input, Menu, Row, Select, Space, Table, Typography } from 'antd';
import { FileExcelOutlined, FilePdfOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { api, openFile, type ReportDef, type SetupRecord } from '../api';

const bd = (d: unknown) => {
  if (!d) return '';
  const [y, m, day] = String(d).slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
};

export function ReportsPage() {
  const { message } = App.useApp();
  const { data: reports = [] } = useQuery({ queryKey: ['reports'], queryFn: () => api<ReportDef[]>('/reports') });
  const { data: branches = [] } = useQuery({ queryKey: ['setup', 'branches', 'live'], queryFn: () => api<SetupRecord[]>('/setup/branches?live=true') });
  const [key, setKey] = useState<string>();
  const [f, setF] = useState<Record<string, string>>({});
  const [applied, setApplied] = useState<Record<string, string>>({});
  const def = reports.find((r) => r.key === (key ?? reports[0]?.key));
  const params = useMemo(() => new URLSearchParams(Object.entries(applied).filter(([, v]) => v)), [applied]);
  const { data, isFetching } = useQuery({
    queryKey: ['report', def?.key, params.toString()], enabled: !!def,
    queryFn: () => api<{ total: number; truncated: boolean; rows: Record<string, unknown>[] }>(`/reports/${def!.key}?${params}`),
  });
  const set = (k: string, v?: string) => setF({ ...f, [k]: v ?? '' });
  const exp = (format: 'xlsx' | 'pdf') => {
    const p = new URLSearchParams(params);
    p.set('format', format);
    openFile(`/reports/${def!.key}/export?${p}`, `${def!.key}.${format}`).catch((e) => message.error(e.message));
  };
  return (
    <Row gutter={16}>
      <Col flex="250px">
        <Card title="Reports" styles={{ body: { padding: 0 } }}>
          <Menu mode="inline" selectedKeys={def ? [def.key] : []} style={{ borderInlineEnd: 0 }}
            onClick={(e) => { setKey(e.key); setF({}); setApplied({}); }}
            items={reports.map((r) => ({ key: r.key, label: r.title }))} />
        </Card>
      </Col>
      <Col flex="auto" style={{ minWidth: 0 }}>
        {def ? (
          <Card title={`${def.title} report`} extra={
            <Space>
              <Button icon={<FileExcelOutlined />} onClick={() => exp('xlsx')}>Excel</Button>
              <Button icon={<FilePdfOutlined />} onClick={() => exp('pdf')}>PDF</Button>
            </Space>
          }>
            <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>{def.description}</Typography.Paragraph>
            <Space wrap style={{ marginBottom: 12 }}>
              {def.filters.includes('branch') && (
                <Select allowClear placeholder="All branches" style={{ width: 180 }} value={f.branch_id || undefined} onChange={(v) => set('branch_id', v)}
                  options={branches.map((b) => ({ value: String(b.id), label: String(b.name) }))} />
              )}
              {(def.filters.includes('from') || def.filters.includes('to')) && <span style={{ color: '#888' }}>{def.dateNote ?? 'Between'}</span>}
              {def.filters.includes('from') && <Input type="date" style={{ width: 150 }} value={f.from ?? ''} onChange={(e) => set('from', e.target.value)} />}
              {def.filters.includes('to') && <Input type="date" style={{ width: 150 }} value={f.to ?? ''} onChange={(e) => set('to', e.target.value)} />}
              {def.filters.includes('status') && def.statuses && (
                <Select allowClear placeholder="Any" style={{ width: 210 }} value={f.status || undefined} onChange={(v) => set('status', v)} options={def.statuses} />
              )}
              {def.filters.includes('q') && <Input allowClear placeholder={def.key === 'user-log' ? 'User, action or record' : 'Customer or sanction'} style={{ width: 200 }} value={f.q ?? ''} onChange={(e) => set('q', e.target.value)} onPressEnter={() => setApplied(f)} />}
              <Button type="primary" onClick={() => setApplied(f)}>Show</Button>
            </Space>
            <Table size="small" loading={isFetching} dataSource={data?.rows ?? []} rowKey={(r) => JSON.stringify(r)} scroll={{ x: 'max-content' }}
              pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => `${t} rows${data?.truncated ? ' (first 20,000)' : ''}` }}
              columns={def.columns.map((c) => ({
                title: c.title, dataIndex: c.key, align: c.type === 'money' || c.type === 'number' ? 'right' as const : undefined,
                render: (v: unknown) => c.type === 'date' ? bd(v) : c.type === 'money' && v != null ? Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })
                  : c.key === 'days_left' && typeof v === 'number' && v < 0 ? <span style={{ color: '#cf1322' }}>{v}</span> : (v as string),
              }))} />
          </Card>
        ) : <Card><Empty description="No reports available to you" /></Card>}
      </Col>
    </Row>
  );
}
