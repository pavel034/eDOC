import { Body, Controller, ForbiddenException, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Ctx } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { SetupService } from './setup.service';

/**
 * One controller for every setup list. Rights are per list: setup.<list>.view, .maker and .checker,
 * so they are checked here rather than with @RequirePermissions.
 */
@Controller('setup')
export class SetupController {
  constructor(private readonly setup: SetupService) {}

  private need(ctx: RequestContext, list: string, action: 'view' | 'maker' | 'checker') {
    this.setup.spec(list);
    const code = `setup.${list}.${action}`;
    if (!ctx.user!.permissions.has(code)) throw new ForbiddenException(`You do not have the right to do this (${code})`);
  }

  @Get()
  lists(@Ctx() ctx: RequestContext) {
    return this.setup.lists().map((l) => ({
      ...l,
      rights: {
        view: ctx.user!.permissions.has(`setup.${l.key}.view`),
        maker: ctx.user!.permissions.has(`setup.${l.key}.maker`),
        checker: ctx.user!.permissions.has(`setup.${l.key}.checker`),
      },
    }));
  }

  @Get(':list')
  list(
    @Ctx() ctx: RequestContext,
    @Param('list') list: string,
    @Query('live') live?: string,
    @Query('pending') pending?: string,
    @Query('q') q?: string,
    @Query('parent') parent?: string,
  ) {
    this.need(ctx, list, 'view');
    return this.setup.list(list, { live: live === 'true', pending: pending === 'true', q, parent: parent ? Number(parent) : undefined });
  }

  @Get(':list/:id')
  get(@Ctx() ctx: RequestContext, @Param('list') list: string, @Param('id', ParseIntPipe) id: number) {
    this.need(ctx, list, 'view');
    return this.setup.get(list, id);
  }

  @Post(':list')
  create(@Ctx() ctx: RequestContext, @Param('list') list: string, @Body() body: Record<string, unknown>) {
    this.need(ctx, list, 'maker');
    return this.setup.create(ctx, list, body);
  }

  @Put(':list/:id')
  update(
    @Ctx() ctx: RequestContext, @Param('list') list: string, @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown> & { version?: number },
  ) {
    this.need(ctx, list, 'maker');
    const { version, ...values } = body;
    return this.setup.update(ctx, list, id, values, version);
  }

  @Post(':list/:id/deactivate')
  deactivate(@Ctx() ctx: RequestContext, @Param('list') list: string, @Param('id', ParseIntPipe) id: number) {
    this.need(ctx, list, 'maker');
    return this.setup.requestActive(ctx, list, id, false);
  }

  @Post(':list/:id/activate')
  activate(@Ctx() ctx: RequestContext, @Param('list') list: string, @Param('id', ParseIntPipe) id: number) {
    this.need(ctx, list, 'maker');
    return this.setup.requestActive(ctx, list, id, true);
  }

  @Post(':list/:id/verify')
  verify(@Ctx() ctx: RequestContext, @Param('list') list: string, @Param('id', ParseIntPipe) id: number, @Body() body: { version?: number }) {
    this.need(ctx, list, 'checker');
    return this.setup.verify(ctx, list, id, body?.version);
  }

  @Post(':list/:id/reject')
  reject(
    @Ctx() ctx: RequestContext, @Param('list') list: string, @Param('id', ParseIntPipe) id: number,
    @Body() body: { reason: string; version?: number },
  ) {
    this.need(ctx, list, 'checker');
    return this.setup.reject(ctx, list, id, body?.reason, body?.version);
  }
}
