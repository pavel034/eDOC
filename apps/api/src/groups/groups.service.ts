import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import type { RequestContext } from '../common/auth-user';
import { PERMISSION_CODES } from '../common/permissions';

export interface GroupInput {
  code?: string;
  name?: string;
  description?: string | null;
  all_branches?: boolean;
  permissions?: string[];
}

@Injectable()
export class GroupsService {
  constructor(@Inject(KNEX) private readonly knex: Knex, private readonly audit: AuditService) {}

  async list() {
    return this.knex('user_group as g')
      .leftJoin('user_group_member as m', 'm.group_id', 'g.id')
      .groupBy('g.id')
      .orderBy('g.name')
      .select('g.*', this.knex.raw('count(m.user_id)::int as member_count'));
  }

  async get(id: number) {
    const g = await this.knex('user_group').where({ id }).first();
    if (!g) throw new NotFoundException('User group not found');
    const permissions = await this.knex('group_permission').where({ group_id: id }).orderBy('permission_code').pluck('permission_code');
    const members = await this.knex('app_user as u')
      .join('user_group_member as m', 'm.user_id', 'u.id')
      .where('m.group_id', id)
      .orderBy('u.username')
      .select('u.id', 'u.username', 'u.full_name', 'u.is_active');
    return { ...g, permissions, members };
  }

  private checkPermissions(perms: string[]) {
    const unknown = perms.filter((p) => !PERMISSION_CODES.has(p));
    if (unknown.length) throw new BadRequestException(`Unknown rights: ${unknown.join(', ')}`);
  }

  async create(ctx: RequestContext, input: GroupInput) {
    if (!input.code || !input.name) throw new BadRequestException('Code and name are required');
    if (!/^[A-Z0-9_]{2,50}$/.test(input.code)) throw new BadRequestException('Code may use capital letters, numbers and underscore');
    this.checkPermissions(input.permissions ?? []);
    if (await this.knex('user_group').where({ code: input.code }).first()) throw new ConflictException('That code is already used');
    const id = await this.knex.transaction(async (trx) => {
      const [g] = await trx('user_group')
        .insert({ code: input.code, name: input.name, description: input.description ?? null, all_branches: !!input.all_branches })
        .returning('*');
      if (input.permissions?.length) {
        await trx('group_permission').insert([...new Set(input.permissions)].map((p) => ({ group_id: g.id, permission_code: p })));
      }
      await this.audit.log(ctx, 'create', 'user_group', g.id, null, { ...g, permissions: input.permissions ?? [] }, trx);
      return g.id as number;
    });
    return this.get(id);
  }

  async update(ctx: RequestContext, id: number, input: GroupInput) {
    const before = await this.get(id);
    if (input.permissions || input.all_branches !== undefined) {
      if (before.members.some((m: { id: number }) => m.id === ctx.user!.id)) {
        throw new BadRequestException('You cannot change the rights or branch access of a group you belong to');
      }
    }
    if (input.permissions) this.checkPermissions(input.permissions);
    await this.knex.transaction(async (trx) => {
      const fields: Record<string, unknown> = { updated_at: trx.fn.now() };
      if (input.name !== undefined) fields.name = input.name;
      if (input.description !== undefined) fields.description = input.description;
      if (input.all_branches !== undefined) fields.all_branches = input.all_branches;
      await trx('user_group').where({ id }).update(fields);
      if (input.permissions) {
        await trx('group_permission').where({ group_id: id }).delete();
        if (input.permissions.length) {
          await trx('group_permission').insert([...new Set(input.permissions)].map((p) => ({ group_id: id, permission_code: p })));
        }
      }
      const after = await trx('user_group').where({ id }).first();
      const { members: _m, ...beforeNoMembers } = before;
      await this.audit.log(ctx, 'update', 'user_group', id, beforeNoMembers, { ...after, permissions: input.permissions ?? before.permissions }, trx);
    });
    return this.get(id);
  }

  async remove(ctx: RequestContext, id: number) {
    const g = await this.get(id);
    if (g.is_system) throw new BadRequestException('Groups that came with the installation cannot be deleted');
    if (g.members.length) throw new BadRequestException('Move the members to another group first');
    await this.knex('user_group').where({ id }).delete();
    await this.audit.log(ctx, 'delete', 'user_group', id, g, null);
    return { deleted: true };
  }
}
