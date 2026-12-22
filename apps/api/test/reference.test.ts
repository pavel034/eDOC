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

  it('builds a checklist from the Annexure-1 documents, grouped as general, borrower, facility-wise and collateral-wise', async () => {
    const ho = (await env.knex('branch').where({ code: 'HO' }).first()).id;
    const c = await env.http().post('/api/customers').set(auth(rm)).send({ name: 'Annexure Test Ltd.', customer_type: 'company', banking_mode: 'conventional', branch_id: ho });
    await env.http().post(`/api/customers/${c.body.id}/submit`).set(auth(rm));
    await env.http().post(`/api/customers/${c.body.id}/verify`).set(auth(manager));
    const id = async (table: string, code: string) => (await env.knex(table).where({ code }).first()).id;
    const sanction = async (ref: string, renewal = false, template?: number, keepLand = 'Land at Gulshan') => {
      const land = await id('security_type', 'LAND_BUILDING');
      const s = await env.http().post('/api/sanctions').set(auth(rm)).send({
        customer_id: c.body.id, proposal_type: renewal ? 'renewal' : 'new', sanction_ref: ref, checklist_template_id: template, sanction_date: '2026-12-01',
        facilities: renewal
          ? [{ key: 'f1', facility_type_id: await id('facility_type', 'CC_HYP'), limit_amount: 12_000_000 }]
          : [{ key: 'f1', facility_type_id: await id('facility_type', 'CC_HYP'), limit_amount: 10_000_000 }, { key: 'f2', facility_type_id: await id('facility_type', 'TL'), limit_amount: 5_000_000 }],
        securities: renewal
          ? [{ key: 's1', security_type_id: land, charge_type: 'registered_mortgage', description: keepLand, facility_keys: ['f1'] }]
          : [
            { key: 's1', security_type_id: land, charge_type: 'registered_mortgage', description: 'Land at Gulshan', facility_keys: ['f2'] },
            { key: 's2', security_type_id: land, charge_type: 'registered_mortgage', description: 'Land at Savar', facility_keys: ['f1'] },
          ],
      });
      assert.equal(s.status, 201, JSON.stringify(s.body));
      await env.http().post(`/api/sanctions/${s.body.id}/submit`).set(auth(rm));
      await env.http().post(`/api/sanctions/${s.body.id}/verify`).set(auth(manager));
      return s.body.id as number;
    };
    const d = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: await sanction('SBAC/ANX/1') });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    const titles = Object.fromEntries((await env.knex('document_title')).map((t) => [t.id, t.code]));
    type Line = { document_title_id: number; facility_keys: string[]; section: string; section_ref: string | null };
    const items = d.body.live.items as Line[];
    const find = (code: string, section: string, ref: string | null = null) => items.filter((i) => titles[i.document_title_id] === code && i.section === section && i.section_ref === ref);
    assert.deepEqual(find('DP_NOTE', 'general')[0]?.facility_keys, ['f1', 'f2'], 'general document covers every facility');
    assert.deepEqual(find('ANX_A4_4', 'borrower')[0]?.facility_keys, ['f1', 'f2'], 'certificate of incorporation for a limited company');
    assert.equal(items.some((i) => titles[i.document_title_id] === 'ANX_A2_2'), false, 'no proprietorship documents');
    assert.deepEqual(find('LETTER_HYPOTHECATION', 'facility', 'f1')[0]?.facility_keys, ['f1'], 'CC (Hypo) documents sit under the CC');
    assert.deepEqual(find('ANX_B7_1', 'facility', 'f2')[0]?.facility_keys, ['f2'], 'term loan agreement sits under the term loan');
    assert.deepEqual(find('MORTGAGE_DEED', 'security', 's1')[0]?.facility_keys, ['f2'], 'mortgage documents of each land, covering the facility it secures');
    assert.deepEqual(find('MORTGAGE_DEED', 'security', 's2')[0]?.facility_keys, ['f1'], 'a second land gets its own mortgage documents');
    const order = items.map((i) => ['general', 'borrower', 'facility', 'security'].indexOf(i.section));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'lines come in policy order');
    const parts = items.map((i) => `${i.document_title_id}|${i.section}|${i.section_ref ?? ''}`);
    assert.equal(new Set(parts).size, items.length, 'a document appears once in each group');
    const general = new Set(items.filter((i) => i.section === 'general' || i.section === 'borrower').map((i) => i.document_title_id));
    assert.equal(items.filter((i) => (i.section === 'facility' || i.section === 'security') && general.has(i.document_title_id)).length, 0, 'a borrower-level document is not repeated per facility');
    assert.ok(items.length > 50);

    const none = await env.http().get(`/api/documentation/${d.body.id}/missing-policy-lines`).set(auth(rm));
    assert.deepEqual(none.body, { add: [], move: [] }, 'a new checklist has every policy document');

    // renewal: carry the whole checklist forward; documents of each facility and collateral follow the one of the same type
    await env.http().post(`/api/documentation/${d.body.id}/submit`).set(auth(rm)).send({ version: d.body.version });
    const v = await env.http().post(`/api/documentation/${d.body.id}/verify`).set(auth(manager)).send({ version: d.body.version + 1 });
    assert.equal(v.status, 201, JSON.stringify(v.body));
    const renewal = await sanction('SBAC/ANX/3', true);
    const carried = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: renewal, carry_from_documentation_id: d.body.id });
    assert.equal(carried.status, 201, JSON.stringify(carried.body));
    const citems = carried.body.live.items as Line[];
    const cfind = (code: string, section: string, ref: string | null = null) => citems.filter((i) => titles[i.document_title_id] === code && i.section === section && i.section_ref === ref);
    assert.equal(cfind('MORTGAGE_DEED', 'security', 's1').length, 1, 'the land on the renewal keeps its mortgage deed');
    assert.equal(cfind('MORTGAGE_DEED', 'general').length, 0, 'a deed is never moved to General or to another property');
    assert.ok(carried.body.carry_left_out.some((x: { part: string }) => /Land at Savar/.test(x.part)), 'the maker is told what was left out');
    const oldLines = await env.knex('doc_item').where({ documentation_id: d.body.id }).whereNull('parent_item_id');
    const oldDeed = (ref: string) => oldLines.find((l) => l.document_title_id === find('MORTGAGE_DEED', 'security', ref)[0].document_title_id && l.section_ref === ref).id;
    assert.equal((await env.knex('doc_item').where({ documentation_id: carried.body.id, section: 'security', section_ref: 's1', document_title_id: find('MORTGAGE_DEED', 'security', 's1')[0].document_title_id }).first()).carried_from_item_id, oldDeed('s1'));
    // renewal keeping only the other land, under a different key: matched by property, not by order
    const renewal2 = await sanction('SBAC/ANX/5', true, undefined, 'Land at  SAVAR');
    const carried2 = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: renewal2, carry_from_documentation_id: d.body.id });
    assert.equal(carried2.status, 201, JSON.stringify(carried2.body));
    assert.equal((await env.knex('doc_item').where({ documentation_id: carried2.body.id, section: 'security', section_ref: 's1', document_title_id: find('MORTGAGE_DEED', 'security', 's1')[0].document_title_id }).first()).carried_from_item_id, oldDeed('s2'), 'Savar deed goes to Savar');
    assert.ok(carried2.body.carry_left_out.some((x: { part: string }) => /Land at Gulshan/.test(x.part)));

    assert.deepEqual(cfind('MORTGAGE_DEED', 'security', 's1')[0].facility_keys, ['f1'], 'covers the facilities the property secures on the renewal');

    // two properties with the same wording: told apart by deed number, never by order
    const land = await id('security_type', 'LAND_BUILDING');
    const twin = async (ref: string, lands: Array<[string, string]>) => {
      const x = await env.http().post('/api/sanctions').set(auth(rm)).send({
        customer_id: c.body.id, proposal_type: 'renewal', sanction_ref: ref, sanction_date: '2026-12-01',
        facilities: [{ key: 'f1', facility_type_id: await id('facility_type', 'TL'), limit_amount: 1_000_000 }],
        securities: lands.map(([key, deedNo]) => ({ key, security_type_id: land, charge_type: 'registered_mortgage', description: 'Land and building', deed_no: deedNo, facility_keys: ['f1'] })),
      });
      assert.equal(x.status, 201, JSON.stringify(x.body));
      await env.http().post(`/api/sanctions/${x.body.id}/submit`).set(auth(rm));
      await env.http().post(`/api/sanctions/${x.body.id}/verify`).set(auth(manager));
      return x.body.id as number;
    };
    const t1 = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: await twin('SBAC/TW/1', [['a', 'D-1'], ['b', 'D-2']]) });
    await env.http().post(`/api/documentation/${t1.body.id}/submit`).set(auth(rm)).send({ version: t1.body.version });
    await env.http().post(`/api/documentation/${t1.body.id}/verify`).set(auth(manager)).send({ version: t1.body.version + 1 });
    const deedId = (await env.knex('document_title').where({ code: 'MORTGAGE_DEED' }).first()).id;
    const t1Deed = async (ref: string) => (await env.knex('doc_item').where({ documentation_id: t1.body.id, section_ref: ref, document_title_id: deedId }).first()).id;
    const t2 = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: await twin('SBAC/TW/2', [['z', 'D-2']]), carry_from_documentation_id: t1.body.id });
    assert.equal((await env.knex('doc_item').where({ documentation_id: t2.body.id, section_ref: 'z', document_title_id: deedId }).first()).carried_from_item_id, await t1Deed('b'));
    const t3 = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: await twin('SBAC/TW/3', [['z', '']]), carry_from_documentation_id: t1.body.id });
    assert.equal(await env.knex('doc_item').where({ documentation_id: t3.body.id, document_title_id: deedId }).first(), undefined, 'two old lands fit the wording: neither is guessed');

    // a template picked on the sanction gives way: its mortgage deed goes under each property
    const mortgageTpl = (await env.knex('checklist_template').where({ code: 'MORTGAGE' }).first()).id;
    const withTpl = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: await sanction('SBAC/ANX/4', false, mortgageTpl) });
    assert.equal(withTpl.status, 201, JSON.stringify(withTpl.body));
    const deeds = (withTpl.body.live.items as Line[]).filter((i) => titles[i.document_title_id] === 'MORTGAGE_DEED').map((i) => `${i.section}:${i.section_ref}`).sort();
    assert.deepEqual(deeds, ['security:s1', 'security:s2']);
    // a policy list picked as the template applies where it belongs (borrower), not under General
    const borrowerTpl = (await env.knex('checklist_template').where({ code: 'ANX_BORROWER_COMPANY' }).first()).id;
    const picked = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: await sanction('SBAC/ANX/6', false, borrowerTpl) });
    assert.equal(picked.status, 201, JSON.stringify(picked.body));
    const inc = (picked.body.live.items as Line[]).filter((i) => titles[i.document_title_id] === 'ANX_A4_4');
    assert.deepEqual(inc.map((i) => i.section), ['borrower']);
    assert.equal(cfind('ANX_B7_1', 'facility', 'f2').length, 0, 'no term loan on the renewal');

    // a checklist made before the groups existed: the policy fills in what is missing and moves General lines to their collateral
    await env.knex('setting').where({ key: 'checklist.auto_templates' }).update({ value: JSON.stringify(false) });
    const old = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: await sanction('SBAC/ANX/2') });
    await env.knex('setting').where({ key: 'checklist.auto_templates' }).update({ value: JSON.stringify(true) });
    const deed = (await env.knex('document_title').where({ code: 'MORTGAGE_DEED' }).first()).id;
    const first = await env.http().put(`/api/documentation/${old.body.id}`).set(auth(rm))
      .send({ version: old.body.version, items: [{ key: 'old1', document_title_id: deed, facility_keys: ['f1', 'f2'], status: 'obtained', obtained_date: '2026-12-01', mandatory: true, sub_items: [] }] });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const missing = await env.http().get(`/api/documentation/${old.body.id}/missing-policy-lines`).set(auth(rm));
    assert.equal(missing.status, 200);
    assert.deepEqual(missing.body.move, [{ key: 'old1', section: 'security', section_ref: 's1', facility_keys: ['f2'] }], 'the existing deed moves to the first land');
    assert.ok(missing.body.add.some((l: Line) => titles[l.document_title_id] === 'MORTGAGE_DEED' && l.section_ref === 's2'), 'the second land gets its own deed');
    const lines = [
      ...first.body.live.items.map((i: Line & { key: string }) => ({ ...i, ...(missing.body.move.find((m: { key: string }) => m.key === i.key) ?? {}) })),
      ...missing.body.add.map((l: Line, n: number) => ({ ...l, key: `m${n}`, status: 'pending', sub_items: [] })),
    ];
    const saved = await env.http().put(`/api/documentation/${old.body.id}`).set(auth(rm)).send({ version: first.body.version, items: lines });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual((await env.http().get(`/api/documentation/${old.body.id}/missing-policy-lines`).set(auth(rm))).body, { add: [], move: [] });
  });
});
