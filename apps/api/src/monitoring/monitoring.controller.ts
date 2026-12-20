import { Body, Controller, Get, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { IsOptional, Matches } from 'class-validator';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { DashboardService } from './dashboard.service';
import { RemindersService } from './reminders.service';
import { ReportsService, type ReportFilter } from './reports.service';

class RunDto {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) date?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function filters(q: Record<string, string | undefined>): ReportFilter {
  return {
    branch_id: q.branch_id ? Number(q.branch_id) || undefined : undefined,
    from: q.from && DATE.test(q.from) ? q.from : undefined,
    to: q.to && DATE.test(q.to) ? q.to : undefined,
    status: q.status || undefined,
    q: q.q?.trim() || undefined,
  };
}

@Controller()
export class MonitoringController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly reports: ReportsService,
    private readonly reminders: RemindersService,
  ) {}

  @RequirePermissions('dashboard.view')
  @Get('dashboard')
  getDashboard(@Ctx() ctx: RequestContext, @Query('window') window?: string) {
    const w = window ? Math.min(Math.max(Number(window) || 30, 1), 365) : undefined;
    return this.dashboard.get(ctx, w);
  }

  @RequirePermissions('reports.view')
  @Get('reports')
  listReports(@Ctx() ctx: RequestContext) {
    return this.reports.list(ctx.user!);
  }

  @RequirePermissions('reports.view')
  @Get('reports/:key')
  runReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: Record<string, string>) {
    return this.reports.run(ctx, key, filters(q));
  }

  @RequirePermissions('reports.view')
  @Get('reports/:key/export')
  async exportReport(@Ctx() ctx: RequestContext, @Param('key') key: string, @Query() q: Record<string, string>, @Res({ passthrough: true }) res: Response) {
    const out = await this.reports.export(ctx, key, filters(q), q.format ?? 'xlsx');
    res.setHeader('Content-Type', out.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${out.name}"`);
    return new StreamableFile(out.buffer);
  }

  @RequirePermissions('reminders.view')
  @Get('reminders/log')
  log(@Query('from') from?: string, @Query('to') to?: string) {
    return this.reminders.log({ from, to });
  }

  @RequirePermissions('reminders.view')
  @Get('reminders/preview')
  preview(@Query('date') date?: string) {
    return this.reminders.preview(date);
  }

  @RequirePermissions('reminders.run')
  @Post('reminders/run')
  run(@Ctx() ctx: RequestContext, @Body() dto: RunDto) {
    return this.reminders.run('manual', dto.date, ctx);
  }
}
