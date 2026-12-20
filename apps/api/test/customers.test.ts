import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addBranch, login, makeUser, setupTestEnv, type TestEnv } from './helpers';

describe('customers', () => {
  let env: TestEnv;
  let rm: string;
  let manager: string;
  let ho: number;
  let gulshan: number;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  before(async () => {
    env = await setupTestEnv();
    ho = (await env.knex('branch').where({ code: 'HO' }).first()).id;
    gulshan = await addBranch(env.knex, 'GUL', 'Gulshan');
    await makeUser(env.knex, 'rm', ['BRANCH_RM']);
    await makeUser(env.knex, 'manager', ['BRANCH_MANAGER']);
    rm = await login(env, 'rm');
    manager = await login(env, 'manager');
  });
  after(async () => env.close());

  const base = () => ({
    name: 'Mitali Traders', customer_type: 'proprietorship', banking_mode: 'conventional', branch_id: ho,
    tin: '987654321098', trade_license_no: 'NCC/2025/5566', trade_license_expiry: '2026-12-31',
    people: [{ role: 'proprietor', name: 'Mohammad Hasan', nid: '1985111222333' }],
    guarantors: [{ kind: 'personal', name: 'Rahim Uddin', nid: '1980123456789', relationship: 'Brother' }],
  });

  it('fetches a customer from the core banking stand-in', async () => {
    const res = await env.http().get('/api/cbs/customers/1001000002').set(auth(rm));
    assert.equal(res.status, 200);
    assert.equal(res.body.adapter, 'mock');
    assert.equal(res.body.customer.name, 'Mitali Traders');
    assert.equal(res.body.customer.branch_id, ho);
    const none = await env.http().get('/api/cbs/customers/999').set(auth(rm));
    assert.equal(none.body.found, false);
    assert.equal((await env.http().get('/api/cbs/customers/1001000002').set(auth(manager))).status, 403);
  });

  it('takes a new customer from draft through maker/checker to verified', async () => {
    const created = await env.http().post('/api/customers').set(auth(rm)).send({ ...base(), cbs_id: '1001000002' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.match(created.body.customer_no, /^CUS\d{7}$/);
    assert.equal(created.body.status, 'draft');
    assert.equal(created.body.live.people[0].name, 'Mohammad Hasan');
    const id = created.body.id;

    assert.equal((await env.http().post(`/api/customers/${id}/verify`).set(auth(manager))).status, 400, 'drafts are not verifiable');
    const sub = await env.http().post(`/api/customers/${id}/submit`).set(auth(rm)).send({ version: created.body.version });
    assert.equal(sub.body.status, 'submitted');
    assert.equal((await env.http().put(`/api/customers/${id}`).set(auth(rm)).send(base())).status, 409, 'locked while waiting');

    const ok = await env.http().post(`/api/customers/${id}/verify`).set(auth(manager)).send({ version: sub.body.version });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'verified');
    assert.ok(ok.body.verified_at);
  });

  it('keeps the verified record live while a change waits, then applies it', async () => {
    const list = await env.http().get('/api/customers?q=Mitali').set(auth(rm));
    const id = list.body.rows[0].id;
    const cur = (await env.http().get(`/api/customers/${id}`).set(auth(rm))).body;
    const change = await env.http().put(`/api/customers/${id}`).set(auth(rm))
      .send({ ...base(), cbs_id: '1001000002', phone: '01711111111', version: cur.version });
    assert.equal(change.status, 200, JSON.stringify(change.body));
    assert.equal(change.body.live.phone, null, 'live record unchanged');
    assert.equal(change.body.pending.phone, '01711111111');
    assert.equal(change.body.status, 'draft');

    await env.http().post(`/api/customers/${id}/submit`).set(auth(rm));
    const rej = await env.http().post(`/api/customers/${id}/reject`).set(auth(manager)).send({ reason: 'Wrong phone' });
    assert.equal(rej.body.status, 'rejected');
    assert.equal(rej.body.pending.phone, '01711111111', 'maker work kept for correction');

    const fixed = await env.http().put(`/api/customers/${id}`).set(auth(rm)).send({ ...base(), cbs_id: '1001000002', phone: '01722222222' });
    assert.equal(fixed.body.pending.phone, '01722222222');
    await env.http().post(`/api/customers/${id}/submit`).set(auth(rm));
    const ok = await env.http().post(`/api/customers/${id}/verify`).set(auth(manager));
    assert.equal(ok.body.live.phone, '01722222222');
    assert.equal(ok.body.pending, null);

    const audit = await env.knex('audit_log').where({ entity: 'customer', entity_id: String(id) }).orderBy('id').pluck('action');
    assert.deepEqual(audit, ['create', 'submit', 'verify', 'update', 'submit', 'reject', 'update', 'submit', 'verify']);
  });

  it('stops the maker from verifying their own customer', async () => {
    await makeUser(env.knex, 'both', ['BRANCH_RM', 'BRANCH_MANAGER']);
    const both = await login(env, 'both');
    const c = await env.http().post('/api/customers').set(auth(both)).send({ ...base(), name: 'Self Check Ltd', customer_type: 'company', people: [], tin: null, trade_license_no: null });
    await env.http().post(`/api/customers/${c.body.id}/submit`).set(auth(both));
    const res = await env.http().post(`/api/customers/${c.body.id}/verify`).set(auth(both));
    assert.equal(res.status, 403);
  });

  it('refuses a second customer with the same CBS ID and finds possible duplicates', async () => {
    const dup = await env.http().post('/api/customers').set(auth(rm)).send({ ...base(), cbs_id: '1001000002' });
    assert.equal(dup.status, 409);
    const d = await env.http().get('/api/customers/duplicates?tin=987654321098').set(auth(rm));
    assert.equal(d.body.length, 1);
    const byNid = await env.http().get('/api/customers/duplicates?nid=1985111222333').set(auth(rm));
    assert.equal(byNid.body.length, 1);
  });

  it('validates codes, ratings and the record itself', async () => {
    const sector = await env.knex('code_type').where({ code: 'SEGMENT' }).first();
    const sme = await env.knex('code_value').where({ code_type_id: sector.id, code: 'SME' }).first();
    const other = await env.knex('code_value').whereNot({ code_type_id: sector.id }).first();
    const icrr = await env.knex('rating_type').where({ code: 'ICRR' }).first();

    const badCode = await env.http().post('/api/customers').set(auth(rm))
      .send({ ...base(), name: 'X', codes: [{ code_type_id: sector.id, code_value_id: other.id }] });
    assert.equal(badCode.status, 400);
    const badGrade = await env.http().post('/api/customers').set(auth(rm))
      .send({ ...base(), name: 'X', ratings: [{ rating_type_id: icrr.id, grade: 'Superb', rated_on: '2026-01-01' }] });
    assert.equal(badGrade.status, 400);
    const noProprietor = await env.http().post('/api/customers').set(auth(rm)).send({ ...base(), name: 'X', people: [] });
    assert.equal(noProprietor.status, 400);
    const badNid = await env.http().post('/api/customers').set(auth(rm))
      .send({ ...base(), name: 'X', people: [{ role: 'proprietor', name: 'A', nid: '12' }] });
    assert.equal(badNid.status, 400);

    const ok = await env.http().post('/api/customers').set(auth(rm)).send({
      ...base(), name: 'Coded Ltd', tin: '111', trade_license_no: null,
      codes: [{ code_type_id: sector.id, code_value_id: sme.id }],
      ratings: [{ rating_type_id: icrr.id, grade: 'Good', rated_on: '2026-03-01' }],
      cib_reports: [{ subject_name: 'Coded Ltd', report_date: '2026-03-05', classification: 'STD', expiry_date: '2026-06-05' }],
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.live.ratings[0].valid_until, '2027-03-01', 'validity from the rating type');
    assert.equal(ok.body.live.cib_reports[0].classification, 'STD');
  });

  it('shows each branch only its own customers', async () => {
    await makeUser(env.knex, 'gul.rm', ['BRANCH_RM'], { branchCode: 'GUL' });
    const g = await login(env, 'gul.rm');
    const list = await env.http().get('/api/customers').set(auth(g));
    assert.equal(list.body.total, 0);
    const hoCustomer = (await env.http().get('/api/customers?q=Mitali').set(auth(rm))).body.rows[0];
    assert.equal((await env.http().get(`/api/customers/${hoCustomer.id}`).set(auth(g))).status, 404);
    const elsewhere = await env.http().post('/api/customers').set(auth(g)).send({ ...base(), name: 'Wrong Branch', branch_id: ho });
    assert.equal(elsewhere.status, 403);

    // A customer that also banks at Gulshan becomes visible there.
    const multi = await env.http().post('/api/customers').set(auth(rm)).send({ ...base(), name: 'Multi Branch Co', tin: '222', trade_license_no: null, branch_ids: [gulshan] });
    assert.equal(multi.status, 201);
    const after = await env.http().get('/api/customers').set(auth(g));
    assert.deepEqual(after.body.rows.map((r: { name: string }) => r.name), ['Multi Branch Co']);
  });

  it('lets the maker withdraw, discard and delete unfinished work', async () => {
    const c = await env.http().post('/api/customers').set(auth(rm)).send({ ...base(), name: 'Temp Co', tin: '333', trade_license_no: null });
    await env.http().post(`/api/customers/${c.body.id}/submit`).set(auth(rm));
    const w = await env.http().post(`/api/customers/${c.body.id}/withdraw`).set(auth(rm));
    assert.equal(w.body.status, 'draft');
    assert.equal((await env.http().delete(`/api/customers/${c.body.id}`).set(auth(rm))).status, 200);

    const verified = (await env.http().get('/api/customers?q=Mitali').set(auth(rm))).body.rows[0];
    assert.equal((await env.http().delete(`/api/customers/${verified.id}`).set(auth(rm))).status, 400);
    await env.http().put(`/api/customers/${verified.id}`).set(auth(rm)).send({ ...base(), cbs_id: '1001000002', phone: '019' });
    const d = await env.http().post(`/api/customers/${verified.id}/discard`).set(auth(rm));
    assert.equal(d.body.status, 'verified');
    assert.equal(d.body.pending, null);
    assert.equal(d.body.live.phone, '01722222222');
  });
});
