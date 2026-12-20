import { useEffect, useState } from 'react';
import { App, Button, Card, Col, Descriptions, Drawer, Form, Input, Popconfirm, Radio, Row, Select, Space, Table, Tabs, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { api, type SetupRecord } from '../api';
import { useAuth } from '../auth';

interface UserRow {
  id: number;
  username: string;
  full_name: string;
  email: string | null;
  mobile: string | null;
  employee_id: string | null;
  designation: string | null;
  division: string | null;
  location: string | null;
  auth_source: 'local' | 'ad';
  is_active: boolean;
  locked_at: string | null;
  must_change_password: boolean;
  home_branch_id: number;
  home_branch_name: string;
  last_login_at: string | null;
  groups: Array<{ id: number; code: string; name: string }>;
  branches?: Array<{ id: number; code: string; name: string }>;
  overrides?: Array<{ code: string; grant: boolean }>;
}
interface Group { id: number; code: string; name: string }
interface Permission { code: string; menu: string; action: string; description: string }

function userStatus(u: UserRow) {
  if (!u.is_active) return <Tag>Inactive</Tag>;
  if (u.locked_at) return <Tag color="red">Locked</Tag>;
  if (u.must_change_password) return <Tag color="gold">Must change password</Tag>;
  return <Tag color="green">Active</Tag>;
}

export function UsersPage() {
  const { can, me } = useAuth();
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [openId, setOpenId] = useState<number | 'new' | null>(null);
  const [form] = Form.useForm();

  const { data: users = [], isLoading } = useQuery({
    queryKey: ['users', q, status],
    queryFn: () => api<UserRow[]>(`/users?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}) })}`),
  });
  const { data: branches = [] } = useQuery({ queryKey: ['setup', 'branches', 'live'], queryFn: () => api<SetupRecord[]>('/setup/branches?live=true') });
  const { data: groups = [] } = useQuery({ queryKey: ['groups'], queryFn: () => api<Group[]>('/groups'), enabled: can('groups.view') });
  const { data: perms = [] } = useQuery({ queryKey: ['permissions'], queryFn: () => api<Permission[]>('/permissions'), enabled: can('groups.view') });
  const { data: detail } = useQuery({
    queryKey: ['user', openId],
    queryFn: () => api<UserRow>(`/users/${openId}`),
    enabled: typeof openId === 'number',
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['users'] });
    qc.invalidateQueries({ queryKey: ['user'] });
  };
  const onError = (e: Error) => message.error(e.message);

  const save = useMutation({
    mutationFn: async (v: Record<string, unknown>) => {
      if (openId === 'new') return api<UserRow>('/users', { body: v });
      const { group_ids, branch_ids, username: _u, temporary_password: _t, ...fields } = v;
      await api(`/users/${openId}`, { method: 'PUT', body: fields });
      if (openId !== me?.id) {
        if (group_ids) await api(`/users/${openId}/groups`, { method: 'PUT', body: { ids: group_ids } });
        if (branch_ids) await api(`/users/${openId}/branches`, { method: 'PUT', body: { ids: branch_ids } });
      }
      return api<UserRow>(`/users/${openId}`);
    },
    onSuccess: (u) => {
      message.success('User saved');
      refresh();
      setOpenId(u.id);
    },
    onError,
  });

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api<{ message?: string }>(`/users/${openId}/${path}`, { body: body ?? {} }),
    onSuccess: (res) => {
      message.success(res?.message ?? 'Done');
      refresh();
    },
    onError,
  });

  const setRights = useMutation({
    mutationFn: (overrides: Array<{ code: string; grant: boolean }>) => api(`/users/${openId}/rights`, { method: 'PUT', body: { overrides } }),
    onSuccess: () => { message.success('Rights saved'); refresh(); },
    onError,
  });

  const open = (id: number | 'new') => {
    form.resetFields();
    setOpenId(id);
  };

  const user = openId === 'new' ? null : detail;
  useEffect(() => {
    if (user) form.setFieldsValue({ ...user, group_ids: user.groups.map((g) => g.id), branch_ids: user.branches?.map((b) => b.id) ?? [] });
  }, [user, form]);
  const self = user?.id === me?.id;
  const editable = openId === 'new' ? can('users.create') : can('users.edit');

  const resetPassword = () => {
    let temp = '';
    modal.confirm({
      title: `Reset password for ${user!.username}`,
      content: (
        <div>
          <p>Leave empty to email a link to {user!.email ?? '(no email on file)'}, or type a temporary password the user must change at sign-in.</p>
          <Input.Password placeholder="Temporary password (optional)" onChange={(e) => (temp = e.target.value)} />
        </div>
      ),
      okText: 'Reset',
      onOk: () => act.mutateAsync({ path: 'reset-password', body: temp ? { temporary_password: temp } : {} }),
    });
  };

  const overrideValue = (code: string) => user?.overrides?.find((o) => o.code === code);

  return (
    <Card
      title="Users"
      extra={
        <Space>
          <Input.Search placeholder="User ID, name or email" allowClear onSearch={setQ} style={{ width: 260 }} />
          <Select placeholder="Status" allowClear value={status} onChange={setStatus} style={{ width: 140 }}
            options={[{ value: 'active', label: 'Active' }, { value: 'locked', label: 'Locked' }, { value: 'inactive', label: 'Inactive' }]} />
          {can('users.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>Add user</Button>}
        </Space>
      }
    >
      <Table<UserRow>
        rowKey="id" size="small" loading={isLoading} dataSource={users}
        onRow={(u) => ({ onClick: () => open(u.id), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'User ID', dataIndex: 'username' },
          { title: 'Name', dataIndex: 'full_name' },
          { title: 'Branch', dataIndex: 'home_branch_name' },
          { title: 'Groups', render: (_, u) => u.groups.map((g) => <Tag key={g.id}>{g.name}</Tag>) },
          { title: 'Sign-in', dataIndex: 'auth_source', render: (v) => (v === 'ad' ? 'Active Directory' : 'Local') },
          { title: 'Last sign-in', dataIndex: 'last_login_at', render: (v) => (v ? dayjs(v).format('DD MMM YYYY HH:mm') : '') },
          { title: 'Status', render: (_, u) => userStatus(u) },
        ]}
      />

      <Drawer open={openId !== null} onClose={() => setOpenId(null)} width={720} destroyOnHidden
        title={openId === 'new' ? 'Add user' : user ? `${user.username} · ${user.full_name}` : ''}
        extra={user && (
          <Space>
            {can('users.unlock') && user.locked_at && <Button onClick={() => act.mutate({ path: 'unlock' })}>Unlock</Button>}
            {can('users.reset_password') && user.auth_source === 'local' && <Button onClick={resetPassword}>Reset password</Button>}
            {can('users.edit') && !self && (
              <Popconfirm title={user.is_active ? 'Deactivate this user?' : 'Activate this user?'} onConfirm={() => act.mutate({ path: user.is_active ? 'deactivate' : 'activate' })}>
                <Button danger={user.is_active}>{user.is_active ? 'Deactivate' : 'Activate'}</Button>
              </Popconfirm>
            )}
          </Space>
        )}
      >
        <Tabs items={[
          {
            key: 'profile', label: 'Profile',
            children: (
              <>
                {user && <Descriptions size="small" column={2} style={{ marginBottom: 16 }}>
                  <Descriptions.Item label="Status">{userStatus(user)}</Descriptions.Item>
                  <Descriptions.Item label="Last sign-in">{user.last_login_at ? dayjs(user.last_login_at).format('DD MMM YYYY HH:mm') : 'Never'}</Descriptions.Item>
                </Descriptions>}
                <Form form={form} layout="vertical" disabled={!editable} onFinish={(v) => save.mutate(v)} initialValues={{ auth_source: 'local' }}>
                  <Row gutter={16}>
                    <Col span={12}><Form.Item name="username" label="User ID" rules={[{ required: true }]}><Input disabled={openId !== 'new'} /></Form.Item></Col>
                    <Col span={12}><Form.Item name="full_name" label="Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
                    <Col span={12}><Form.Item name="email" label="Email"><Input /></Form.Item></Col>
                    <Col span={12}><Form.Item name="mobile" label="Phone"><Input /></Form.Item></Col>
                    <Col span={12}><Form.Item name="employee_id" label="Employee ID"><Input /></Form.Item></Col>
                    <Col span={12}><Form.Item name="designation" label="Designation"><Input /></Form.Item></Col>
                    <Col span={12}><Form.Item name="division" label="Division"><Input /></Form.Item></Col>
                    <Col span={12}><Form.Item name="location" label="Location"><Input /></Form.Item></Col>
                    <Col span={12}>
                      <Form.Item name="home_branch_id" label="Branch" rules={[{ required: true }]}>
                        <Select showSearch={{ optionFilterProp: 'label' }} disabled={self} options={branches.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` }))} />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="auth_source" label="Signs in with">
                        <Radio.Group options={[{ value: 'local', label: 'eDoc password' }, { value: 'ad', label: 'Active Directory' }]} />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="group_ids" label="User groups" extra={self ? 'You cannot change your own groups.' : undefined}>
                        <Select mode="multiple" disabled={self} options={groups.map((g) => ({ value: g.id, label: g.name }))} />
                      </Form.Item>
                    </Col>
                    <Col span={24}>
                      <Form.Item name="branch_ids" label="Extra branches this user can see" extra="Besides the home branch. Groups with all-branch access see every branch.">
                        <Select mode="multiple" disabled={self} options={branches.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` }))} />
                      </Form.Item>
                    </Col>
                    {openId === 'new' && (
                      <Col span={24}>
                        <Form.Item noStyle shouldUpdate>
                          {({ getFieldValue }) => getFieldValue('auth_source') === 'local' && (
                            <Form.Item name="temporary_password" label="Temporary password (optional)" extra="Leave empty to email the user a link to set their own password.">
                              <Input.Password autoComplete="new-password" />
                            </Form.Item>
                          )}
                        </Form.Item>
                      </Col>
                    )}
                  </Row>
                  {editable && <Button type="primary" htmlType="submit" loading={save.isPending}>Save</Button>}
                </Form>
              </>
            ),
          },
          ...(user && can('groups.view') ? [{
            key: 'rights', label: 'Personal rights',
            children: (
              <>
                <p>Rights come from the user's groups. Use this tab only for exceptions for this one user.</p>
                <Table<Permission>
                  size="small" rowKey="code" pagination={false} dataSource={perms}
                  columns={[
                    { title: 'Menu', dataIndex: 'menu' },
                    { title: 'Action', dataIndex: 'action' },
                    {
                      title: 'Exception', width: 220,
                      render: (_, p) => {
                        const o = overrideValue(p.code);
                        return (
                          <Radio.Group
                            size="small"
                            disabled={!can('users.edit') || self || setRights.isPending}
                            value={o ? (o.grant ? 'grant' : 'deny') : 'none'}
                            onChange={(e) => {
                              const rest = (user.overrides ?? []).filter((x) => x.code !== p.code);
                              setRights.mutate(e.target.value === 'none' ? rest : [...rest, { code: p.code, grant: e.target.value === 'grant' }]);
                            }}
                            options={[{ value: 'none', label: 'From group' }, { value: 'grant', label: 'Allow' }, { value: 'deny', label: 'Deny' }]}
                            optionType="button"
                          />
                        );
                      },
                    },
                  ]}
                />
              </>
            ),
          }] : []),
        ]} />
      </Drawer>
    </Card>
  );
}

