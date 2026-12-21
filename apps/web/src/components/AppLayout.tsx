import { AutoComplete, Avatar, Badge, Button, Dropdown, Empty, Grid, Layout, List, Menu, Popover, Space, Tooltip, Typography } from 'antd';
import {
  ApartmentOutlined, AppstoreOutlined, AuditOutlined, BankOutlined, BarChartOutlined, BellOutlined, CloudUploadOutlined, ContainerOutlined, DashboardOutlined,
  EditOutlined, FileDoneOutlined, FolderOpenOutlined, IdcardOutlined, InboxOutlined, KeyOutlined, LockOutlined, LogoutOutlined, MenuFoldOutlined,
  MailOutlined, MenuUnfoldOutlined, NotificationOutlined, SendOutlined, PlusOutlined, SafetyCertificateOutlined, SearchOutlined, SettingOutlined, ShopOutlined, TeamOutlined, UserOutlined,
} from '@ant-design/icons';
import { useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type InboxItem, type SetupListInfo } from '../api';
import { useAuth } from '../auth';
import { BrandMark } from './BrandMark';

const { Header, Sider, Content } = Layout;
type Item = { key: string; icon?: ReactNode; label: ReactNode; children?: Item[]; type?: 'group' };
const COLLAPSE_KEY = 'edms.sider.collapsed';

function GlobalSearch() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const { data } = useQuery({
    queryKey: ['global-search', q],
    queryFn: () => api<{ documents: Array<{ id: number; doc_no: string; title: string; category: string | null }>; customers: Array<{ id: number; customer_no: string; name: string }>; sanctions: Array<{ id: number; sanction_no: string; customer_name: string }> }>(`/search/global?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
    staleTime: 10_000,
  });
  const group = (label: string, rows: Array<{ value: string; label: ReactNode }>) => (rows.length ? [{ label: <Typography.Text type="secondary" style={{ fontSize: 12 }}>{label}</Typography.Text>, options: rows }] : []);
  const options = data ? [
    ...group('Documents', data.documents.map((d) => ({ value: `/repository/${d.id}`, label: <span><b>{d.doc_no}</b> · {d.title} <Typography.Text type="secondary">{d.category}</Typography.Text></span> }))),
    ...group('Customers', data.customers.map((c) => ({ value: `/customers/${c.id}`, label: <span><b>{c.customer_no}</b> · {c.name}</span> }))),
    ...group('Sanctions', data.sanctions.map((s) => ({ value: `/sanctions/${s.id}`, label: <span><b>{s.sanction_no}</b> · {s.customer_name}</span> }))),
  ] : [];
  return (
    <AutoComplete
      style={{ lineHeight: 'normal' }}
      className="edms-header-search"
      options={options}
      value={q}
      onSearch={setQ}
      onSelect={(v: string) => { setQ(''); navigate(v); }}
      notFoundContent={q.trim().length >= 2 && data ? 'Nothing found' : null}
      prefix={<SearchOutlined style={{ color: '#8a9aa1' }} />}
      placeholder="Search documents, customers, sanctions"
      allowClear
      onKeyDown={(e) => { if (e.key === 'Enter' && q.trim() && !options.length) navigate(`/repository?q=${encodeURIComponent(q.trim())}`); }}
    />
  );
}

function Notifications() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ unread: number; rows: InboxItem[] }>('/notifications'), refetchInterval: 60_000 });
  const read = useMutation({
    mutationFn: (id?: number) => api(id ? `/notifications/${id}/read` : '/notifications/read-all', { method: 'POST' }),
    onSuccess: (d) => qc.setQueryData(['notifications'], d),
  });
  const content = (
    <div style={{ width: 340 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <Typography.Text strong>Notifications</Typography.Text>
        {data?.unread ? <Button type="link" size="small" onClick={() => read.mutate(undefined)}>Mark all read</Button> : null}
      </div>
      {data?.rows.length ? (
        <List
          size="small"
          dataSource={data.rows.slice(0, 12)}
          style={{ maxHeight: 380, overflow: 'auto' }}
          renderItem={(n) => (
            <List.Item
              style={{ cursor: n.link ? 'pointer' : 'default', background: n.read_at ? undefined : '#f2f7e4', paddingInline: 8 }}
              onClick={() => { if (!n.read_at) read.mutate(n.id); if (n.link) { setOpen(false); navigate(n.link); } }}
            >
              <List.Item.Meta title={<span style={{ fontSize: 13 }}>{n.title}</span>} description={<span style={{ fontSize: 12 }}>{n.body ? `${n.body} · ` : ''}{new Date(n.created_at).toLocaleString()}</span>} />
            </List.Item>
          )}
        />
      ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="You're all caught up" />}
    </div>
  );
  return (
    <Popover content={content} trigger="click" open={open} onOpenChange={setOpen} placement="bottomRight">
      <Tooltip title="Notifications">
        <Badge count={data?.unread ?? 0} size="small" color="#FF5A33">
          <Button type="text" shape="circle" icon={<BellOutlined style={{ fontSize: 18 }} />} />
        </Badge>
      </Tooltip>
    </Popover>
  );
}

export function AppLayout() {
  const { me, can, bank, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const screens = Grid.useBreakpoint();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1');
  const toggle = (v: boolean) => { setCollapsed(v); localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0'); };
  const mobile = !screens.md;
  const { data: lists = [] } = useQuery({ queryKey: ['setup-lists'], queryFn: () => api<SetupListInfo[]>('/setup') });

  const opt = <T,>(cond: unknown, item: T) => (cond ? [item] : []);
  const setupItems: Item[] = lists.filter((l) => l.rights.view).map((l) => ({ key: `/setup/${l.key}`, label: l.label }));
  const credit: Item[] = [
    ...opt(can('customers.view'), { key: '/customers', icon: <IdcardOutlined />, label: 'Customers' }),
    ...opt(can('sanctions.view'), { key: '/sanctions', icon: <BankOutlined />, label: 'Sanctions' }),
    ...opt(can('documentation.view'), { key: '/documentation', icon: <FileDoneOutlined />, label: 'Documentation' }),
    ...opt(can('documentation.approve_edit') || can('documentation.maker'), { key: '/edit-requests', icon: <EditOutlined />, label: 'Edit requests' }),
    ...opt(can('vault.view'), { key: '/vault', icon: <LockOutlined />, label: 'Vault' }),
  ];
  const access: Item[] = [
    ...opt(can('users.view'), { key: '/users', icon: <UserOutlined />, label: 'Users' }),
    ...opt(can('groups.view'), { key: '/groups', icon: <TeamOutlined />, label: 'Roles and rights' }),
    ...opt(can('users.view'), { key: '/organisation', icon: <ApartmentOutlined />, label: 'Organisation' }),
  ];
  const system: Item[] = [
    ...opt(can('settings.view'), { key: '/settings', icon: <SettingOutlined />, label: 'Settings' }),
    ...opt(setupItems.length, { key: 'setup', icon: <AppstoreOutlined />, label: 'Setup lists', children: setupItems }),
    ...opt(can('reminders.view'), { key: '/reminders', icon: <BellOutlined />, label: 'Reminders' }),
    ...opt(can('system.check'), { key: '/system', icon: <SafetyCertificateOutlined />, label: 'System check' }),
  ];
  const docs = can('edms.view');
  const { data: wf } = useQuery({ queryKey: ['wf', 'counts'], queryFn: () => api<{ my_tasks: number }>('/workflow/counts'), refetchInterval: 60_000 });
  const wfCount = wf?.my_tasks ?? 0;
  const items: Item[] = [
    ...opt(can('dashboard.view') || docs, { key: '/', icon: <DashboardOutlined />, label: 'Dashboard' }),
    ...opt(docs, { key: '/workspace', icon: <InboxOutlined />, label: 'My Workspace' }),
    ...opt(docs, { key: '/repository', icon: <FolderOpenOutlined />, label: 'Document Repository' }),
    ...opt(can('correspondence.view'), { key: '/correspondence/in', icon: <MailOutlined />, label: 'Incoming Correspondence' }),
    ...opt(can('correspondence.view'), { key: '/correspondence/out', icon: <SendOutlined />, label: 'Outgoing Correspondence' }),
    { key: '/workflow', icon: <AuditOutlined />, label: <span>Workflow & Approvals{wfCount ? <Badge count={wfCount} size="small" color="#B4CF66" style={{ marginLeft: 8, color: '#0f4a3f' }} /> : null}</span> },
    ...opt(docs, { key: '/departments', icon: <ApartmentOutlined />, label: 'Departmental Documents' }),
    ...opt(docs, { key: '/branches', icon: <ShopOutlined />, label: 'Branch Documents' }),
    ...opt(docs, { key: '/circulars', icon: <NotificationOutlined />, label: 'Circulars & Notifications' }),
    ...opt(credit.length, { key: 'credit', icon: <BankOutlined />, label: 'Credit Administration', children: credit }),
    ...opt(can('reports.view'), { key: '/reports', icon: <BarChartOutlined />, label: 'Reports & Analytics' }),
    ...opt(docs, { key: '/archive', icon: <ContainerOutlined />, label: 'Archive Management' }),
    ...opt(access.length, { key: 'access', icon: <TeamOutlined />, label: 'User & Access Management', children: access }),
    ...opt(can('audit.view'), { key: '/audit', icon: <AuditOutlined />, label: 'Audit Trail' }),
    ...opt(system.length, { key: 'system-settings', icon: <SettingOutlined />, label: 'System Settings', children: system }),
  ];

  const sections = ['/correspondence/in', '/correspondence/out', '/repository', '/customers', '/sanctions', '/documentation', '/vault', '/setup'];
  const selected = sections.find((p) => location.pathname.startsWith(p)) === '/setup' ? location.pathname : (sections.find((p) => location.pathname.startsWith(p)) ?? location.pathname);
  const parentOf = (path: string) => {
    if (credit.some((i) => path.startsWith(i.key))) return 'credit';
    if (access.some((i) => path.startsWith(i.key))) return 'access';
    if (path.startsWith('/setup')) return 'system-settings';
    if (system.some((i) => path.startsWith(i.key))) return 'system-settings';
    return '';
  };
  const [openKeys, setOpenKeys] = useState<string[]>(() => [parentOf(location.pathname), location.pathname.startsWith('/setup') ? 'setup' : ''].filter(Boolean));

  const product = (bank['bank.product_name'] as string) ?? 'EDMS';
  const tagline = (bank['bank.tagline'] as string) ?? '';
  const bankName = (bank['bank.name'] as string) ?? '';
  const logo = bank['bank.logo_url'] as string | null;
  const narrow = collapsed && !mobile;

  const quick = [
    ...opt(can('edms.upload'), { key: '/repository?upload=1', icon: <CloudUploadOutlined />, label: 'Upload documents' }),
    ...opt(docs, { key: '/repository', icon: <SearchOutlined />, label: 'Search the repository' }),
    ...opt(can('correspondence.register'), { key: '/correspondence/in?new=1', icon: <MailOutlined />, label: 'Register incoming letter' }),
    ...opt(can('correspondence.register'), { key: '/correspondence/out?new=1', icon: <SendOutlined />, label: 'Draft outgoing letter' }),
    { key: '/workflow', icon: <AuditOutlined />, label: 'My approvals' },
    ...opt(can('customers.maker'), { key: '/customers', icon: <IdcardOutlined />, label: 'Customers' }),
    ...opt(can('vault.view'), { key: '/vault', icon: <LockOutlined />, label: 'Vault' }),
  ];

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider
        width={256}
        theme="dark"
        collapsible
        collapsed={collapsed}
        onCollapse={toggle}
        breakpoint="md"
        collapsedWidth={mobile ? 0 : 72}
        trigger={mobile ? undefined : null}
        style={{ position: 'sticky', top: 0, height: '100vh', overflow: 'auto' }}
      >
        <div style={{ padding: narrow ? '16px 0' : '16px 18px', display: 'flex', alignItems: 'center', gap: 10, justifyContent: narrow ? 'center' : 'flex-start', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          {logo ? <img src={logo} alt="" style={{ height: 34, borderRadius: 6, background: '#fff', padding: 2 }} /> : <BrandMark size={34} />}
          {!narrow && (
            <div style={{ lineHeight: 1.25, minWidth: 0 }}>
              <div style={{ color: '#fff', fontWeight: 700, fontSize: 17, letterSpacing: 0.6 }}>{product}</div>
              <div style={{ color: '#B4CF66', fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={bankName}>{bankName}</div>
            </div>
          )}
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selected]}
          openKeys={narrow ? undefined : openKeys}
          onOpenChange={(k) => setOpenKeys(k as string[])}
          items={items as never}
          onClick={(e) => { navigate(e.key); if (mobile) toggle(true); }}
          style={{ borderInlineEnd: 0, paddingBlock: 8 }}
        />
        {!narrow && tagline && <div style={{ color: 'rgba(255,255,255,0.45)', fontSize: 11, padding: '12px 18px 20px' }}>{tagline}</div>}
      </Sider>
      <Layout>
        <Header style={{ borderBottom: '1px solid #e4eaec', display: 'flex', alignItems: 'center', gap: 12, paddingInline: mobile ? 12 : 20, position: 'sticky', top: 0, zIndex: 10 }}>
          {!mobile && <Button type="text" icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} onClick={() => toggle(!collapsed)} aria-label="Toggle menu" />}
          {(docs || can('customers.view')) && <GlobalSearch />}
          <div style={{ flex: 1 }} />
          {quick.length > 0 && (
            <Dropdown menu={{ items: quick, onClick: (e) => navigate(e.key) }} trigger={['click']}>
              <Button type="primary" icon={<PlusOutlined />}><span className="edms-hide-sm">Quick actions</span></Button>
            </Dropdown>
          )}
          <Notifications />
          <Dropdown
            menu={{
              items: [
                { key: 'who', label: <div style={{ lineHeight: 1.3 }}><b>{me?.full_name}</b><br /><small style={{ color: '#888' }}>{me?.groups.map((g) => g.name).join(', ')}</small></div>, disabled: true },
                { type: 'divider' as const },
                ...(me?.auth_source === 'local' ? [{ key: 'pw', icon: <KeyOutlined />, label: 'Change password' }] : []),
                { key: 'out', icon: <LogoutOutlined />, label: 'Sign out' },
              ],
              onClick: (e) => (e.key === 'out' ? signOut() : navigate('/account/password')),
            }}
          >
            <Space style={{ cursor: 'pointer' }}>
              <Avatar size="small" style={{ background: '#146152' }}>{me?.full_name?.[0]?.toUpperCase() ?? <UserOutlined />}</Avatar>
              <span className="edms-hide-sm" style={{ lineHeight: 1.2, display: 'inline-flex', flexDirection: 'column', whiteSpace: 'nowrap', maxWidth: 200 }}>
                <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>{me?.full_name}</span>
                {screens.xl && <span style={{ color: '#8a9aa1', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' }}>{me?.home_branch_name}</span>}
              </span>
            </Space>
          </Dropdown>
        </Header>
        <Content style={{ padding: mobile ? 12 : 24 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
