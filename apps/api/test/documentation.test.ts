import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addBranch, login, makeUser, setupTestEnv, type TestEnv } from './helpers';

describe('documentation and SSC', () => {
  let env: TestEnv;
  let rm: string;
  let manager: string;
  let dm: string;
  let cadMaker: string;
  let cadChecker: string;
  let customerId: number;
  let sanctionId: number;
  let docId: number;
  let titles: Record<string, number>;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function verifiedSanction(ref: string, date: string) {
    const types = Object.fromEntries((await env.knex('facility_type')).map((t) => [t.code, t.id]));
    const general = (await env.knex('checklist_template').where({ code: 'GENERAL' }).first()).id;
    const s = await env.http().post('/api/sanctions').set(auth(rm)).send({
      customer_id: customerId, proposal_type: 'new', sanction_ref: ref, sanction_date: date, checklist_template_id: general,
      facilities: [
        { key: 'f1', facility_type_id: types.CC_HYP, limit_amount: 50_000_000 },
        { key: 'f2', facility_type_id: types.TL, limit_amount: 30_000_000 },
      ],
    });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    await env.http().post(`/api/sanctions/${s.body.id}/submit`).set(auth(rm));
    return s.body.id as number;
  }

  before(async () => {
    env = await setupTestEnv();
    await makeUser(env.knex, 'rm', ['BRANCH_RM']);
    await makeUser(env.knex, 'manager', ['BRANCH_MANAGER']);
    await makeUser(env.knex, 'dm', ['DM']);
    await makeUser(env.knex, 'cadmaker', ['CAD_MAKER']);
    await makeUser(env.knex, 'cadchecker', ['CAD_CHECKER']);
    [rm, manager, dm, cadMaker, cadChecker] = await Promise.all(['rm', 'manager', 'dm', 'cadmaker', 'cadchecker'].map((u) => login(env, u)));
    const ho = (await env.knex('branch').where({ code: 'HO' }).first()).id;
    const c = await env.http().post('/api/customers').set(auth(rm)).send({ name: 'Meghna Steel Ltd.', customer_type: 'company', banking_mode: 'conventional', branch_id: ho });
    customerId = c.body.id;
    await env.http().post(`/api/customers/${customerId}/submit`).set(auth(rm));
    await env.http().post(`/api/customers/${customerId}/verify`).set(auth(manager));
    titles = Object.fromEntries((await env.knex('document_title')).map((t) => [t.code, t.id]));
    sanctionId = await verifiedSanction('SBAC/HO/2026/700', '2026-12-01');
  });
  after(async () => env.close());

  it('builds the checklist from the template only once the sanction is verified', async () => {
    const early = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: sanctionId });
    assert.equal(early.status, 400);
    assert.match(early.body.message, /Verify the sanction/);
    await env.http().post(`/api/sanctions/${sanctionId}/verify`).set(auth(manager));
    const d = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: sanctionId });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    docId = d.body.id;
    assert.equal(d.body.live.items.length, 8, 'eight lines in the GENERAL template');
    assert.ok(d.body.live.items.every((i: { status: string; facility_keys: string[] }) => i.status === 'pending' && i.facility_keys.length === 2));
    const again = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: sanctionId });
    assert.equal(again.status, 409);
  });

  const items = async () => (await env.http().get(`/api/documentation/${docId}`).set(auth(rm))).body;

  it('checks the rules for each status', async () => {
    const doc = await items();
    const put = (patch: (i: Record<string, unknown>[]) => void) => {
      const list = structuredClone(doc.live.items);
      patch(list);
      return env.http().put(`/api/documentation/${docId}`).set(auth(rm)).send({ version: doc.version, items: list });
    };
    const byCode = (list: Record<string, unknown>[], code: string) => list.find((i) => i.document_title_id === titles[code])!;
    assert.equal((await put((l) => { byCode(l, 'DP_NOTE').status = 'obtained'; })).status, 400, 'obtained without a date');
    assert.equal((await put((l) => { Object.assign(byCode(l, 'TRADE_LICENSE'), { status: 'obtained', obtained_date: '2026-12-02' }); })).status, 400, 'expiry needed');
    assert.equal((await put((l) => { Object.assign(byCode(l, 'DP_NOTE'), { status: 'deferred', deferred_until: '2027-01-31' }); })).status, 400, 'deferral without reason');
    assert.equal((await put((l) => { byCode(l, 'DP_NOTE').status = 'waived'; })).status, 400, 'waiver without reason');
    assert.equal((await put((l) => { byCode(l, 'DP_NOTE').facility_keys = ['f9']; })).status, 400, 'unknown facility');
    assert.equal((await put((l) => { byCode(l, 'DP_NOTE').sub_items = [{ key: 'x1', label: 'one', status: 'pending' }]; })).status, 400, 'title takes no sub-items');
    assert.equal((await put((l) => { l.push({ ...byCode(l, 'DP_NOTE'), key: 'dup' }); })).status, 400, 'same title twice');
  });

  it('saves lines with sub-items, takes files, and records history when verified', async () => {
    const doc = await items();
    const list = doc.live.items.map((i: Record<string, unknown>) => {
      const code = Object.keys(titles).find((k) => titles[k] === i.document_title_id)!;
      if (code === 'PERSONAL_GUARANTEE') {
        return { ...i, sub_items: [
          { key: 'g1', label: 'Abdul Karim', status: 'obtained', obtained_date: '2026-12-03' },
          { key: 'g2', label: 'Rahima Begum', status: 'deferred', deferred_until: '2027-01-15', remarks: 'Abroad; MD approved deferral' },
        ] };
      }
      if (code === 'TRADE_LICENSE') return { ...i, status: 'obtained', obtained_date: '2026-12-02', expiry_date: '2027-06-30' };
      if (code === 'CIB_REPORT') return { ...i, status: 'obtained', obtained_date: '2026-11-28', expiry_date: '2027-02-28' };
      if (code === 'INSURANCE') return i;
      return { ...i, status: 'obtained', obtained_date: '2026-12-03' };
    });
    const saved = await env.http().put(`/api/documentation/${docId}`).set(auth(rm)).send({ version: doc.version, items: list });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const pg = saved.body.live.items.find((i: { document_title_id: number }) => i.document_title_id === titles.PERSONAL_GUARANTEE);
    assert.equal(pg.status, 'deferred', 'rolled up from sub-items');
    assert.equal(pg.deferred_until, '2027-01-15');

    const bad = await env.http().post(`/api/documentation/${docId}/files`).set(auth(rm)).field('item_key', pg.key).attach('file', Buffer.from('MZ'), 'run.exe');
    assert.equal(bad.status, 400, 'type not allowed');
    const up = await env.http().post(`/api/documentation/${docId}/files`).set(auth(rm)).field('item_key', 'g1').attach('file', Buffer.from('%PDF-1.4 guarantee'), 'guarantee-karim.pdf');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const dl = await env.http().get(`/api/documentation/files/${up.body.id}`).set(auth(manager)).buffer(true);
    assert.equal(dl.status, 200);
    assert.equal(dl.body.toString(), '%PDF-1.4 guarantee');

    const d2 = await items();
    await env.http().post(`/api/documentation/${docId}/submit`).set(auth(rm)).send({ version: d2.version });
    const self = await env.http().post(`/api/documentation/${docId}/verify`).set(auth(rm));
    assert.equal(self.status, 403, 'rm has no checker right');
    const v = await env.http().post(`/api/documentation/${docId}/verify`).set(auth(manager));
    assert.equal(v.status, 201, JSON.stringify(v.body));
    assert.equal(v.body.status, 'verified');
    assert.ok(v.body.files.every((f: { is_verified: boolean }) => f.is_verified));
    const hist = (await env.http().get(`/api/documentation/${docId}/history`).set(auth(rm))).body;
    assert.ok(hist.some((h: { item_key: string; to_status: string }) => h.item_key === 'g2' && h.to_status === 'deferred'));
    const del = await env.http().delete(`/api/documentation/files/${up.body.id}`).set(auth(rm));
    assert.equal(del.status, 400, 'verified files are archived');
  });

  it('issues a conditional SSC, not a clean one, while documents are outstanding', async () => {
    const doc = await items();
    assert.equal(doc.ssc_check.clean_allowed, false);
    assert.deepEqual(doc.ssc_check.outstanding.map((o: { status: string }) => o.status), ['deferred']);
    const clean = await env.http().post('/api/ssc').set(auth(cadMaker)).send({ documentation_id: docId, kind: 'clean', ssc_date: '2026-12-10' });
    assert.equal(clean.status, 400);
    const noRight = await env.http().post('/api/ssc').set(auth(rm)).send({ documentation_id: docId, kind: 'conditional', ssc_date: '2026-12-10' });
    assert.equal(noRight.status, 403);
    const c = await env.http().post('/api/ssc').set(auth(cadMaker)).send({ documentation_id: docId, kind: 'conditional', ssc_date: '2026-12-10' });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.match(c.body.ssc_no, /^SSC\d{7}$/);
    assert.match(c.body.body, /Letter of personal guarantee \(deferred, to be obtained by 15\/01\/2027\)/);
    assert.match(c.body.body, /Meghna Steel Ltd\./);
    const pdf = await env.http().get(`/api/ssc/${c.body.id}/pdf`).set(auth(rm)).buffer(true);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers['content-type'], 'application/pdf');
    assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
    const v = await env.http().post(`/api/ssc/${c.body.id}/verify`).set(auth(cadChecker));
    assert.equal(v.status, 201, JSON.stringify(v.body));
    assert.equal(v.body.status, 'verified');
  });

  it('needs a DM-approved edit request to change a verified checklist, then a checker', async () => {
    const doc = await items();
    const list = structuredClone(doc.live.items);
    const blocked = await env.http().put(`/api/documentation/${docId}`).set(auth(rm)).send({ version: doc.version, items: list });
    assert.equal(blocked.status, 403);
    const r = await env.http().post(`/api/documentation/${docId}/edit-requests`).set(auth(rm)).send({ reason: 'Second guarantee received' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const reqId = r.body.edit_requests[0].id;
    assert.equal((await env.http().post(`/api/documentation/edit-requests/${reqId}/approve`).set(auth(rm))).status, 403, 'rm cannot approve');
    const inbox = (await env.http().get('/api/documentation/edit-requests?status=requested').set(auth(dm))).body;
    assert.equal(inbox.length, 1);
    const ok = await env.http().post(`/api/documentation/edit-requests/${reqId}/approve`).set(auth(dm)).send({ note: 'OK' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));

    const pg = list.find((i: { document_title_id: number }) => i.document_title_id === titles.PERSONAL_GUARANTEE);
    Object.assign(pg.sub_items[1], { status: 'obtained', obtained_date: '2027-01-10', deferred_until: null, remarks: null });
    const held = await env.http().put(`/api/documentation/${docId}`).set(auth(rm)).send({ version: ok.body.version, items: list });
    assert.equal(held.status, 200, JSON.stringify(held.body));
    assert.equal(held.body.live.items.find((i: { document_title_id: number }) => i.document_title_id === titles.PERSONAL_GUARANTEE).status, 'deferred', 'live unchanged');
    assert.equal(held.body.ssc_check.ready, false, 'no SSC while a change is open');
    await env.http().post(`/api/documentation/${docId}/submit`).set(auth(rm)).send({ version: held.body.version });
    const v = await env.http().post(`/api/documentation/${docId}/verify`).set(auth(cadChecker));
    assert.equal(v.status, 201, JSON.stringify(v.body));
    assert.equal(v.body.live.items.find((i: { document_title_id: number }) => i.document_title_id === titles.PERSONAL_GUARANTEE).status, 'obtained');
    assert.equal(v.body.edit_requests[0].status, 'completed');
    assert.equal(v.body.ssc_check.clean_allowed, true);

    // and the clean SSC replaces the conditional one
    const clean = await env.http().post('/api/ssc').set(auth(cadMaker)).send({ documentation_id: docId, kind: 'clean', ssc_date: '2027-01-12' });
    assert.equal(clean.status, 201, JSON.stringify(clean.body));
    assert.doesNotMatch(clean.body.body, /except/);
    assert.equal((await env.http().post(`/api/ssc/${clean.body.id}/verify`).set(auth(cadMaker))).status, 403, 'maker cannot verify');
    await env.http().post(`/api/ssc/${clean.body.id}/verify`).set(auth(cadChecker));
    const sscs = (await items()).sscs;
    assert.deepEqual(sscs.map((s: { kind: string; status: string }) => `${s.kind}:${s.status}`), ['clean:verified', 'conditional:superseded']);
  });

  it('carries a whole checklist, with its files, forward to a new sanction', async () => {
    const newSanction = await verifiedSanction('SBAC/HO/2027/015', '2027-01-20');
    await env.http().post(`/api/sanctions/${newSanction}/verify`).set(auth(manager));
    const opts = (await env.http().get(`/api/documentation/carry-forward/${newSanction}`).set(auth(rm))).body;
    assert.equal(opts.length, 1);
    assert.equal(opts[0].id, docId);
    const d = await env.http().post('/api/documentation').set(auth(rm)).send({ sanction_id: newSanction, carry_from_documentation_id: docId });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    assert.equal(d.body.carried_from_documentation_id, docId);
    assert.ok(d.body.live.items.every((i: { carried_from_item_id: number | null }) => i.carried_from_item_id));
    const files = d.body.files;
    assert.equal(files.length, 1);
    assert.equal(files[0].item_key, 'g1');
    assert.equal(files[0].is_verified, false, 'copied files are verified with the new checklist');
    const dl = await env.http().get(`/api/documentation/files/${files[0].id}`).set(auth(rm)).buffer(true);
    assert.equal(dl.body.toString(), '%PDF-1.4 guarantee');
  });

  it('hides checklists of other branches', async () => {
    await addBranch(env.knex, 'GUL', 'Gulshan');
    await makeUser(env.knex, 'gulrm', ['BRANCH_RM'], { branchCode: 'GUL' });
    const other = await login(env, 'gulrm');
    assert.equal((await env.http().get(`/api/documentation/${docId}`).set(auth(other))).status, 404);
    assert.equal((await env.http().get('/api/documentation').set(auth(other))).body.total, 0);
  });
});
