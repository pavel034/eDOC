import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import type { AuthUser } from './auth-user';

/** Works out a user's effective rights and branch scope from their groups and personal exceptions. */
@Injectable()
export class AccessService {
  constructor(@Inject(KNEX) private readonly knex: Knex) {}

  async effectivePermissions(userId: number): Promise<Set<string>> {
    const fromGroups: Array<{ permission_code: string }> = await this.knex('group_permission as gp')
      .join('user_group_member as m', 'm.group_id', 'gp.group_id')
      .where('m.user_id', userId)
      .distinct('gp.permission_code');
    const overrides: Array<{ permission_code: string; grant: boolean }> = await this.knex('user_permission').where({ user_id: userId });
    const perms = new Set(fromGroups.map((r) => r.permission_code));
    for (const o of overrides) {
      if (o.grant) perms.add(o.permission_code);
      else perms.delete(o.permission_code);
    }
    return perms;
  }

  async branchScope(userId: number, homeBranchId: number | null): Promise<number[] | 'all'> {
    const all = await this.knex('user_group as g')
      .join('user_group_member as m', 'm.group_id', 'g.id')
      .where({ 'm.user_id': userId, 'g.all_branches': true })
      .first('g.id');
    if (all) return 'all';
    const extra: Array<{ branch_id: number }> = await this.knex('user_branch').where({ user_id: userId }).select('branch_id');
    const ids = new Set(extra.map((r) => r.branch_id));
    if (homeBranchId != null) ids.add(homeBranchId);
    return [...ids];
  }

  /** Returns null when the user cannot sign in (missing, inactive or locked). */
  async load(userId: number, tokenPurpose: AuthUser['tokenPurpose']): Promise<AuthUser | null> {
    const u = await this.knex('app_user').where({ id: userId }).first();
    if (!u || !u.is_active || u.locked_at) return null;
    return {
      id: u.id,
      username: u.username,
      fullName: u.full_name,
      homeBranchId: u.home_branch_id,
      permissions: await this.effectivePermissions(u.id),
      branchIds: await this.branchScope(u.id, u.home_branch_id),
      tokenPurpose,
    };
  }
}
