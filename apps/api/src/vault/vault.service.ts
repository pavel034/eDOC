import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import type { AuthUser, RequestContext } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import type { MovementDto, VaultFileDto } from './vault.dto';

type Row = Record<string, unknown>;

/** Which movement a file can take in each state, and where it ends up once verified. */
const FLOW: Record<string, { from: string[]; to: string | null }> = {
  safe_in: { from: ['pending_in'], to: 'in_vault' },
  requisition: { from: ['in_vault'], to: null },
  temp_out: { from: ['in_vault'], to: 'temp_out' },
  return: { from: ['temp_out'], to: 'in_vault' },
  final_release: { from: ['in_vault'], to: 'released' },
};

const LABEL: Record<string, string> = { safe_in: 'Safe-in', requisition: 'Requisition', temp_out: 'Temporary out', return: 'Return', final_release: 'Final release' };

@Injectable()
export class VaultService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private scope(q: Knex.QueryBuilder, user: AuthUser) {
    if (user.branchIds === 'all') return q;
    const ids = user.branchIds.length ? user.branchIds : [-1];
    return q.where((w) =>
      w.whereIn('c.branch_id', ids).orWhereExists(this.knex('customer_branch as cb').whereRaw('cb.customer_id = c.id').whereIn('cb.branch_id', ids)),
    );
  }

  private joined(trx: Knex | Knex.Transaction = this.knex) {
    return trx('vault_file as v')
      .join('documentation as d', 'd.id', 'v.documentation_id')
      .join('sanction as s', 's.id', 'd.sanction_id')
      .join('customer as c', 'c.id', 's.customer_id')
      .leftJoin('branch as b', 'b.id', 'c.branch_id')
      .leftJoin('vault_location as l', 'l.id', 'v.location_id');
  }

  private async findVisible(ctx: RequestContext, id: number, trx: Knex | Knex.Transaction = this.knex) {
    const q = this.joined(trx).where('v.id', id);
    this.scope(q, ctx.user!);
    const row = await q.first('v.*', 's.lifecycle as sanction_lifecycle');
    if (!row) throw new NotFoundException('Vault file not found');
    return row;
  }

  async list(ctx: RequestContext, f: { q?: string; status?: string; documentationId?: number; page?: number; pageSize?: number }) {
    const size = Math.min(Math.max(f.pageSize ?? 50, 1), 200);
    const page = Math.max(f.page ?? 1, 1);
    const q = this.joined();
    this.scope(q, ctx.user!);
    if (f.documentationId) q.where('v.documentation_id', f.documentationId);
    if (f.q) {
      const like = `%${f.q}%`;
      q.where((w) => w.whereILike('v.file_no', like).orWhereILike('c.name', like).orWhereILike('c.customer_no', like).orWhereILike('s.sanction_no', like).orWhereILike('v.description', like));
    }
    if (f.status === 'waiting') q.whereExists(this.knex('vault_movement as m').whereRaw('m.vault_file_id = v.id').where('m.status', 'submitted'));
    else if (f.status === 'requested') q.whereExists(this.knex('vault_movement as m').whereRaw('m.vault_file_id = v.id').where('m.status', 'requested'));
    else if (f.status === 'overdue') q.where('v.status', 'temp_out').where('v.due_back_date', '<', this.knex.raw('current_date'));
    else if (f.status) q.where('v.status', f.status);
    const [{ count }] = await q.clone().count<{ count: string }[]>('v.id as count');
    const rows = await q
      .select(
        'v.id', 'v.file_no', 'v.status', 'v.shelf', 'v.description', 'v.holder', this.knex.raw('v.due_back_date::text as due_back_date'), 'v.documentation_id',
        'l.name as location_name', 's.id as sanction_id', 's.sanction_no', 'c.id as customer_id', 'c.customer_no', 'c.name as customer_name', 'b.name as branch_name',
        this.knex.raw(`(SELECT m.type || ':' || m.status FROM vault_movement m WHERE m.vault_file_id = v.id AND m.status IN ('submitted','requested') ORDER BY m.id DESC LIMIT 1) AS open_movement`),
      )
      .orderBy('v.updated_at', 'desc')
      .limit(size)
      .offset((page - 1) * size);
    return { total: Number(count), page, pageSize: size, rows };
  }

  async get(ctx: RequestContext, id: number) {
    await this.findVisible(ctx, id);
    const file = await this.joined().where('v.id', id).first(
      'v.*', this.knex.raw('v.due_back_date::text as due_back_date'), 'l.name as location_name', 'l.code as location_code',
      's.id as sanction_id', 's.sanction_no', 's.sanction_ref', 's.lifecycle as sanction_lifecycle', 'c.id as customer_id', 'c.customer_no', 'c.name as customer_name', 'b.name as branch_name',
    );
    const movements = await this.knex('vault_movement as m')
      .leftJoin('app_user as cb', 'cb.id', 'm.created_by')
      .leftJoin('app_user as vb', 'vb.id', 'm.verified_by')
      .where('m.vault_file_id', id)
      .orderBy('m.id', 'desc')
      .select('m.*', this.knex.raw('m.movement_date::text as movement_date'), this.knex.raw('m.expected_return_date::text as expected_return_date'),
        'cb.full_name as created_by_name', 'vb.full_name as verified_by_name');
    // names of the checklist lines kept in the packet
    const items = await this.knex('doc_item as i')
      .leftJoin('doc_item as p', 'p.id', 'i.parent_item_id')
      .join('document_title as t', 't.id', this.knex.raw('coalesce(i.document_title_id, p.document_title_id)'))
      .where('i.documentation_id', file.documentation_id)
      .whereIn('i.key', file.item_keys as string[])
      .select('i.key', this.knex.raw("t.name || coalesce(' · ' || i.label, '') as name"), 'i.status');
    return { ...file, items, movements };
  }

  private async location(trx: Knex.Transaction, id: number) {
    const l = await trx('vault_location').where({ id }).whereNotNull('verified_at').where('is_active', true).first();
    if (!l) throw new BadRequestException('Unknown vault location');
    return l;
  }

  /** Opens a vault file for a verified checklist and records its safe-in, for a checker to verify. */
  async create(ctx: RequestContext, dto: VaultFileDto) {
    const id = await this.knex.transaction(async (trx) => {
      const dq = trx('documentation as d').join('sanction as s', 's.id', 'd.sanction_id').join('customer as c', 'c.id', 's.customer_id').where('d.id', dto.documentation_id);
      this.scope(dq, ctx.user!);
      const doc = await dq.first('d.*');
      if (!doc) throw new NotFoundException('Checklist not found');
      if (!doc.verified_at) throw new BadRequestException('Verify the checklist before putting its documents in the vault');
      await this.location(trx, dto.location_id);
      if (!dto.description.trim()) throw new BadRequestException('Describe what is in the file');
      const keys = new Set((await trx('doc_item').where({ documentation_id: doc.id }).pluck('key')) as string[]);
      for (const k of dto.item_keys) if (!keys.has(k)) throw new BadRequestException('A selected document is not on this checklist');
      const prefix = await this.settings.get('vault.file_prefix', 'VLT');
      const { rows } = await trx.raw("SELECT nextval('vault_file_no_seq') AS n");
      const file_no = `${prefix}${String(rows[0].n).padStart(7, '0')}`;
      const [file] = await trx('vault_file')
        .insert({
          file_no, documentation_id: doc.id, location_id: dto.location_id, shelf: dto.shelf?.trim() || null, description: dto.description.trim(),
          item_keys: JSON.stringify([...new Set(dto.item_keys)]), status: 'pending_in', created_by: ctx.user!.id,
        })
        .returning('*');
      await trx('vault_movement').insert({ vault_file_id: file.id, type: 'safe_in', status: 'submitted', movement_date: dto.movement_date, remarks: dto.remarks?.trim() || null, created_by: ctx.user!.id });
      await this.audit.log(ctx, 'create', 'vault_file', file.id, null, { file_no, documentation_id: doc.id, location_id: dto.location_id, item_keys: dto.item_keys }, trx);
      return file.id as number;
    });
    return this.get(ctx, id);
  }

  async addMovement(ctx: RequestContext, id: number, dto: MovementDto) {
    const perms = ctx.user!.permissions;
    if (dto.type === 'requisition' ? !perms.has('vault.request') && !perms.has('vault.maker') : !perms.has('vault.maker')) {
      throw new ForbiddenException('You do not have the right to do this');
    }
    await this.knex.transaction(async (trx) => {
      const file = await this.findVisible(ctx, id, trx);
      await trx('vault_file').where({ id }).forUpdate().first();
      const flow = FLOW[dto.type];
      if (!flow.from.includes(file.status)) throw new BadRequestException(`${LABEL[dto.type]} is not possible while the file is ${String(file.status).replace('_', ' ')}`);
      const open = await trx('vault_movement').where({ vault_file_id: id, status: 'submitted' }).first();
      if (open) throw new ConflictException(`${LABEL[open.type]} is already waiting for a checker`);
      const patch: Row = {};
      let status = 'submitted';
      switch (dto.type) {
        case 'safe_in':
          if (dto.location_id) { await this.location(trx, dto.location_id); patch.location_id = dto.location_id; }
          if (dto.shelf !== undefined) patch.shelf = dto.shelf?.trim() || null;
          break;
        case 'requisition':
          if (!dto.purpose?.trim()) throw new BadRequestException('Say why the file is needed');
          if (await trx('vault_movement').where({ vault_file_id: id, type: 'requisition', status: 'requested' }).first()) throw new ConflictException('A requisition for this file is already open');
          status = 'requested';
          break;
        case 'temp_out':
          if (!dto.handed_to?.trim() || !dto.purpose?.trim()) throw new BadRequestException('Say who takes the file and why');
          if (!dto.expected_return_date) throw new BadRequestException('Give the date it must come back');
          if (dto.expected_return_date < dto.movement_date) throw new BadRequestException('It cannot come back before it goes out');
          if (dto.requisition_id) {
            const req = await trx('vault_movement').where({ id: dto.requisition_id, vault_file_id: id, type: 'requisition', status: 'requested' }).first();
            if (!req) throw new BadRequestException('That requisition is not open for this file');
          }
          break;
        case 'final_release':
          if (!dto.handed_to?.trim() || !dto.purpose?.trim()) throw new BadRequestException('Say who receives the documents and why they are released');
          break;
        default:
          break;
      }
      if (Object.keys(patch).length) await trx('vault_file').where({ id }).update({ ...patch, updated_at: trx.fn.now() });
      const [m] = await trx('vault_movement').insert({
        vault_file_id: id, type: dto.type, status, movement_date: dto.movement_date, purpose: dto.purpose?.trim() || null, handed_to: dto.handed_to?.trim() || null,
        expected_return_date: dto.expected_return_date ?? null, requisition_id: dto.requisition_id ?? null, remarks: dto.remarks?.trim() || null, created_by: ctx.user!.id,
      }).returning('*');
      await trx('vault_file').where({ id }).update({ updated_at: trx.fn.now() });
      await this.audit.log(ctx, dto.type, 'vault_file', id, null, { movement_id: m.id, ...dto }, trx);
    });
    return this.get(ctx, id);
  }

  private async movement(ctx: RequestContext, trx: Knex.Transaction, movementId: number) {
    const m = await trx('vault_movement').where({ id: movementId }).forUpdate().first();
    if (!m) throw new NotFoundException('Movement not found');
    const file = await this.findVisible(ctx, m.vault_file_id, trx);
    return { m, file };
  }

  async verify(ctx: RequestContext, movementId: number) {
    const fileId = await this.knex.transaction(async (trx) => {
      const { m, file } = await this.movement(ctx, trx, movementId);
      if (m.status !== 'submitted') throw new BadRequestException('This movement is not waiting for a checker');
      if (m.created_by === ctx.user!.id) throw new ForbiddenException('The maker of a movement cannot verify it');
      const flow = FLOW[m.type];
      if (!flow.from.includes(file.status)) throw new ConflictException('The file has moved since. Reject this movement.');
      const patch: Row = { status: flow.to, updated_at: trx.fn.now() };
      if (m.type === 'temp_out') Object.assign(patch, { holder: m.handed_to, due_back_date: m.expected_return_date });
      if (m.type === 'return') Object.assign(patch, { holder: null, due_back_date: null });
      if (m.type === 'final_release') Object.assign(patch, { holder: m.handed_to, due_back_date: null });
      await trx('vault_file').where({ id: file.id }).update(patch);
      await trx('vault_movement').where({ id: m.id }).update({ status: 'verified', verified_by: ctx.user!.id, verified_at: trx.fn.now() });
      if (m.requisition_id) await trx('vault_movement').where({ id: m.requisition_id }).update({ status: 'fulfilled', verified_by: ctx.user!.id, verified_at: trx.fn.now() });
      await this.audit.log(ctx, `verify_${m.type}`, 'vault_file', file.id, { status: file.status }, { status: flow.to, movement_id: m.id }, trx);
      return file.id as number;
    });
    return this.get(ctx, fileId);
  }

  async reject(ctx: RequestContext, movementId: number, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('Give a reason');
    const fileId = await this.knex.transaction(async (trx) => {
      const { m, file } = await this.movement(ctx, trx, movementId);
      if (m.status !== 'submitted') throw new BadRequestException('This movement is not waiting for a checker');
      if (m.created_by === ctx.user!.id) throw new ForbiddenException('The maker of a movement cannot reject it; cancel it instead');
      await trx('vault_movement').where({ id: m.id }).update({ status: 'rejected', reject_reason: reason.trim(), verified_by: ctx.user!.id, verified_at: trx.fn.now() });
      await this.audit.log(ctx, `reject_${m.type}`, 'vault_file', file.id, null, { movement_id: m.id, reason: reason.trim() }, trx);
      return file.id as number;
    });
    return this.get(ctx, fileId);
  }

  /** The vault maker turns down a branch's requisition. */
  async decline(ctx: RequestContext, movementId: number, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('Give a reason');
    const fileId = await this.knex.transaction(async (trx) => {
      const { m, file } = await this.movement(ctx, trx, movementId);
      if (m.type !== 'requisition' || m.status !== 'requested') throw new BadRequestException('This is not an open requisition');
      await trx('vault_movement').where({ id: m.id }).update({ status: 'declined', reject_reason: reason.trim(), verified_by: ctx.user!.id, verified_at: trx.fn.now() });
      await this.audit.log(ctx, 'decline_requisition', 'vault_file', file.id, null, { movement_id: m.id, reason: reason.trim() }, trx);
      return file.id as number;
    });
    return this.get(ctx, fileId);
  }

  async cancel(ctx: RequestContext, movementId: number) {
    const fileId = await this.knex.transaction(async (trx) => {
      const { m, file } = await this.movement(ctx, trx, movementId);
      if (!['submitted', 'requested'].includes(m.status)) throw new BadRequestException('This movement is already closed');
      if (m.created_by !== ctx.user!.id) throw new ForbiddenException('Only the user who entered it can cancel it');
      await trx('vault_movement').where({ id: m.id }).update({ status: 'cancelled' });
      await this.audit.log(ctx, `cancel_${m.type}`, 'vault_file', file.id, null, { movement_id: m.id }, trx);
      return file.id as number;
    });
    return this.get(ctx, fileId);
  }

  /** A file whose safe-in was never verified can be removed. */
  async remove(ctx: RequestContext, id: number) {
    await this.knex.transaction(async (trx) => {
      const file = await this.findVisible(ctx, id, trx);
      if (file.status !== 'pending_in') throw new BadRequestException('Only a file that never went into the vault can be deleted');
      if (await trx('vault_movement').where({ vault_file_id: id, status: 'submitted' }).first()) throw new BadRequestException('Cancel its safe-in first');
      await trx('vault_file').where({ id }).delete();
      await this.audit.log(ctx, 'delete', 'vault_file', id, { file_no: file.file_no }, null, trx);
    });
    return { deleted: true };
  }
}
