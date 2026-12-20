import { useState } from 'react';
import { Alert, App, Button, Card, Col, Descriptions, Form, Input, Row, Space, Table, Tag, Typography } from 'antd';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../api';

type Level = 'ok' | 'warn' | 'fail' | 'info';
interface Status { version: string; environment: string; bank_time: string; ready: boolean; checks: Array<{ key: string; label: string; level: Level; detail: string }> }
interface CbsResult { adapter: string; found: boolean; ms: number; name: string | null; customer_type: string | null; fields: string[]; people: number; error: string | null }

const LEVEL: Record<Level, { color: string; text: string }> = {
  ok: { color: 'green', text: 'OK' }, warn: { color: 'orange', text: 'Check' }, fail: { color: 'red', text: 'Problem' }, info: { color: 'default', text: 'Note' },
};

/** Go-live readiness and integration tests, for the system administrator. */
export function SystemCheckPage() {
  const { message } = App.useApp();
  const { data, isFetching, refetch } = useQuery({ queryKey: ['system-status'], queryFn: () => api<Status>('/system/status') });
  const [cbs, setCbs] = useState<CbsResult | null>(null);

  const email = useMutation({
    mutationFn: (v: { to: string }) => api<{ status: string; error: string | null; configured: boolean }>('/system/test-email', { body: v }),
    onSuccess: (r) => {
      if (r.status === 'sent') message.success('Sent. Check the inbox.');
      else if (r.status === 'logged') message.warning('Logged only: no email gateway is set up (SMTP_HOST).');
      else message.error(`Not sent: ${r.error ?? 'unknown error'}`);
      refetch();
    },
    onError: (e: Error) => message.error(e.message),
  });
  const ad = useMutation({
    mutationFn: (v: { username: string; password: string }) => api<{ ok: boolean }>('/system/test-ad', { body: v }),
    onSuccess: (r) => (r.ok ? message.success('Active Directory accepted the user and password.') : message.error('Active Directory refused them, or cannot be reached. The API log has the reason.')),
    onError: (e: Error) => message.error(e.message),
  });
  const lookup = useMutation({
    mutationFn: (v: { cbs_id: string }) => api<CbsResult>('/system/test-cbs', { body: v }),
    onSuccess: setCbs,
    onError: (e: Error) => message.error(e.message),
  });

  return (
    <Space orientation="vertical" size="large" style={{ width: '100%' }}>
      <Card title="System check" extra={<Button loading={isFetching} onClick={() => refetch()}>Check again</Button>}>
        <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
          Run through this before users start on a new installation, after an upgrade, and after switching to the DR site.
        </Typography.Paragraph>
        {data && (
          <>
            <Alert style={{ marginBottom: 16 }} type={data.ready ? (data.checks.some((c) => c.level === 'warn') ? 'warning' : 'success') : 'error'}
              title={data.ready ? (data.checks.some((c) => c.level === 'warn') ? 'Running, with points to check below' : 'Ready') : 'Not ready: fix the problems below'} showIcon />
            <Descriptions size="small" column={3} style={{ marginBottom: 16 }} items={[
              { label: 'Version', children: data.version }, { label: 'Environment', children: data.environment }, { label: 'Bank time', children: data.bank_time },
            ]} />
            <Table size="small" rowKey="key" pagination={false} dataSource={data.checks} columns={[
              { title: 'Check', dataIndex: 'label', width: 200 },
              { title: 'Status', dataIndex: 'level', width: 100, render: (l: Level) => <Tag color={LEVEL[l].color}>{LEVEL[l].text}</Tag> },
              { title: 'Detail', dataIndex: 'detail' },
            ]} />
          </>
        )}
      </Card>
      <Row gutter={16}>
        <Col xs={24} lg={8}>
          <Card title="Send a test email" size="small">
            <Form layout="vertical" onFinish={(v) => email.mutate(v)}>
              <Form.Item name="to" label="To" rules={[{ required: true, type: 'email' }]}><Input placeholder="you@bank.com" /></Form.Item>
              <Button htmlType="submit" loading={email.isPending}>Send</Button>
            </Form>
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title="Test Active Directory sign-in" size="small">
            <Form layout="vertical" onFinish={(v) => ad.mutate(v)} autoComplete="off">
              <Form.Item name="username" label="AD user ID" rules={[{ required: true }]}><Input autoComplete="off" /></Form.Item>
              <Form.Item name="password" label="Password" rules={[{ required: true }]}><Input.Password autoComplete="new-password" /></Form.Item>
              <Button htmlType="submit" loading={ad.isPending}>Test</Button>
            </Form>
            <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0, fontSize: 12 }}>The password is only passed to AD; it is not stored or logged.</Typography.Paragraph>
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title="Test core banking lookup" size="small">
            <Form layout="vertical" onFinish={(v) => lookup.mutate(v)}>
              <Form.Item name="cbs_id" label="CBS customer ID" rules={[{ required: true, pattern: /^[A-Za-z0-9-]{1,50}$/, message: 'Letters, numbers and dash' }]}><Input /></Form.Item>
              <Button htmlType="submit" loading={lookup.isPending}>Look up</Button>
            </Form>
            {cbs && (
              <Alert style={{ marginTop: 12 }} type={cbs.error ? 'error' : cbs.found ? 'success' : 'info'}
                title={cbs.error ? `Failed after ${cbs.ms} ms: ${cbs.error}` : cbs.found ? `${cbs.name} (${cbs.customer_type}), ${cbs.ms} ms` : `No customer with that ID (${cbs.ms} ms)`}
                description={cbs.found ? `Fields filled: ${cbs.fields.join(', ')}. People: ${cbs.people}.` : undefined} />
            )}
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
