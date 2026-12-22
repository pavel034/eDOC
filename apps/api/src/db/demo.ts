/**
 * Demo data for testing and UAT: branches, one user per role, customers, sanctions, checklists, SSCs and vault files.
 *
 * Every record goes through the real API (in-process, on a random local port), as the users who would enter and verify it,
 * so the data passes the same validation and maker/checker steps as hand-entered data. Dates are relative to today, so the
 * dashboard and reminders always have something due.
 *
 * Not for production: it refuses when NODE_ENV=production unless --allow-production is given, and it runs only once per database.
 */
import 'reflect-metadata';
import * as bcrypt from 'bcryptjs';
import type { Knex } from 'knex';
import { addDays, bankToday } from '../monitoring/dates';
import { startInProcessApi, type Json } from './inprocess';

export const DEMO_PASSWORD = 'Demo#2026';
const FLAG = 'demo.loaded';

interface DemoUser { username: string; full_name: string; group: string; branch: string; designation: string }

export const DEMO_BRANCHES = [
  { code: 'GUL', name: 'Gulshan Branch', address: 'Gulshan Avenue, Dhaka 1212' },
  { code: 'CTG', name: 'Agrabad Branch, Chattogram', address: 'Agrabad C/A, Chattogram 4100' },
  { code: 'SYL', name: 'Zindabazar Branch, Sylhet', address: 'Zindabazar, Sylhet 3100' },
];

export const DEMO_USERS: DemoUser[] = [
  { username: 'demo.rm.ho', full_name: 'Demo RM (Head Office)', group: 'BRANCH_RM', branch: 'HO', designation: 'Relationship Manager' },
  { username: 'demo.bm.ho', full_name: 'Demo Manager (Head Office)', group: 'BRANCH_MANAGER', branch: 'HO', designation: 'Branch Manager' },
  { username: 'demo.rm.gul', full_name: 'Demo RM (Gulshan)', group: 'BRANCH_RM', branch: 'GUL', designation: 'Relationship Manager' },
  { username: 'demo.bm.gul', full_name: 'Demo Manager (Gulshan)', group: 'BRANCH_MANAGER', branch: 'GUL', designation: 'Branch Manager' },
  { username: 'demo.rm.ctg', full_name: 'Demo RM (Chattogram)', group: 'BRANCH_RM', branch: 'CTG', designation: 'Relationship Manager' },
  { username: 'demo.bm.ctg', full_name: 'Demo Manager (Chattogram)', group: 'BRANCH_MANAGER', branch: 'CTG', designation: 'Branch Manager' },
  { username: 'demo.cad.maker', full_name: 'Demo CAD Maker', group: 'CAD_MAKER', branch: 'HO', designation: 'Officer, Credit Administration' },
  { username: 'demo.cad.checker', full_name: 'Demo CAD Checker', group: 'CAD_CHECKER', branch: 'HO', designation: 'Senior Officer, Credit Administration' },
  { username: 'demo.approver', full_name: 'Demo DM (edit approvals)', group: 'DM', branch: 'HO', designation: 'Deputy Managing Director' },
  { username: 'demo.auditor', full_name: 'Demo Auditor', group: 'AUDITOR', branch: 'HO', designation: 'Internal Audit' },
];

type DocPlan = 'complete' | 'deferred' | 'inadequate' | 'pending' | 'draft';

interface Scenario {
  name: string;
  type: 'individual' | 'proprietorship' | 'partnership' | 'company';
  mode: 'conventional' | 'islamic';
  branch: string;
  cbs?: string;
  business?: string;
  people: Json[];
  guarantor?: string;
  cib: string;
  /** Stop the customer at this step; later steps are skipped. */
  customer?: 'draft' | 'submitted';
  sanction?: {
    template: 'GENERAL' | 'MORTGAGE';
    facilities: [string, number, string?][];
    security?: [string, string, string, number];
    covenant?: [string, string];
    expiresIn: number;
    active?: boolean;
    submittedOnly?: boolean;
  };
  doc?: DocPlan;
  ssc?: 'clean' | 'conditional';
  vault?: 'in_vault' | 'temp_out' | 'requested';
}

const SCENARIOS: Scenario[] = [
  {
    name: 'Meghna Rice Mills Ltd.', type: 'company', mode: 'conventional', branch: 'HO', cbs: '2009000101', business: 'Rice milling',
    people: [{ role: 'director', name: 'Rafiqul Islam', nid: '1975123400001', designation: 'Managing Director', share_percent: 70 }, { role: 'director', name: 'Shirin Sultana', nid: '1980123400002', designation: 'Director', share_percent: 30 }],
    guarantor: 'Rafiqul Islam', cib: 'STD',
    sanction: { template: 'GENERAL', facilities: [['CC_HYP', 50_000_000, 'Working capital'], ['TL', 30_000_000, 'Machinery import']], security: ['GENERAL_CHARGE', 'hypothecation', 'Stock of paddy and rice at mill godown', 70_000_000], covenant: ['STOCK_REPORT', 'monthly'], expiresIn: 200, active: true },
    doc: 'complete', ssc: 'clean', vault: 'in_vault',
  },
  {
    name: 'Karnaphuli Steel Works Ltd.', type: 'company', mode: 'conventional', branch: 'CTG', cbs: '2009000102', business: 'Steel re-rolling',
    people: [{ role: 'director', name: 'Jamal Uddin Chowdhury', nid: '1970123400003', designation: 'Chairman', share_percent: 55 }, { role: 'director', name: 'Kamal Uddin Chowdhury', nid: '1972123400004', designation: 'Managing Director', share_percent: 45 }],
    guarantor: 'Jamal Uddin Chowdhury', cib: 'STD',
    sanction: { template: 'MORTGAGE', facilities: [['TL', 120_000_000, 'Factory expansion'], ['LC', 40_000_000, 'Raw material import']], security: ['LAND_BUILDING', 'registered_mortgage', '2.5 acres industrial land with factory shed, Sitakunda', 220_000_000], covenant: ['AUDITED_FS', 'yearly'], expiresIn: 25, active: true },
    doc: 'deferred', ssc: 'conditional', vault: 'temp_out',
  },
  {
    name: 'Surma Tea Traders', type: 'proprietorship', mode: 'conventional', branch: 'SYL', cbs: '2009000103', business: 'Tea wholesale',
    people: [{ role: 'proprietor', name: 'Abdul Mannan', nid: '1982123400005', date_of_birth: '1982-04-12', father_name: 'Abdul Jalil' }],
    cib: 'SMA',
    sanction: { template: 'GENERAL', facilities: [['OD', 8_000_000, 'Trading']], covenant: ['ROUTE_SALES', 'quarterly'], expiresIn: 90, active: true },
    doc: 'inadequate',
  },
  {
    name: 'Al-Noor Fabrics', type: 'partnership', mode: 'islamic', branch: 'GUL', cbs: '2009000104', business: 'Fabric import and distribution',
    people: [{ role: 'partner', name: 'Nurul Amin', nid: '1978123400006', share_percent: 50 }, { role: 'partner', name: 'Selina Begum', nid: '1983123400007', share_percent: 50 }],
    guarantor: 'Nurul Amin', cib: 'STD',
    sanction: { template: 'GENERAL', facilities: [['MURABAHA', 25_000_000, 'Fabric stock purchase'], ['MTR', 15_000_000, 'Import retirement']], security: ['GENERAL_CHARGE', 'hypothecation', 'Fabric stock at Tejgaon warehouse', 45_000_000], covenant: ['INSURANCE_RENEWAL', 'yearly'], expiresIn: 300, active: true },
    doc: 'complete', ssc: 'clean', vault: 'requested',
  },
  {
    name: 'Bismillah Poultry Farm', type: 'proprietorship', mode: 'islamic', branch: 'HO', cbs: '2009000105', business: 'Poultry farming',
    people: [{ role: 'proprietor', name: 'Habibur Rahman', nid: '1986123400008', date_of_birth: '1986-07-01' }],
    cib: 'STD',
    sanction: { template: 'GENERAL', facilities: [['HPSM', 6_000_000, 'Shed and equipment']], expiresIn: 365 },
    doc: 'pending',
  },
  {
    name: 'Padma Pharmaceuticals Ltd.', type: 'company', mode: 'conventional', branch: 'GUL', cbs: '2009000106', business: 'Generic medicines',
    people: [{ role: 'director', name: 'Dr. Tanvir Hossain', nid: '1968123400009', designation: 'Managing Director', share_percent: 80 }],
    guarantor: 'Dr. Tanvir Hossain', cib: 'STD',
    sanction: { template: 'MORTGAGE', facilities: [['TL', 90_000_000, 'New tablet line'], ['BG', 10_000_000, 'Tender security']], security: ['FLAT', 'registered_mortgage', '2,400 sft flat, Gulshan 2', 60_000_000], covenant: ['CURRENT_RATIO', 'half_yearly'], expiresIn: 18, active: true },
    doc: 'draft',
  },
  {
    name: 'Nadia Islam', type: 'individual', mode: 'conventional', branch: 'HO', cbs: '2009000107',
    people: [{ role: 'owner', name: 'Nadia Islam', nid: '1990123400010', date_of_birth: '1990-01-15' }],
    cib: 'NIL',
    sanction: { template: 'GENERAL', facilities: [['SOD', 3_000_000, 'Against FDR']], security: ['CASH', 'lien', 'FDR no. 0042-778 for BDT 3,500,000', 3_500_000], expiresIn: 365, submittedOnly: true },
  },
  {
    name: 'Jamuna Electronics', type: 'proprietorship', mode: 'conventional', branch: 'CTG', business: 'Electronics retail',
    people: [{ role: 'proprietor', name: 'Shahidul Alam', nid: '1979123400011' }],
    cib: 'STD', customer: 'submitted',
  },
  {
    name: 'Green Valley Agro', type: 'company', mode: 'islamic', branch: 'SYL', business: 'Agro processing',
    people: [{ role: 'director', name: 'Faruk Ahmed', nid: '1977123400012', share_percent: 100 }],
    cib: 'STD', customer: 'draft',
  },
  {
    name: 'Rupsha Shipbuilders Ltd.', type: 'company', mode: 'conventional', branch: 'CTG', cbs: '2009000110', business: 'Inland vessel construction',
    people: [{ role: 'director', name: 'Mostafa Kamal', nid: '1965123400013', designation: 'Managing Director', share_percent: 60 }, { role: 'director', name: 'Rehana Kamal', nid: '1969123400014', designation: 'Director', share_percent: 40 }],
    guarantor: 'Mostafa Kamal', cib: 'SS',
    sanction: { template: 'GENERAL', facilities: [['LTR', 35_000_000, 'Steel plate import']], security: ['PARI_PASSU', 'hypothecation', 'Pari-passu charge on plant and machinery', 50_000_000], covenant: ['NO_OTHER_BORROWING', 'one_time'], expiresIn: 9, active: true },
    doc: 'deferred',
  },
];

export interface DemoSummary { branches: string[]; users: string[]; skippedUsers: string[]; customers: number; sanctions: number; checklists: number; sscs: number; vaultFiles: number }

/** Creates the branches and users straight in the database (they are setup, not business data), then everything else through the API. */
export async function loadDemo(knex: Knex, opts: { allowProduction?: boolean; log?: (m: string) => void } = {}): Promise<DemoSummary> {
  const log = opts.log ?? (() => undefined);
  if (process.env.NODE_ENV === 'production' && !opts.allowProduction) throw new Error('Refusing to load demo data with NODE_ENV=production. Pass --allow-production for a UAT server that runs in production mode.');
  if (await knex('setting').where({ key: FLAG }).first()) throw new Error('Demo data is already loaded in this database.');

  const today = bankToday();
  const summary: DemoSummary = { branches: [], users: [], skippedUsers: [], customers: 0, sanctions: 0, checklists: 0, sscs: 0, vaultFiles: 0 };

  for (const b of DEMO_BRANCHES) {
    if (await knex('branch').where({ code: b.code }).first()) continue;
    await knex('branch').insert({ ...b, status: 'verified', verified_at: knex.fn.now() });
    summary.branches.push(b.code);
  }
  const branchId = Object.fromEntries((await knex('branch').select('code', 'id')).map((b) => [b.code, b.id as number]));
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const userId: Record<string, number> = {};
  for (const u of DEMO_USERS) {
    const existing = await knex('app_user').where({ username: u.username }).first();
    if (existing) { summary.skippedUsers.push(u.username); userId[u.username] = existing.id; continue; }
    const [row] = await knex('app_user').insert({
      username: u.username, full_name: u.full_name, designation: u.designation, email: `${u.username}@demo.invalid`,
      password_hash: hash, must_change_password: false, password_changed_at: knex.fn.now(), home_branch_id: branchId[u.branch],
    }).returning('id');
    const g = await knex('user_group').where({ code: u.group }).first();
    if (!g) throw new Error(`Group ${u.group} is missing; load the bank seed first`);
    await knex('user_group_member').insert({ user_id: row.id, group_id: g.id });
    userId[u.username] = row.id;
    summary.users.push(u.username);
  }

  const api = await startInProcessApi(knex);
  try {
    const as = api.as;

    const ids = async (table: string) => Object.fromEntries((await knex(table).select('code', 'id')).map((r) => [r.code, r.id as number]));
    const facilityType = await ids('facility_type');
    const securityType = await ids('security_type');
    const covenantType = await ids('covenant_type');
    const template = await ids('checklist_template');
    const rating = await ids('rating_type');
    const titles = Object.fromEntries((await knex('document_title').select('id', 'code')).map((t) => [t.id, t.code as string]));
    const hasExpiry = new Set((await knex('document_title').where('has_expiry', true).select('id')).map((t) => t.id as number));
    const location = (await knex('vault_location').whereNotNull('verified_at').orderBy('id').first())?.id;

    let seq = 0;
    for (const s of SCENARIOS) {
      seq++;
      const rm = `demo.rm.${s.branch.toLowerCase()}`;
      const bm = `demo.bm.${s.branch.toLowerCase()}`;
      const rmUser = DEMO_USERS.some((u) => u.username === rm) ? rm : 'demo.rm.ho';
      const bmUser = DEMO_USERS.some((u) => u.username === bm) ? bm : 'demo.bm.ho';
      // Sylhet has no demo RM of its own: Head Office staff enter its customers, so the customer is shared with HO.
      const ownBranch = rmUser === rm;
      log(`${s.name}`);

      const customer = await as(rmUser, 'POST', '/customers', {
        name: s.name, customer_type: s.type, banking_mode: s.mode, branch_id: ownBranch ? branchId[s.branch] : branchId.HO,
        branch_ids: ownBranch ? [] : [branchId[s.branch]], cbs_id: s.cbs ?? null, rm_user_id: userId[rmUser],
        address: `${s.name.split(' ')[0]} House, ${DEMO_BRANCHES.find((b) => b.code === s.branch)?.address ?? 'Motijheel, Dhaka'}`,
        phone: `0171100${String(seq).padStart(4, '0')}`, tin: `9000000${String(seq).padStart(5, '0')}`,
        trade_license_no: s.type === 'individual' ? null : `TL/DEMO/${2026}/${1000 + seq}`,
        trade_license_expiry: s.type === 'individual' ? null : addDays(today, 20 + seq * 30),
        business_nature: s.business ?? null,
        people: s.people,
        guarantors: s.guarantor ? [{ kind: 'personal', name: s.guarantor, relationship: 'Director / owner', net_worth: 50_000_000 }] : [],
        ratings: s.type === 'company' ? [{ rating_type_id: rating.ICRR, grade: 'Good', score: 72, rated_on: addDays(today, -350) }] : [],
        cib_reports: [{ subject_name: s.name, inquiry_date: addDays(today, -62), report_date: addDays(today, -60), classification: s.cib, outstanding: 0, overdue: 0, expiry_date: addDays(today, 30 - seq) }],
      });
      summary.customers++;
      if (s.customer === 'draft') continue;
      await as(rmUser, 'POST', `/customers/${customer.id}/submit`, {});
      if (s.customer === 'submitted') continue;
      await as(bmUser, 'POST', `/customers/${customer.id}/verify`, {});
      if (!s.sanction) continue;

      const sp = s.sanction;
      const facilities = sp.facilities.map(([code, limit, purpose], i) => ({
        key: `f${i + 1}`, facility_type_id: facilityType[code], limit_amount: limit, purpose, rate_percent: s.mode === 'islamic' ? null : 11.5,
        tenor_months: code === 'TL' || code === 'HPSM' ? 60 : 12,
        guarantors: s.guarantor && i === 0 ? [{ kind: 'personal', name: s.guarantor, guaranteed_amount: limit }] : [],
      }));
      const sanction = await as(rmUser, 'POST', '/sanctions', {
        customer_id: customer.id, proposal_type: 'new', sanction_ref: `SBAC/${s.branch}/DEMO/${String(seq).padStart(3, '0')}`,
        approval_ref: `CRM/DEMO/${seq}`, approval_date: addDays(today, -50), approving_authority: 'Executive Committee',
        sanction_date: addDays(today, -45), expiry_date: addDays(today, sp.expiresIn), checklist_template_id: template[sp.template],
        facilities,
        securities: sp.security ? [{
          key: 's1', security_type_id: securityType[sp.security[0]], charge_type: sp.security[1], description: sp.security[2],
          market_value: sp.security[3], forced_sale_value: Math.round(sp.security[3] * 0.75), owner_name: s.people[0].name,
          // Valued long ago, so the revaluation reminder has something to show.
          valuation_date: addDays(today, -(3 * 365) + 20 + seq), valuer: 'Demo Surveyors Ltd.', facility_keys: ['f1'],
        }] : [],
        covenants: sp.covenant ? [{ key: 'c1', covenant_type_id: covenantType[sp.covenant[0]], frequency: sp.covenant[1], facility_key: 'f1', first_due_date: addDays(today, sp.covenant[1] === 'one_time' ? 5 : -20) }] : [],
      });
      summary.sanctions++;
      await as(rmUser, 'POST', `/sanctions/${sanction.id}/submit`, {});
      if (sp.submittedOnly) continue;
      await as(bmUser, 'POST', `/sanctions/${sanction.id}/verify`, {});
      if (sp.active) {
        const accounts = Object.fromEntries(facilities.map((f, i) => [f.key, `${s.cbs}${String(i + 1).padStart(3, '0')}`]));
        await as(rmUser, 'POST', `/sanctions/${sanction.id}/activate`, { activation_date: addDays(today, -40), accounts });
        await as(rmUser, 'POST', `/sanctions/${sanction.id}/submit`, {});
        await as(bmUser, 'POST', `/sanctions/${sanction.id}/verify`, {});
      }
      if (!s.doc) continue;

      const doc = await as(rmUser, 'POST', '/documentation', { sanction_id: sanction.id });
      summary.checklists++;
      if (s.doc === 'draft') continue;
      // Annexure-1 titles that expire (e.g. rent receipt) need an expiry date once obtained
      const obtained = (i: Json, ago = 35) => ({ ...i, status: 'obtained', obtained_date: addDays(today, -ago), ...(hasExpiry.has(i.document_title_id as number) ? { expiry_date: addDays(today, 300) } : {}) });
      let held = false;
      const items = (doc.live.items as Json[]).map((i) => {
        const code = titles[i.document_title_id];
        if (s.doc === 'pending') return code === 'SANCTION_ACCEPT' ? obtained(i) : i;
        switch (code) {
          case 'INSURANCE':
            return { ...i, sub_items: [
              { key: `${i.key}-p1`, label: `Fire and RSD policy DEMO/${seq}/2026`, status: 'obtained', obtained_date: addDays(today, -350), expiry_date: addDays(today, 6 + seq) },
              { key: `${i.key}-p2`, label: `Marine cargo policy DEMO/${seq}/M`, status: 'obtained', obtained_date: addDays(today, -100), expiry_date: addDays(today, 200) },
            ] };
          case 'TRADE_LICENSE':
            return { ...obtained(i, 200), expiry_date: addDays(today, 10 + seq * 3) };
          case 'CIB_REPORT':
            return { ...obtained(i, 60), expiry_date: addDays(today, 30 - seq) };
          case 'VALUATION_REPORT':
            return { ...obtained(i, 300), expiry_date: addDays(today, 45) };
          case 'DP_NOTE':
          case 'IGPA':
            if (s.doc === 'deferred' && !held) { held = true; return { ...i, status: 'deferred', deferred_until: addDays(today, 3 + seq), remarks: 'Deferral approved by Head of Branch' }; }
            return obtained(i);
          case 'LETTER_CONTINUITY':
          case 'LEGAL_OPINION':
            if (s.doc === 'inadequate') return { ...i, status: 'inadequate', remarks: 'Stamp duty short; resubmission asked' };
            return obtained(i);
          default:
            return obtained(i);
        }
      });
      await as(rmUser, 'PUT', `/documentation/${doc.id}`, { version: doc.version, items });
      await as(rmUser, 'POST', `/documentation/${doc.id}/submit`, {});
      const verified = await as(bmUser, 'POST', `/documentation/${doc.id}/verify`, {});

      if (s.ssc) {
        const ssc = await as('demo.cad.maker', 'POST', '/ssc', { documentation_id: doc.id, kind: s.ssc, ssc_date: addDays(today, -10) });
        await as('demo.cad.checker', 'POST', `/ssc/${ssc.id}/verify`, {});
        summary.sscs++;
      }
      if (s.vault && location) {
        const keys = (verified.live.items as Json[]).filter((i) => i.status === 'obtained' && !i.parent_item_id).map((i) => i.key as string);
        const file = await as('demo.cad.maker', 'POST', '/vault/files', {
          documentation_id: doc.id, location_id: location, shelf: `Rack ${seq} / Box ${10 + seq}`, description: 'Charge documents (originals)', item_keys: keys, movement_date: addDays(today, -8),
        });
        await as('demo.cad.checker', 'POST', `/vault/movements/${file.movements[0].id}/verify`, {});
        summary.vaultFiles++;
        if (s.vault !== 'in_vault') {
          const req = await as(rmUser, 'POST', `/vault/files/${file.id}/movements`, { type: 'requisition', movement_date: today, purpose: 'Mortgage renewal at the sub-registry office' });
          if (s.vault === 'temp_out') {
            const reqId = (req.movements as Json[]).find((m) => m.type === 'requisition' && m.status !== 'fulfilled')?.id;
            const out = await as('demo.cad.maker', 'POST', `/vault/files/${file.id}/movements`, {
              type: 'temp_out', movement_date: today, handed_to: 'RM, Agrabad Branch', purpose: 'Mortgage renewal at the sub-registry office', expected_return_date: addDays(today, 3), requisition_id: reqId,
            });
            const open = (out.movements as Json[]).find((m) => m.type === 'temp_out' && m.status === 'submitted');
            if (open) await as('demo.cad.checker', 'POST', `/vault/movements/${open.id}/verify`, {});
          }
        }
      }
    }

    await knex('setting').insert({ key: FLAG, description: 'Demo data was loaded (test and UAT only)', value: JSON.stringify({ loaded_at: new Date().toISOString(), users: DEMO_USERS.map((u) => u.username) }) });
    return summary;
  } finally {
    await api.close();
  }
}
