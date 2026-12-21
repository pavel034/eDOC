import { SystemCheckPage } from './pages/SystemCheck';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Spin } from 'antd';
import { useAuth } from './auth';
import { AppLayout } from './components/AppLayout';
import { LoginPage } from './pages/Login';
import { ChangePasswordPage } from './pages/ChangePassword';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/PasswordReset';
import { DashboardPage } from './pages/Dashboard';
import { UsersPage } from './pages/Users';
import { GroupsPage } from './pages/Groups';
import { SetupListPage } from './pages/SetupList';
import { SettingsPage } from './pages/Settings';
import { AuditPage } from './pages/Audit';
import { CustomersPage } from './pages/Customers';
import { CustomerDetailPage } from './pages/CustomerDetail';
import { SanctionsPage } from './pages/Sanctions';
import { SanctionDetailPage } from './pages/SanctionDetail';
import { DocumentationPage, EditRequestsPage } from './pages/Documentation';
import { DocumentationDetailPage } from './pages/DocumentationDetail';
import { VaultFilePage, VaultPage } from './pages/Vault';
import { ReportsPage } from './pages/Reports';
import { RemindersPage } from './pages/Reminders';
import { RepositoryPage } from './pages/Repository';
import { EdmsDocumentPage } from './pages/EdmsDocument';
import { WorkflowPage } from './pages/Workflow';
import { CorrespondenceDetailPage, CorrespondenceListPage } from './pages/Correspondence';
import { OrganisationPage } from './pages/Organisation';
import type { ReactNode } from 'react';

function Guard({ permission, children }: { permission?: string; children: ReactNode }) {
  const { can } = useAuth();
  if (permission && !can(permission)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Spin fullscreen />;

  if (!me) {
    return (
      <Routes>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  if (me.mustChangePassword) return <ChangePasswordPage forced />;

  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="workspace" element={<Guard permission="edms.view"><RepositoryPage key="mine" mode="mine" /></Guard>} />
        <Route path="repository" element={<Guard permission="edms.view"><RepositoryPage key="all" mode="all" /></Guard>} />
        <Route path="repository/:id" element={<Guard permission="edms.view"><EdmsDocumentPage key={location.pathname} /></Guard>} />
        <Route path="departments" element={<Guard permission="edms.view"><RepositoryPage key="department" mode="department" /></Guard>} />
        <Route path="branches" element={<Guard permission="edms.view"><RepositoryPage key="branch" mode="branch" /></Guard>} />
        <Route path="circulars" element={<Guard permission="edms.view"><RepositoryPage key="circulars" mode="circulars" /></Guard>} />
        <Route path="archive" element={<Guard permission="edms.view"><RepositoryPage key="archive" mode="archive" /></Guard>} />
        <Route path="workflow" element={<WorkflowPage />} />
        <Route path="correspondence/in" element={<Guard permission="correspondence.view"><CorrespondenceListPage key="in" dir="in" /></Guard>} />
        <Route path="correspondence/out" element={<Guard permission="correspondence.view"><CorrespondenceListPage key="out" dir="out" /></Guard>} />
        <Route path="correspondence/in/:id" element={<Guard permission="correspondence.view"><CorrespondenceDetailPage key={location.pathname} dir="in" /></Guard>} />
        <Route path="correspondence/out/:id" element={<Guard permission="correspondence.view"><CorrespondenceDetailPage key={location.pathname} dir="out" /></Guard>} />
        <Route path="organisation" element={<Guard permission="users.view"><OrganisationPage /></Guard>} />
        <Route path="customers" element={<Guard permission="customers.view"><CustomersPage /></Guard>} />
        <Route path="customers/:id" element={<Guard permission="customers.view"><CustomerDetailPage key={location.pathname} /></Guard>} />
        <Route path="sanctions" element={<Guard permission="sanctions.view"><SanctionsPage /></Guard>} />
        <Route path="sanctions/:id" element={<Guard permission="sanctions.view"><SanctionDetailPage key={location.pathname + location.search} /></Guard>} />
        <Route path="documentation" element={<Guard permission="documentation.view"><DocumentationPage /></Guard>} />
        <Route path="documentation/:id" element={<Guard permission="documentation.view"><DocumentationDetailPage key={location.pathname} /></Guard>} />
        <Route path="edit-requests" element={<Guard permission="documentation.view"><EditRequestsPage /></Guard>} />
        <Route path="vault" element={<Guard permission="vault.view"><VaultPage /></Guard>} />
        <Route path="vault/:id" element={<Guard permission="vault.view"><VaultFilePage key={location.pathname} /></Guard>} />
        <Route path="reports" element={<Guard permission="reports.view"><ReportsPage /></Guard>} />
        <Route path="reminders" element={<Guard permission="reminders.view"><RemindersPage /></Guard>} />
        <Route path="users" element={<Guard permission="users.view"><UsersPage /></Guard>} />
        <Route path="groups" element={<Guard permission="groups.view"><GroupsPage /></Guard>} />
        <Route path="setup/:list" element={<SetupListPage />} />
        <Route path="settings" element={<Guard permission="settings.view"><SettingsPage /></Guard>} />
        <Route path="system" element={<Guard permission="system.check"><SystemCheckPage /></Guard>} />
        <Route path="audit" element={<Guard permission="audit.view"><AuditPage /></Guard>} />
        <Route path="account/password" element={<ChangePasswordPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
