import { useState } from 'react';
import { App, Button, Card, Input, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';

export function RemindersPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const { data: log } = useQuery({ queryKey: ['reminders', 'log'], queryFn: () => api<{ rows: Array<Record<string, string>>; runs: Array<Record<string, string>> }>('/reminders/log') });
  const { data: preview = [], isFetching } = useQuery({
    queryKey: ['reminders', 'preview', date],
    queryFn: () => api<Array<{ rule: string; lead_days: number; due_date: string; customer: string; sanction_no: string | null; what: string; recipients: string[] }>>(`/reminders/preview?date=${date}`),
  });
  const run = useMutation({
    mutationFn: () => api<{ reminders: number; emails: number; unaddressed: number }>('/reminders/run', { body: {} }),
    onSuccess: (r) => {
      message.success(`${r.reminders} reminder(s) sent in ${r.emails} email(s)${r.unaddressed ? `; ${r.unaddressed} had no recipient with an email address` : ''}`);
      qc.invalidateQueries({ queryKey: ['reminders'] });
    },
    onError: (e: Error) => message.error(e.message),
  });
  return (
    <Card title="Reminders" extra={can('reminders.run') && <Button type="primary" loading={run.isPending} onClick={() => run.mutate()}>Run today's reminders now</Button>}>
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        Every morning the worker emails reminders for expiry and due dates, at the lead times set in each <Link to="/setup/reminder-rules">reminder rule</Link> (for example 30, 15 and 7 days before).
        Rules can be switched on or off, and their recipients changed, in Setup. Each reminder is sent once.
      </Typography.Paragraph>
      <Tabs items={[
        {
          key: 'preview', label: 'Due to be sent', children: (
            <>
              <Space style={{ marginBottom: 12 }}>For the run on <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 160 }} /></Space>
              <Table size="small" rowKey={(r) => JSON.stringify(r)} loading={isFetching} dataSource={preview} pagination={{ pageSize: 50, hideOnSinglePage: true }}
                locale={{ emptyText: 'Nothing to send' }}
                columns={[
                  { title: 'Rule', dataIndex: 'rule' }, { title: 'Due', dataIndex: 'due_date' }, { title: 'Days before', dataIndex: 'lead_days' },
                  { title: 'Customer', dataIndex: 'customer' }, { title: 'Sanction', dataIndex: 'sanction_no' }, { title: 'What', dataIndex: 'what' },
                  { title: 'To', render: (_, r) => r.recipients.length ? r.recipients.join(', ') : <Tag color="red">no recipient with an email</Tag> },
                ]} />
            </>
          ),
        },
        {
          key: 'log', label: 'Sent', children: (
            <Table size="small" rowKey="id" dataSource={log?.rows ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }}
              columns={[
                { title: 'Sent', render: (_, r) => new Date(r.sent_at).toLocaleString() }, { title: 'Rule', dataIndex: 'rule' }, { title: 'Due', dataIndex: 'due_date' },
                { title: 'Days before', dataIndex: 'lead_days' }, { title: 'About', dataIndex: 'subject_line' }, { title: 'To', dataIndex: 'recipients' },
              ]} />
          ),
        },
        {
          key: 'runs', label: 'Runs', children: (
            <Table size="small" rowKey="id" dataSource={log?.runs ?? []} pagination={false}
              columns={[
                { title: 'Date', dataIndex: 'run_date' }, { title: 'Started', render: (_, r) => new Date(r.started_at).toLocaleString() },
                { title: 'How', render: (_, r) => r.trigger === 'manual' ? `By ${r.run_by_name}` : 'Schedule' },
                { title: 'Reminders', dataIndex: 'reminders' }, { title: 'Emails', dataIndex: 'emails' },
                { title: 'Result', render: (_, r) => r.error ? <Tag color="red">{r.error}</Tag> : r.finished_at ? <Tag color="green">OK</Tag> : <Tag>running</Tag> },
              ]} />
          ),
        },
      ]} />
    </Card>
  );
}
