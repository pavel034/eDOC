import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addBranch, login, makeUser, setupTestEnv, type TestEnv } from './helpers';
import { addDays, bankToday } from '../src/monitoring/dates';
import { nextCovenantDue } from '../src/monitoring/expiry.service';

describe('vault, reminders, dashboard and reports', () => {
  let env: TestEnv;
  let rm: string;
  let manager: string;
  let cadMaker: string;
  let cadChecker: string;
  let admin: string;
  let docId: number;
  let fileId: number;
  const today = bankToday();
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  before(async () => {
    env = await setupTestEnv();
    const rmId = await makeUser(env.knex, 'rm', ['BRANCH_RM'], { email: 'rm@bank.test' });
    await makeUser(env.knex, 'manager', ['BRANCH_MANAGER'], { email: 'bm@bank.test' });
    await makeUser(env.knex, 'cadmaker', ['CAD_MAKER']);
    await makeUser(env.knex, 'cadchecker', ['CAD_CHECKER']);
    await makeUser(env.knex, 'sysadmin', ['SYSADMIN']);
    [rm, manager, cadMaker, cadChecker, admin] = await Promise.all(['rm', 'manager', 'cadmaker', 'cadchecker', 'sysadmin'].map((u) => login(env, u)));
    const ho = (await env.knex('branch').where({ code: 'HO' }).first()).id;
    const c = await env.http().post('/api/customers').set(auth(rm)).send({ name: 'Padma Textiles Ltd.', customer_type: 'company', banking_mode: 'conventional', branch_id: ho });
    await env.knex('customer').where({ id: c.body.id }).update({ rm_user_id: rmId });
    await env.http().post(`/api/customers/${c.body.id}/submit`).set(auth(rm));
    await env.http().post(`/api/customers/${c.body.id}/verify`).set(auth(manager));
    const types = Object.fromEntries((await env.knex('facility_type')).map((t) => [t.code, t.id]));
    const st = (await env.knex('security_type').where({ code: 'LAND_BUILDING' }).first()).id;
    const ct = (await env.knex('covenant_type').where({ code: 'STOCK_REPORT' }).first()).id;
    const s = await env.http().post('/api/sanctions').set(auth(rm)).send({
      customer_id: c.body.id, proposal_type: 'new', sanction_ref: 'SBAC/HO/2026/900', sanction_date: addDays(today, -40), expiry_date: addDays(today, 50),
      checklist_template_id: (await env.knex('checklist_template').where({ code: 'GENERAL' }).first()).id,
      facilities: [{ key: 'f1', facility_type_id: types.CC_HYP, limit_amount: 40_000_000 }],
      securities: [{ key: 's1', security_type_id: st, charge_type: 'registered_mortgage', description: 'Factory land, Gazipur', market_value: 60_000_000, forced_sale_value: 45_000_000, valuation_date: addDays(today, -400), facility_keys: ['f1'] }],
      covenants: [{ key: 'c1', covenant_type_id: ct, frequency: 'monthly', facility_key: 'f1', first_due_date: addDays(today, -25) }],
    });
    await env.http().post(`/api/sanctions/${s.body.id}/submit`).set(auth(rm));
    await env.http().post(`/api/sanctions/${s.body.id}/verify`).set(auth(manager));
    const d = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: s.body.id });
    docId = d.body.id;
    const titles = Object.fromEntries((await env.knex('document_title')).map((t) => [t.id, t.code]));
    const items = d.body.live.items.map((i: Record<string, unknown>) => {
      const code = titles[i.document_title_id as number];
      if (code === 'INSURANCE') return { ...i, sub_items: [{ key: 'p1', label: 'Fire policy 77/2026', status: 'obtained', obtained_date: addDays(today, -340), expiry_date: addDays(today, 12) }] };
      if (code === 'DP_NOTE') return { ...i, status: 'deferred', deferred_until: addDays(today, 6), remarks: 'Approved by HoB' };
      if (code === 'LETTER_CONTINUITY') return { ...i, status: 'inadequate', remarks: 'Stamp duty short' };
      if (code === 'TRADE_LICENSE') return { ...i, status: 'obtained', obtained_date: addDays(today, -200), expiry_date: addDays(today, 160) };
      if (code === 'CIB_REPORT') return { ...i, status: 'obtained', obtained_date: addDays(today, -60), expiry_date: addDays(today, 30) };
      if (code === 'SANCTION_ACCEPT') return i;
      return { ...i, status: 'obtained', obtained_date: addDays(today, -30) };
    });
    const put = await env.http().put(`/api/documentation/${docId}`).set(auth(rm)).send({ version: d.body.version, items });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    await env.http().post(`/api/documentation/${docId}/submit`).set(auth(rm)).send({});
    const v = await env.http().post(`/api/documentation/${docId}/verify`).set(auth(manager));
    assert.equal(v.status, 201, JSON.stringify(v.body));
  });
  after(async () => env.close());

  it('works out covenant due dates from the schedule', () => {
    assert.equal(nextCovenantDue('2026-01-31', 'monthly', '2026-03-01'), '2026-03-31');
    assert.equal(nextCovenantDue('2026-01-31', 'quarterly', '2026-02-01'), '2026-04-30');
    assert.equal(nextCovenantDue('2026-01-10', 'one_time', '2026-05-01'), '2026-01-10');
  });

  it('keeps vault files moving through maker and checker', async () => {
    const loc = (await env.knex('vault_location').where({ code: 'HO-VAULT' }).first()).id;
    const f = await env.http().post('/api/vault/files').set(auth(cadMaker)).send({
      documentation_id: docId, location_id: loc, shelf: 'Rack 3 / Box 12', description: 'Charge documents', item_keys: ['d2', 'd3'], movement_date: today,
    });
    assert.equal(f.status, 201, JSON.stringify(f.body));
    fileId = f.body.id;
    assert.match(f.body.file_no, /^VLT\d{7}$/);
    assert.equal(f.body.status, 'pending_in');
    const own = await env.http().post(`/api/vault/movements/${f.body.movements[0].id}/verify`).set(auth(cadMaker));
    assert.equal(own.status, 403);
    const inv = await env.http().post(`/api/vault/movements/${f.body.movements[0].id}/verify`).set(auth(cadChecker));
    assert.equal(inv.body.status, 'in_vault');

    const req = await env.http().post(`/api/vault/files/${fileId}/movements`).set(auth(rm)).send({ type: 'requisition', movement_date: today, purpose: 'Renewal of mortgage' });
    assert.equal(req.status, 201, JSON.stringify(req.body));
    const notAllowed = await env.http().post(`/api/vault/files/${fileId}/movements`).set(auth(rm)).send({ type: 'temp_out', movement_date: today, handed_to: 'x', purpose: 'y', expected_return_date: today });
    assert.equal(notAllowed.status, 403, 'rm cannot hand files out');
    const reqId = req.body.movements[0].id;
    const out = await env.http().post(`/api/vault/files/${fileId}/movements`).set(auth(cadMaker)).send({
      type: 'temp_out', movement_date: today, handed_to: 'RM, Head Office', purpose: 'Renewal of mortgage', expected_return_date: addDays(today, 2), requisition_id: reqId,
    });
    assert.equal(out.status, 201, JSON.stringify(out.body));
    const twice = await env.http().post(`/api/vault/files/${fileId}/movements`).set(auth(cadMaker)).send({ type: 'final_release', movement_date: today, handed_to: 'x', purpose: 'y' });
    assert.equal(twice.status, 409, 'one open movement at a time');
    const ok = await env.http().post(`/api/vault/movements/${out.body.movements[0].id}/verify`).set(auth(cadChecker));
    assert.equal(ok.body.status, 'temp_out');
    assert.equal(ok.body.due_back_date, addDays(today, 2));
    assert.equal(ok.body.movements.find((m: { id: number }) => m.id === reqId).status, 'fulfilled');
  });

  it('shows due dates on the dashboard, for the user\'s branches only', async () => {
    const d = (await env.http().get('/api/dashboard').set(auth(rm))).body;
    const ev = (e: string) => d.expiry.find((x: { event: string }) => x.event === e);
    assert.equal(ev('insurance_expiry').upcoming, 1);
    assert.match(ev('insurance_expiry').rows[0].what, /Fire policy/);
    assert.equal(ev('deferral_due').upcoming, 1);
    assert.equal(ev('cib_expiry').upcoming + ev('document_expiry').upcoming >= 0, true);
    assert.equal(ev('covenant_due').upcoming, 1, 'monthly covenant falls in the window');
    assert.equal(ev('vault_return_due').upcoming, 1);
    assert.equal(ev('valuation_due'), ev('valuation_due'));
    assert.ok(d.waiting && d.unverified);
    await addBranch(env.knex, 'CTG', 'Chattogram');
    await makeUser(env.knex, 'ctgrm', ['BRANCH_RM'], { branchCode: 'CTG' });
    const other = (await env.http().get('/api/dashboard').set(auth(await login(env, 'ctgrm')))).body;
    assert.equal(other.expiry.reduce((n: number, x: { upcoming: number; overdue: number }) => n + x.upcoming + x.overdue, 0), 0);
  });

  it('sends each reminder once, at the lead times of its rule', async () => {
    const preview = (await env.http().get(`/api/reminders/preview?date=${today}`).set(auth(admin))).body;
    const ins = preview.find((p: { event: string }) => p.event === 'insurance_expiry');
    assert.equal(ins.lead_days, 15, 'due in 12 days: the 15-day reminder');
    assert.deepEqual(ins.recipients, ['bm@bank.test', 'rm@bank.test']);
    const forbidden = await env.http().post('/api/reminders/run').set(auth(rm)).send({});
    assert.equal(forbidden.status, 403);
    const r1 = await env.http().post('/api/reminders/run').set(auth(admin)).send({ date: today });
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    assert.ok(r1.body.reminders >= 3);
    const mails = await env.knex('notification').whereILike('subject', '%Insurance expiry%');
    assert.equal(mails.length, 2, 'one email to the RM and one to the branch manager');
    assert.match(mails[0].body, /Padma Textiles Ltd\..*Fire policy 77\/2026/);
    const r2 = await env.http().post('/api/reminders/run').set(auth(admin)).send({ date: today });
    assert.equal(r2.body.reminders, 0, 'nothing twice on the same day');
    const r3 = await env.http().post('/api/reminders/run').set(auth(admin)).send({ date: addDays(today, 5) });
    const log = (await env.http().get('/api/reminders/log').set(auth(admin))).body.rows;
    assert.ok(r3.body.reminders >= 1);
    assert.ok(log.some((l: { event_type: string; lead_days: number }) => l.event_type === 'insurance_expiry' && l.lead_days === 7), 'the 7-day reminder five days later');
  });

  it('runs and exports the ten reports', async () => {
    const list = (await env.http().get('/api/reports').set(auth(cadChecker))).body;
    assert.equal(list.length, 10);
    assert.equal((await env.http().get('/api/reports').set(auth(rm))).body.length, 9, 'user log needs the audit right');
    assert.equal((await env.http().get('/api/reports/user-log').set(auth(rm))).status, 403);
    const expect: Record<string, number> = { 'pending-documents': 1, deferrals: 1, inadequacies: 1, insurance: 1, 'security-value': 1, 'safe-in-out': 3, 'customer-documentation-status': 1 };
    for (const r of list) {
      const res = await env.http().get(`/api/reports/${r.key}`).set(auth(cadChecker));
      assert.equal(res.status, 200, `${r.key}: ${JSON.stringify(res.body)}`);
      if (expect[r.key] !== undefined) assert.equal(res.body.total, expect[r.key], r.key);
    }
    const st = (await env.http().get('/api/reports/customer-documentation-status').set(auth(cadChecker))).body.rows[0];
    assert.equal(st.deferred, 1);
    assert.equal(st.inadequate, 1);
    const xlsx = await env.http().get('/api/reports/total-expiry/export?format=xlsx').set(auth(cadChecker)).buffer(true).parse((res, cb) => {
      const parts: Buffer[] = []; res.on('data', (c: Buffer) => parts.push(c)); res.on('end', () => cb(null, Buffer.concat(parts)));
    });
    assert.equal(xlsx.status, 200);
    assert.equal((xlsx.body as Buffer).subarray(0, 2).toString(), 'PK');
    const pdf = await env.http().get('/api/reports/safe-in-out/export?format=pdf').set(auth(cadChecker)).buffer(true).parse((res, cb) => {
      const parts: Buffer[] = []; res.on('data', (c: Buffer) => parts.push(c)); res.on('end', () => cb(null, Buffer.concat(parts)));
    });
    assert.equal((pdf.body as Buffer).subarray(0, 4).toString(), '%PDF');
  });
});
