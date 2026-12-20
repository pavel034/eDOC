import { useState } from 'react';
import { App, Button, Card, Input, Space, Table } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../auth';

interface Setting { key: string; value: unknown; updated_at: string }

export function SettingsPage() {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  const { data = [], isLoading } = useQuery({ queryKey: ['settings'], queryFn: () => api<Setting[]>('/settings') });
  const save = useMutation({
    mutationFn: ({ key, value }: { key: string; value: unknown }) => api(`/settings/${encodeURIComponent(key)}`, { method: 'PUT', body: { value } }),
    onSuccess: () => { message.success('Setting saved'); setEditing(null); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e: Error) => message.error(e.message),
  });

  const submit = () => {
    try {
      save.mutate({ key: editing!.key, value: JSON.parse(editing!.text) });
    } catch {
      message.error('Enter a valid value: numbers as 3, text in "quotes", true or false');
    }
  };

  return (
    <Card title="Settings">
      <Table<Setting>
        rowKey="key" size="small" loading={isLoading} dataSource={data} pagination={false}
        columns={[
          { title: 'Setting', dataIndex: 'key', width: 280 },
          {
            title: 'Value',
            render: (_, s) => editing?.key === s.key ? (
              <Space.Compact style={{ width: '100%' }}>
                <Input.TextArea autoSize value={editing.text} onChange={(e) => setEditing({ key: s.key, text: e.target.value })} />
                <Button type="primary" onClick={submit} loading={save.isPending}>Save</Button>
                <Button onClick={() => setEditing(null)}>Cancel</Button>
              </Space.Compact>
            ) : <code style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(s.value)}</code>,
          },
          {
            title: '', width: 80,
            render: (_, s) => can('settings.edit') && editing?.key !== s.key && (
              <Button size="small" type="link" onClick={() => setEditing({ key: s.key, text: JSON.stringify(s.value, null, 2) })}>Edit</Button>
            ),
          },
        ]}
      />
    </Card>
  );
}
