import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { login, makeUser, setupTestEnv, type TestEnv } from './helpers';
import { parseCsv } from '../src/db/seed';

describe('reference lists from the CRM policy and SBS guidelines', () => {
  let env: TestEnv;
  let rm: string;
  let manager: string;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  before(async () => {
    env = await setupTestEnv();
    await env.knex('setting').where({ key: 'checklist.auto_templates' }).update({ value: JSON.stringify(true) });
    await makeUser(env.knex, 'rm', ['BRANCH_RM']);
    await makeUser(env.knex, 'manager', ['BRANCH_MANAGER']);
    [rm, manager] = await Promise.all([login(env, 'rm'), login(env, 'manager')]);
  });
  after(async () => env.close());

  it('reads CSV with quotes, commas and line breaks', () => {
    assert.deepEqual(parseCsv('\uFEFFcode,name\r\n1,"Food, ""fresh""\nand dry"\n\n2,Plain\n'), [{ code: '1', name: 'Food, "fresh"\nand dry' }, { code: '2', name: 'Plain' }]);
  });

  it('loads every SBS code list in full', async () => {
    const counts = Object.fromEntries((await env.knex('code_value as v').join('code_type as t', 't.id', 'v.code_type_id').groupBy('t.code').select('t.code').count('* as n'))
      .map((r) => [r.code, Number(r.n)]));
    assert.deepEqual(
      { SECTOR: counts.SECTOR, ECON_PURPOSE: counts.ECON_PURPOSE, SECURITY_CODE: counts.SECURITY_CODE, LOAN_CLASS: counts.LOAN_CLASS, BILLS: counts.BILLS, SME: counts.SME, PRODUCT: counts.PRODUCT, ID_TYPE: counts.ID_TYPE, GENDER: counts.GENDER, NATURE_OF_LOAN: counts.NATURE_OF_LOAN, FINANCING_INDICATOR: counts.FINANCING_INDICATOR },
      { SECTOR: 773, ECON_PURPOSE: 148, SECURITY_CODE: 20, LOAN_CLASS: 7, BILLS: 25, SME: 15, PRODUCT: 4, ID_TYPE: 6, GENDER: 6, NATURE_OF_LOAN: 9, FINANCING_INDICATOR: 7 },
    );
    const rice = await env.knex('code_value as v').join('code_type as t', 't.id', 'v.code_type_id').where({ 't.code': 'ECON_PURPOSE', 'v.code': '1101' }).first('v.name', 'v.group_path', 'v.verified_at');
    assert.match(rice.name, /^Food Crops/);
    assert.match(rice.group_path, /Agriculture/);
    assert.ok(rice.verified_at);
  });

  it('builds a checklist from the Annexure-1 documents that apply to the borrower, facilities and securities', async () => {
    const ho = (await env.knex('branch').where({ code: 'HO' }).first()).id;
    const c = await env.http().post('/api/customers').set(auth(rm)).send({ name: 'Annexure Test Ltd.', customer_type: 'company', banking_mode: 'conventional', branch_id: ho });
    await env.http().post(`/api/customers/${c.body.id}/submit`).set(auth(rm));
    await env.http().post(`/api/customers/${c.body.id}/verify`).set(auth(manager));
    const id = async (table: string, code: string) => (await env.knex(table).where({ code }).first()).id;
    const s = await env.http().post('/api/sanctions').set(auth(rm)).send({
      customer_id: c.body.id, proposal_type: 'new', sanction_ref: 'SBAC/ANX/1', sanction_date: '2026-12-01',
      facilities: [{ key: 'f1', facility_type_id: await id('facility_type', 'CC_HYP'), limit_amount: 10_000_000 }, { key: 'f2', facility_type_id: await id('facility_type', 'TL'), limit_amount: 5_000_000 }],
      securities: [{ key: 's1', security_type_id: await id('security_type', 'LAND_BUILDING'), charge_type: 'registered_mortgage', description: 'Land', facility_keys: ['f2'] }],
    });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    await env.http().post(`/api/sanctions/${s.body.id}/submit`).set(auth(rm));
    await env.http().post(`/api/sanctions/${s.body.id}/verify`).set(auth(manager));
    const d = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: s.body.id });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    const titles = Object.fromEntries((await env.knex('document_title')).map((t) => [t.id, t.code]));
    const lines = Object.fromEntries((d.body.live.items as Array<{ document_title_id: number; facility_keys: string[] }>).map((i) => [titles[i.document_title_id], i.facility_keys]));
    assert.deepEqual(lines.DP_NOTE, ['f1', 'f2'], 'general document covers every facility');
    assert.deepEqual(lines.ANX_A4_4, ['f1', 'f2'], 'certificate of incorporation for a limited company');
    assert.equal(lines.ANX_A2_2, undefined, 'no proprietorship documents');
    assert.deepEqual(lines.LETTER_HYPOTHECATION, ['f1'], 'CC (Hypo) documents cover the CC only');
    assert.deepEqual(lines.ANX_B7_1, ['f2'], 'term loan agreement covers the term loan only');
    assert.deepEqual(lines.MORTGAGE_DEED, ['f2'], 'mortgage documents cover the facility the land secures');
    assert.equal(new Set(Object.keys(lines)).size, d.body.live.items.length, 'each document once');
    assert.ok(d.body.live.items.length > 50);
  });
});
