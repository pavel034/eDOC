import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { CreateUserDto, ResetPasswordDto, SetIdsDto, SetOverridesDto, UpdateUserDto } from './users.dto';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @RequirePermissions('users.view')
  @Get()
  list(@Ctx() ctx: RequestContext, @Query('q') q?: string, @Query('branchId') branchId?: string, @Query('status') status?: string) {
    return this.users.list(ctx, { q, branchId: branchId ? Number(branchId) : undefined, status });
  }

  @RequirePermissions('users.view')
  @Get(':id')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.users.get(ctx, id);
  }

  @RequirePermissions('users.create')
  @Post()
  create(@Ctx() ctx: RequestContext, @Body() dto: CreateUserDto) {
    return this.users.create(ctx, dto);
  }

  @RequirePermissions('users.edit')
  @Put(':id')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateUserDto) {
    return this.users.update(ctx, id, dto);
  }

  @RequirePermissions('users.edit')
  @Put(':id/groups')
  setGroups(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: SetIdsDto) {
    return this.users.setGroups(ctx, id, dto.ids);
  }

  @RequirePermissions('users.edit')
  @Put(':id/branches')
  setBranches(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: SetIdsDto) {
    return this.users.setBranches(ctx, id, dto.ids);
  }

  @RequirePermissions('users.edit')
  @Put(':id/rights')
  setRights(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: SetOverridesDto) {
    return this.users.setOverrides(ctx, id, dto.overrides);
  }

  @RequirePermissions('users.edit')
  @Post(':id/activate')
  activate(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.users.setActive(ctx, id, true);
  }

  @RequirePermissions('users.edit')
  @Post(':id/deactivate')
  deactivate(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.users.setActive(ctx, id, false);
  }

  @RequirePermissions('users.unlock')
  @Post(':id/unlock')
  unlock(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.users.unlock(ctx, id);
  }

  @RequirePermissions('users.reset_password')
  @Post(':id/reset-password')
  resetPassword(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: ResetPasswordDto) {
    return this.users.resetPassword(ctx, id, dto.temporary_password);
  }
}
