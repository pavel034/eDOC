import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import { canSeeBranch, type RequestContext } from '../common/auth-user';
import { PERMISSION_CODES } from '../common/permissions';
import { checkPasswordPolicy } from '../common/password';
import { AuthService } from '../auth/auth.service';
import { SettingsService } from '../settings/settings.service';
import type { CreateUserDto, PermissionOverrideDto, UpdateUserDto } from './users.dto';

const PUBLIC_COLUMNS = [
  'u.id', 'u.username', 'u.full_name', 'u.email', 'u.mobile', 'u.employee_id', 'u.designation', 'u.division',
  'u.location', 'u.auth_source', 'u.must_change_password', 'u.failed_attempts', 'u.locked_at', 'u.is_active',
  'u.home_branch_id', 'u.last_login_at', 'u.password_changed_at', 'u.created_at', 'u.updated_at',
];

@Injectable()
export class UsersService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly settings: SettingsService,
  ) {}

  private scoped(ctx: RequestContext) {
    const q = this.knex('app_user as u').leftJoin('branch as b', 'b.id', 'u.home_branch_id');
    const scope = ctx.user!.branchIds;
    if (scope !== 'all') q.whereIn('u.home_branch_id', scope.length ? scope : [-1]);
    return q;
  }

  async list(ctx: RequestContext, filter: { q?: string; branchId?: number; status?: string }) {
    const q = this.scoped(ctx).select([...PUBLIC_COLUMNS, 'b.name as home_branch_name']).orderBy('u.username');
    if (filter.q) {
      q.where((w) => w.whereILike('u.username', `%${filter.q}%`).orWhereILike('u.full_name', `%${filter.q}%`).orWhereILike('u.email', `%${filter.q}%`));
    }
    if (filter.branchId) q.where('u.home_branch_id', filter.branchId);
    if (filter.status === 'locked') q.whereNotNull('u.locked_at');
    if (filter.status === 'inactive') q.where('u.is_active', false);
    if (filter.status === 'active') q.where('u.is_active', true).whereNull('u.locked_at');
    const users = await q;
    const groups = await this.knex('user_group_member as m')
      .join('user_group as g', 'g.id', 'm.group_id')
      .whereIn('m.user_id', users.map((u) => u.id))
      .select('m.user_id', 'g.id', 'g.code', 'g.name');
    return users.map((u) => ({ ...u, groups: groups.filter((g) => g.user_id === u.id).map(({ user_id, ...g }) => g) }));
  }

  async get(ctx: RequestContext, id: number) {
    const user = await this.scoped(ctx).where('u.id', id).first([...PUBLIC_COLUMNS, 'b.name as home_branch_name']);
    if (!user) throw new NotFoundException('User not found');
    const [groups, branches, overrides] = await Promise.all([
      this.knex('user_group_member as m').join('user_group as g', 'g.id', 'm.group_id').where('m.user_id', id).select('g.id', 'g.code', 'g.name'),
      this.knex('user_branch as ub').join('branch as b', 'b.id', 'ub.branch_id').where('ub.user_id', id).select('b.id', 'b.code', 'b.name'),
      this.knex('user_permission').where({ user_id: id }).select('permission_code as code', 'grant'),
    ]);
    return { ...user, groups, branches, overrides };
  }

  private async raw(ctx: RequestContext, id: number) {
    const user = await this.knex('app_user').where({ id }).first();
    if (!user || !canSeeBranch(ctx.user!, user.home_branch_id)) throw new NotFoundException('User not found');
    return user;
  }

  private async checkBranch(ctx: RequestContext, branchId: number, trx: Knex | Knex.Transaction = this.knex) {
    const b = await trx('branch').where({ id: branchId }).whereNotNull('verified_at').first();
    if (!b) throw new BadRequestException('Unknown branch');
    if (!canSeeBranch(ctx.user!, branchId)) throw new ForbiddenException('You cannot manage users of that branch');
  }

  private notSelf(ctx: RequestContext, id: number) {
    if (ctx.user!.id === id) throw new ForbiddenException('You cannot change your own groups, branches or rights');
  }

  async create(ctx: RequestContext, dto: CreateUserDto) {
    await this.checkBranch(ctx, dto.home_branch_id);
    if (dto.auth_source === 'local' && !dto.temporary_password && !dto.email) {
      throw new BadRequestException('Give an email address for the password link, or a temporary password');
    }
    if (dto.temporary_password) checkPasswordPolicy(dto.temporary_password, await this.settings.get('security.password_min_length', 8));
    const exists = await this.knex('app_user').whereRaw('lower(username) = lower(?)', [dto.username]).first();
    if (exists) throw new ConflictException('That user ID is already taken');

    const id = await this.knex.transaction(async (trx) => {
      const { group_ids, branch_ids, temporary_password, ...fields } = dto;
      const [row] = await trx('app_user')
        .insert({
          ...fields,
          password_hash: dto.auth_source === 'local' && temporary_password ? await bcrypt.hash(temporary_password, 10) : null,
          must_change_password: dto.auth_source === 'local',
          created_by: ctx.user!.id,
        })
        .returning('*');
      await this.writeGroups(trx, row.id, group_ids ?? []);
      await this.writeBranches(ctx, trx, row.id, branch_ids ?? []);
      await this.audit.log(ctx, 'create', 'app_user', row.id, null, { ...row, group_ids, branch_ids }, trx);
      return row.id as number;
    });
    if (dto.auth_source === 'local' && !dto.temporary_password) await this.auth.sendResetLink(ctx, dto.username, 'welcome');
    return this.get(ctx, id);
  }

  async update(ctx: RequestContext, id: number, dto: UpdateUserDto) {
    const before = await this.raw(ctx, id);
    if (dto.home_branch_id && dto.home_branch_id !== before.home_branch_id) {
      this.notSelf(ctx, id);
      await this.checkBranch(ctx, dto.home_branch_id);
    }
    const [after] = await this.knex('app_user').where({ id }).update({ ...dto, updated_at: this.knex.fn.now() }).returning('*');
    await this.audit.log(ctx, 'update', 'app_user', id, before, after);
    return this.get(ctx, id);
  }

  private async writeGroups(trx: Knex.Transaction, userId: number, ids: number[]) {
    const found = ids.length ? await trx('user_group').whereIn('id', ids).pluck('id') : [];
    if (found.length !== new Set(ids).size) throw new BadRequestException('Unknown user group');
    await trx('user_group_member').where({ user_id: userId }).delete();
    if (ids.length) await trx('user_group_member').insert([...new Set(ids)].map((group_id) => ({ user_id: userId, group_id })));
  }

  private async writeBranches(ctx: RequestContext, trx: Knex.Transaction, userId: number, ids: number[]) {
    for (const b of ids) await this.checkBranch(ctx, b, trx);
    await trx('user_branch').where({ user_id: userId }).delete();
    if (ids.length) await trx('user_branch').insert([...new Set(ids)].map((branch_id) => ({ user_id: userId, branch_id })));
  }

  async setGroups(ctx: RequestContext, id: number, ids: number[]) {
    this.notSelf(ctx, id);
    await this.raw(ctx, id);
    await this.knex.transaction(async (trx) => {
      const before = await trx('user_group_member').where({ user_id: id }).pluck('group_id');
      await this.writeGroups(trx, id, ids);
      await this.audit.log(ctx, 'set_groups', 'app_user', id, { group_ids: before }, { group_ids: ids }, trx);
    });
    return this.get(ctx, id);
  }

  async setBranches(ctx: RequestContext, id: number, ids: number[]) {
    this.notSelf(ctx, id);
    await this.raw(ctx, id);
    await this.knex.transaction(async (trx) => {
      const before = await trx('user_branch').where({ user_id: id }).pluck('branch_id');
      await this.writeBranches(ctx, trx, id, ids);
      await this.audit.log(ctx, 'set_branches', 'app_user', id, { branch_ids: before }, { branch_ids: ids }, trx);
    });
    return this.get(ctx, id);
  }

  async setOverrides(ctx: RequestContext, id: number, overrides: PermissionOverrideDto[]) {
    this.notSelf(ctx, id);
    await this.raw(ctx, id);
    const unknown = overrides.filter((o) => !PERMISSION_CODES.has(o.code));
    if (unknown.length) throw new BadRequestException(`Unknown rights: ${unknown.map((o) => o.code).join(', ')}`);
    await this.knex.transaction(async (trx) => {
      const before = await trx('user_permission').where({ user_id: id }).select('permission_code as code', 'grant');
      await trx('user_permission').where({ user_id: id }).delete();
      if (overrides.length) {
        await trx('user_permission').insert(overrides.map((o) => ({ user_id: id, permission_code: o.code, grant: o.grant })));
      }
      await this.audit.log(ctx, 'set_rights', 'app_user', id, { overrides: before }, { overrides }, trx);
    });
    return this.get(ctx, id);
  }

  async setActive(ctx: RequestContext, id: number, active: boolean) {
    if (ctx.user!.id === id) throw new ForbiddenException('You cannot deactivate yourself');
    const before = await this.raw(ctx, id);
    const [after] = await this.knex('app_user').where({ id }).update({ is_active: active, updated_at: this.knex.fn.now() }).returning('*');
    await this.audit.log(ctx, active ? 'activate' : 'deactivate', 'app_user', id, before, after);
    return this.get(ctx, id);
  }

  async unlock(ctx: RequestContext, id: number) {
    const before = await this.raw(ctx, id);
    const [after] = await this.knex('app_user').where({ id }).update({ locked_at: null, failed_attempts: 0, updated_at: this.knex.fn.now() }).returning('*');
    await this.audit.log(ctx, 'unlock', 'app_user', id, before, after);
    return this.get(ctx, id);
  }

  async resetPassword(ctx: RequestContext, id: number, temporaryPassword?: string) {
    const user = await this.raw(ctx, id);
    if (user.auth_source !== 'local') throw new BadRequestException('Active Directory users reset their password in Windows');
    if (temporaryPassword) {
      await this.auth.setPassword(id, temporaryPassword, null, true);
      await this.knex('app_user').where({ id }).update({ locked_at: null });
      await this.audit.log(ctx, 'reset_password', 'app_user', id, null, { method: 'temporary_password' });
      return { message: 'Temporary password set. The user must change it at next sign-in.' };
    }
    if (!user.email) throw new BadRequestException('This user has no email address. Set a temporary password instead.');
    await this.knex('app_user').where({ id }).update({ must_change_password: true });
    await this.auth.sendResetLink(ctx, user.username, 'admin_reset');
    return { message: `A link to set a new password was emailed to ${user.email}.` };
  }
}
