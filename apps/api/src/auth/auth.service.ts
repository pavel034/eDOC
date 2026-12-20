import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import type { Knex } from 'knex';
import { config } from '../config';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import { AccessService } from '../common/access.service';
import type { RequestContext } from '../common/auth-user';
import { checkPasswordPolicy, hashToken, newToken } from '../common/password';
import { MailService } from '../mail/mail.service';
import { SettingsService } from '../settings/settings.service';
import { LdapService } from './ldap.service';

const GENERIC_FAILURE = 'Wrong user ID or password';

@Injectable()
export class AuthService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly settings: SettingsService,
    private readonly ldap: LdapService,
    private readonly mail: MailService,
  ) {}

  async login(ctx: RequestContext, username: string, password: string) {
    const user = await this.knex('app_user').whereRaw('lower(username) = lower(?)', [username ?? '']).first();
    if (!user) {
      await this.audit.log(ctx, 'login_failed', 'app_user', null, null, { reason: 'unknown user' }, undefined, username);
      throw new UnauthorizedException(GENERIC_FAILURE);
    }
    if (!user.is_active) {
      await this.audit.log(ctx, 'login_failed', 'app_user', user.id, null, { reason: 'inactive' }, undefined, user.username);
      throw new UnauthorizedException('Your account is inactive. Please contact the administrator.');
    }
    if (user.locked_at) {
      await this.audit.log(ctx, 'login_failed', 'app_user', user.id, null, { reason: 'locked' }, undefined, user.username);
      throw new UnauthorizedException('Your account is locked after too many wrong passwords. Please contact the administrator.');
    }

    const ok = await this.checkPassword(user, password);
    if (!ok) {
      const max = await this.settings.get('security.max_failed_logins', 3);
      const attempts = user.failed_attempts + 1;
      const lock = attempts >= max;
      await this.knex('app_user')
        .where({ id: user.id })
        .update({ failed_attempts: attempts, locked_at: lock ? this.knex.fn.now() : null });
      await this.audit.log(ctx, lock ? 'locked' : 'login_failed', 'app_user', user.id, null, { attempts }, undefined, user.username);
      if (lock) throw new UnauthorizedException('Your account is now locked after too many wrong passwords. Please contact the administrator.');
      throw new UnauthorizedException(GENERIC_FAILURE);
    }

    await this.knex('app_user').where({ id: user.id }).update({ failed_attempts: 0, last_login_at: this.knex.fn.now() });

    const mustChange = user.auth_source === 'local' && (user.must_change_password || (await this.passwordExpired(user)));
    const sessionMinutes = await this.settings.get('security.session_minutes', 480);
    const purpose = mustChange ? 'password_change' : 'access';
    const token = await this.jwt.signAsync(
      { sub: user.id, purpose },
      { expiresIn: mustChange ? 15 * 60 : sessionMinutes * 60 },
    );
    await this.audit.log({ ...ctx, user: { id: user.id, username: user.username } as never }, 'login', 'app_user', user.id, null, { auth_source: user.auth_source });
    return { token, mustChangePassword: mustChange };
  }

  private async checkPassword(user: { username: string; auth_source: string; password_hash: string | null }, password: string) {
    if (!password) return false;
    if (user.auth_source === 'ad') {
      const enabled = await this.settings.get('auth.ad_enabled', false);
      return enabled && this.ldap.verify(user.username, password);
    }
    return !!user.password_hash && bcrypt.compare(password, user.password_hash);
  }

  private async passwordExpired(user: { password_changed_at: Date | null }) {
    const days = await this.settings.get('security.password_expiry_days', 0);
    if (!days || !user.password_changed_at) return false;
    return Date.now() - new Date(user.password_changed_at).getTime() > days * 86_400_000;
  }

  async me(ctx: RequestContext) {
    const u = ctx.user!;
    const row = await this.knex('app_user as u')
      .leftJoin('branch as b', 'b.id', 'u.home_branch_id')
      .where('u.id', u.id)
      .first('u.id', 'u.username', 'u.full_name', 'u.email', 'u.designation', 'u.auth_source', 'u.home_branch_id', 'b.name as home_branch_name');
    const groups = await this.knex('user_group as g')
      .join('user_group_member as m', 'm.group_id', 'g.id')
      .where('m.user_id', u.id)
      .select('g.id', 'g.code', 'g.name');
    return {
      ...row,
      groups,
      permissions: [...u.permissions].sort(),
      branchIds: u.branchIds,
      mustChangePassword: u.tokenPurpose === 'password_change',
    };
  }

  async changePassword(ctx: RequestContext, currentPassword: string, newPassword: string) {
    const user = await this.knex('app_user').where({ id: ctx.user!.id }).first();
    if (user.auth_source !== 'local') throw new BadRequestException('Active Directory users change their password in Windows');
    if (!(await bcrypt.compare(currentPassword ?? '', user.password_hash ?? ''))) {
      throw new BadRequestException('Current password is wrong');
    }
    await this.setPassword(user.id, newPassword, user.password_hash);
    await this.audit.log(ctx, 'change_password', 'app_user', user.id, null, null);
    const sessionMinutes = await this.settings.get('security.session_minutes', 480);
    const token = await this.jwt.signAsync({ sub: user.id, purpose: 'access' }, { expiresIn: sessionMinutes * 60 });
    return { token };
  }

  async setPassword(userId: number, newPassword: string, currentHash?: string | null, mustChange = false) {
    checkPasswordPolicy(newPassword, await this.settings.get('security.password_min_length', 8));
    if (currentHash && (await bcrypt.compare(newPassword, currentHash))) {
      throw new BadRequestException('New password must be different from the current one');
    }
    await this.knex('app_user')
      .where({ id: userId })
      .update({
        password_hash: await bcrypt.hash(newPassword, 10),
        must_change_password: mustChange,
        password_changed_at: this.knex.fn.now(),
        failed_attempts: 0,
        updated_at: this.knex.fn.now(),
      });
  }

  /** Emails a one-time link to set a new password. Never reveals whether the user exists. */
  async sendResetLink(ctx: RequestContext, identifier: string, reason: 'forgot' | 'welcome' | 'admin_reset' = 'forgot') {
    const user = await this.knex('app_user')
      .whereRaw('lower(username) = lower(?)', [identifier ?? ''])
      .orWhereRaw('lower(email) = lower(?)', [identifier ?? ''])
      .first();
    if (!user || !user.is_active || user.auth_source !== 'local' || !user.email) {
      if (reason === 'forgot') await this.audit.log(ctx, 'reset_requested', 'app_user', user?.id ?? null, null, { sent: false }, undefined, identifier);
      return false;
    }
    const minutes = await this.settings.get('security.reset_link_minutes', 60);
    const { token, hash } = newToken();
    await this.knex('password_reset').insert({
      user_id: user.id,
      token_hash: hash,
      expires_at: new Date(Date.now() + (reason === 'welcome' ? 72 * 60 : minutes) * 60_000),
    });
    const bank = await this.settings.get('bank.short_name', 'eDoc');
    const link = `${config.appUrl}/reset-password?token=${token}`;
    const subject = reason === 'welcome' ? `${bank} eDoc: your new account` : `${bank} eDoc: set a new password`;
    const intro = reason === 'welcome'
      ? `An eDoc account was created for you. Your user ID is ${user.username}.`
      : `A new password was requested for your eDoc user ID ${user.username}.`;
    await this.mail.send([user.email], subject, `${intro}\n\nSet your password here: ${link}\n\nIf you did not expect this email, tell your administrator.`);
    await this.audit.log(ctx, 'reset_link_sent', 'app_user', user.id, null, { reason }, undefined, user.username);
    return true;
  }

  async resetPassword(ctx: RequestContext, token: string, newPassword: string) {
    const row = await this.knex('password_reset').where({ token_hash: hashToken(token ?? '') }).first();
    if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) {
      throw new BadRequestException('This link is invalid or has expired. Please ask for a new one.');
    }
    const user = await this.knex('app_user').where({ id: row.user_id }).first();
    await this.setPassword(user.id, newPassword, user.password_hash);
    // A reset by email link also unlocks the account.
    await this.knex('app_user').where({ id: user.id }).update({ locked_at: null });
    await this.knex('password_reset').where({ user_id: user.id, used_at: null }).update({ used_at: this.knex.fn.now() });
    await this.audit.log(ctx, 'reset_password', 'app_user', user.id, null, null, undefined, user.username);
  }
}
