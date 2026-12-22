import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { RejectDto, VersionDto } from '../customers/customers.dto';
import { ActivateDto, CloseDto, SanctionDto } from './sanctions.dto';
import { SanctionsService } from './sanctions.service';

@Controller('sanctions')
export class SanctionsController {
  constructor(private readonly sanctions: SanctionsService) {}

  @RequirePermissions('sanctions.view')
  @Get()
  list(
    @Ctx() ctx: RequestContext, @Query('q') q?: string, @Query('customerId') customerId?: string, @Query('status') status?: string,
    @Query('lifecycle') lifecycle?: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string,
  ) {
    return this.sanctions.list(ctx, {
      q, status, lifecycle,
      customerId: customerId ? Number(customerId) : undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @RequirePermissions('sanctions.view')
  @Get(':id')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.sanctions.get(ctx, id);
  }

  @RequirePermissions('sanctions.maker')
  @Post()
  create(@Ctx() ctx: RequestContext, @Body() dto: SanctionDto) {
    return this.sanctions.create(ctx, dto);
  }

  @RequirePermissions('sanctions.maker')
  @Put(':id')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: SanctionDto) {
    return this.sanctions.update(ctx, id, dto);
  }

  @RequirePermissions('sanctions.maker')
  @Post(':id/activate')
  activate(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: ActivateDto) {
    return this.sanctions.requestActivation(ctx, id, dto);
  }

  @RequirePermissions('sanctions.maker')
  @Post(':id/close')
  close(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: CloseDto) {
    return this.sanctions.requestClose(ctx, id, dto);
  }

  @RequirePermissions('sanctions.maker')
  @Post(':id/submit')
  submit(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.sanctions.submit(ctx, id, dto.version);
  }

  @RequirePermissions('sanctions.maker')
  @Post(':id/withdraw')
  withdraw(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.sanctions.withdraw(ctx, id, dto.version);
  }

  @RequirePermissions('sanctions.maker')
  @Post(':id/discard')
  discard(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.sanctions.discard(ctx, id, dto.version);
  }

  @RequirePermissions('sanctions.maker')
  @Delete(':id')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.sanctions.remove(ctx, id);
  }

  @RequirePermissions('sanctions.checker')
  @Post(':id/verify')
  verify(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.sanctions.verify(ctx, id, dto.version);
  }

  @RequirePermissions('sanctions.checker')
  @Post(':id/reject')
  reject(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: RejectDto) {
    return this.sanctions.reject(ctx, id, dto.reason, dto.version);
  }
}
