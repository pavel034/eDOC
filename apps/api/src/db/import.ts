/**
 * Data migration from Excel: customers (with people), sanctions (with facilities and securities) and checklist lines.
 *
 * One workbook, one sheet per kind, first row = column names (see IMPORT_SHEETS or `cli import-template`).
 * Without --commit nothing is written: every row is checked and the problems are listed with sheet and row number.
 * With --commit, each customer and everything under it is entered by the maker and verified by the checker through the API,
 * so migrated records obey the same rules as new ones. A customer whose CBS ID is already in eDoc is skipped, so a file can be run again.
 */
import ExcelJS from 'exceljs';
import type { Knex } from 'knex';
import { startInProcessApi, type Json } from './inprocess';

export const IMPORT_SHEETS: Record<string, { columns: string[]; required: string[]; example: unknown[] }> = {
  Customers: {
    columns: ['ref', 'cbs_id', 'name', 'customer_type', 'banking_mode', 'branch_code', 'rm_username', 'address', 'phone', 'email', 'tin', 'bin_vat', 'trade_license_no', 'trade_license_expiry', 'registration_no', 'incorporation_date', 'business_nature'],
    required: ['ref', 'name', 'customer_type', 'banking_mode', 'branch_code'],
    example: ['C1', '3001000001', 'Example Traders Ltd.', 'company', 'conventional', 'HO', '', 'Motijheel, Dhaka', '01700000000', '', '123456789012', '', 'TL/2026/1', '2027-06-30', 'C-1/2010', '2010-01-15', 'Wholesale'],
  },
  People: {
    columns: ['customer_ref', 'role', 'name', 'nid', 'date_of_birth', 'father_name', 'designation', 'share_percent', 'phone'],
    required: ['customer_ref', 'role', 'name'],
    example: ['C1', 'director', 'Example Director', '1980123456789', '1980-05-01', '', 'Managing Director', 100, ''],
  },
  Sanctions: {
    columns: ['ref', 'customer_ref', 'sanction_ref', 'sanction_date', 'expiry_date', 'proposal_type', 'template_code', 'approval_ref', 'approval_date', 'approving_authority', 'activation_date'],
    required: ['ref', 'customer_ref', 'sanction_ref', 'sanction_date'],
    example: ['S1', 'C1', 'SBAC/HO/2025/101', '2025-07-01', '2026-06-30', 'new', 'GENERAL', 'CRM/2025/55', '2025-06-25', 'Executive Committee', '2025-07-05'],
  },
  Facilities: {
    columns: ['sanction_ref', 'key', 'parent_key', 'facility_type_code', 'limit_amount', 'rate_percent', 'tenor_months', 'expiry_date', 'purpose', 'cbs_account_no'],
    required: ['sanction_ref', 'key', 'facility_type_code', 'limit_amount'],
    example: ['S1', 'f1', '', 'CC_HYP', 10000000, 11.5, 12, '', 'Working capital', '0101234567001'],
  },
  Securities: {
    columns: ['sanction_ref', 'key', 'security_type_code', 'charge_type', 'description', 'owner_name', 'market_value', 'forced_sale_value', 'valuation_date', 'facility_keys'],
    required: ['sanction_ref', 'key', 'security_type_code', 'charge_type', 'description'],
    example: ['S1', 's1', 'GENERAL_CHARGE', 'hypothecation', 'Stock in trade at godown', 'Example Traders Ltd.', 15000000, 11000000, '2025-06-20', 'f1'],
  },
  Documents: {
    columns: ['sanction_ref', 'document_title_code', 'status', 'obtained_date', 'expiry_date', 'deferred_until', 'remarks', 'facility_keys'],
    required: ['sanction_ref', 'document_title_code', 'status'],
    example: ['S1', 'DP_NOTE', 'obtained', '2025-07-02', '', '', '', ''],
  },
};

type Row = Record<string, string | number | null> & { _row: number };

const CUSTOMER_TYPES = ['individual', 'proprietorship', 'partnership', 'company', 'other'];
const PERSON_ROLES = ['proprietor', 'owner', 'director', 'partner', 'signatory', 'nominee'];
const CHARGE_TYPES = ['lien', 'hypothecation', 'registered_mortgage', 'equitable_mortgage', 'pledge', 'assignment', 'other'];
const DOC_STATUSES = ['pending', 'obtained', 'deferred', 'waived', 'inadequate'];
const DATE_COLUMNS = /(_date|_expiry|_until|date_of_birth)$/;

export async function writeImportTemplate(file: string) {
  const wb = new ExcelJS.Workbook();
  for (const [name, s] of Object.entries(IMPORT_SHEETS)) {
    const ws = wb.addWorksheet(name);
    ws.addRow(s.columns).font = { bold: true };
    ws.addRow(s.example);
    ws.columns.forEach((c) => { c.width = 18; });
    s.required.forEach((r) => { ws.getCell(1, s.columns.indexOf(r) + 1).note = 'Required'; });
  }
  const notes = wb.addWorksheet('Read me');
  [
    'One row per record. Keep the column names in row 1; extra columns are ignored. Delete the example rows.',
    'Dates as YYYY-MM-DD (or real Excel dates). Codes (branch, facility type, security type, template, document title) as in eDoc setup.',
    'ref / customer_ref / sanction_ref link the sheets together; they only need to be unique inside this file.',
    'Facilities: key is unique within its sanction (f1, f2...); parent_key makes an inner limit. cbs_account_no on each main facility plus activation_date on the sanction makes it active.',
    'Securities: facility_keys is a comma-separated list of facility keys it covers.',
    'Documents: one row per checklist line; lines of the sanction\'s template are matched by document title, others are added (covering facility_keys, or every main facility when empty).',
    'Check first:  node dist/db/cli.js import file.xlsx --maker <user> --checker <user>',
    'Then load:    add --commit',
  ].forEach((t) => notes.addRow([t]));
  notes.getColumn(1).width = 140;
  await wb.xlsx.writeFile(file);
}

function cellValue(v: ExcelJS.CellValue, column: string): string | number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result as ExcelJS.CellValue, column);
    if ('richText' in v) return v.richText.map((t) => t.text).join('').trim() || null;
    if ('text' in v) return String(v.text).trim() || null;
    return null;
  }
  if (typeof v === 'number') return DATE_COLUMNS.test(column) ? null : v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const s = String(v).trim();
  if (!s) return null;
  if (DATE_COLUMNS.test(column)) {
    const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return s;
}

export async function readWorkbook(file: string): Promise<Record<string, Row[]>> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const out: Record<string, Row[]> = {};
  for (const name of Object.keys(IMPORT_SHEETS)) {
    const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === name.toLowerCase());
    out[name] = [];
    if (!ws) continue;
    const header: string[] = [];
    ws.getRow(1).eachCell((c, i) => { header[i] = String(cellValue(c.value, '') ?? '').trim().toLowerCase().replace(/\s+/g, '_'); });
    ws.eachRow((r, n) => {
      if (n === 1) return;
      const row: Row = { _row: n } as Row;
      let any = false;
      header.forEach((h, i) => {
        if (!h) return;
        const v = cellValue(r.getCell(i).value, h);
        row[h] = v;
        if (v !== null) any = true;
      });
      if (any) out[name].push(row);
    });
  }
  return out;
}

export interface ImportPlan {
  errors: string[];
  customers: { row: Row; people: Row[]; sanctions: { row: Row; facilities: Row[]; securities: Row[]; documents: Row[] }[]; skip?: string }[];
}

const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(String(v).replace(/,/g, '')));
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

/** Checks the workbook against itself and against eDoc setup. Writes nothing. */
export async function planImport(knex: Knex, sheets: Record<string, Row[]>): Promise<ImportPlan> {
  const errors: string[] = [];
  const err = (sheet: string, row: Row, m: string) => errors.push(`${sheet} row ${row._row}: ${m}`);
  const codes = async (table: string) => new Set((await knex(table).whereNotNull('verified_at').where('is_active', true).pluck('code')) as string[]);
  const [branches, facilityTypes, securityTypes, templates, titles] = await Promise.all(
    ['branch', 'facility_type', 'security_type', 'checklist_template', 'document_title'].map(codes),
  );
  const users = new Set((await knex('app_user').where({ is_active: true }).pluck('username')) as string[]);

  for (const [sheet, def] of Object.entries(IMPORT_SHEETS)) {
    for (const row of sheets[sheet] ?? []) {
      for (const r of def.required) if (row[r] === null || row[r] === undefined) err(sheet, row, `${r} is required`);
      for (const c of def.columns) if (DATE_COLUMNS.test(c) && row[c] !== null && row[c] !== undefined && !isDate(row[c])) err(sheet, row, `${c} must be a date (YYYY-MM-DD)`);
    }
  }

  const plan: ImportPlan = { errors, customers: [] };
  const byRef = new Map<string, ImportPlan['customers'][number]>();
  for (const row of sheets.Customers ?? []) {
    const ref = str(row.ref);
    if (!ref) continue;
    if (byRef.has(ref)) { err('Customers', row, `ref ${ref} is used twice`); continue; }
    if (row.customer_type && !CUSTOMER_TYPES.includes(String(row.customer_type))) err('Customers', row, `customer_type must be one of ${CUSTOMER_TYPES.join(', ')}`);
    if (row.banking_mode && !['conventional', 'islamic'].includes(String(row.banking_mode))) err('Customers', row, 'banking_mode must be conventional or islamic');
    if (row.branch_code && !branches.has(String(row.branch_code))) err('Customers', row, `unknown branch ${row.branch_code}`);
    if (row.rm_username && !users.has(String(row.rm_username))) err('Customers', row, `unknown RM user ${row.rm_username}`);
    const entry: ImportPlan['customers'][number] = { row, people: [], sanctions: [] };
    if (row.cbs_id) {
      const existing = await knex('customer').where({ cbs_id: String(row.cbs_id) }).first('customer_no');
      if (existing) entry.skip = `already in eDoc as ${existing.customer_no}`;
    }
    byRef.set(ref, entry);
    plan.customers.push(entry);
  }
  const cbsIds = (sheets.Customers ?? []).map((r) => str(r.cbs_id)).filter(Boolean);
  if (new Set(cbsIds).size !== cbsIds.length) errors.push('Customers: the same cbs_id appears on more than one row');

  for (const row of sheets.People ?? []) {
    const c = byRef.get(String(row.customer_ref));
    if (!c) { err('People', row, `no customer with ref ${row.customer_ref}`); continue; }
    if (row.role && !PERSON_ROLES.includes(String(row.role))) err('People', row, `role must be one of ${PERSON_ROLES.join(', ')}`);
    if (row.nid && !/^\d{10}$|^\d{13}$|^\d{17}$/.test(String(row.nid))) err('People', row, 'NID must have 10, 13 or 17 digits');
    c.people.push(row);
  }

  const sanctions = new Map<string, ImportPlan['customers'][number]['sanctions'][number]>();
  for (const row of sheets.Sanctions ?? []) {
    const ref = String(row.ref);
    if (sanctions.has(ref)) { err('Sanctions', row, `ref ${ref} is used twice`); continue; }
    const c = byRef.get(String(row.customer_ref));
    if (!c) { err('Sanctions', row, `no customer with ref ${row.customer_ref}`); continue; }
    if (row.template_code && !templates.has(String(row.template_code))) err('Sanctions', row, `unknown checklist template ${row.template_code}`);
    if (row.proposal_type && !['new', 'renewal', 'enhancement', 'reduction'].includes(String(row.proposal_type))) err('Sanctions', row, 'proposal_type must be new, renewal, enhancement or reduction');
    const s = { row, facilities: [] as Row[], securities: [] as Row[], documents: [] as Row[] };
    sanctions.set(ref, s);
    c.sanctions.push(s);
  }
  for (const row of sheets.Facilities ?? []) {
    const s = sanctions.get(String(row.sanction_ref));
    if (!s) { err('Facilities', row, `no sanction with ref ${row.sanction_ref}`); continue; }
    if (row.facility_type_code && !facilityTypes.has(String(row.facility_type_code))) err('Facilities', row, `unknown facility type ${row.facility_type_code}`);
    if (row.limit_amount !== null && !(Number(num(row.limit_amount)) > 0)) err('Facilities', row, 'limit_amount must be a positive number');
    if (s.facilities.some((f) => f.key === row.key)) err('Facilities', row, `key ${row.key} is used twice in sanction ${row.sanction_ref}`);
    s.facilities.push(row);
  }
  for (const row of sheets.Securities ?? []) {
    const s = sanctions.get(String(row.sanction_ref));
    if (!s) { err('Securities', row, `no sanction with ref ${row.sanction_ref}`); continue; }
    if (row.security_type_code && !securityTypes.has(String(row.security_type_code))) err('Securities', row, `unknown security type ${row.security_type_code}`);
    if (row.charge_type && !CHARGE_TYPES.includes(String(row.charge_type))) err('Securities', row, `charge_type must be one of ${CHARGE_TYPES.join(', ')}`);
    s.securities.push(row);
  }
  for (const row of sheets.Documents ?? []) {
    const s = sanctions.get(String(row.sanction_ref));
    if (!s) { err('Documents', row, `no sanction with ref ${row.sanction_ref}`); continue; }
    if (row.document_title_code && !titles.has(String(row.document_title_code))) err('Documents', row, `unknown document title ${row.document_title_code}`);
    if (row.status && !DOC_STATUSES.includes(String(row.status))) err('Documents', row, `status must be one of ${DOC_STATUSES.join(', ')}`);
    if (row.status === 'deferred' && !row.deferred_until) err('Documents', row, 'a deferred document needs deferred_until');
    for (const k of String(row.facility_keys ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
      if (!(sheets.Facilities ?? []).some((f) => String(f.sanction_ref) === String(row.sanction_ref) && String(f.key) === k)) err('Documents', row, `facility key ${k} is not a facility of this sanction`);
    }
    s.documents.push(row);
  }
  for (const s of sanctions.values()) {
    if (!s.facilities.length) err('Sanctions', s.row, `sanction ${s.row.ref} has no rows on the Facilities sheet`);
    const keys = new Set(s.facilities.map((f) => String(f.key)));
    for (const f of s.facilities) if (f.parent_key && !keys.has(String(f.parent_key))) err('Facilities', f, `parent_key ${f.parent_key} is not a facility of this sanction`);
    for (const sec of s.securities) {
      for (const k of String(sec.facility_keys ?? '').split(',').map((x) => x.trim()).filter(Boolean)) if (!keys.has(k)) err('Securities', sec, `facility key ${k} is not a facility of this sanction`);
    }
    if (s.row.activation_date && s.facilities.some((f) => !f.parent_key && !f.cbs_account_no)) err('Sanctions', s.row, 'activation_date is set, so every main facility needs cbs_account_no');
    if (s.row.activation_date) {
      const c = [...byRef.values()].find((x) => x.sanctions.includes(s));
      if (c && !c.row.cbs_id) err('Sanctions', s.row, 'activation_date is set, so the customer needs a cbs_id');
    }
  }
  return plan;
}

export interface ImportResult { customers: number; sanctions: number; checklists: number; skipped: string[]; failed: string[] }

/** Enters the plan through the API: maker creates and submits, checker verifies. One failing customer does not stop the others. */
export async function commitImport(knex: Knex, plan: ImportPlan, maker: string, checker: string, log: (m: string) => void = () => undefined): Promise<ImportResult> {
  if (plan.errors.length) throw new Error('Fix the problems in the file first');
  if (maker === checker) throw new Error('The maker and the checker must be different users');
  const id = async (table: string, code: unknown) => (await knex(table).where({ code: String(code) }).first('id'))?.id as number;
  const result: ImportResult = { customers: 0, sanctions: 0, checklists: 0, skipped: [], failed: [] };
  const api = await startInProcessApi(knex);
  try {
    for (const c of plan.customers) {
      const r = c.row;
      if (c.skip) { result.skipped.push(`${r.ref} ${r.name}: ${c.skip}`); continue; }
      try {
        const rm = r.rm_username ? (await knex('app_user').where({ username: String(r.rm_username) }).first('id'))?.id : null;
        const customer = await api.as(maker, 'POST', '/customers', {
          cbs_id: str(r.cbs_id), name: str(r.name), customer_type: str(r.customer_type), banking_mode: str(r.banking_mode), branch_id: await id('branch', r.branch_code),
          rm_user_id: rm, address: str(r.address), phone: str(r.phone), email: str(r.email), tin: str(r.tin), bin_vat: str(r.bin_vat),
          trade_license_no: str(r.trade_license_no), trade_license_expiry: str(r.trade_license_expiry), registration_no: str(r.registration_no),
          incorporation_date: str(r.incorporation_date), business_nature: str(r.business_nature), remarks: `Migrated from the previous system (ref ${r.ref})`,
          people: c.people.map((p) => ({
            role: str(p.role), name: str(p.name), nid: str(p.nid), date_of_birth: str(p.date_of_birth), father_name: str(p.father_name),
            designation: str(p.designation), share_percent: num(p.share_percent), phone: str(p.phone),
          })),
        });
        await api.as(maker, 'POST', `/customers/${customer.id}/submit`, {});
        await api.as(checker, 'POST', `/customers/${customer.id}/verify`, {});
        result.customers++;
        log(`${customer.customer_no ?? customer.id}  ${r.name}`);

        for (const s of c.sanctions) {
          const sr = s.row;
          const facilities = [];
          for (const f of s.facilities) {
            facilities.push({
              key: str(f.key), parent_key: str(f.parent_key), facility_type_id: await id('facility_type', f.facility_type_code), limit_amount: num(f.limit_amount),
              rate_percent: num(f.rate_percent), tenor_months: num(f.tenor_months), expiry_date: str(f.expiry_date), purpose: str(f.purpose),
            });
          }
          const securities = [];
          for (const sec of s.securities) {
            securities.push({
              key: str(sec.key), security_type_id: await id('security_type', sec.security_type_code), charge_type: str(sec.charge_type), description: str(sec.description),
              owner_name: str(sec.owner_name), market_value: num(sec.market_value), forced_sale_value: num(sec.forced_sale_value), valuation_date: str(sec.valuation_date),
              facility_keys: String(sec.facility_keys ?? '').split(',').map((x) => x.trim()).filter(Boolean),
            });
          }
          const sanction = await api.as(maker, 'POST', '/sanctions', {
            customer_id: customer.id, proposal_type: str(sr.proposal_type) ?? 'new', sanction_ref: str(sr.sanction_ref), sanction_date: str(sr.sanction_date),
            expiry_date: str(sr.expiry_date), approval_ref: str(sr.approval_ref), approval_date: str(sr.approval_date), approving_authority: str(sr.approving_authority),
            checklist_template_id: sr.template_code ? await id('checklist_template', sr.template_code) : null, facilities, securities,
          });
          await api.as(maker, 'POST', `/sanctions/${sanction.id}/submit`, {});
          await api.as(checker, 'POST', `/sanctions/${sanction.id}/verify`, {});
          result.sanctions++;
          if (sr.activation_date) {
            const accounts = Object.fromEntries(s.facilities.filter((f) => f.cbs_account_no).map((f) => [String(f.key), String(f.cbs_account_no)]));
            await api.as(maker, 'POST', `/sanctions/${sanction.id}/activate`, { activation_date: str(sr.activation_date), accounts });
            await api.as(maker, 'POST', `/sanctions/${sanction.id}/submit`, {});
            await api.as(checker, 'POST', `/sanctions/${sanction.id}/verify`, {});
          }
          if (s.documents.length) {
            const doc = await api.as(maker, 'POST', '/documentation', { sanction_id: sanction.id });
            const items = (doc.live.items as Json[]).map((i) => ({ ...i }));
            const titleIds = Object.fromEntries((await knex('document_title').select('id', 'code')).map((t) => [t.code, t.id]));
            let n = 0;
            for (const d of s.documents) {
              const fields = { status: str(d.status), obtained_date: str(d.obtained_date), expiry_date: str(d.expiry_date), deferred_until: str(d.deferred_until), remarks: str(d.remarks) };
              const line = items.find((i) => i.document_title_id === titleIds[String(d.document_title_code)] && !i._imported);
              if (line) Object.assign(line, fields, { _imported: true });
              else {
                const listed = String(d.facility_keys ?? '').split(',').map((x) => x.trim()).filter(Boolean);
                const all = s.facilities.filter((f) => !f.parent_key).map((f) => String(f.key));
                items.push({ key: `m${++n}`, document_title_id: titleIds[String(d.document_title_code)], mandatory: false, facility_keys: listed.length ? listed : all, ...fields, _imported: true });
              }
            }
            await api.as(maker, 'PUT', `/documentation/${doc.id}`, { version: doc.version, items: items.map(({ _imported, ...i }) => i) });
            await api.as(maker, 'POST', `/documentation/${doc.id}/submit`, {});
            await api.as(checker, 'POST', `/documentation/${doc.id}/verify`, {});
            result.checklists++;
          }
        }
      } catch (e) {
        result.failed.push(`${r.ref} ${r.name}: ${(e as Error).message}`);
        log(`FAILED ${r.ref} ${r.name}: ${(e as Error).message}`);
      }
    }
  } finally {
    await api.close();
  }
  return result;
}
