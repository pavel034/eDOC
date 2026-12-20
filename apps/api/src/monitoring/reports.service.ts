import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import { AuditService } from '../common/audit.service';
import type { AuthUser, RequestContext } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import { EVENT_LABELS, ExpiryService } from './expiry.service';
import { addDays, bankToday, bdDate, daysBetween } from './dates';

export interface ReportFilter { branch_id?: number; from?: string; to?: string; status?: string; q?: string }
interface Column { key: string; title: string; type?: 'text' | 'date' | 'money' | 'number'; width?: number }
interface ReportDef {
  key: string;
  title: string;
  description: string;
  /** Which filters the screen shows. */
  filters: Array<'branch' | 'from' | 'to' | 'status' | 'q'>;
  statuses?: Array<{ value: string; label: string }>;
  permission?: string;
  dateNote?: string;
  columns: Column[];
}

const DOC_STATUS = ['pending', 'obtained', 'deferred', 'waived', 'inadequate'];
const MAX_ROWS = 20_000;

export const REPORTS: ReportDef[] = [
  {
    key: 'customer-documentation-status', title: 'Customer Documentation Status', filters: ['branch', 'q', 'status'],
    description: 'Each checklist with how many documents are obtained, pending, deferred, waived or inadequate, and its latest SSC.',
    statuses: [{ value: 'incomplete', label: 'Documents outstanding' }, { value: 'complete', label: 'Complete' }, { value: 'unverified', label: 'Checklist not verified' }],
    columns: [
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'sanction_no', title: 'Sanction', width: 12 },
      { key: 'sanction_ref', title: 'Sanction ref.', width: 18 }, { key: 'sanction_date', title: 'Sanctioned', type: 'date' }, { key: 'checklist', title: 'Checklist', width: 12 },
      { key: 'total', title: 'Lines', type: 'number' }, { key: 'obtained', title: 'Obtained', type: 'number' }, { key: 'pending', title: 'Pending', type: 'number' },
      { key: 'deferred', title: 'Deferred', type: 'number' }, { key: 'waived', title: 'Waived', type: 'number' }, { key: 'inadequate', title: 'Inadequate', type: 'number' },
      { key: 'ssc', title: 'Latest SSC', width: 18 },
    ],
  },
  {
    key: 'pending-documents', title: 'Pending Document', filters: ['branch', 'q'],
    description: 'Required documents not yet obtained on verified checklists.',
    columns: [
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'sanction_no', title: 'Sanction', width: 12 },
      { key: 'sanction_date', title: 'Sanctioned', type: 'date' }, { key: 'document', title: 'Document', width: 32 }, { key: 'days', title: 'Days since sanction', type: 'number' },
      { key: 'remarks', title: 'Remarks', width: 24 },
    ],
  },
  {
    key: 'deferrals', title: 'Deferral', filters: ['branch', 'from', 'to', 'q'], dateNote: 'Deferred-until date between',
    description: 'Deferred documents with their due dates, overdue first.',
    columns: [
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'sanction_no', title: 'Sanction', width: 12 },
      { key: 'document', title: 'Document', width: 32 }, { key: 'deferred_until', title: 'Deferred until', type: 'date' }, { key: 'days_left', title: 'Days left', type: 'number' },
      { key: 'remarks', title: 'Reason and approval', width: 30 },
    ],
  },
  {
    key: 'inadequacies', title: 'Document Inadequacy', filters: ['branch', 'q'],
    description: 'Documents marked inadequate and what is wrong with them.',
    columns: [
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'sanction_no', title: 'Sanction', width: 12 },
      { key: 'document', title: 'Document', width: 32 }, { key: 'obtained_date', title: 'Obtained', type: 'date' }, { key: 'remarks', title: 'Inadequacy', width: 36 },
    ],
  },
  {
    key: 'total-expiry', title: 'Total Expiry', filters: ['branch', 'from', 'to', 'status'], dateNote: 'Due between',
    description: 'Every expiry and due date (documents, insurance, trade licenses, CIB, ratings, covenants, sanctions, revaluation, vault returns) in the period.',
    statuses: Object.entries(EVENT_LABELS).map(([value, label]) => ({ value, label })),
    columns: [
      { key: 'due_date', title: 'Due', type: 'date' }, { key: 'days_left', title: 'Days left', type: 'number' }, { key: 'event', title: 'Type', width: 20 },
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'sanction_no', title: 'Sanction', width: 12 },
      { key: 'what', title: 'What', width: 34 },
    ],
  },
  {
    key: 'insurance', title: 'Insurance', filters: ['branch', 'from', 'to', 'q'], dateNote: 'Expiry between',
    description: 'Insurance policies on checklists, with status and expiry.',
    columns: [
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'sanction_no', title: 'Sanction', width: 12 },
      { key: 'policy', title: 'Policy', width: 30 }, { key: 'status', title: 'Status', width: 11 }, { key: 'obtained_date', title: 'Obtained', type: 'date' },
      { key: 'expiry_date', title: 'Expires', type: 'date' }, { key: 'days_left', title: 'Days left', type: 'number' },
    ],
  },
  {
    key: 'ssc', title: 'SSC', filters: ['branch', 'from', 'to', 'status', 'q'], dateNote: 'SSC date between',
    description: 'Security Satisfaction Certificates issued or waiting, clean and conditional.',
    statuses: [{ value: 'verified', label: 'Issued' }, { value: 'submitted', label: 'Waiting for checker' }, { value: 'superseded', label: 'Replaced' }, { value: 'rejected', label: 'Rejected' }],
    columns: [
      { key: 'ssc_no', title: 'SSC no.', width: 13 }, { key: 'ssc_date', title: 'Date', type: 'date' }, { key: 'kind', title: 'Kind', width: 12 }, { key: 'status', title: 'Status', width: 12 },
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'sanction_no', title: 'Sanction', width: 12 },
      { key: 'outstanding', title: 'Outstanding documents', width: 30 }, { key: 'made_by', title: 'Made by', width: 14 }, { key: 'verified_by', title: 'Verified by', width: 14 },
    ],
  },
  {
    key: 'security-value', title: 'Security Value', filters: ['branch', 'status', 'q'],
    description: 'Securities of open sanctions with market and forced sale values and the facilities they back.',
    statuses: [{ value: 'active', label: 'Active sanctions only' }],
    columns: [
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'sanction_no', title: 'Sanction', width: 12 },
      { key: 'security_type', title: 'Type', width: 18 }, { key: 'charge_type', title: 'Charge', width: 14 }, { key: 'description', title: 'Description', width: 34 },
      { key: 'owner_name', title: 'Owner', width: 16 }, { key: 'market_value', title: 'Market value', type: 'money' }, { key: 'forced_sale_value', title: 'Forced sale value', type: 'money' },
      { key: 'valuation_date', title: 'Valued on', type: 'date' }, { key: 'facilities', title: 'Backs', width: 22 },
    ],
  },
  {
    key: 'safe-in-out', title: 'Safe-in and Safe-out', filters: ['branch', 'from', 'to', 'status', 'q'], dateNote: 'Movement date between',
    description: 'The vault movement register: safe-in, temporary out, return and final release, with maker and checker.',
    statuses: [{ value: 'safe_in', label: 'Safe-in' }, { value: 'temp_out', label: 'Temporary out' }, { value: 'return', label: 'Return' }, { value: 'final_release', label: 'Final release' }, { value: 'requisition', label: 'Requisition' }],
    columns: [
      { key: 'movement_date', title: 'Date', type: 'date' }, { key: 'file_no', title: 'File', width: 12 }, { key: 'type', title: 'Movement', width: 14 }, { key: 'status', title: 'Status', width: 11 },
      { key: 'customer', title: 'Customer', width: 26 }, { key: 'branch', title: 'Branch', width: 14 }, { key: 'location', title: 'Location', width: 16 },
      { key: 'handed_to', title: 'Handed to', width: 18 }, { key: 'purpose', title: 'Purpose', width: 24 }, { key: 'expected_return_date', title: 'Due back', type: 'date' },
      { key: 'made_by', title: 'Maker', width: 14 }, { key: 'verified_by', title: 'Checker', width: 14 },
    ],
  },
  {
    key: 'user-log', title: 'User Log', filters: ['from', 'to', 'q'], permission: 'audit.view', dateNote: 'Between',
    description: 'Who did what and when: sign-ins, changes, verifications, downloads and prints.',
    columns: [
      { key: 'at', title: 'When', width: 18 }, { key: 'username', title: 'User', width: 14 }, { key: 'action', title: 'Action', width: 16 },
      { key: 'entity', title: 'Record', width: 16 }, { key: 'entity_id', title: 'ID', width: 8 }, { key: 'ip', title: 'IP address', width: 14 },
    ],
  },
];

const KIND: Record<string, string> = { safe_in: 'Safe-in', temp_out: 'Temporary out', return: 'Return', final_release: 'Final release', requisition: 'Requisition' };

@Injectable()
export class ReportsService {
  constructor(
    @Inject(KNEX) private readonly knex: Knex,
    private readonly expiry: ExpiryService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  list(user: AuthUser) {
    return REPORTS.filter((r) => !r.permission || user.permissions.has(r.permission));
  }

  private def(user: AuthUser, key: string) {
    const d = REPORTS.find((r) => r.key === key);
    if (!d) throw new NotFoundException('No such report');
    if (d.permission && !user.permissions.has(d.permission)) throw new ForbiddenException('You do not have access to this report');
    return d;
  }

  private scope(q: Knex.QueryBuilder, user: AuthUser, f: ReportFilter) {
    if (f.branch_id) q.where('c.branch_id', f.branch_id);
    if (f.q) {
      const like = `%${f.q}%`;
      q.where((w) => w.whereILike('c.name', like).orWhereILike('c.customer_no', like).orWhereILike('s.sanction_no', like).orWhereILike('s.sanction_ref', like));
    }
    if (user.branchIds === 'all') return q;
    const ids = user.branchIds.length ? user.branchIds : [-1];
    return q.where((w) =>
      w.whereIn('c.branch_id', ids).orWhereExists(this.knex('customer_branch as cb').whereRaw('cb.customer_id = c.id').whereIn('cb.branch_id', ids)),
    );
  }

  private docLines(user: AuthUser, f: ReportFilter) {
    const q = this.knex('doc_item as i')
      .leftJoin('doc_item as p', 'p.id', 'i.parent_item_id')
      .join('document_title as t', 't.id', this.knex.raw('coalesce(i.document_title_id, p.document_title_id)'))
      .join('documentation as d', 'd.id', 'i.documentation_id')
      .join('sanction as s', 's.id', 'd.sanction_id')
      .join('customer as c', 'c.id', 's.customer_id')
      .leftJoin('branch as b', 'b.id', 'c.branch_id')
      .whereNotNull('d.verified_at')
      .whereNot('s.lifecycle', 'closed')
      .whereNotExists(this.knex('doc_item as ch').whereRaw('ch.parent_item_id = i.id')); // lines with sub-items are reported by sub-item
    this.scope(q, user, f);
    return q.select(
      this.knex.raw("c.customer_no || ' · ' || c.name as customer"), 'b.name as branch', 's.sanction_no', this.knex.raw('s.sanction_date::text as sanction_date'),
      this.knex.raw("t.name || coalesce(' · ' || i.label, '') as document"), 'i.status', this.knex.raw('i.obtained_date::text as obtained_date'),
      this.knex.raw('i.expiry_date::text as expiry_date'), this.knex.raw('i.deferred_until::text as deferred_until'), 'i.remarks', 'i.mandatory',
    );
  }

  async run(ctx: RequestContext, key: string, f: ReportFilter) {
    const user = ctx.user!;
    const def = this.def(user, key);
    const today = bankToday();
    if (f.from && f.to && f.from > f.to) throw new BadRequestException('The start date is after the end date');
    let rows: Record<string, unknown>[] = [];
    switch (key) {
      case 'customer-documentation-status': {
        const q = this.knex('documentation as d').join('sanction as s', 's.id', 'd.sanction_id').join('customer as c', 'c.id', 's.customer_id').leftJoin('branch as b', 'b.id', 'c.branch_id');
        this.scope(q, user, f);
        const cnt = (st: string) => this.knex.raw(`(SELECT count(*)::int FROM doc_item i WHERE i.documentation_id = d.id AND i.parent_item_id IS NULL AND i.status = '${st}') AS ${st}`);
        q.select(
          this.knex.raw("c.customer_no || ' · ' || c.name as customer"), 'b.name as branch', 's.sanction_no', 's.sanction_ref', this.knex.raw('s.sanction_date::text as sanction_date'),
          this.knex.raw("CASE WHEN d.verified_at IS NULL THEN 'Not verified' WHEN d.pending IS NOT NULL THEN 'Change open' ELSE 'Verified' END AS checklist"),
          this.knex.raw('(SELECT count(*)::int FROM doc_item i WHERE i.documentation_id = d.id AND i.parent_item_id IS NULL) AS total'),
          ...DOC_STATUS.map(cnt),
          this.knex.raw(`(SELECT initcap(kind) || ' · ' || ssc_no || ' · ' || CASE status WHEN 'verified' THEN 'issued' ELSE 'waiting' END FROM ssc WHERE ssc.documentation_id = d.id AND ssc.status IN ('verified','submitted') ORDER BY id DESC LIMIT 1) AS ssc`),
        ).orderBy('c.name');
        if (f.status === 'unverified') q.whereNull('d.verified_at');
        rows = await q;
        if (f.status === 'incomplete') rows = rows.filter((r) => Number(r.pending) + Number(r.deferred) + Number(r.inadequate) > 0);
        if (f.status === 'complete') rows = rows.filter((r) => Number(r.pending) + Number(r.deferred) + Number(r.inadequate) === 0);
        break;
      }
      case 'pending-documents': {
        rows = (await this.docLines(user, f).where('i.status', 'pending').where('i.mandatory', true).orderBy('s.sanction_date'))
          .map((r) => ({ ...r, days: daysBetween(r.sanction_date, today) }));
        break;
      }
      case 'deferrals': {
        const q = this.docLines(user, f).where('i.status', 'deferred').orderBy('i.deferred_until');
        if (f.from) q.where('i.deferred_until', '>=', f.from);
        if (f.to) q.where('i.deferred_until', '<=', f.to);
        rows = (await q).map((r) => ({ ...r, days_left: daysBetween(today, r.deferred_until) }));
        break;
      }
      case 'inadequacies':
        rows = await this.docLines(user, f).where('i.status', 'inadequate').orderBy('c.name');
        break;
      case 'total-expiry': {
        const list = await this.expiry.find({
          events: f.status ? [f.status] : undefined, from: f.from ?? null, to: f.to ?? addDays(today, 90), user, branchId: f.branch_id,
        });
        rows = list.map((r) => ({
          due_date: r.due_date, days_left: daysBetween(today, r.due_date), event: EVENT_LABELS[r.event] ?? r.event,
          customer: `${r.customer_no} · ${r.customer_name}`, branch: r.branch_name, sanction_no: r.sanction_no, what: r.what,
        }));
        break;
      }
      case 'insurance': {
        const q = this.docLines(user, f).where('t.category', 'insurance').orderBy('i.expiry_date');
        if (f.from) q.where('i.expiry_date', '>=', f.from);
        if (f.to) q.where('i.expiry_date', '<=', f.to);
        rows = (await q).map((r) => ({ ...r, policy: r.document, days_left: r.expiry_date ? daysBetween(today, r.expiry_date) : null }));
        break;
      }
      case 'ssc': {
        const q = this.knex('ssc as x').join('sanction as s', 's.id', 'x.sanction_id').join('customer as c', 'c.id', 's.customer_id').leftJoin('branch as b', 'b.id', 'c.branch_id')
          .leftJoin('app_user as mb', 'mb.id', 'x.created_by').leftJoin('app_user as vb', 'vb.id', 'x.verified_by');
        this.scope(q, user, f);
        if (f.from) q.where('x.ssc_date', '>=', f.from);
        if (f.to) q.where('x.ssc_date', '<=', f.to);
        if (f.status) q.where('x.status', f.status);
        else q.whereNotIn('x.status', ['cancelled']);
        rows = (await q.orderBy('x.ssc_date', 'desc').select(
          'x.ssc_no', this.knex.raw('x.ssc_date::text as ssc_date'), 'x.kind', 'x.status', 'x.outstanding', this.knex.raw("c.customer_no || ' · ' || c.name as customer"),
          'b.name as branch', 's.sanction_no', 'mb.full_name as made_by', 'vb.full_name as verified_by',
        )).map((r) => ({
          ...r, kind: r.kind === 'clean' ? 'Clean' : 'Conditional',
          status: ({ verified: 'Issued', submitted: 'Waiting', superseded: 'Replaced', rejected: 'Rejected' } as Record<string, string>)[r.status] ?? r.status,
          outstanding: (r.outstanding as Array<{ title: string }>).map((o) => o.title).join(', '),
        }));
        break;
      }
      case 'security-value': {
        const q = this.knex('security as x').join('security_type as st', 'st.id', 'x.security_type_id').join('sanction as s', 's.id', 'x.sanction_id')
          .join('customer as c', 'c.id', 's.customer_id').leftJoin('branch as b', 'b.id', 'c.branch_id')
          .whereNotNull('s.verified_at').whereNot('s.lifecycle', 'closed');
        if (f.status === 'active') q.where('s.lifecycle', 'active');
        this.scope(q, user, f);
        rows = await q.orderBy('c.name').select(
          this.knex.raw("c.customer_no || ' · ' || c.name as customer"), 'b.name as branch', 's.sanction_no', 'st.name as security_type',
          this.knex.raw("replace(initcap(replace(x.charge_type, '_', ' ')), '_', ' ') as charge_type"), 'x.description', 'x.owner_name',
          this.knex.raw('x.market_value::float as market_value'), this.knex.raw('x.forced_sale_value::float as forced_sale_value'), this.knex.raw('x.valuation_date::text as valuation_date'),
          this.knex.raw(`(SELECT string_agg(ft.name, ', ' ORDER BY f.sort_order) FROM security_facility sf JOIN facility f ON f.id = sf.facility_id JOIN facility_type ft ON ft.id = f.facility_type_id WHERE sf.security_id = x.id) AS facilities`),
        );
        break;
      }
      case 'safe-in-out': {
        const q = this.knex('vault_movement as m').join('vault_file as v', 'v.id', 'm.vault_file_id').join('documentation as d', 'd.id', 'v.documentation_id')
          .join('sanction as s', 's.id', 'd.sanction_id').join('customer as c', 'c.id', 's.customer_id').leftJoin('branch as b', 'b.id', 'c.branch_id')
          .leftJoin('vault_location as l', 'l.id', 'v.location_id').leftJoin('app_user as mb', 'mb.id', 'm.created_by').leftJoin('app_user as vb', 'vb.id', 'm.verified_by')
          .whereNotIn('m.status', ['cancelled']);
        this.scope(q, user, f);
        if (f.from) q.where('m.movement_date', '>=', f.from);
        if (f.to) q.where('m.movement_date', '<=', f.to);
        if (f.status) q.where('m.type', f.status);
        rows = (await q.orderBy('m.movement_date', 'desc').orderBy('m.id', 'desc').select(
          this.knex.raw('m.movement_date::text as movement_date'), 'v.file_no', 'm.type', 'm.status', this.knex.raw("c.customer_no || ' · ' || c.name as customer"),
          'b.name as branch', this.knex.raw("l.name || coalesce(' / ' || v.shelf, '') as location"), 'm.handed_to', 'm.purpose',
          this.knex.raw('m.expected_return_date::text as expected_return_date'), 'mb.full_name as made_by', 'vb.full_name as verified_by',
        )).map((r) => ({ ...r, type: KIND[r.type] ?? r.type }));
        break;
      }
      case 'user-log': {
        const q = this.knex('audit_log as a');
        q.where('a.at', '>=', f.from ?? addDays(today, -7));
        if (f.to) q.where('a.at', '<', addDays(f.to, 1));
        if (f.q) q.where((w) => w.whereILike('a.username', `%${f.q}%`).orWhereILike('a.action', `%${f.q}%`).orWhereILike('a.entity', `%${f.q}%`));
        rows = (await q.orderBy('a.id', 'desc').limit(MAX_ROWS).select('a.at', 'a.username', 'a.action', 'a.entity', 'a.entity_id', 'a.ip'))
          .map((r) => ({ ...r, at: new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' }) }));
        break;
      }
      default:
        throw new NotFoundException('No such report');
    }
    const truncated = rows.length > MAX_ROWS;
    return { report: def, filters: f, generated_at: new Date().toISOString(), today, total: rows.length, truncated, rows: rows.slice(0, MAX_ROWS) };
  }

  private cell(c: Column, v: unknown): string {
    if (v === null || v === undefined) return '';
    if (c.type === 'date') return bdDate(String(v));
    if (c.type === 'money') return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    return String(v);
  }

  private async describe(f: ReportFilter) {
    const parts: string[] = [];
    if (f.branch_id) parts.push(`Branch: ${(await this.knex('branch').where({ id: f.branch_id }).first())?.name ?? f.branch_id}`);
    if (f.from || f.to) parts.push(`Period: ${f.from ? bdDate(f.from) : '...'} to ${f.to ? bdDate(f.to) : '...'}`);
    if (f.status) parts.push(`Filter: ${f.status}`);
    if (f.q) parts.push(`Search: ${f.q}`);
    return parts.join('   ');
  }

  async export(ctx: RequestContext, key: string, f: ReportFilter, format: string): Promise<{ buffer: Buffer; name: string; mime: string }> {
    const data = await this.run(ctx, key, f);
    const def = data.report;
    const bank = String(await this.settings.get('bank.name', ''));
    const filterLine = await this.describe(f);
    const stamp = `Printed ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })} by ${ctx.user!.username}`;
    const base = `${def.key}-${data.today}`;
    await this.audit.log(ctx, 'export', 'report', def.key, null, { format, filters: f, rows: data.total });

    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      wb.creator = 'eDoc';
      const ws = wb.addWorksheet(def.title.slice(0, 31));
      ws.addRow([bank]).font = { bold: true, size: 13 };
      ws.addRow([`${def.title} report`]).font = { bold: true, size: 12 };
      ws.addRow([filterLine || 'No filters']);
      ws.addRow([stamp]);
      ws.addRow([]);
      const header = ws.addRow(def.columns.map((c) => c.title));
      header.font = { bold: true };
      header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EA' } }; c.border = { bottom: { style: 'thin' } }; });
      for (const r of data.rows) {
        ws.addRow(def.columns.map((c) => {
          const v = r[c.key];
          if (v === null || v === undefined || v === '') return null;
          if (c.type === 'date') return new Date(`${String(v).slice(0, 10)}T00:00:00Z`);
          if (c.type === 'money' || c.type === 'number') return Number(v);
          return String(v);
        }));
      }
      def.columns.forEach((c, i) => {
        const col = ws.getColumn(i + 1);
        col.width = c.width ?? (c.type === 'date' ? 12 : c.type === 'money' ? 16 : 10);
        if (c.type === 'date') col.numFmt = 'dd/mm/yyyy';
        if (c.type === 'money') col.numFmt = '#,##0.00';
      });
      ws.views = [{ state: 'frozen', ySplit: 6 }];
      ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: def.columns.length } };
      const buffer = Buffer.from(await wb.xlsx.writeBuffer());
      return { buffer, name: `${base}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    }
    if (format !== 'pdf') throw new BadRequestException('Format must be xlsx or pdf');

    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 36, bottom: 36, left: 30, right: 30 }, bufferPages: true, info: { Title: def.title } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
    const width = doc.page.width - 60;
    const totalW = def.columns.reduce((s, c) => s + (c.width ?? (c.type === 'date' ? 11 : c.type === 'money' ? 14 : 9)), 0);
    const widths = def.columns.map((c) => ((c.width ?? (c.type === 'date' ? 11 : c.type === 'money' ? 14 : 9)) / totalW) * width);
    const fontSize = def.columns.length > 10 ? 6.5 : 7.5;
    const head = () => {
      doc.font('Helvetica-Bold').fontSize(fontSize);
      const y = doc.y;
      let x = 30;
      let h = 0;
      def.columns.forEach((c, i) => {
        h = Math.max(h, doc.heightOfString(c.title, { width: widths[i] - 4 }));
      });
      doc.rect(30, y - 2, width, h + 4).fill('#e6f4ea').fillColor('#000');
      def.columns.forEach((c, i) => {
        doc.text(c.title, x + 2, y, { width: widths[i] - 4, align: c.type === 'money' || c.type === 'number' ? 'right' : 'left' });
        x += widths[i];
      });
      doc.y = y + h + 4;
      doc.font('Helvetica');
    };
    doc.font('Helvetica-Bold').fontSize(12).text(bank);
    doc.fontSize(11).text(`${def.title} report`);
    doc.font('Helvetica').fontSize(8).fillColor('#555').text(`${filterLine || 'No filters'}   ·   ${data.total} rows${data.truncated ? ` (first ${MAX_ROWS})` : ''}`).fillColor('#000');
    doc.moveDown(0.6);
    head();
    for (const r of data.rows) {
      const texts = def.columns.map((c) => this.cell(c, r[c.key]));
      const h = Math.max(...texts.map((t, i) => doc.heightOfString(t || ' ', { width: widths[i] - 4 }))) + 3;
      if (doc.y + h > doc.page.height - 50) {
        doc.addPage();
        head();
      }
      const y = doc.y;
      let x = 30;
      texts.forEach((t, i) => {
        const c = def.columns[i];
        doc.text(t, x + 2, y, { width: widths[i] - 4, align: c.type === 'money' || c.type === 'number' ? 'right' : 'left' });
        x += widths[i];
      });
      doc.y = y + h;
      doc.moveTo(30, doc.y - 1).lineTo(30 + width, doc.y - 1).strokeColor('#eee').lineWidth(0.5).stroke();
    }
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc.fontSize(7).fillColor('#777').text(`${stamp}   ·   Page ${i + 1} of ${range.count}`, 30, doc.page.height - 28, { width, align: 'right', lineBreak: false });
    }
    doc.end();
    await done;
    return { buffer: Buffer.concat(chunks), name: `${base}.pdf`, mime: 'application/pdf' };
  }
}
