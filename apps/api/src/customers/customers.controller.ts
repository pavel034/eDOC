import { Body, Controller, Delete, Get, Inject, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { Ctx, RequirePermissions } from '../common/decorators';
import type { RequestContext } from '../common/auth-user';
import { CBS_ADAPTER, type CbsAdapter } from '../cbs/cbs.adapter';
import { CustomerDto, RejectDto, VersionDto } from './customers.dto';
import { CustomersService } from './customers.service';

@Controller()
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    @Inject(CBS_ADAPTER) private readonly cbs: CbsAdapter,
    @Inject(KNEX) private readonly knex: Knex,
  ) {}

  @RequirePermissions('customers.view')
  @Get('customers')
  list(
    @Ctx() ctx: RequestContext,
    @Query('q') q?: string, @Query('branchId') branchId?: string, @Query('status') status?: string,
    @Query('rmId') rmId?: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string,
  ) {
    return this.customers.list(ctx, {
      q, status,
      branchId: branchId ? Number(branchId) : undefined,
      rmId: rmId ? Number(rmId) : undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @RequirePermissions('customers.view')
  @Get('customers/duplicates')
  duplicates(
    @Ctx() ctx: RequestContext,
    @Query('cbs_id') cbs_id?: string, @Query('tin') tin?: string, @Query('nid') nid?: string,
    @Query('trade_license_no') trade_license_no?: string, @Query('exceptId') exceptId?: string,
  ) {
    return this.customers.duplicates(ctx, { cbs_id, tin, nid, trade_license_no, exceptId: exceptId ? Number(exceptId) : undefined });
  }

  /** Users who can be picked as RM: active users of the user's branches. */
  @RequirePermissions('customers.view')
  @Get('customers/rm-options')
  async rmOptions(@Ctx() ctx: RequestContext) {
    const q = this.knex('app_user').where({ is_active: true }).orderBy('full_name').select('id', 'username', 'full_name', 'home_branch_id');
    const scope = ctx.user!.branchIds;
    if (scope !== 'all') q.whereIn('home_branch_id', scope.length ? scope : [-1]);
    return q;
  }

  @RequirePermissions('customers.view')
  @Get('customers/:id')
  get(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.customers.get(ctx, id);
  }

  @RequirePermissions('customers.maker')
  @Post('customers')
  create(@Ctx() ctx: RequestContext, @Body() dto: CustomerDto) {
    return this.customers.create(ctx, dto);
  }

  @RequirePermissions('customers.maker')
  @Put('customers/:id')
  update(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: CustomerDto) {
    return this.customers.update(ctx, id, dto);
  }

  @RequirePermissions('customers.maker')
  @Post('customers/:id/submit')
  submit(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.customers.submit(ctx, id, dto.version);
  }

  @RequirePermissions('customers.maker')
  @Post('customers/:id/withdraw')
  withdraw(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.customers.withdraw(ctx, id, dto.version);
  }

  @RequirePermissions('customers.maker')
  @Post('customers/:id/discard')
  discard(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.customers.discard(ctx, id, dto.version);
  }

  @RequirePermissions('customers.maker')
  @Delete('customers/:id')
  remove(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number) {
    return this.customers.remove(ctx, id);
  }

  @RequirePermissions('customers.checker')
  @Post('customers/:id/verify')
  verify(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: VersionDto) {
    return this.customers.verify(ctx, id, dto.version);
  }

  @RequirePermissions('customers.checker')
  @Post('customers/:id/reject')
  reject(@Ctx() ctx: RequestContext, @Param('id', ParseIntPipe) id: number, @Body() dto: RejectDto) {
    return this.customers.reject(ctx, id, dto.reason, dto.version);
  }

  /** Fetch a customer from core banking to fill the form. Nothing is saved. */
  @RequirePermissions('customers.cbs_lookup')
  @Get('cbs/customers/:cbsId')
  async cbsLookup(@Param('cbsId') cbsId: string) {
    const found = await this.cbs.findCustomer(cbsId);
    if (!found) return { adapter: this.cbs.name, found: false };
    const branch = found.branch_code
      ? await this.knex('branch').where({ code: found.branch_code }).whereNotNull('verified_at').first('id')
      : null;
    const existing = await this.knex('customer').where({ cbs_id: found.cbs_id }).first('id', 'customer_no');
    return { adapter: this.cbs.name, found: true, customer: { ...found, branch_id: branch?.id ?? null }, existing: existing ?? null };
  }
}
