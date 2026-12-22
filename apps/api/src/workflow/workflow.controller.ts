import { BadRequestException, Body, Controller, Delete, Get, Inject, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import type { Knex } from 'knex';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { KNEX } from '../db/knex';
import { EdmsService } from '../edms/edms.service';
import { CorrespondenceService } from '../correspondence/correspondence.service';
import { WorkflowService, type TaskAction } from './workflow.service';

/** Approvals. Anyone signed in may see their own tasks; what they may open is checked against the item itself. */
@Controller('workflow')
export class WorkflowController {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly wf: WorkflowService,
    private readonly edms: EdmsService,
    private readonly letters: CorrespondenceService,
  ) {}

  private async canSee(ctx: RequestContext, instanceId: number) {
    const i = await this.knex('workflow_instance').where({ id: instanceId }).first('entity_type', 'entity_id');
    if (!i) throw new BadRequestException('Approval not found');
    if (i.entity_type === 'edms_document') await this.edms.assertVisible(ctx, i.entity_id);
    else await this.letters.find(ctx, i.entity_id);
  }

  @Get('templates')
  templates(@Query('module') module?: string) {
    return this.wf.templates(module);
  }

  @Get('tasks')
  tasks(@Ctx() ctx: RequestContext) {
    return this.wf.myTasks(ctx);
  }

  @Get('counts')
  counts(@Ctx() ctx: RequestContext) {
    return this.wf.counts(ctx);
  }

  @Get('instances')
  list(@Ctx() ctx: RequestContext, @Query('scope') scope?: 'mine' | 'all' | 'decided', @Query('status') status?: string, @Query('page') page?: string) {
    return this.wf.list(ctx, { scope, status: status || undefined, page: page ? Number(page) : undefined });
  }

  @Get('instances/:id')
  async instance(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    await this.canSee(ctx, id);
    return this.wf.instance(ctx, id);
  }

  @Get('documents/:id')
  async forDocument(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    await this.edms.assertVisible(ctx, id);
    return this.wf.forEntity(ctx, 'edms_document', id);
  }

  @RequirePermissions('workflow.submit')
  @Post('documents/:id/start')
  async startDocument(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: { template_id?: number; comment?: string }) {
    await this.edms.assertVisible(ctx, id);
    if (!b.template_id) throw new BadRequestException('Choose an approval workflow');
    return this.wf.start(ctx, 'edms_document', id, Number(b.template_id), b.comment);
  }

  @Post('tasks/:id/:action')
  async act(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Param('action') action: string, @Body() b: { comment?: string; to_user_id?: number }) {
    if (!['approve', 'reject', 'return', 'forward', 'comment'].includes(action)) throw new BadRequestException('Unknown action');
    return this.wf.act(ctx, id, action as TaskAction, b.comment, b.to_user_id ? Number(b.to_user_id) : undefined);
  }

  @Post('instances/:id/cancel')
  async cancel(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: { comment?: string }) {
    await this.canSee(ctx, id);
    return this.wf.cancel(ctx, id, b.comment);
  }

  @RequirePermissions('workflow.cancel')
  @Post('escalate')
  async escalate() {
    return { escalated: await this.wf.escalate() };
  }

  @Get('delegations')
  delegations(@Ctx() ctx: RequestContext) {
    return this.wf.delegations(ctx);
  }

  @Post('delegations')
  delegate(@Ctx() ctx: RequestContext, @Body() b: { from_user_id?: number; to_user_id: number; starts_on: string; ends_on: string; reason?: string }) {
    return this.wf.delegate(ctx, { ...b, to_user_id: Number(b.to_user_id), from_user_id: b.from_user_id ? Number(b.from_user_id) : undefined });
  }

  @Delete('delegations/:id')
  async endDelegation(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    await this.wf.endDelegation(ctx, id);
    return { ok: true };
  }

  @RequirePermissions('users.view')
  @Get('organisation')
  organisation() {
    return this.wf.organisation();
  }

  @RequirePermissions('users.edit')
  @Put('organisation/departments/:id')
  setHead(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: { head_user_id?: number | null }) {
    return this.wf.setDepartmentHead(ctx, id, b.head_user_id ? Number(b.head_user_id) : null);
  }

  @RequirePermissions('users.edit')
  @Put('organisation/users/:id')
  setPerson(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() b: { department_id?: number | null; supervisor_id?: number | null }) {
    return this.wf.setPerson(ctx, id, b);
  }
}
