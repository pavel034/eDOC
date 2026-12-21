import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { login, makeUser, setupTestEnv, type TestEnv } from './helpers';

describe('EDMS document repository', () => {
  let env: TestEnv;
  let rm: string;
  let manager: string;
  let checker: string;
  let auditor: string;
  let cats: Record<string, number>;
  let depts: Record<string, number>;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  before(async () => {
    env = await setupTestEnv();
    await makeUser(env.knex, 'rm', ['BRANCH_RM']);
    await makeUser(env.knex, 'manager', ['BRANCH_MANAGER']);
    await makeUser(env.knex, 'checker', ['CAD_CHECKER']);
    await makeUser(env.knex, 'auditor', ['AUDITOR']);
    [rm, manager, checker, auditor] = await Promise.all(['rm', 'manager', 'checker', 'auditor'].map((u) => login(env, u)));
    cats = Object.fromEntries((await env.knex('document_category')).map((c) => [c.code, c.id]));
    depts = Object.fromEntries((await env.knex('department')).map((d) => [d.code, d.id]));
  });
  after(() => env.close());

  it('seeds the 14 categories and the departments', () => {
    assert.equal(Object.keys(cats).length, 14);
    assert.ok(depts.CAD && depts.ICC);
  });

  it('uploads several files as numbered documents and finds them by their text', async () => {
    const res = await env.http().post('/api/edms/documents').set(auth(rm))
      .field('category_id', String(cats.CIRCULAR)).field('department_id', String(depts.CAD)).field('tags', 'loan, classification')
      .attach('files', Buffer.from('Bangladesh Bank circular on loan classification and provisioning for SME borrowers'), 'brpd-circular-14.txt')
      .attach('files', Buffer.from('Office note about vault key custody rotation'), 'vault-note.txt');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.created.length, 2);
    const year = new Date().getFullYear();
    assert.match(res.body.created[0].doc_no, new RegExp(`^EDMS-${year}-\\d{6}$`));
    assert.notEqual(res.body.created[0].doc_no, res.body.created[1].doc_no);
    assert.equal(res.body.created[0].title, 'brpd-circular-14');

    const found = await env.http().get('/api/edms/documents').query({ q: 'provisioning' }).set(auth(manager));
    assert.equal(found.status, 200);
    assert.equal(found.body.total, 1);
    assert.equal(found.body.rows[0].title, 'brpd-circular-14');
    assert.match(found.body.rows[0].snippet, /«provisioning»/);
    const byTag = await env.http().get('/api/edms/documents').query({ tag: 'loan' }).set(auth(manager));
    assert.equal(byTag.body.total, 2);
  });

  it('refuses a duplicate file unless the user asks to keep a second copy', async () => {
    const send = (allow: boolean) => {
      const r = env.http().post('/api/edms/documents').set(auth(rm)).field('category_id', String(cats.CIRCULAR));
      if (allow) r.field('allow_duplicates', '1');
      return r.attach('files', Buffer.from('Office note about vault key custody rotation'), 'copy.txt');
    };
    const dup = await send(false);
    assert.equal(dup.status, 409);
    assert.equal(dup.body.duplicates[0].file, 'copy.txt');
    assert.equal((await send(true)).status, 201);
  });

  it('refuses file types that are not allowed', async () => {
    const res = await env.http().post('/api/edms/documents').set(auth(rm)).field('category_id', String(cats.CIRCULAR)).attach('files', Buffer.from('MZ'), 'run.exe');
    assert.equal(res.status, 400);
  });

  it('keeps versions, re-indexes the newest text and logs downloads', async () => {
    const up = await env.http().post('/api/edms/documents').set(auth(rm)).field('category_id', String(cats.POLICY)).field('title', 'Credit policy')
      .attach('files', Buffer.from('Credit policy first draft'), 'policy.txt');
    const id = up.body.created[0].id;
    const v2 = await env.http().post(`/api/edms/documents/${id}/versions`).set(auth(rm)).field('note', 'board comments').attach('file', Buffer.from('Credit policy with collateral haircut rules'), 'policy-v2.txt');
    assert.equal(v2.status, 201, JSON.stringify(v2.body));
    assert.equal(v2.body.current_version, 2);
    assert.equal(v2.body.versions.length, 2);
    assert.equal((await env.http().get('/api/edms/documents').query({ q: 'haircut' }).set(auth(rm))).body.total, 1);
    const file = await env.http().get(`/api/edms/versions/${v2.body.versions[0].id}/file`).set(auth(rm));
    assert.equal(file.status, 200);
    assert.equal(file.text ?? file.body.toString(), 'Credit policy with collateral haircut rules');
    const doc = await env.http().get(`/api/edms/documents/${id}`).set(auth(rm));
    assert.ok(doc.body.activity.some((a: any) => a.action === 'download'));
    const recent = await env.http().get('/api/edms/recent').set(auth(rm));
    assert.ok(recent.body.some((r: any) => r.id === id));
  });

  it('hides confidential documents unless the user has access, and gates downloads of restricted ones', async () => {
    const up = await env.http().post('/api/edms/documents').set(auth(checker)).field('category_id', String(cats.RESTRICTED)).field('title', 'Board minutes March')
      .attach('files', Buffer.from('Board minutes about write-off approvals'), 'minutes.txt');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const id = up.body.created[0].id;
    const doc = await env.http().get(`/api/edms/documents/${id}`).set(auth(checker));
    assert.equal(doc.body.confidentiality, 'restricted');

    assert.equal((await env.http().get(`/api/edms/documents/${id}`).set(auth(rm))).status, 404);
    assert.equal((await env.http().get('/api/edms/documents').query({ q: 'write-off' }).set(auth(rm))).body.total, 0);
    // The auditor sees every confidential document.
    assert.equal((await env.http().get(`/api/edms/documents/${id}`).set(auth(auditor))).status, 200);

    // Grant the manager view-only access: they see it but cannot open the file.
    const managerId = (await env.knex('app_user').where({ username: 'manager' }).first()).id;
    const g = await env.http().put(`/api/edms/documents/${id}/access`).set(auth(checker)).send({ grants: [{ principal_type: 'user', principal_id: managerId, can_download: false }] });
    assert.equal(g.status, 200, JSON.stringify(g.body));
    const seen = await env.http().get(`/api/edms/documents/${id}`).set(auth(manager));
    assert.equal(seen.status, 200);
    assert.equal(seen.body.can.download, false);
    assert.equal((await env.http().get(`/api/edms/versions/${seen.body.versions[0].id}/file`).set(auth(manager))).status, 403);
    // Access by department.
    await env.knex('app_user').where({ username: 'rm' }).update({ department_id: depts.BOARD });
    await env.http().put(`/api/edms/documents/${id}/access`).set(auth(checker)).send({ grants: [{ principal_type: 'department', principal_id: depts.BOARD }] });
    assert.equal((await env.http().get(`/api/edms/documents/${id}`).set(auth(rm))).status, 200);
    assert.equal((await env.http().get(`/api/edms/documents/${id}`).set(auth(manager))).status, 404);
  });

  it('archives and restores, and only the right holders may', async () => {
    const up = await env.http().post('/api/edms/documents').set(auth(rm)).field('category_id', String(cats.OFFICE_ORDER)).attach('files', Buffer.from('Office order 7'), 'oo7.txt');
    const id = up.body.created[0].id;
    assert.equal((await env.http().post(`/api/edms/documents/${id}/archive`).set(auth(rm))).status, 403);
    const a = await env.http().post(`/api/edms/documents/${id}/archive`).set(auth(checker));
    assert.equal(a.status, 201);
    assert.equal(a.body.status, 'archived');
    const live = await env.http().get('/api/edms/documents').query({ q: 'oo7' }).set(auth(rm));
    assert.equal(live.body.total, 0);
    const arch = await env.http().get('/api/edms/documents').query({ q: 'oo7', archived: 'only' }).set(auth(rm));
    assert.equal(arch.body.total, 1);
    assert.equal((await env.http().post(`/api/edms/documents/${id}/restore`).set(auth(checker))).body.status, 'draft');
    const audit = await env.knex('audit_log').where({ entity: 'edms_document', entity_id: String(id) }).pluck('action');
    assert.deepEqual(audit.sort(), ['archive', 'restore', 'upload']);
  });

  it('lets only approvers mark a document approved or rejected', async () => {
    const asRm = await env.http().post('/api/edms/documents').set(auth(rm)).field('category_id', String(cats.CIRCULAR)).field('status', 'approved').attach('files', Buffer.from('self approved'), 'sa.txt');
    assert.equal(asRm.status, 400);
    const asChecker = await env.http().post('/api/edms/documents').set(auth(checker)).field('category_id', String(cats.CIRCULAR)).field('status', 'approved').attach('files', Buffer.from('checker self approved'), 'csa.txt');
    assert.equal(asChecker.status, 400);
    const up = await env.http().post('/api/edms/documents').set(auth(rm)).field('category_id', String(cats.CIRCULAR)).attach('files', Buffer.from('needs approval'), 'na.txt');
    const id = up.body.created[0].id;
    assert.equal((await env.http().put(`/api/edms/documents/${id}`).set(auth(manager)).send({ status: 'approved' })).status, 403);
    assert.equal((await env.http().put(`/api/edms/documents/${id}`).set(auth(manager)).send({ status: 'pending_approval' })).status, 200);
    // By default documents are approved only through a workflow.
    assert.equal((await env.http().put(`/api/edms/documents/${id}`).set(auth(checker)).send({ status: 'approved' })).status, 403);
    await env.knex('setting').where({ key: 'edms.manual_approval' }).update({ value: JSON.stringify(true) });
    assert.equal((await env.http().put(`/api/edms/documents/${id}`).set(auth(checker)).send({ status: 'approved' })).body.status, 'approved');
    // A new file after approval goes back for review.
    const v2 = await env.http().post(`/api/edms/documents/${id}/versions`).set(auth(rm)).attach('file', Buffer.from('needs approval, changed'), 'na2.txt');
    assert.equal(v2.body.status, 'under_review');
    // Whoever uploaded the current version cannot approve it either.
    await env.http().post(`/api/edms/documents/${id}/versions`).set(auth(checker)).attach('file', Buffer.from('checker version'), 'na3.txt');
    assert.equal((await env.http().put(`/api/edms/documents/${id}`).set(auth(checker)).send({ status: 'approved' })).status, 403);
    // The checker cannot approve their own upload.
    const own = await env.http().post('/api/edms/documents').set(auth(checker)).field('category_id', String(cats.CIRCULAR)).attach('files', Buffer.from('checker own'), 'own.txt');
    assert.equal((await env.http().put(`/api/edms/documents/${own.body.created[0].id}`).set(auth(checker)).send({ status: 'approved' })).status, 403);
    await env.knex('setting').where({ key: 'edms.manual_approval' }).update({ value: JSON.stringify(false) });
  });

  it('updates details, saves searches, notifies and searches globally', async () => {
    const up = await env.http().post('/api/edms/documents').set(auth(rm)).field('category_id', String(cats.LEGAL)).attach('files', Buffer.from('Mortgage deed for Meghna Steel'), 'deed.txt');
    const id = up.body.created[0].id;
    const u = await env.http().put(`/api/edms/documents/${id}`).set(auth(rm)).send({ subject: 'Registered mortgage', reference_no: 'SBAC/LEGAL/2026/44', tags: ['mortgage'] });
    assert.equal(u.status, 200, JSON.stringify(u.body));
    // Legal documents are confidential by default: the manager, with no grant, does not see it.
    assert.equal((await env.http().get(`/api/edms/documents/${id}`).set(auth(manager))).status, 404);
    assert.equal(u.body.reference_no, 'SBAC/LEGAL/2026/44');
    assert.equal((await env.http().get('/api/edms/documents').query({ q: 'SBAC/LEGAL/2026/44' }).set(auth(rm))).body.total, 1);

    const s = await env.http().post('/api/edms/saved-searches').set(auth(rm)).send({ name: 'Legal', query: { category_id: cats.LEGAL } });
    assert.equal(s.status, 201);
    assert.equal((await env.http().get('/api/edms/saved-searches').set(auth(rm))).body.length, 1);
    assert.equal((await env.http().get('/api/edms/saved-searches').set(auth(manager))).body.length, 0);

    const rmId = (await env.knex('app_user').where({ username: 'rm' }).first()).id;
    await env.knex('inbox_notification').insert({ user_id: rmId, title: 'Approve office order 7' });
    const n = await env.http().get('/api/notifications').set(auth(rm));
    assert.equal(n.body.unread, 1);
    assert.equal((await env.http().post('/api/notifications/read-all').set(auth(rm))).body.unread, 0);

    const g = await env.http().get('/api/search/global').query({ q: 'mortgage' }).set(auth(rm));
    assert.equal(g.status, 200);
    assert.ok(g.body.documents.some((d: any) => d.id === id));
  });
});
