import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { login, makeUser, setupTestEnv, type TestEnv } from './helpers';

describe('setup lists with maker/checker', () => {
  let env: TestEnv;
  let maker: string;
  let checker: string;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  before(async () => {
    env = await setupTestEnv();
    await makeUser(env.knex, 'maker', ['CAD_MAKER']);
    await makeUser(env.knex, 'checker', ['CAD_CHECKER']);
    maker = await login(env, 'maker');
    checker = await login(env, 'checker');
  });
  after(async () => env.close());

  it('lists the setup lists with the user\'s rights', async () => {
    const res = await env.http().get('/api/setup').set(auth(maker));
    const titles = res.body.find((l: { key: string }) => l.key === 'document-titles');
    assert.deepEqual(titles.rights, { view: true, maker: true, checker: false });
  });

  it('keeps a new record out of use until a different user verifies it', async () => {
    const created = await env.http().post('/api/setup/document-titles').set(auth(maker))
      .send({ code: 'NOC', name: 'No objection certificate', category: 'legal', has_expiry: false });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.status, 'submitted');

    const live = await env.http().get('/api/setup/document-titles?live=true').set(auth(maker));
    assert.ok(!live.body.some((r: { code: string }) => r.code === 'NOC'));

    const self = await env.http().post(`/api/setup/document-titles/${created.body.id}/verify`).set(auth(maker));
    assert.equal(self.status, 403, 'maker has no checker right');

    const ok = await env.http().post(`/api/setup/document-titles/${created.body.id}/verify`).set(auth(checker));
    assert.equal(ok.status, 201);
    assert.equal(ok.body.status, 'verified');
    const live2 = await env.http().get('/api/setup/document-titles?live=true').set(auth(maker));
    assert.ok(live2.body.some((r: { code: string }) => r.code === 'NOC'));
  });

  it('refuses verification by the maker even with both rights', async () => {
    await makeUser(env.knex, 'both', ['CAD_MAKER', 'CAD_CHECKER']);
    const both = await login(env, 'both');
    const created = await env.http().post('/api/setup/security-types').set(auth(both)).send({ code: 'LISTED_SHARES_TEST', name: 'Listed shares', category: 'other' });
    const res = await env.http().post(`/api/setup/security-types/${created.body.id}/verify`).set(auth(both));
    assert.equal(res.status, 403);
    assert.match(res.body.message, /maker/);
  });

  it('keeps live values in use while a change waits for the checker', async () => {
    const row = (await env.http().get('/api/setup/document-titles?q=TRADE_LICENSE').set(auth(maker))).body[0];
    const upd = await env.http().put(`/api/setup/document-titles/${row.id}`).set(auth(maker))
      .send({ name: 'Trade license (renewed)', version: row.version });
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    assert.equal(upd.body.name, 'Trade license', 'live value unchanged');
    assert.equal(upd.body.pending.name, 'Trade license (renewed)');

    const stale = await env.http().post(`/api/setup/document-titles/${row.id}/verify`).set(auth(checker)).send({ version: row.version });
    assert.equal(stale.status, 409, 'checker must see the latest version');

    const ok = await env.http().post(`/api/setup/document-titles/${row.id}/verify`).set(auth(checker)).send({ version: upd.body.version });
    assert.equal(ok.body.name, 'Trade license (renewed)');
    assert.equal(ok.body.pending, null);

    const codeChange = await env.http().put(`/api/setup/document-titles/${row.id}`).set(auth(maker)).send({ code: 'TL' });
    assert.equal(codeChange.status, 400);
  });

  it('discards a rejected change and records the reason', async () => {
    const row = (await env.http().get('/api/setup/reminder-rules?q=INSURANCE').set(auth(maker))).body[0];
    await env.http().put(`/api/setup/reminder-rules/${row.id}`).set(auth(maker)).send({ lead_days: [5, 60, 30] });
    const noReason = await env.http().post(`/api/setup/reminder-rules/${row.id}/reject`).set(auth(checker)).send({});
    assert.equal(noReason.status, 400);
    const rej = await env.http().post(`/api/setup/reminder-rules/${row.id}/reject`).set(auth(checker)).send({ reason: 'Keep 30/15/7' });
    assert.equal(rej.body.status, 'verified');
    assert.deepEqual(rej.body.lead_days, [30, 15, 7]);
    assert.equal(rej.body.reject_reason, 'Keep 30/15/7');
  });

  it('validates reminder rules and checklist templates', async () => {
    const bad = await env.http().post('/api/setup/reminder-rules').set(auth(maker))
      .send({ code: 'X', name: 'X', event_type: 'insurance_expiry', lead_days: [-1] });
    assert.equal(bad.status, 400);
    const badEmail = await env.http().post('/api/setup/reminder-rules').set(auth(maker))
      .send({ code: 'Y', name: 'Y', event_type: 'insurance_expiry', lead_days: [7], recipients: [{ type: 'email', value: 'nope' }] });
    assert.equal(badEmail.status, 400);
    const tpl = await env.http().post('/api/setup/checklist-templates').set(auth(maker))
      .send({ code: 'T1', name: 'T1', items: [{ title_code: 'DP_NOTE', mandatory: true }, { title_code: 'MISSING' }] });
    assert.equal(tpl.status, 400);
    assert.match(tpl.body.message, /MISSING/);
    const ok = await env.http().post('/api/setup/checklist-templates').set(auth(maker))
      .send({ code: 'T2', name: 'T2', items: [{ title_code: 'DP_NOTE', mandatory: true }] });
    assert.equal(ok.status, 201);
    assert.deepEqual(ok.body.items, [{ title_code: 'DP_NOTE', mandatory: true }]);
  });

  it('lets the maker correct and resubmit a rejected new record', async () => {
    const c = await env.http().post('/api/setup/branches').set(auth(maker)).send({ code: 'MTJ', name: 'Motijeel' });
    await env.http().post(`/api/setup/branches/${c.body.id}/reject`).set(auth(checker)).send({ reason: 'Spelling' });
    const fixed = await env.http().put(`/api/setup/branches/${c.body.id}`).set(auth(maker)).send({ name: 'Motijheel' });
    assert.equal(fixed.body.status, 'submitted');
    assert.equal(fixed.body.name, 'Motijheel');
    const ok = await env.http().post(`/api/setup/branches/${c.body.id}/verify`).set(auth(checker));
    assert.equal(ok.body.status, 'verified');
  });

  it('deactivates only after verification and audits every step', async () => {
    const row = (await env.http().get('/api/setup/security-types?q=FLAT').set(auth(maker))).body[0];
    const req = await env.http().post(`/api/setup/security-types/${row.id}/deactivate`).set(auth(maker));
    assert.equal(req.body.is_active, true);
    const ok = await env.http().post(`/api/setup/security-types/${row.id}/verify`).set(auth(checker));
    assert.equal(ok.body.is_active, false);
    const actions = await env.knex('audit_log').where({ entity: 'security_type', entity_id: String(row.id) }).orderBy('id').pluck('action');
    assert.deepEqual(actions, ['request_deactivate', 'verify']);
    const entry = await env.knex('audit_log').where({ entity: 'security_type', entity_id: String(row.id), action: 'verify' }).first();
    assert.equal(entry.before.is_active, true);
    assert.equal(entry.after.is_active, false);
  });

  it('blocks another maker from overwriting a pending change', async () => {
    await makeUser(env.knex, 'maker2', ['CAD_MAKER']);
    const m2 = await login(env, 'maker2');
    const row = (await env.http().get('/api/setup/code-types?q=SECTOR_TYPE').set(auth(maker))).body[0];
    await env.http().put(`/api/setup/code-types/${row.id}`).set(auth(maker)).send({ description: 'BB sector type' });
    const clash = await env.http().put(`/api/setup/code-types/${row.id}`).set(auth(m2)).send({ description: 'other' });
    assert.equal(clash.status, 409);
  });
});
