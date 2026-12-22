import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { MovementDto, ReasonDto, VaultFileDto } from './vault.dto';
import { VaultService } from './vault.service';

@Controller('vault')
export class VaultController {
  constructor(private readonly vault: VaultService) {}

  @RequirePermissions('vault.view')
  @Get('files')
  list(@Ctx() ctx: RequestContext, @Query('q') q?: string, @Query('status') status?: string, @Query('documentationId') documentationId?: string, @Query('page') page?: string) {
    return this.vault.list(ctx, { q, status, documentationId: documentationId ? Number(documentationId) : undefined, page: page ? Number(page) : undefined });
  }

  @RequirePermissions('vault.view')
  @Get('files/:id')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.vault.get(ctx, id);
  }

  @RequirePermissions('vault.maker')
  @Post('files')
  create(@Ctx() ctx: RequestContext, @Body() dto: VaultFileDto) {
    return this.vault.create(ctx, dto);
  }

  @RequirePermissions('vault.maker')
  @Delete('files/:id')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.vault.remove(ctx, id);
  }

  /** Requisitions need vault.request (or vault.maker); every other movement needs vault.maker. Checked in the service. */
  @RequirePermissions('vault.view')
  @Post('files/:id/movements')
  move(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: MovementDto) {
    return this.vault.addMovement(ctx, id, dto);
  }

  @RequirePermissions('vault.checker')
  @Post('movements/:mid/verify')
  verify(@Ctx() ctx: RequestContext, @Param('mid', ParseIntPipe) mid: number) {
    return this.vault.verify(ctx, mid);
  }

  @RequirePermissions('vault.checker')
  @Post('movements/:mid/reject')
  reject(@Ctx() ctx: RequestContext, @Param('mid', ParseIntPipe) mid: number, @Body() dto: ReasonDto) {
    return this.vault.reject(ctx, mid, dto.reason);
  }

  @RequirePermissions('vault.maker')
  @Post('movements/:mid/decline')
  decline(@Ctx() ctx: RequestContext, @Param('mid', ParseIntPipe) mid: number, @Body() dto: ReasonDto) {
    return this.vault.decline(ctx, mid, dto.reason);
  }

  @RequirePermissions('vault.view')
  @Post('movements/:mid/cancel')
  cancel(@Ctx() ctx: RequestContext, @Param('mid', ParseIntPipe) mid: number) {
    return this.vault.cancel(ctx, mid);
  }
}
