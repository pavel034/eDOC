import { Layout, Menu, Dropdown, Typography, Space, Avatar } from 'antd';
import { AuditOutlined, DashboardOutlined, SettingOutlined, TeamOutlined, UserOutlined, AppstoreOutlined, BankOutlined, BarChartOutlined, LockOutlined, BellOutlined, EditOutlined, FileDoneOutlined, IdcardOutlined, LogoutOutlined, KeyOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import type { ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type SetupListInfo } from '../api';
import { useAuth } from '../auth';

const { Header, Sider, Content } = Layout;

export function AppLayout() {
  const { me, can, bank, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: lists = [] } = useQuery({ queryKey: ['setup-lists'], queryFn: () => api<SetupListInfo[]>('/setup') });

  const setupItems = lists.filter((l) => l.rights.view).map((l) => ({ key: `/setup/${l.key}`, label: l.label }));
  const adminItems = [
    can('users.view') && { key: '/users', icon: <UserOutlined />, label: 'Users' },
    can('groups.view') && { key: '/groups', icon: <TeamOutlined />, label: 'User groups and rights' },
    can('settings.view') && { key: '/settings', icon: <SettingOutlined />, label: 'Settings' },
    can('audit.view') && { key: '/audit', icon: <AuditOutlined />, label: 'Audit log' },
    can('reminders.view') && { key: '/reminders', icon: <BellOutlined />, label: 'Reminders' },
    can('system.check') && { key: '/system', icon: <SafetyCertificateOutlined />, label: 'System check' },
  ].filter(Boolean) as Array<{ key: string; icon: ReactNode; label: string }>;

  const items = [
    can('dashboard.view') && { key: '/', icon: <DashboardOutlined />, label: 'Dashboard' },
    can('customers.view') && { key: '/customers', icon: <IdcardOutlined />, label: 'Customers' },
    can('sanctions.view') && { key: '/sanctions', icon: <BankOutlined />, label: 'Sanctions' },
    can('documentation.view') && { key: '/documentation', icon: <FileDoneOutlined />, label: 'Documentation' },
    (can('documentation.approve_edit') || can('documentation.maker')) && { key: '/edit-requests', icon: <EditOutlined />, label: 'Edit requests' },
    can('vault.view') && { key: '/vault', icon: <LockOutlined />, label: 'Vault' },
    can('reports.view') && { key: '/reports', icon: <BarChartOutlined />, label: 'Reports' },
    setupItems.length && { key: 'setup', icon: <AppstoreOutlined />, label: 'Setup', children: setupItems },
    adminItems.length && { key: 'admin', type: 'group' as const, label: 'Administration', children: adminItems },
  ].filter(Boolean);

  const bankName = (bank['bank.name'] as string) ?? 'eDoc';
  const logo = bank['bank.logo_url'] as string | null;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider width={240} theme="light" style={{ borderRight: '1px solid #eee' }}>
        <div style={{ padding: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
          {logo ? <img src={logo} alt="" style={{ height: 32 }} /> : null}
          <div>
            <Typography.Text strong>eDoc</Typography.Text>
            <div style={{ fontSize: 12, color: '#888' }}>{bankName}</div>
          </div>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[['/customers', '/sanctions', '/documentation', '/vault'].find((p) => location.pathname.startsWith(p)) ?? location.pathname]}
          defaultOpenKeys={location.pathname.startsWith('/setup') ? ['setup'] : []}
          items={items as never}
          onClick={(e) => navigate(e.key)}
        />
      </Sider>
      <Layout>
        <Header style={{ background: '#fff', borderBottom: '1px solid #eee', display: 'flex', justifyContent: 'flex-end', paddingInline: 24 }}>
          <Dropdown
            menu={{
              items: [
                ...(me?.auth_source === 'local' ? [{ key: 'pw', icon: <KeyOutlined />, label: 'Change password' }] : []),
                { key: 'out', icon: <LogoutOutlined />, label: 'Sign out' },
              ],
              onClick: (e) => (e.key === 'out' ? signOut() : navigate('/account/password')),
            }}
          >
            <Space style={{ cursor: 'pointer' }}>
              <Avatar size="small" icon={<UserOutlined />} />
              <span>{me?.full_name}</span>
              <span style={{ color: '#888' }}>{me?.home_branch_name}</span>
            </Space>
          </Dropdown>
        </Header>
        <Content style={{ padding: 24 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
