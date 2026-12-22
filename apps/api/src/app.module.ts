import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { config } from './config';
import { DbModule } from './common/db.module';
import { AuditService } from './common/audit.service';
import { AccessService } from './common/access.service';
import { AuthGuard } from './common/auth.guard';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { LdapService } from './auth/ldap.service';
import { MailService } from './mail/mail.service';
import { SettingsController } from './settings/settings.controller';
import { SettingsService } from './settings/settings.service';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';
import { GroupsController } from './groups/groups.controller';
import { GroupsService } from './groups/groups.service';
import { SetupController } from './setup/setup.controller';
import { SetupService } from './setup/setup.service';
import { AuditController } from './audit/audit.controller';
import { HealthController } from './health.controller';
import { CustomersController } from './customers/customers.controller';
import { CustomersService } from './customers/customers.service';
import { cbsProvider } from './cbs/cbs.provider';
import { SanctionsController } from './sanctions/sanctions.controller';
import { SanctionsService } from './sanctions/sanctions.service';
import { DocumentationController, SscController } from './documentation/documentation.controller';
import { DocumentationService } from './documentation/documentation.service';
import { SscService } from './documentation/ssc.service';
import { VaultController } from './vault/vault.controller';
import { VaultService } from './vault/vault.service';
import { MonitoringController } from './monitoring/monitoring.controller';
import { ExpiryService } from './monitoring/expiry.service';
import { DashboardService } from './monitoring/dashboard.service';
import { ReportsService } from './monitoring/reports.service';
import { RemindersService } from './monitoring/reminders.service';
import { SystemController } from './system/system.controller';
import { SystemService } from './system/system.service';
import { EdmsController, InboxController } from './edms/edms.controller';
import { EdmsService } from './edms/edms.service';
import { InboxService } from './edms/inbox.service';
import { WorkflowController } from './workflow/workflow.controller';
import { WorkflowService } from './workflow/workflow.service';
import { CorrespondenceController } from './correspondence/correspondence.controller';
import { CorrespondenceService } from './correspondence/correspondence.service';

@Module({
  imports: [DbModule, JwtModule.register({ secret: config.jwtSecret })],
  controllers: [
    HealthController, AuthController, SettingsController, UsersController, GroupsController, SetupController, AuditController, CustomersController, SanctionsController,
    DocumentationController, SscController, VaultController, MonitoringController, SystemController, EdmsController, InboxController, WorkflowController, CorrespondenceController,
  ],
  providers: [
    AuditService, AccessService, MailService, SettingsService, LdapService, AuthService, UsersService, GroupsService, SetupService, CustomersService, SanctionsService, DocumentationService, SscService, VaultService,
    ExpiryService, DashboardService, ReportsService, RemindersService, SystemService, EdmsService, InboxService, WorkflowService, CorrespondenceService, cbsProvider,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
