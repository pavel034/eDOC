import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import { canSeeBranch, type AuthUser, type RequestContext } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import type { CustomerDto } from './customers.dto';

/** Profile columns, in the order they are stored. */
export const PROFILE_FIELDS = [
  'cbs_id', 'name', 'customer_type', 'banking_mode', 'branch_id', 'rm_user_id', 'customer_group_id', 'address', 'phone', 'email',
  'tin', 'bin_vat', 'trade_license_no', 'trade_license_expiry', 'registration_no', 'incorporation_date', 'business_nature', 'remarks',
] as const;

const PERSON_FIELDS = ['role', 'name', 'nid', 'passport_no', 'date_of_birth', 'father_name', 'mother_name', 'designation', 'share_percent', 'address', 'phone', 'is_signatory'];
const GUARANTOR_FIELDS = ['kind', 'name', 'nid', 'relationship', 'address', 'phone', 'net_worth'];
const RATING_FIELDS = ['rating_type_id', 'grade', 'score', 'rated_on', 'valid_until'];
const CIB_FIELDS = ['subject_name', 'inquiry_date', 'report_date', 'classification', 'outstanding', 'overdue', 'expiry_date', 'remarks'];

/** A customer with all its tabs, in the same shape the maker submits. */
export interface CustomerAggregate {
  [field: string]: unknown;
  branch_ids: number[];
  people: Record<string, unknown>[];
  guarantors: Record<string, unknown>[];
  codes: Array<{ code_type_id: number; code_value_id: number }>;
  ratings: Record<string, unknown>[];
  cib_reports: Record<string, unknown>[];
}

function pick(src: Record<string, unknown>, fields: readonly string[]) {
  return Object.fromEntries(fields.map((f) => [f, src[f] === undefined || src[f] === '' ? null : src[f]]));
}

function addMonths(date: string, months: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

@Injectable()
export class CustomersService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ---------------------------------------------------------------- scope

  /** Limits a query on `customer as c` to the user's branches: home branch or any extra branch of the customer. */
  private scope(q: Knex.QueryBuilder, user: AuthUser) {
    if (user.branchIds === 'all') return q;
    const ids = user.branchIds.length ? user.branchIds : [-1];
    return q.where((w) =>
      w.whereIn('c.branch_id', ids).orWhereExists(
        this.knex('customer_branch as cb').whereRaw('cb.customer_id = c.id').whereIn('cb.branch_id', ids),
      ),
    );
  }

  private async findVisible(ctx: RequestContext, id: number, trx: Knex | Knex.Transaction = this.knex) {
    const q = trx('customer as c').where('c.id', id);
    this.scope(q, ctx.user!);
    const row = await q.first('c.*');
    if (!row) throw new NotFoundException('Customer not found');
    return row;
  }

  // ---------------------------------------------------------------- read

  async list(ctx: RequestContext, f: { q?: string; branchId?: number; status?: string; rmId?: number; page?: number; pageSize?: number }) {
    const size = Math.min(Math.max(f.pageSize ?? 50, 1), 200);
    const page = Math.max(f.page ?? 1, 1);
    const q = this.knex('customer as c')
      .leftJoin('branch as b', 'b.id', 'c.branch_id')
      .leftJoin('app_user as rm', 'rm.id', 'c.rm_user_id');
    this.scope(q, ctx.user!);
    if (f.q) {
      const like = `%${f.q}%`;
      q.where((w) => w.whereILike('c.name', like).orWhereILike('c.customer_no', like).orWhereILike('c.cbs_id', like).orWhereILike('c.tin', like));
    }
    if (f.branchId) q.where('c.branch_id', f.branchId);
    if (f.rmId) q.where('c.rm_user_id', f.rmId);
    if (f.status === 'unverified') q.whereNull('c.verified_at');
    else if (f.status === 'pending') q.where('c.status', 'submitted');
    else if (f.status === 'changes') q.whereNotNull('c.verified_at').whereNot('c.status', 'verified');
    else if (f.status) q.where('c.status', f.status);
    const [{ count }] = await q.clone().count<{ count: string }[]>('c.id as count');
    const rows = await q
      .select(
        'c.id', 'c.customer_no', 'c.cbs_id', 'c.name', 'c.customer_type', 'c.banking_mode', 'c.branch_id', 'b.name as branch_name',
        'c.rm_user_id', 'rm.full_name as rm_name', 'c.status', 'c.pending_action', 'c.verified_at', 'c.updated_at', 'c.updated_by', 'c.submitted_by',
      )
      .orderBy('c.name')
      .limit(size)
      .offset((page - 1) * size);
    return { total: Number(count), page, pageSize: size, rows };
  }

  private async loadAggregate(trx: Knex | Knex.Transaction, id: number, row: Record<string, unknown>): Promise<CustomerAggregate> {
    // One query at a time: `trx` may be a transaction, and a transaction's connection runs queries one by one.
    const branches = await trx('customer_branch').where({ customer_id: id }).orderBy('branch_id').pluck('branch_id');
    const people = await trx('customer_person').where({ customer_id: id }).orderBy(['sort_order', 'id']);
    const guarantors = await trx('guarantor').where({ customer_id: id }).orderBy(['sort_order', 'id']);
    const codes = await trx('customer_code').where({ customer_id: id }).orderBy('code_type_id').select('code_type_id', 'code_value_id');
    const ratings = await trx('customer_rating').where({ customer_id: id }).orderBy([{ column: 'rated_on', order: 'desc' }, 'id']);
    const cib = await trx('cib_report').where({ customer_id: id }).orderBy([{ column: 'report_date', order: 'desc' }, 'id']);
    return {
      ...pick(row, PROFILE_FIELDS),
      branch_ids: branches,
      people: people.map((p) => pick(p, PERSON_FIELDS)),
      guarantors: guarantors.map((g) => pick(g, GUARANTOR_FIELDS)),
      codes,
      ratings: ratings.map((r) => pick(r, RATING_FIELDS)),
      cib_reports: cib.map((c) => pick(c, CIB_FIELDS)),
    };
  }

  async get(ctx: RequestContext, id: number) {
    const row = await this.findVisible(ctx, id);
    const live = await this.loadAggregate(this.knex, id, row);
    const names = await this.knex('customer as c')
      .leftJoin('branch as b', 'b.id', 'c.branch_id')
      .leftJoin('app_user as rm', 'rm.id', 'c.rm_user_id')
      .leftJoin('app_user as mk', 'mk.id', 'c.updated_by')
      .leftJoin('app_user as sb', 'sb.id', 'c.submitted_by')
      .leftJoin('app_user as vb', 'vb.id', 'c.verified_by')
      .where('c.id', id)
      .first('b.name as branch_name', 'rm.full_name as rm_name', 'mk.full_name as updated_by_name', 'sb.full_name as submitted_by_name', 'vb.full_name as verified_by_name');
    return {
      id: row.id,
      customer_no: row.customer_no,
      status: row.status,
      pending_action: row.pending_action,
      reject_reason: row.reject_reason,
      version: row.version,
      created_by: row.created_by,
      created_at: row.created_at,
      updated_by: row.updated_by,
      updated_at: row.updated_at,
      submitted_by: row.submitted_by,
      submitted_at: row.submitted_at,
      verified_by: row.verified_by,
      verified_at: row.verified_at,
      ...names,
      live,
      /** The change waiting for verification (only after the customer was first verified). */
      pending: row.pending as CustomerAggregate | null,
    };
  }

  /** Customers that may be the same person or business, to warn the maker before a duplicate is created. */
  async duplicates(ctx: RequestContext, f: { cbs_id?: string; tin?: string; nid?: string; trade_license_no?: string; exceptId?: number }) {
    if (!f.cbs_id && !f.tin && !f.trade_license_no && !f.nid) return [];
    const q = this.knex('customer as c').leftJoin('branch as b', 'b.id', 'c.branch_id');
    q.where((w) => {
      if (f.cbs_id) w.orWhere('c.cbs_id', f.cbs_id);
      if (f.tin) w.orWhere('c.tin', f.tin);
      if (f.trade_license_no) w.orWhere('c.trade_license_no', f.trade_license_no);
      if (f.nid) w.orWhereExists(this.knex('customer_person as p').whereRaw('p.customer_id = c.id').where('p.nid', f.nid));
    });
    if (f.exceptId) q.whereNot('c.id', f.exceptId);
    // Only the ID, name and branch: enough to warn, without opening other branches' records.
    return q.limit(20).select('c.id', 'c.customer_no', 'c.name', 'b.name as branch_name');
  }

  // ---------------------------------------------------------------- validation

  private async validate(ctx: RequestContext, dto: CustomerDto, trx: Knex.Transaction, exceptId?: number): Promise<CustomerAggregate> {
    const fail = (m: string): never => { throw new BadRequestException(m); };
    const live = (table: string, id: number) => trx(table).where({ id }).whereNotNull('verified_at').where('is_active', true).first();

    if (!(await live('branch', dto.branch_id))) fail('Unknown branch');
    if (!canSeeBranch(ctx.user!, dto.branch_id)) throw new ForbiddenException('You cannot keep customers at that branch');
    const branchIds = [...new Set(dto.branch_ids ?? [])].filter((b) => b !== dto.branch_id);
    for (const b of branchIds) if (!(await live('branch', b))) fail('Unknown branch in the customer\'s other branches');

    if (dto.rm_user_id) {
      const rm = await trx('app_user').where({ id: dto.rm_user_id, is_active: true }).first();
      if (!rm) fail('The RM must be an active user');
    }
    if (dto.customer_group_id && !(await live('customer_group', dto.customer_group_id))) fail('Unknown group concern');

    if (dto.cbs_id) {
      const q = trx('customer').where({ cbs_id: dto.cbs_id });
      if (exceptId) q.whereNot({ id: exceptId });
      const other = await q.first('customer_no');
      if (other) throw new ConflictException(`CBS ID ${dto.cbs_id} already belongs to customer ${other.customer_no}`);
    }

    const codes = dto.codes ?? [];
    if (new Set(codes.map((c) => c.code_type_id)).size !== codes.length) fail('Each code type can have only one value');
    for (const c of codes) {
      const v = await trx('code_value as v')
        .join('code_type as t', 't.id', 'v.code_type_id')
        .where({ 'v.id': c.code_value_id, 'v.code_type_id': c.code_type_id, 'v.is_active': true, 't.is_active': true, 't.applies_to': 'customer' })
        .whereNotNull('v.verified_at')
        .whereNotNull('t.verified_at')
        .first('t.name');
      if (!v) fail('A code value does not belong to its code type, or is not verified');
    }

    const ratings: Record<string, unknown>[] = [];
    for (const r of dto.ratings ?? []) {
      const type = await live('rating_type', r.rating_type_id);
      if (!type) fail('Unknown rating type');
      if (!(type.grades as string[]).includes(r.grade)) fail(`${type.name}: grade must be one of ${(type.grades as string[]).join(', ')}`);
      const valid_until = r.valid_until ?? (type.validity_months ? addMonths(r.rated_on, type.validity_months) : null);
      if (valid_until && valid_until < r.rated_on) fail('A rating cannot expire before it was given');
      ratings.push(pick({ ...r, valid_until }, RATING_FIELDS));
    }

    const people = (dto.people ?? []).map((p) => pick({ ...p, is_signatory: p.is_signatory ?? p.role === 'signatory' }, PERSON_FIELDS));
    const shares = people.reduce((s, p) => s + Number(p.share_percent ?? 0), 0);
    if (shares > 100.001) fail('Shareholdings add up to more than 100%');
    if (dto.customer_type === 'proprietorship' && !people.some((p) => p.role === 'proprietor')) fail('A proprietorship needs its proprietor on the People tab');

    for (const c of dto.cib_reports ?? []) {
      if (c.expiry_date && c.expiry_date < c.report_date) fail('A CIB report cannot expire before its report date');
    }

    return {
      ...pick(dto as unknown as Record<string, unknown>, PROFILE_FIELDS),
      branch_ids: branchIds.sort((a, b) => a - b),
      people,
      guarantors: (dto.guarantors ?? []).map((g) => pick(g as unknown as Record<string, unknown>, GUARANTOR_FIELDS)),
      codes: codes.map((c) => ({ code_type_id: c.code_type_id, code_value_id: c.code_value_id })).sort((a, b) => a.code_type_id - b.code_type_id),
      ratings,
      cib_reports: (dto.cib_reports ?? []).map((c) => pick(c as unknown as Record<string, unknown>, CIB_FIELDS)),
    };
  }

  /** Replaces the live rows of a customer with an aggregate. */
  private async writeAggregate(trx: Knex.Transaction, id: number, agg: CustomerAggregate) {
    await trx('customer').where({ id }).update(pick(agg, PROFILE_FIELDS));
    const children: Array<[string, Record<string, unknown>[]]> = [
      ['customer_branch', agg.branch_ids.map((branch_id) => ({ branch_id }))],
      ['customer_person', agg.people.map((p, i) => ({ ...p, sort_order: i }))],
      ['guarantor', agg.guarantors.map((g, i) => ({ ...g, sort_order: i }))],
      ['customer_code', agg.codes],
      ['customer_rating', agg.ratings],
      ['cib_report', agg.cib_reports],
    ];
    for (const [table, rows] of children) {
      await trx(table).where({ customer_id: id }).delete();
      if (rows.length) await trx(table).insert(rows.map((r) => ({ ...r, customer_id: id })));
    }
  }

  private checkVersion(row: { version: number }, version?: number) {
    if (version !== undefined && version !== row.version) {
      throw new ConflictException('Someone else changed this customer. Reload it and try again.');
    }
  }

  // ---------------------------------------------------------------- write

  async create(ctx: RequestContext, dto: CustomerDto) {
    const id = await this.knex.transaction(async (trx) => {
      const agg = await this.validate(ctx, dto, trx);
      const prefix = await this.settings.get('customer.number_prefix', 'CUS');
      const { rows } = await trx.raw("SELECT nextval('customer_no_seq') AS n");
      const customer_no = `${prefix}${String(rows[0].n).padStart(7, '0')}`;
      const [row] = await trx('customer')
        .insert({
          ...pick(agg, PROFILE_FIELDS), customer_no, status: 'draft', pending_action: 'create',
          created_by: ctx.user!.id, updated_by: ctx.user!.id,
        })
        .returning('*');
      await this.writeAggregate(trx, row.id, agg);
      await this.audit.log(ctx, 'create', 'customer', row.id, null, { customer_no, ...agg }, trx);
      return row.id as number;
    });
    return this.get(ctx, id);
  }

  async update(ctx: RequestContext, id: number, dto: CustomerDto) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      await trx('customer').where({ id }).forUpdate().first();
      this.checkVersion(row, dto.version);
      if (row.status === 'submitted') throw new ConflictException('This customer is waiting for verification. Withdraw it first, or ask the checker to reject it.');
      if (row.verified_at && row.pending && row.updated_by !== ctx.user!.id) {
        throw new ConflictException('Another user has an unfinished change to this customer');
      }
      const agg = await this.validate(ctx, dto, trx, id);
      const before = row.verified_at ? row.pending ?? (await this.loadAggregate(trx, id, row)) : await this.loadAggregate(trx, id, row);
      if (!row.verified_at) {
        // Never verified: the maker edits the record itself.
        await this.writeAggregate(trx, id, agg);
        await trx('customer').where({ id }).update({
          status: 'draft', reject_reason: row.status === 'rejected' ? row.reject_reason : null,
          updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1,
        });
      } else {
        // Verified and locked: hold the change until a checker verifies it.
        await trx('customer').where({ id }).update({
          pending: JSON.stringify(agg), pending_action: 'update', status: 'draft',
          updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1,
        });
      }
      await this.audit.log(ctx, 'update', 'customer', id, before, agg, trx);
    });
    return this.get(ctx, id);
  }

  async submit(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (row.status !== 'draft' && row.status !== 'rejected') throw new BadRequestException('Nothing to submit');
      if (row.verified_at && !row.pending) throw new BadRequestException('Nothing to submit');
      await trx('customer').where({ id }).update({
        status: 'submitted', submitted_by: ctx.user!.id, submitted_at: trx.fn.now(), version: row.version + 1, updated_at: trx.fn.now(),
      });
      await this.audit.log(ctx, 'submit', 'customer', id, { status: row.status }, { status: 'submitted' }, trx);
    });
    return this.get(ctx, id);
  }

  /** The maker takes a submitted customer back to fix it before a checker acts. */
  async withdraw(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (row.status !== 'submitted') throw new BadRequestException('This customer is not waiting for verification');
      if (row.submitted_by !== ctx.user!.id) throw new ForbiddenException('Only the user who submitted it can withdraw it');
      await trx('customer').where({ id }).update({ status: 'draft', version: row.version + 1, updated_at: trx.fn.now() });
      await this.audit.log(ctx, 'withdraw', 'customer', id, { status: 'submitted' }, { status: 'draft' }, trx);
    });
    return this.get(ctx, id);
  }

  private assertChecker(ctx: RequestContext, row: { status: string; updated_by: number | null; submitted_by: number | null }) {
    if (row.status !== 'submitted') throw new BadRequestException('This customer is not waiting for verification');
    if (row.updated_by === ctx.user!.id || row.submitted_by === ctx.user!.id) {
      throw new ForbiddenException('The maker of a change cannot verify or reject it');
    }
  }

  async verify(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      await trx('customer').where({ id }).forUpdate().first();
      this.checkVersion(row, version);
      this.assertChecker(ctx, row);
      const before = await this.loadAggregate(trx, id, row);
      let after = before;
      if (row.verified_at && row.pending) {
        after = row.pending as CustomerAggregate;
        if (after.cbs_id) {
          const other = await trx('customer').where({ cbs_id: after.cbs_id }).whereNot({ id }).first('customer_no');
          if (other) throw new ConflictException(`CBS ID ${after.cbs_id} now belongs to customer ${other.customer_no}`);
        }
        await this.writeAggregate(trx, id, after);
      }
      await trx('customer').where({ id }).update({
        status: 'verified', pending: null, pending_action: null, reject_reason: null,
        verified_by: ctx.user!.id, verified_at: trx.fn.now(), version: row.version + 1, updated_at: trx.fn.now(),
      });
      await this.audit.log(ctx, 'verify', 'customer', id, before, after, trx);
    });
    return this.get(ctx, id);
  }

  async reject(ctx: RequestContext, id: number, reason: string, version?: number) {
    if (!reason?.trim()) throw new BadRequestException('Give a reason for rejecting');
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      this.assertChecker(ctx, row);
      // The maker's work is kept so it can be corrected and resubmitted, or discarded.
      await trx('customer').where({ id }).update({
        status: 'rejected', reject_reason: reason.trim(), version: row.version + 1, updated_at: trx.fn.now(),
      });
      await this.audit.log(ctx, 'reject', 'customer', id, { status: row.status }, { status: 'rejected', reason: reason.trim() }, trx);
    });
    return this.get(ctx, id);
  }

  /** Drops an unsubmitted or rejected change to a verified customer; the verified record stays as it was. */
  async discard(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      this.checkVersion(row, version);
      if (!row.verified_at || !row.pending || row.status === 'submitted') throw new BadRequestException('There is no unfinished change to discard');
      if (row.updated_by !== ctx.user!.id && !ctx.user!.permissions.has('customers.checker')) {
        throw new ForbiddenException('Only the maker of the change can discard it');
      }
      await trx('customer').where({ id }).update({
        status: 'verified', pending: null, pending_action: null, reject_reason: null, version: row.version + 1, updated_at: trx.fn.now(),
      });
      await this.audit.log(ctx, 'discard_change', 'customer', id, row.pending, null, trx);
    });
    return this.get(ctx, id);
  }

  /** Deletes a customer that was never verified (a draft or a rejected new record). */
  async remove(ctx: RequestContext, id: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.findVisible(ctx, id, trx);
      if (row.verified_at) throw new BadRequestException('A verified customer cannot be deleted');
      if (row.status === 'submitted') throw new BadRequestException('Withdraw it from the checker first');
      const before = await this.loadAggregate(trx, id, row);
      await trx('customer').where({ id }).delete();
      await this.audit.log(ctx, 'delete', 'customer', id, { customer_no: row.customer_no, ...before }, null, trx);
    });
    return { deleted: true };
  }
}
