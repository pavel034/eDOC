import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { login, makeUser, setupTestEnv, type TestEnv } from './helpers';

describe('sanctions', () => {
  let env: TestEnv;
  let rm: string;
  let manager: string;
  let customerId: number;
  let types: Record<string, number>;
  let securityType: number;
  let covenantType: number;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  before(async () => {
    env = await setupTestEnv();
    await makeUser(env.knex, 'rm', ['BRANCH_RM']);
    await makeUser(env.knex, 'manager', ['BRANCH_MANAGER']);
    rm = await login(env, 'rm');
    manager = await login(env, 'manager');
    const ho = (await env.knex('branch').where({ code: 'HO' }).first()).id;
    const c = await env.http().post('/api/customers').set(auth(rm)).send({
      name: 'Rupali Agro Processing Ltd.', customer_type: 'company', banking_mode: 'conventional', branch_id: ho,
    });
    customerId = c.body.id;
    types = Object.fromEntries((await env.knex('facility_type')).map((t) => [t.code, t.id]));
    securityType = (await env.knex('security_type').where({ code: 'LAND_BUILDING' }).first()).id;
    covenantType = (await env.knex('covenant_type').where({ code: 'STOCK_REPORT' }).first()).id;
  });
  after(async () => env.close());

  const sanction = () => ({
    customer_id: customerId, proposal_type: 'new', approval_ref: 'HO/CRM/2026/101', approval_date: '2026-11-20', approving_authority: 'Executive Committee',
    sanction_ref: 'SBAC/HO/2026/555', sanction_date: '2026-12-01', expiry_date: '2027-11-30',
    facilities: [
      { key: 'f1', facility_type_id: types.CC_HYP, limit_amount: 50_000_000, rate_percent: 11.5, expiry_date: '2027-11-30', is_revolving: true,
        guarantors: [{ kind: 'personal', name: 'Abdul Karim', nid: '1990123456789', guaranteed_amount: 50_000_000 }] },
      { key: 'f2', parent_key: 'f1', facility_type_id: types.LTR, limit_amount: 20_000_000 },
      { key: 'f3', facility_type_id: types.TL, limit_amount: 30_000_000, tenor_months: 60 },
    ],
    securities: [
      { key: 's1', security_type_id: securityType, charge_type: 'registered_mortgage', description: '20 decimals land with factory building, Savar',
        market_value: 90_000_000, forced_sale_value: 70_000_000, valuation_date: '2026-10-15', facility_keys: ['f1', 'f3'] },
    ],
    covenants: [{ key: 'c1', covenant_type_id: covenantType, frequency: 'monthly', facility_key: 'f1', first_due_date: '2027-01-10' }],
  });

  it('will not verify a sanction before its customer is verified', async () => {
    const s = await env.http().post('/api/sanctions').set(auth(rm)).send(sanction());
    assert.equal(s.status, 201, JSON.stringify(s.body));
    assert.match(s.body.sanction_no, /^SAN\d{7}$/);
    await env.http().post(`/api/sanctions/${s.body.id}/submit`).set(auth(rm));
    const v = await env.http().post(`/api/sanctions/${s.body.id}/verify`).set(auth(manager));
    assert.equal(v.status, 400);
    assert.match(v.body.message, /customer/);
    // now verify the customer and the sanction
    await env.http().post(`/api/customers/${customerId}/submit`).set(auth(rm));
    await env.http().post(`/api/customers/${customerId}/verify`).set(auth(manager));
    const ok = await env.http().post(`/api/sanctions/${s.body.id}/verify`).set(auth(manager));
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'verified');
    assert.equal(ok.body.lifecycle, 'sanctioned');
    assert.equal(ok.body.live.facilities.length, 3);
    assert.equal(ok.body.live.facilities[1].parent_key, 'f1');
    assert.deepEqual(ok.body.live.securities[0].facility_keys, ['f1', 'f3']);
    assert.equal(ok.body.live.covenants[0].facility_key, 'f1');
    assert.equal(ok.body.live.facilities[0].guarantors[0].name, 'Abdul Karim');
  });

  it('checks limits, keys and banking mode', async () => {
    const bad = (patch: (s: ReturnType<typeof sanction>) => void) => {
      const s = sanction();
      patch(s);
      return env.http().post('/api/sanctions').set(auth(rm)).send(s);
    };
    assert.equal((await bad((s) => { s.facilities[1].limit_amount = 60_000_000; })).status, 400, 'inner above main');
    assert.equal((await bad((s) => { s.facilities[1].parent_key = 'zz'; })).status, 400, 'missing parent');
    assert.equal((await bad((s) => { s.securities[0].facility_keys = ['f9']; })).status, 400, 'security to unknown facility');
    assert.equal((await bad((s) => { s.facilities[0].facility_type_id = types.MURABAHA; })).status, 400, 'Islamic product for a conventional customer');
    assert.equal((await bad((s) => { s.expiry_date = '2026-01-01'; })).status, 400, 'expiry before sanction');
    assert.equal((await bad((s) => { s.facilities = []; })).status, 400, 'no facilities');
  });

  it('holds a change to a verified sanction and keeps facility ids stable', async () => {
    const id = (await env.http().get('/api/sanctions').set(auth(rm))).body.rows[0].id;
    const ids = await env.knex('facility').where({ sanction_id: id }).orderBy('key').pluck('id');
    const s = sanction();
    s.facilities[2].limit_amount = 35_000_000;
    s.facilities.push({ key: 'f4', facility_type_id: types.LC, limit_amount: 10_000_000 } as never);
    const ch = await env.http().put(`/api/sanctions/${id}`).set(auth(rm)).send(s);
    assert.equal(ch.status, 200, JSON.stringify(ch.body));
    assert.equal(ch.body.live.facilities[2].limit_amount, 30_000_000, 'live unchanged');
    await env.http().post(`/api/sanctions/${id}/submit`).set(auth(rm));
    const ok = await env.http().post(`/api/sanctions/${id}/verify`).set(auth(manager));
    assert.equal(ok.body.live.facilities[2].limit_amount, 35_000_000);
    const after = await env.knex('facility').where({ sanction_id: id }).orderBy('key').pluck('id');
    assert.deepEqual(after.slice(0, 3), ids, 'existing facilities keep their ids');
    assert.equal(after.length, 4);
  });

  it('activates only with the real CBS customer ID, through maker/checker', async () => {
    const id = (await env.http().get('/api/sanctions').set(auth(rm))).body.rows[0].id;
    const noCbs = await env.http().post(`/api/sanctions/${id}/activate`).set(auth(rm)).send({ activation_date: '2026-12-05', accounts: { f1: '0101', f3: '0103', f4: '0104' } });
    assert.equal(noCbs.status, 400);
    assert.match(noCbs.body.message, /temporary ID/);

    // Give the customer its CBS ID through a verified change.
    const cust = (await env.http().get(`/api/customers/${customerId}`).set(auth(rm))).body;
    await env.http().put(`/api/customers/${customerId}`).set(auth(rm)).send({ ...cust.live, cbs_id: '1001000001' });
    await env.http().post(`/api/customers/${customerId}/submit`).set(auth(rm));
    await env.http().post(`/api/customers/${customerId}/verify`).set(auth(manager));

    const missing = await env.http().post(`/api/sanctions/${id}/activate`).set(auth(rm)).send({ activation_date: '2026-12-05', accounts: { f1: '0101' } });
    assert.equal(missing.status, 400, 'every main facility needs an account');

    const req = await env.http().post(`/api/sanctions/${id}/activate`).set(auth(rm)).send({ activation_date: '2026-12-05', accounts: { f1: '0101', f3: '0103', f4: '0104' } });
    assert.equal(req.status, 201, JSON.stringify(req.body));
    assert.equal(req.body.lifecycle, 'sanctioned');
    await env.http().post(`/api/sanctions/${id}/submit`).set(auth(rm));
    const ok = await env.http().post(`/api/sanctions/${id}/verify`).set(auth(manager));
    assert.equal(ok.body.lifecycle, 'active');
    assert.equal(ok.body.activation_date, '2026-12-05');
    assert.equal(ok.body.live.facilities.find((f: { key: string }) => f.key === 'f1').cbs_account_no, '0101');

    const change = await env.http().put(`/api/sanctions/${id}`).set(auth(rm)).send(sanction());
    assert.equal(change.status, 400, 'an active sanction is not edited');
  });

  it('closes through maker/checker and audits each step', async () => {
    const id = (await env.http().get('/api/sanctions').set(auth(rm))).body.rows[0].id;
    await env.http().post(`/api/sanctions/${id}/close`).set(auth(rm)).send({ close_date: '2026-12-20', reason: 'Fully adjusted' });
    await env.http().post(`/api/sanctions/${id}/submit`).set(auth(rm));
    const self = await env.http().post(`/api/sanctions/${id}/verify`).set(auth(rm));
    assert.equal(self.status, 403);
    const ok = await env.http().post(`/api/sanctions/${id}/verify`).set(auth(manager));
    assert.equal(ok.body.lifecycle, 'closed');
    assert.equal(ok.body.close_reason, 'Fully adjusted');
    const actions = await env.knex('audit_log').where({ entity: 'sanction', entity_id: String(id) }).orderBy('id').pluck('action');
    assert.deepEqual(actions, [
      'create', 'submit', 'verify', 'update', 'submit', 'verify', 'request_activation', 'submit', 'verify_activation', 'request_close', 'submit', 'verify_close',
    ]);
  });

  it('shows sanctions only to branches that can see the customer', async () => {
    const [b] = await env.knex('branch').insert({ code: 'GUL', name: 'Gulshan', status: 'verified', verified_at: env.knex.fn.now() }).returning('id');
    void b;
    await makeUser(env.knex, 'gul.rm', ['BRANCH_RM'], { branchCode: 'GUL' });
    const g = await login(env, 'gul.rm');
    assert.equal((await env.http().get('/api/sanctions').set(auth(g))).body.total, 0);
    const res = await env.http().post('/api/sanctions').set(auth(g)).send(sanction());
    assert.equal(res.status, 400, 'cannot enter a sanction for a customer it cannot see');
  });
});
