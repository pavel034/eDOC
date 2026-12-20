import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { IsArray, IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { PERMISSIONS } from '../common/permissions';
import { GroupsService } from './groups.service';

class GroupDto {
  @IsOptional() @IsString() @MaxLength(50) code?: string;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() description?: string | null;
  @IsOptional() @IsBoolean() all_branches?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) permissions?: string[];
}

@Controller()
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  /** The catalogue of rights, grouped by menu on the screen. */
  @RequirePermissions('groups.view')
  @Get('permissions')
  permissions() {
    return PERMISSIONS;
  }

  @RequirePermissions('groups.view')
  @Get('groups')
  list() {
    return this.groups.list();
  }

  @RequirePermissions('groups.view')
  @Get('groups/:id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.groups.get(id);
  }

  @RequirePermissions('groups.manage')
  @Post('groups')
  create(@Ctx() ctx: RequestContext, @Body() dto: GroupDto) {
    return this.groups.create(ctx, dto);
  }

  @RequirePermissions('groups.manage')
  @Put('groups/:id')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: GroupDto) {
    return this.groups.update(ctx, id, dto);
  }

  @RequirePermissions('groups.manage')
  @Delete('groups/:id')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.groups.remove(ctx, id);
  }
}
