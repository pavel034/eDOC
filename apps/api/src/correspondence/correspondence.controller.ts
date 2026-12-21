import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import type { UploadedFile } from '../edms/edms.service';
import { CorrespondenceService, type Direction, type LetterInput } from './correspondence.service';

const HARD_LIMIT = 50 * 1024 * 1024;

function dir(d: string): Direction {
  if (d !== 'in' && d !== 'out') throw new BadRequestException('Unknown register');
  return d;
}

/** Multipart forms send text: turn numbers back into numbers. */
function input(b: Record<string, any>): LetterInput {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(b)) {
    if (['department_id', 'responsible_user_id', 'related_id', 'branch_id'].includes(k)) out[k] = v === '' || v === null || v === 'null' ? null : Number(v);
    else if (k !== 'allow_duplicates') out[k] = v === '' ? null : v;
  }
  return out as LetterInput;
}

@Controller('correspondence')
export class CorrespondenceController {
  constructor(private readonly svc: CorrespondenceService) {}

  @RequirePermissions('correspondence.view')
  @Get('stats')
  stats(@Ctx() ctx: RequestContext) {
    return this.svc.stats(ctx);
  }

  @RequirePermissions('correspondence.view')
  @Get(':direction')
  list(@Ctx() ctx: RequestContext, @Param('direction') d: string, @Query() q: Record<string, string>) {
    return this.svc.list(ctx, dir(d), {
      q: q.q, status: q.status || undefined, department_id: q.department_id ? Number(q.department_id) : undefined, priority: q.priority || undefined,
      overdue: q.overdue === '1', mine: q.mine === '1', page: q.page ? Number(q.page) : undefined,
    });
  }

  @RequirePermissions('correspondence.view')
  @Get(':direction/:id')
  get(@Ctx() ctx: RequestContext, @Param('direction') d: string, @Param('id', ParseIntPipe) id: number) {
    return this.svc.get(ctx, id, dir(d));
  }

  @RequirePermissions('correspondence.register')
  @Post(':direction')
  @UseInterceptors(FilesInterceptor('files', 20, { limits: { fileSize: HARD_LIMIT } }))
  create(@Ctx() ctx: RequestContext, @Param('direction') d: string, @UploadedFiles() files: UploadedFile[] | undefined, @Body() b: Record<string, any>) {
    return this.svc.create(ctx, dir(d), input(b), files ?? [], b.allow_duplicates === '1' || b.allow_duplicates === true);
  }

  @RequirePermissions('correspondence.register')
  @Put(':direction/:id')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: Record<string, any>) {
    return this.svc.update(ctx, id, input(b));
  }

  @RequirePermissions('correspondence.view')
  @Post(':direction/:id/files')
  @UseInterceptors(FilesInterceptor('files', 20, { limits: { fileSize: HARD_LIMIT } }))
  attach(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @UploadedFiles() files: UploadedFile[] | undefined, @Body() b: Record<string, any>) {
    return this.svc.attach(ctx, id, files ?? [], b.allow_duplicates === '1');
  }

  @RequirePermissions('correspondence.assign')
  @Post('in/:id/assign')
  assign(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: { department_id?: number | null; responsible_user_id?: number | null; due_date?: string | null; note?: string }) {
    return this.svc.assign(ctx, id, { ...b, department_id: b.department_id ? Number(b.department_id) : null, responsible_user_id: b.responsible_user_id ? Number(b.responsible_user_id) : null });
  }

  @RequirePermissions('correspondence.view')
  @Post('in/:id/status')
  progress(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: { status: string; note?: string }) {
    return this.svc.progress(ctx, id, b.status, b.note);
  }

  @RequirePermissions('workflow.submit')
  @Post('out/:id/submit')
  submit(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: { template_id?: number; comment?: string }) {
    if (!b.template_id) throw new BadRequestException('Choose an approval workflow');
    return this.svc.submit(ctx, id, Number(b.template_id), b.comment);
  }

  @RequirePermissions('correspondence.dispatch')
  @Post('out/:id/dispatch')
  dispatch(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: { sent_on?: string; mode?: string; dispatch_ref?: string }) {
    return this.svc.dispatch(ctx, id, b);
  }
}
