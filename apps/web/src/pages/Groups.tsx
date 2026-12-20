import { useEffect, useMemo, useState } from 'react';
import { App, Button, Card, Checkbox, Drawer, Form, Input, Popconfirm, Space, Switch, Table, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../auth';

interface Group { id: number; code: string; name: string; description: string | null; all_branches: boolean; is_system: boolean; member_count: number }
interface GroupDetail extends Group { permissions: string[]; members: Array<{ id: number; username: string; full_name: string }> }
interface Permission { code: string; menu: string; action: string; description: string }

export function GroupsPage() {
  const { can, me } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<number | 'new' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [form] = Form.useForm();

  const { data: groups = [], isLoading } = useQuery({ queryKey: ['groups'], queryFn: () => api<Group[]>('/groups') });
  const { data: perms = [] } = useQuery({ queryKey: ['permissions'], queryFn: () => api<Permission[]>('/permissions') });
  const { data: detail } = useQuery({
    queryKey: ['group', openId],
    queryFn: () => api<GroupDetail>(`/groups/${openId}`),
    enabled: typeof openId === 'number',
  });
  useEffect(() => {
    if (detail && openId === detail.id) {
      form.setFieldsValue(detail);
      setSelected(new Set(detail.permissions));
    }
  }, [detail, openId, form]);

  // Matrix: one row per menu, one column per action.
  const actions = useMemo(() => [...new Set(perms.map((p) => p.action))], [perms]);
  const menus = useMemo(() => [...new Set(perms.map((p) => p.menu))].map((menu) => ({
    menu,
    byAction: Object.fromEntries(perms.filter((p) => p.menu === menu).map((p) => [p.action, p])),
  })), [perms]);

  const member = detail?.members.some((m) => m.id === me?.id);
  const editable = can('groups.manage') && !(openId !== 'new' && member);

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => {
      const body = { ...v, permissions: [...selected] };
      return openId === 'new' ? api<GroupDetail>('/groups', { body }) : api<GroupDetail>(`/groups/${openId}`, { method: 'PUT', body });
    },
    onSuccess: (g) => {
      message.success('Group saved');
      qc.invalidateQueries({ queryKey: ['groups'] });
      qc.invalidateQueries({ queryKey: ['group'] });
      setOpenId(g.id);
    },
    onError: (e: Error) => message.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => api(`/groups/${openId}`, { method: 'DELETE' }),
    onSuccess: () => { message.success('Group deleted'); qc.invalidateQueries({ queryKey: ['groups'] }); setOpenId(null); },
    onError: (e: Error) => message.error(e.message),
  });

  const toggle = (code: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(code);
    else next.delete(code);
    setSelected(next);
  };

  return (
    <Card title="User groups and rights" extra={can('groups.manage') && (
      <Button type="primary" icon={<PlusOutlined />} onClick={() => { form.resetFields(); setSelected(new Set()); setOpenId('new'); }}>Add group</Button>
    )}>
      <Table<Group>
        rowKey="id" size="small" loading={isLoading} dataSource={groups} pagination={false}
        onRow={(g) => ({ onClick: () => setOpenId(g.id), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Code', dataIndex: 'code' },
          { title: 'Name', dataIndex: 'name' },
          { title: 'Branches', dataIndex: 'all_branches', render: (v) => (v ? <Tag color="blue">All branches</Tag> : 'Own branches') },
          { title: 'Members', dataIndex: 'member_count' },
          { title: '', dataIndex: 'is_system', render: (v) => (v ? <Tag>Installed</Tag> : null) },
        ]}
      />
      <Drawer open={openId !== null} onClose={() => setOpenId(null)} width={820} destroyOnHidden
        title={openId === 'new' ? 'Add group' : detail?.name}
        extra={<Space>
          {openId !== 'new' && can('groups.manage') && !detail?.is_system && (
            <Popconfirm title="Delete this group?" onConfirm={() => remove.mutate()}><Button danger>Delete</Button></Popconfirm>
          )}
          {editable && <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Save</Button>}
        </Space>}
      >
        {member && <p style={{ color: '#a60' }}>You belong to this group, so you cannot change its rights or branch access.</p>}
        <Form form={form} layout="vertical" disabled={!editable} onFinish={(v) => save.mutate(v)}>
          <Space size="large" align="start">
            <Form.Item name="code" label="Code" rules={[{ required: true, pattern: /^[A-Z0-9_]{2,50}$/, message: 'Capital letters, numbers and underscore' }]}>
              <Input disabled={openId !== 'new'} style={{ width: 200 }} />
            </Form.Item>
            <Form.Item name="name" label="Name" rules={[{ required: true }]}><Input style={{ width: 300 }} /></Form.Item>
            <Form.Item name="all_branches" label="Sees all branches" valuePropName="checked"><Switch /></Form.Item>
          </Space>
          <Form.Item name="description" label="Description"><Input.TextArea rows={2} /></Form.Item>
        </Form>
        <Table
          size="small" rowKey="menu" pagination={false} dataSource={menus}
          columns={[
            { title: 'Menu', dataIndex: 'menu' },
            ...actions.map((a) => ({
              title: a.replace('_', ' '),
              align: 'center' as const,
              render: (_: unknown, row: (typeof menus)[number]) => {
                const p = row.byAction[a];
                return p ? <Checkbox disabled={!editable} checked={selected.has(p.code)} onChange={(e) => toggle(p.code, e.target.checked)} title={p.description} /> : null;
              },
            })),
          ]}
        />
        {detail && detail.members.length > 0 && (
          <>
            <h4 style={{ marginTop: 24 }}>Members</h4>
            {detail.members.map((m) => <Tag key={m.id}>{m.username} · {m.full_name}</Tag>)}
          </>
        )}
      </Drawer>
    </Card>
  );
}
