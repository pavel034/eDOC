import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import type { RequestContext } from '../common/auth-user';
import { findList, SETUP_LISTS, type SetupListSpec } from './registry';

/** Columns managed by the workflow, never set from a request body. */
const WORKFLOW_COLUMNS = [
  'id', 'status', 'pending_action', 'pending', 'reject_reason', 'is_active', 'version',
  'created_by', 'created_at', 'updated_by', 'updated_at', 'verified_by', 'verified_at',
];

const RECIPIENT_TYPES = ['rm', 'branch_manager', 'group', 'email'];

/**
 * Generic maker/checker for setup lists.
 *
 * - A new record is saved as `submitted` and is not live until verified.
 * - A change to a live record waits in `pending`; the live values stay in use until verified.
 * - The checker must be a different user from the maker.
 * - A rejected new record can be corrected and resubmitted; a rejected change is discarded.
 * - Codes cannot change once a record has been verified, because other records refer to them.
 */
@Injectable()
export class SetupService {
  constructor(@Inject(KNEX) private readonly knex: Knex, private readonly audit: AuditService) {}

  spec(key: string): SetupListSpec {
    const spec = findList(key);
    if (!spec) throw new NotFoundException(`No setup list called ${key}`);
    return spec;
  }

  lists() {
    return SETUP_LISTS.map(({ key, label, fields }) => ({ key, label, fields }));
  }

  /**
   * @param filter.live only records that are verified at least once and active: what other screens may pick from.
   * @param filter.pending only records with a change waiting for a checker.
   */
  async list(key: string, filter: { live?: boolean; pending?: boolean; q?: string; parent?: number }) {
    const spec = this.spec(key);
    const q = this.knex(spec.table).orderBy(spec.fields.some((f) => f.name === 'sort_order') ? ['sort_order', 'code'] : ['code']);
    if (filter.live) q.whereNotNull('verified_at').where('is_active', true);
    if (filter.pending) q.where('status', 'submitted');
    if (filter.q) q.where((w) => w.whereILike('code', `%${filter.q}%`).orWhereILike('name', `%${filter.q}%`));
    if (filter.parent && spec.key === 'code-values') q.where('code_type_id', filter.parent);
    return q;
  }

  async get(key: string, id: number) {
    const spec = this.spec(key);
    const row = await this.knex(spec.table).where({ id }).first();
    if (!row) throw new NotFoundException('Record not found');
    return row;
  }

  /** Validates and normalises a request body against the list's field specs. */
  private async clean(spec: SetupListSpec, body: Record<string, unknown>, partial: boolean) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(body)) {
      if (WORKFLOW_COLUMNS.includes(key)) continue;
      if (!spec.fields.some((f) => f.name === key)) throw new BadRequestException(`Unknown field ${key}`);
    }
    for (const f of spec.fields) {
      let v = body[f.name];
      if (v === undefined) {
        if (!partial && f.required) throw new BadRequestException(`${f.label} is required`);
        continue;
      }
      if (v === null || v === '') {
        if (f.required) throw new BadRequestException(`${f.label} is required`);
        out[f.name] = f.default === undefined ? null : f.default;
        continue;
      }
      switch (f.type) {
        case 'string':
        case 'text':
          if (typeof v !== 'string') throw new BadRequestException(`${f.label} must be text`);
          v = v.trim();
          if (f.maxLength && (v as string).length > f.maxLength) throw new BadRequestException(`${f.label} is longer than ${f.maxLength} characters`);
          if (f.name === 'code' && !/^[A-Za-z0-9_.-]+$/.test(v as string)) throw new BadRequestException('Code may use letters, numbers, dot, dash and underscore');
          break;
        case 'int':
        case 'ref':
          if (!Number.isInteger(v)) throw new BadRequestException(`${f.label} must be a whole number`);
          break;
        case 'boolean':
          if (typeof v !== 'boolean') throw new BadRequestException(`${f.label} must be true or false`);
          break;
        case 'enum':
          if (!f.options!.includes(v as string)) throw new BadRequestException(`${f.label} must be one of: ${f.options!.join(', ')}`);
          break;
        case 'json':
          break;
      }
      if (f.type === 'ref') {
        const target = this.spec(f.ref!);
        const ok = await this.knex(target.table).where({ id: v as number }).whereNotNull('verified_at').where('is_active', true).first();
        if (!ok) throw new BadRequestException(`${f.label} does not exist or is not verified yet`);
      }
      out[f.name] = v;
    }
    await this.validateJson(spec, out);
    return out;
  }

  /** JSON fields go to PostgreSQL as text. */
  private toColumns(spec: SetupListSpec, values: Record<string, unknown>) {
    const out = { ...values };
    for (const f of spec.fields) {
      if (f.type === 'json' && out[f.name] !== undefined && out[f.name] !== null) out[f.name] = JSON.stringify(out[f.name]);
    }
    return out;
  }

  private async validateJson(spec: SetupListSpec, v: Record<string, unknown>) {
    const fail = (m: string) => { throw new BadRequestException(m); };
    if (spec.key === 'rating-types' && v.grades !== undefined) {
      if (!Array.isArray(v.grades) || !v.grades.every((g) => typeof g === 'string' && g.trim())) fail('Grades must be a list of names');
    }
    if (spec.key === 'reminder-rules') {
      if (v.lead_days !== undefined) {
        const d = v.lead_days;
        if (!Array.isArray(d) || !d.length || !d.every((n) => Number.isInteger(n) && n >= 0 && n <= 365)) fail('Days before must be a list of whole numbers from 0 to 365');
        v.lead_days = [...new Set(d as number[])].sort((a, b) => b - a);
      }
      if (v.recipients !== undefined) {
        const r = v.recipients;
        if (!Array.isArray(r)) fail('Recipients must be a list');
        for (const x of r as Array<{ type?: string; value?: string }>) {
          if (!x || !RECIPIENT_TYPES.includes(x.type ?? '')) fail(`Recipient type must be one of: ${RECIPIENT_TYPES.join(', ')}`);
          if (x.type === 'email' && !/^[^@\s]+@[^@\s]+$/.test(x.value ?? '')) fail('Recipient email address is not valid');
          if (x.type === 'group' && !(await this.knex('user_group').where({ code: x.value ?? '' }).first())) fail(`Unknown user group ${x.value}`);
        }
      }
    }
    if (spec.key === 'checklist-templates' && v.items !== undefined) {
      const items = v.items;
      if (!Array.isArray(items)) fail('Lines must be a list');
      const codes = (items as Array<{ title_code?: string; mandatory?: unknown }>).map((i) => {
        if (!i || typeof i.title_code !== 'string') fail('Each line needs a document title');
        if (i.mandatory !== undefined && typeof i.mandatory !== 'boolean') fail('Mandatory must be true or false');
        return i.title_code as string;
      });
      if (new Set(codes).size !== codes.length) fail('A document title appears twice in the template');
      if (codes.length) {
        const found = await this.knex('document_title').whereIn('code', codes).whereNotNull('verified_at').where('is_active', true).pluck('code');
        const missing = codes.filter((c) => !found.includes(c));
        if (missing.length) fail(`Unknown or unverified document titles: ${missing.join(', ')}`);
      }
    }
  }

  private async checkUnique(spec: SetupListSpec, trx: Knex.Transaction, values: Record<string, unknown>, exceptId?: number) {
    if (spec.unique.some((u) => values[u] === undefined)) return;
    const q = trx(spec.table).where(Object.fromEntries(spec.unique.map((u) => [u, values[u]])));
    if (exceptId) q.whereNot({ id: exceptId });
    if (await q.first()) throw new ConflictException(`A record with this ${spec.unique.filter((u) => u !== 'code_type_id').join(' and ')} already exists`);
  }

  private checkVersion(row: { version: number }, version?: number) {
    if (version !== undefined && version !== row.version) {
      throw new ConflictException('Someone else changed this record. Reload it and try again.');
    }
  }

  async create(ctx: RequestContext, key: string, body: Record<string, unknown>) {
    const spec = this.spec(key);
    const values = await this.clean(spec, body, false);
    return this.knex.transaction(async (trx) => {
      await this.checkUnique(spec, trx, values);
      const [row] = await trx(spec.table)
        .insert({ ...this.toColumns(spec, values), status: 'submitted', pending_action: 'create', created_by: ctx.user!.id, updated_by: ctx.user!.id })
        .returning('*');
      await this.audit.log(ctx, 'create', spec.table, row.id, null, row, trx);
      return row;
    });
  }

  async update(ctx: RequestContext, key: string, id: number, body: Record<string, unknown>, version?: number) {
    const spec = this.spec(key);
    const values = await this.clean(spec, body, true);
    return this.knex.transaction(async (trx) => {
      const row = await trx(spec.table).where({ id }).forUpdate().first();
      if (!row) throw new NotFoundException('Record not found');
      this.checkVersion(row, version);
      const isLive = row.verified_at != null;
      if (isLive && 'code' in values && values.code !== row.code) throw new BadRequestException('The code of a verified record cannot change');
      if (row.status === 'submitted' && row.updated_by !== ctx.user!.id) {
        throw new ConflictException('A change by another user is waiting for verification');
      }
      if (row.status === 'submitted' && row.pending_action !== 'create' && row.pending_action !== 'update') {
        throw new ConflictException('An activation change is waiting for verification');
      }

      let patch: Record<string, unknown>;
      if (!isLive) {
        // Not live yet (new or rejected): edit the record itself and (re)submit.
        await this.checkUnique(spec, trx, { ...row, ...values }, id);
        patch = { ...this.toColumns(spec, values), status: 'submitted', pending_action: 'create', reject_reason: null };
      } else {
        const base = row.status === 'submitted' && row.pending ? row.pending : {};
        const pending = { ...base, ...values };
        patch = { pending: JSON.stringify(pending), status: 'submitted', pending_action: 'update', reject_reason: null };
      }
      const [after] = await trx(spec.table)
        .where({ id })
        .update({ ...patch, updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1 })
        .returning('*');
      await this.audit.log(ctx, 'update', spec.table, id, row, after, trx);
      return after;
    });
  }

  async requestActive(ctx: RequestContext, key: string, id: number, active: boolean) {
    const spec = this.spec(key);
    return this.knex.transaction(async (trx) => {
      const row = await trx(spec.table).where({ id }).forUpdate().first();
      if (!row) throw new NotFoundException('Record not found');
      if (row.verified_at == null) throw new BadRequestException('This record is not verified yet');
      if (row.status === 'submitted') throw new ConflictException('Another change is waiting for verification');
      if (row.is_active === active) throw new BadRequestException(active ? 'Already active' : 'Already inactive');
      const [after] = await trx(spec.table)
        .where({ id })
        .update({
          status: 'submitted', pending_action: active ? 'activate' : 'deactivate', pending: null, reject_reason: null,
          updated_by: ctx.user!.id, updated_at: trx.fn.now(), version: row.version + 1,
        })
        .returning('*');
      await this.audit.log(ctx, active ? 'request_activate' : 'request_deactivate', spec.table, id, row, after, trx);
      return after;
    });
  }

  private assertChecker(ctx: RequestContext, row: { status: string; updated_by: number | null; created_by: number | null }) {
    if (row.status !== 'submitted') throw new BadRequestException('Nothing is waiting for verification');
    if (row.updated_by === ctx.user!.id) throw new ForbiddenException('The maker of a change cannot verify or reject it');
  }

  async verify(ctx: RequestContext, key: string, id: number, version?: number) {
    const spec = this.spec(key);
    return this.knex.transaction(async (trx) => {
      const row = await trx(spec.table).where({ id }).forUpdate().first();
      if (!row) throw new NotFoundException('Record not found');
      this.checkVersion(row, version);
      this.assertChecker(ctx, row);
      let patch: Record<string, unknown> = {};
      if (row.pending_action === 'update' && row.pending) {
        const changes = Object.fromEntries(spec.fields.filter((f) => row.pending[f.name] !== undefined).map((f) => [f.name, row.pending[f.name]]));
        await this.checkUnique(spec, trx, { ...row, ...changes }, id);
        patch = this.toColumns(spec, changes);
      }
      if (row.pending_action === 'deactivate') patch.is_active = false;
      if (row.pending_action === 'activate') patch.is_active = true;
      const [after] = await trx(spec.table)
        .where({ id })
        .update({
          ...patch, status: 'verified', pending_action: null, pending: null, reject_reason: null,
          verified_by: ctx.user!.id, verified_at: trx.fn.now(), version: row.version + 1,
        })
        .returning('*');
      await this.audit.log(ctx, 'verify', spec.table, id, row, after, trx);
      return after;
    });
  }

  async reject(ctx: RequestContext, key: string, id: number, reason: string, version?: number) {
    const spec = this.spec(key);
    if (!reason?.trim()) throw new BadRequestException('Give a reason for rejecting');
    return this.knex.transaction(async (trx) => {
      const row = await trx(spec.table).where({ id }).forUpdate().first();
      if (!row) throw new NotFoundException('Record not found');
      this.checkVersion(row, version);
      this.assertChecker(ctx, row);
      const isLive = row.verified_at != null;
      const [after] = await trx(spec.table)
        .where({ id })
        .update({
          status: isLive ? 'verified' : 'rejected',
          pending_action: null, pending: null, reject_reason: reason.trim(), version: row.version + 1, updated_at: trx.fn.now(),
        })
        .returning('*');
      await this.audit.log(ctx, 'reject', spec.table, id, row, after, trx);
      return after;
    });
  }
}
