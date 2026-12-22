import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import type { RequestContext } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import { DocumentationService } from './documentation.service';
import type { SscDto } from './documentation.dto';

type Outstanding = Array<{ key: string; title: string; status: string; deferred_until: string | null }>;

const STATUS_WORD: Record<string, string> = { pending: 'pending', deferred: 'deferred', inadequate: 'inadequate', obtained: 'obtained', waived: 'waived' };

function bdDate(d: string | null | undefined) {
  if (!d) return '';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

function money(n: number, cur: string) {
  return `${cur} ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/**
 * Security Satisfaction Certificate. A clean SSC needs every mandatory line obtained (or waived)
 * on the verified checklist; a conditional SSC lists the titles still outstanding.
 * The maker generates it, a different user verifies it, and only then is it issued.
 */
@Injectable()
export class SscService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly docs: DocumentationService,
  ) {}

  private async render(trx: Knex | Knex.Transaction, documentationId: number, kind: string, templateId: number | undefined, outstanding: Outstanding) {
    const t = templateId
      ? await trx('ssc_template').where({ id: templateId, kind }).whereNotNull('verified_at').where('is_active', true).first()
      : await trx('ssc_template').where({ kind }).whereNotNull('verified_at').where('is_active', true).orderBy('id').first();
    if (!t) throw new BadRequestException(`No verified ${kind} SSC template is set up`);
    const info = await trx('documentation as d')
      .join('sanction as s', 's.id', 'd.sanction_id')
      .join('customer as c', 'c.id', 's.customer_id')
      .where('d.id', documentationId)
      .first('s.id as sanction_id', 's.sanction_no', 's.sanction_ref', 's.sanction_date', 's.currency', 'c.name as customer_name', 'c.customer_no', 'c.banking_mode');
    const terms = await this.settings.get<Record<string, Record<string, string>>>('bank.terminology', {});
    const word = (terms[info.banking_mode]?.facility ?? 'Facility').toLowerCase();
    const count = await trx('facility').where({ sanction_id: info.sanction_id }).count<{ count: string }[]>('id as count');
    const values: Record<string, string> = {
      customer_name: info.customer_name,
      customer_no: info.customer_no,
      sanction_no: info.sanction_no,
      sanction_ref: info.sanction_ref,
      sanction_date: bdDate(info.sanction_date),
      bank_name: await this.settings.get('bank.name', ''),
      facility_word: Number(count[0].count) > 1 ? (word.endsWith('y') ? `${word.slice(0, -1)}ies` : `${word}s`) : word,
      pending_documents: outstanding
        .map((o, i) => `${i + 1}. ${o.title} (${STATUS_WORD[o.status] ?? o.status}${o.deferred_until ? `, to be obtained by ${bdDate(o.deferred_until)}` : ''})`)
        .join('\n'),
    };
    const body = String(t.body).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => values[k] ?? '');
    return { template: t, body, sanctionId: info.sanction_id as number };
  }

  async generate(ctx: RequestContext, dto: SscDto) {
    const id = await this.knex.transaction(async (trx) => {
      const doc = await this.docs.get(ctx, dto.documentation_id);
      const check = doc.ssc_check;
      if (!check.ready) throw new BadRequestException(check.reason ?? 'The checklist is not ready');
      if (dto.kind === 'clean' && !check.clean_allowed) throw new BadRequestException('A clean SSC needs every mandatory document obtained. Generate a conditional SSC instead.');
      if (dto.kind === 'conditional' && !check.conditional_allowed) throw new BadRequestException('Every document is obtained, so issue a clean SSC');
      if (dto.ssc_date < String(doc.sanction_date).slice(0, 10)) throw new BadRequestException('The SSC cannot be dated before the sanction');
      const open = await trx('ssc').where({ documentation_id: doc.id, status: 'submitted' }).first();
      if (open) throw new ConflictException(`SSC ${open.ssc_no} is already waiting for a checker`);
      const outstanding = dto.kind === 'conditional' ? check.outstanding : [];
      const { template, body, sanctionId } = await this.render(trx, doc.id, dto.kind, dto.ssc_template_id, outstanding);
      const prefix = await this.settings.get('ssc.number_prefix', 'SSC');
      const { rows } = await trx.raw("SELECT nextval('ssc_no_seq') AS n");
      const ssc_no = `${prefix}${String(rows[0].n).padStart(7, '0')}`;
      const [row] = await trx('ssc')
        .insert({
          ssc_no, sanction_id: sanctionId, documentation_id: doc.id, kind: dto.kind, ssc_template_id: template.id, ssc_date: dto.ssc_date, body,
          outstanding: JSON.stringify(outstanding), status: 'submitted', created_by: ctx.user!.id,
        })
        .returning('*');
      await this.audit.log(ctx, 'generate', 'ssc', row.id, null, { ssc_no, kind: dto.kind, documentation_id: doc.id, outstanding }, trx);
      return row.id as number;
    });
    return this.get(ctx, id);
  }

  async get(ctx: RequestContext, id: number) {
    const row = await this.knex('ssc as x')
      .leftJoin('app_user as cb', 'cb.id', 'x.created_by')
      .leftJoin('app_user as vb', 'vb.id', 'x.verified_by')
      .where('x.id', id)
      .first('x.*', 'cb.full_name as created_by_name', 'vb.full_name as verified_by_name');
    if (!row) throw new NotFoundException('SSC not found');
    await this.docs.get(ctx, row.documentation_id); // visibility
    return row;
  }

  private async loadForDecision(ctx: RequestContext, trx: Knex.Transaction, id: number) {
    const row = await trx('ssc').where({ id }).forUpdate().first();
    if (!row) throw new NotFoundException('SSC not found');
    await this.docs.get(ctx, row.documentation_id);
    if (row.status !== 'submitted') throw new BadRequestException('This SSC is not waiting for verification');
    return row;
  }

  async verify(ctx: RequestContext, id: number, version?: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.loadForDecision(ctx, trx, id);
      if (version !== undefined && version !== row.version) throw new ConflictException('This SSC changed. Reload it and try again.');
      if (row.created_by === ctx.user!.id) throw new ForbiddenException('The maker of an SSC cannot verify it');
      const doc = await this.docs.get(ctx, row.documentation_id);
      const check = doc.ssc_check;
      const now = JSON.stringify(row.kind === 'conditional' ? check.outstanding : []);
      if (!check.ready || JSON.stringify(row.outstanding) !== now || (row.kind === 'clean' && !check.clean_allowed)) {
        throw new ConflictException('The checklist changed after this SSC was generated. Reject it and ask the maker to generate it again.');
      }
      await trx('ssc').where({ sanction_id: row.sanction_id, status: 'verified' }).update({ status: 'superseded' });
      await trx('ssc').where({ id }).update({ status: 'verified', verified_by: ctx.user!.id, verified_at: trx.fn.now(), version: row.version + 1 });
      await this.audit.log(ctx, 'verify', 'ssc', id, { status: 'submitted' }, { status: 'verified', ssc_no: row.ssc_no }, trx);
    });
    return this.get(ctx, id);
  }

  async reject(ctx: RequestContext, id: number, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('Give a reason for rejecting');
    await this.knex.transaction(async (trx) => {
      const row = await this.loadForDecision(ctx, trx, id);
      if (row.created_by === ctx.user!.id) throw new ForbiddenException('The maker of an SSC cannot reject it; cancel it instead');
      await trx('ssc').where({ id }).update({ status: 'rejected', reject_reason: reason.trim(), version: row.version + 1 });
      await this.audit.log(ctx, 'reject', 'ssc', id, { status: 'submitted' }, { status: 'rejected', reason: reason.trim() }, trx);
    });
    return this.get(ctx, id);
  }

  async cancel(ctx: RequestContext, id: number) {
    await this.knex.transaction(async (trx) => {
      const row = await this.loadForDecision(ctx, trx, id);
      if (row.created_by !== ctx.user!.id) throw new ForbiddenException('Only the maker can cancel an SSC before it is verified');
      await trx('ssc').where({ id }).update({ status: 'cancelled', version: row.version + 1 });
      await this.audit.log(ctx, 'cancel', 'ssc', id, { status: 'submitted' }, { status: 'cancelled' }, trx);
    });
    return this.get(ctx, id);
  }

  /** The certificate as a PDF. Anything not verified carries a "not issued" mark. */
  async pdf(ctx: RequestContext, id: number): Promise<{ buffer: Buffer; name: string }> {
    const ssc = await this.get(ctx, id);
    const info = await this.knex('sanction as s')
      .join('customer as c', 'c.id', 's.customer_id')
      .leftJoin('branch as b', 'b.id', 'c.branch_id')
      .where('s.id', ssc.sanction_id)
      .first('s.sanction_no', 's.sanction_ref', 's.sanction_date', 's.currency', 'c.name as customer_name', 'c.customer_no', 'c.cbs_id', 'b.name as branch_name');
    const facilities = await this.knex('facility as f')
      .join('facility_type as t', 't.id', 'f.facility_type_id')
      .where('f.sanction_id', ssc.sanction_id)
      .orderBy(['f.sort_order', 'f.id'])
      .select('t.name', 'f.limit_amount', 'f.cbs_account_no', 'f.parent_facility_id');
    const bankName = await this.settings.get('bank.name', '');
    const bankAddress = await this.settings.get('bank.address', '');
    await this.audit.log(ctx, 'print', 'ssc', id, null, { ssc_no: ssc.ssc_no, status: ssc.status });

    const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 56, left: 64, right: 64 }, info: { Title: `SSC ${ssc.ssc_no}`, Author: String(bankName) } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
    const width = doc.page.width - 128;

    doc.font('Helvetica-Bold').fontSize(16).text(String(bankName), { align: 'center' });
    doc.font('Helvetica').fontSize(9).fillColor('#555').text(String(bankAddress), { align: 'center' }).fillColor('#000');
    doc.moveDown(1.2);
    doc.font('Helvetica-Bold').fontSize(13).text('SECURITY SATISFACTION CERTIFICATE', { align: 'center' });
    doc.font('Helvetica').fontSize(10).text(ssc.kind === 'clean' ? '(Clean)' : '(Conditional)', { align: 'center' });
    doc.moveDown(1);
    const y0 = doc.y;
    doc.fontSize(10).text(`Ref: ${ssc.ssc_no}`, 64, y0);
    doc.text(`Date: ${bdDate(ssc.ssc_date)}`, 64, y0, { width, align: 'right' });
    doc.moveDown(1);
    const row = (k: string, v: string) => {
      const y = doc.y;
      doc.font('Helvetica-Bold').text(k, 64, y, { width: 130 });
      doc.font('Helvetica').text(v, 200, y, { width: width - 136 });
      doc.moveDown(0.3);
    };
    row('Customer', `${info.customer_name} (${info.customer_no}${info.cbs_id ? `, CBS ${info.cbs_id}` : ''})`);
    row('Branch', info.branch_name ?? '');
    row('Sanction', `${info.sanction_ref}, dated ${bdDate(info.sanction_date)} (${info.sanction_no})`);
    doc.moveDown(0.6);

    // facilities table
    const cols = [width * 0.5, width * 0.25, width * 0.25];
    const th = doc.y;
    doc.font('Helvetica-Bold').fontSize(9);
    ['Facility', 'Limit', 'Account'].forEach((h, i) => doc.text(h, 64 + cols.slice(0, i).reduce((a, b) => a + b, 0), th, { width: cols[i] - 6, align: i === 1 ? 'right' : 'left' }));
    doc.moveTo(64, doc.y + 2).lineTo(64 + width, doc.y + 2).strokeColor('#999').stroke();
    doc.moveDown(0.4).font('Helvetica');
    for (const f of facilities) {
      const y = doc.y;
      const vals = [`${f.parent_facility_id ? '    (inner) ' : ''}${f.name}`, money(f.limit_amount, info.currency), f.cbs_account_no ?? ''];
      vals.forEach((v, i) => doc.text(v, 64 + cols.slice(0, i).reduce((a, b) => a + b, 0), y, { width: cols[i] - 6, align: i === 1 ? 'right' : 'left' }));
      doc.moveDown(0.2);
    }
    doc.moveDown(1.5).fontSize(10.5).text(ssc.body, 64, doc.y, { width, align: 'justify', lineGap: 3 });

    doc.moveDown(4);
    const sy = doc.y;
    doc.fontSize(9);
    doc.moveTo(64, sy).lineTo(64 + 170, sy).strokeColor('#000').stroke();
    doc.moveTo(64 + width - 170, sy).lineTo(64 + width, sy).stroke();
    doc.text(`Prepared by: ${ssc.created_by_name ?? ''}`, 64, sy + 4, { width: 170 });
    doc.text(`Verified by: ${ssc.verified_by_name ?? ''}`, 64 + width - 170, sy + 4, { width: 170 });
    doc.text(ssc.verified_at ? `Issued ${new Date(ssc.verified_at).toISOString().slice(0, 10)}` : '', 64 + width - 170, doc.y, { width: 170 });

    if (ssc.status !== 'verified') {
      doc.save().rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] })
        .font('Helvetica-Bold').fontSize(54).fillColor('#cc0000').fillOpacity(0.15)
        .text(ssc.status === 'submitted' ? 'NOT ISSUED' : ssc.status.toUpperCase(), 0, doc.page.height / 2 - 30, { width: doc.page.width, align: 'center' })
        .restore();
    }
    doc.end();
    await done;
    return { buffer: Buffer.concat(chunks), name: `${ssc.ssc_no}.pdf` };
  }
}
