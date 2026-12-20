import { Inject, Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KNEX } from '../db/knex';
import type { AuthUser } from '../common/auth-user';
import { SettingsService } from '../settings/settings.service';
import { bankToday } from './dates';

/** One date that needs attention: an expiry, a due date or a return date. */
export interface ExpiryRow {
  event: string;
  kind: string; // what entity_id points at
  entity_id: number;
  due_date: string;
  what: string;
  detail: string | null;
  customer_id: number;
  customer_no: string;
  customer_name: string;
  branch_id: number;
  branch_name: string | null;
  rm_user_id: number | null;
  sanction_id: number | null;
  sanction_no: string | null;
  documentation_id: number | null;
}

export const EVENT_LABELS: Record<string, string> = {
  insurance_expiry: 'Insurance expiry',
  trade_license_expiry: 'Trade license expiry',
  deferral_due: 'Deferred document due',
  cib_expiry: 'CIB report expiry',
  rating_expiry: 'Credit rating expiry',
  covenant_due: 'Covenant due',
  document_expiry: 'Document expiry',
  sanction_expiry: 'Sanction expiry',
  valuation_due: 'Revaluation due',
  vault_return_due: 'Vault file due back',
};

export interface ExpiryFilter {
  events?: string[];
  from?: string | null; // inclusive; null = include overdue
  to: string; // inclusive
  branchId?: number;
  titleCodes?: string[]; // document_expiry only
  user?: AuthUser | null; // null = no branch scope (the reminder worker)
}

function addMonths(date: string, months: number): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}

const STEP: Record<string, number> = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };

/** Next covenant due date on or after `from`, given its first due date and frequency. */
export function nextCovenantDue(first: string, frequency: string, from: string | null): string | null {
  if (!first) return null;
  if (frequency === 'one_time' || !STEP[frequency] || !from) return first.slice(0, 10);
  let d = first.slice(0, 10);
  for (let i = 0; d < from && i < 1200; i++) d = addMonths(first, STEP[frequency] * (i + 1));
  return d;
}

/**
 * Finds the dates that need attention across customers, sanctions, checklists and the vault.
 * Only verified records count, and closed sanctions are left out. Used by the dashboard,
 * the reminder worker and the Total Expiry report, so all three agree.
 */
@Injectable()
export class ExpiryService {
  constructor(@Inject(KNEX) private readonly knex: Knex, private readonly settings: SettingsService) {}

  private scope(q: Knex.QueryBuilder, f: ExpiryFilter) {
    if (f.branchId) q.where('c.branch_id', f.branchId);
    const user = f.user;
    if (!user || user.branchIds === 'all') return q;
    const ids = user.branchIds.length ? user.branchIds : [-1];
    return q.where((w) =>
      w.whereIn('c.branch_id', ids).orWhereExists(this.knex('customer_branch as cb').whereRaw('cb.customer_id = c.id').whereIn('cb.branch_id', ids)),
    );
  }

  private range(q: Knex.QueryBuilder, col: string, f: ExpiryFilter) {
    q.whereNotNull(col).where(col, '<=', f.to);
    if (f.from) q.where(col, '>=', f.from);
    return q;
  }

  private base(q: Knex.QueryBuilder) {
    return q.join('customer as c', 'c.id', 's.customer_id').leftJoin('branch as b', 'b.id', 'c.branch_id');
  }

  private cols(extra: Record<string, string | Knex.Raw>) {
    return {
      customer_id: 'c.id', customer_no: 'c.customer_no', customer_name: 'c.name', branch_id: 'c.branch_id', branch_name: 'b.name', rm_user_id: 'c.rm_user_id',
      ...extra,
    };
  }

  /** Checklist lines and sub-items of verified checklists of open sanctions. */
  private docItems(f: ExpiryFilter) {
    const q = this.knex('doc_item as i')
      .leftJoin('doc_item as p', 'p.id', 'i.parent_item_id')
      .join('document_title as t', 't.id', this.knex.raw('coalesce(i.document_title_id, p.document_title_id)'))
      .join('documentation as d', 'd.id', 'i.documentation_id')
      .join('sanction as s', 's.id', 'd.sanction_id')
      .whereNotNull('d.verified_at')
      .whereNot('s.lifecycle', 'closed')
      // a line with sub-items is tracked through its sub-items
      .whereNotExists(this.knex('doc_item as ch').whereRaw('ch.parent_item_id = i.id'));
    this.base(q);
    this.scope(q, f);
    return q;
  }

  private docCols(event: string, dateCol: string) {
    return this.cols({
      event: this.knex.raw('?', [event]), kind: this.knex.raw("'doc_item'"), entity_id: 'i.id', due_date: this.knex.raw(`${dateCol}::text`),
      what: this.knex.raw("t.name || coalesce(' · ' || i.label, '')"), detail: 'i.remarks',
      sanction_id: 's.id', sanction_no: 's.sanction_no', documentation_id: 'd.id',
    });
  }

  async find(f: ExpiryFilter): Promise<ExpiryRow[]> {
    const want = (e: string) => !f.events || f.events.includes(e);
    const parts: Promise<ExpiryRow[]>[] = [];
    const run = (q: Knex.QueryBuilder) => parts.push(q as unknown as Promise<ExpiryRow[]>);

    if (want('insurance_expiry')) {
      const q = this.docItems(f).where('t.category', 'insurance').where('i.status', 'obtained');
      run(this.range(q, 'i.expiry_date', f).select(this.docCols('insurance_expiry', 'i.expiry_date')));
    }
    if (want('document_expiry')) {
      const q = this.docItems(f).where('i.status', 'obtained');
      if (f.titleCodes?.length) q.whereIn('t.code', f.titleCodes);
      else q.whereNot('t.category', 'insurance').whereNotIn('t.code', ['TRADE_LICENSE', 'CIB_REPORT']);
      run(this.range(q, 'i.expiry_date', f).select(this.docCols('document_expiry', 'i.expiry_date')));
    }
    if (want('trade_license_expiry')) {
      const q = this.docItems(f).where('t.code', 'TRADE_LICENSE').where('i.status', 'obtained');
      run(this.range(q, 'i.expiry_date', f).select(this.docCols('trade_license_expiry', 'i.expiry_date')));
      const cq = this.knex('customer as c').leftJoin('branch as b', 'b.id', 'c.branch_id').whereNotNull('c.verified_at')
        .whereNotExists(this.knex('doc_item as i2').join('document_title as t2', 't2.id', 'i2.document_title_id').join('documentation as d2', 'd2.id', 'i2.documentation_id')
          .join('sanction as s2', 's2.id', 'd2.sanction_id').whereRaw('s2.customer_id = c.id').where('t2.code', 'TRADE_LICENSE').whereRaw('i2.expiry_date = c.trade_license_expiry'));
      this.scope(cq, f);
      run(this.range(cq, 'c.trade_license_expiry', f).select(this.cols({
        event: this.knex.raw("'trade_license_expiry'"), kind: this.knex.raw("'customer'"), entity_id: 'c.id', due_date: this.knex.raw('c.trade_license_expiry::text'),
        what: this.knex.raw("'Trade license ' || coalesce(c.trade_license_no, '')"), detail: this.knex.raw('NULL'),
        sanction_id: this.knex.raw('NULL'), sanction_no: this.knex.raw('NULL'), documentation_id: this.knex.raw('NULL'),
      })));
    }
    if (want('deferral_due')) {
      const q = this.docItems(f).where('i.status', 'deferred');
      run(this.range(q, 'i.deferred_until', f).select(this.docCols('deferral_due', 'i.deferred_until')));
    }
    if (want('cib_expiry')) {
      const dq = this.docItems(f).where('t.code', 'CIB_REPORT').where('i.status', 'obtained');
      run(this.range(dq, 'i.expiry_date', f).select(this.docCols('cib_expiry', 'i.expiry_date')));
      const q = this.knex('cib_report as r').join('customer as c', 'c.id', 'r.customer_id').leftJoin('branch as b', 'b.id', 'c.branch_id').whereNotNull('c.verified_at');
      this.scope(q, f);
      run(this.range(q, 'r.expiry_date', f).select(this.cols({
        event: this.knex.raw("'cib_expiry'"), kind: this.knex.raw("'cib_report'"), entity_id: 'r.id', due_date: this.knex.raw('r.expiry_date::text'),
        what: this.knex.raw("'CIB report of ' || to_char(r.report_date, 'DD/MM/YYYY')"), detail: 'r.classification',
        sanction_id: this.knex.raw('NULL'), sanction_no: this.knex.raw('NULL'), documentation_id: this.knex.raw('NULL'),
      })));
    }
    if (want('rating_expiry')) {
      const q = this.knex('customer_rating as r').join('rating_type as rt', 'rt.id', 'r.rating_type_id').join('customer as c', 'c.id', 'r.customer_id')
        .leftJoin('branch as b', 'b.id', 'c.branch_id').whereNotNull('c.verified_at');
      this.scope(q, f);
      run(this.range(q, 'r.valid_until', f).select(this.cols({
        event: this.knex.raw("'rating_expiry'"), kind: this.knex.raw("'customer_rating'"), entity_id: 'r.id', due_date: this.knex.raw('r.valid_until::text'),
        what: this.knex.raw("rt.name || ' ' || r.grade"), detail: this.knex.raw('NULL'),
        sanction_id: this.knex.raw('NULL'), sanction_no: this.knex.raw('NULL'), documentation_id: this.knex.raw('NULL'),
      })));
    }
    if (want('sanction_expiry')) {
      const q = this.base(this.knex('sanction as s')).whereNotNull('s.verified_at').whereNot('s.lifecycle', 'closed');
      this.scope(q, f);
      run(this.range(q, 's.expiry_date', f).select(this.cols({
        event: this.knex.raw("'sanction_expiry'"), kind: this.knex.raw("'sanction'"), entity_id: 's.id', due_date: this.knex.raw('s.expiry_date::text'),
        what: this.knex.raw("'Sanction ' || s.sanction_ref"), detail: this.knex.raw('NULL'),
        sanction_id: 's.id', sanction_no: 's.sanction_no', documentation_id: this.knex.raw('NULL'),
      })));
    }
    if (want('vault_return_due')) {
      const q = this.knex('vault_file as v').join('documentation as d', 'd.id', 'v.documentation_id').join('sanction as s', 's.id', 'd.sanction_id').where('v.status', 'temp_out');
      this.base(q);
      this.scope(q, f);
      run(this.range(q, 'v.due_back_date', f).select(this.cols({
        event: this.knex.raw("'vault_return_due'"), kind: this.knex.raw("'vault_file'"), entity_id: 'v.id', due_date: this.knex.raw('v.due_back_date::text'),
        what: this.knex.raw("'Vault file ' || v.file_no || ' with ' || coalesce(v.holder, '')"), detail: 'v.description',
        sanction_id: 's.id', sanction_no: 's.sanction_no', documentation_id: 'd.id',
      })));
    }
    const rows = (await Promise.all(parts)).flat();

    // Dates worked out in code: covenant schedules and revaluation.
    if (want('covenant_due')) {
      const q = this.base(this.knex('covenant as k').join('covenant_type as ct', 'ct.id', 'k.covenant_type_id').join('sanction as s', 's.id', 'k.sanction_id'))
        .whereNotNull('s.verified_at').whereNot('s.lifecycle', 'closed').whereNotNull('k.first_due_date');
      this.scope(q, f);
      const list = await q.select(this.cols({ id: 'k.id', first: this.knex.raw('k.first_due_date::text'), frequency: 'k.frequency', name: 'ct.name', description: 'k.description', sanction_id: 's.id', sanction_no: 's.sanction_no' }));
      for (const k of list) {
        // there is no compliance record yet, so the next due date is counted from today when no start is given
        const due = nextCovenantDue(k.first, k.frequency, f.from ?? bankToday());
        if (!due || due > f.to || (f.from && due < f.from)) continue;
        rows.push({ ...k, event: 'covenant_due', kind: 'covenant', entity_id: k.id, due_date: due, what: k.name, detail: k.description, documentation_id: null } as ExpiryRow);
      }
    }
    if (want('valuation_due')) {
      const months = Number(await this.settings.get('security.revaluation_months', 36));
      const q = this.base(this.knex('security as x').join('security_type as st', 'st.id', 'x.security_type_id').join('sanction as s', 's.id', 'x.sanction_id'))
        .whereNotNull('s.verified_at').whereNot('s.lifecycle', 'closed').whereNotNull('x.valuation_date');
      this.scope(q, f);
      const list = await q.select(this.cols({ id: 'x.id', valued: this.knex.raw('x.valuation_date::text'), name: 'st.name', description: 'x.description', sanction_id: 's.id', sanction_no: 's.sanction_no' }));
      for (const x of list) {
        const due = addMonths(x.valued, months);
        if (due > f.to || (f.from && due < f.from)) continue;
        rows.push({ ...x, event: 'valuation_due', kind: 'security', entity_id: x.id, due_date: due, what: `${x.name}: ${x.description}`, detail: `Valued on ${x.valued}`, documentation_id: null } as ExpiryRow);
      }
    }
    for (const r of rows) {
      delete (r as unknown as Record<string, unknown>).id;
      for (const k of ['first', 'frequency', 'name', 'description', 'valued']) delete (r as unknown as Record<string, unknown>)[k];
    }
    return rows.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.customer_name.localeCompare(b.customer_name));
  }
}

export { addMonths };
