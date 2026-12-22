import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'http';
import type { AddressInfo } from 'net';
import ExcelJS from 'exceljs';
import { login, setupTestEnv, type TestEnv } from './helpers';
import { DEMO_PASSWORD, loadDemo } from '../src/db/demo';
import { commitImport, planImport, readWorkbook, writeImportTemplate } from '../src/db/import';
import { HttpCbsAdapter, mapCustomer, normaliseDate } from '../src/cbs/http.adapter';

describe('go-live tools: demo data, Excel migration, CBS over HTTP', () => {
  let env: TestEnv;
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  before(async () => { env = await setupTestEnv(); });
  after(async () => env.close());

  it('loads demo data through the API, once', async () => {
    const s = await loadDemo(env.knex);
    assert.equal(s.customers, 10);
    assert.equal(s.sanctions, 8);
    assert.equal(s.sscs, 3);
    assert.equal(s.vaultFiles, 3);
    assert.equal(s.users.length, 10);
    await assert.rejects(loadDemo(env.knex), /already loaded/);
    const t = await login(env, 'demo.cad.checker', DEMO_PASSWORD);
    const dash = (await env.http().get('/api/dashboard').set(auth(t))).body;
    const due = dash.expiry.reduce((n: number, e: { upcoming: number; overdue: number }) => n + e.upcoming + e.overdue, 0);
    assert.ok(due >= 20, `dashboard has due items (${due})`);
    const gul = await login(env, 'demo.rm.gul', DEMO_PASSWORD);
    const seen = (await env.http().get('/api/customers').set(auth(gul))).body.rows.map((r: { name: string }) => r.name).sort();
    assert.deepEqual(seen, ['Al-Noor Fabrics', 'Padma Pharmaceuticals Ltd.'], 'branch users see their own branch only');
  });

  it('refuses demo data in production unless told', async () => {
    const old = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try { await assert.rejects(loadDemo(env.knex), /NODE_ENV=production/); } finally { process.env.NODE_ENV = old; }
  });

  it('checks an Excel file without writing, then loads it through maker and checker', async () => {
    const file = '/tmp/edoc-import-test.xlsx';
    await writeImportTemplate(file);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    const ws = (n: string) => wb.getWorksheet(n)!;
    ws('Customers').addRow(['C2', '', 'Broken Co', 'firm', 'conventional', 'NOPE']);
    ws('Facilities').addRow(['S1', 'f2', 'f9', 'OD', 5]);
    await wb.xlsx.writeFile(file);
    const bad = await planImport(env.knex, await readWorkbook(file));
    assert.deepEqual(bad.errors, [
      'Customers row 3: customer_type must be one of individual, proprietorship, partnership, company, other',
      'Customers row 3: unknown branch NOPE',
      'Facilities row 3: parent_key f9 is not a facility of this sanction',
    ]);
    assert.equal(await env.knex('customer').where({ name: 'Example Traders Ltd.' }).first(), undefined, 'nothing written');

    ws('Customers').spliceRows(3, 1);
    ws('Facilities').spliceRows(3, 1);
    ws('Documents').addRow(['S1', 'TIN', 'obtained', new Date('2025-07-03')]);
    await wb.xlsx.writeFile(file);
    const plan = await planImport(env.knex, await readWorkbook(file));
    assert.deepEqual(plan.errors, []);
    await assert.rejects(commitImport(env.knex, plan, 'demo.cad.maker', 'demo.cad.maker'), /different users/);
    const r = await commitImport(env.knex, plan, 'demo.cad.maker', 'demo.cad.checker');
    assert.deepEqual(r.failed, []);
    assert.equal(r.customers, 1);
    const c = await env.knex('customer').where({ cbs_id: '3001000001' }).first();
    assert.ok(c.verified_at);
    const s = await env.knex('sanction').where({ customer_id: c.id }).first();
    assert.equal(s.lifecycle, 'active');
    const lines = await env.knex('doc_item as i').join('document_title as t', 't.id', 'i.document_title_id').join('documentation as d', 'd.id', 'i.documentation_id')
      .where('d.sanction_id', s.id).select('t.code', 'i.status', 'i.obtained_date');
    assert.equal(lines.find((l) => l.code === 'DP_NOTE').status, 'obtained');
    assert.equal(lines.find((l) => l.code === 'TIN').status, 'obtained', 'a line outside the template is added');
    const again = await planImport(env.knex, await readWorkbook(file));
    assert.match(again.customers[0].skip ?? '', /already in eDoc/);
  });

  it('reports go-live readiness and tests the integrations, for the administrator only', async () => {
    const admin = await login(env, 'demo.cad.checker', DEMO_PASSWORD);
    assert.equal((await env.http().get('/api/system/status').set(auth(admin))).status, 403);
    await env.knex('app_user').insert({ username: 'sys', full_name: 'sys', email: 'sys@example.com', password_hash: (await env.knex('app_user').where({ username: 'demo.cad.checker' }).first()).password_hash, must_change_password: false, password_changed_at: env.knex.fn.now() });
    const sysId = (await env.knex('app_user').where({ username: 'sys' }).first()).id;
    await env.knex('user_group_member').insert({ user_id: sysId, group_id: (await env.knex('user_group').where({ code: 'SYSADMIN' }).first()).id });
    const t = await login(env, 'sys', DEMO_PASSWORD);
    const st = (await env.http().get('/api/system/status').set(auth(t))).body;
    const level = (k: string) => st.checks.find((c: { key: string }) => c.key === k)?.level;
    assert.equal(st.ready, true, JSON.stringify(st.checks));
    assert.equal(level('database'), 'ok');
    assert.equal(level('uploads'), 'ok');
    assert.equal(level('demo'), 'info', 'demo data is flagged');
    assert.equal(level('cbs'), 'info', 'mock adapter outside production');
    const mail = (await env.http().post('/api/system/test-email').set(auth(t)).send({ to: 'me@bank.test' })).body;
    assert.equal(mail.status, 'logged');
    const cbs = (await env.http().post('/api/system/test-cbs').set(auth(t)).send({ cbs_id: '1001000001' })).body;
    assert.equal(cbs.found, true);
    assert.equal(cbs.name, 'Rupali Agro Processing Ltd.');
    assert.equal((await env.http().post('/api/system/test-ad').set(auth(t)).send({ username: 'x', password: 'y' })).status, 400, 'AD not set up');
    const actions = await env.knex('audit_log').where({ entity: 'system' }).pluck('action');
    assert.deepEqual(actions.sort(), ['test_cbs', 'test_email']);
  });

  it('maps a CBS response with a mapping file', () => {
    assert.equal(normaliseDate('30/06/2027'), '2027-06-30');
    assert.equal(normaliseDate('2027-06-30T00:00:00Z'), '2027-06-30');
    assert.equal(normaliseDate('06/30/2027', 'MM/DD/YYYY'), '2027-06-30');
    assert.equal(normaliseDate('junk'), undefined);
    const c = mapCustomer({ data: { id: 77, nm: ' Hasan Store ', typ: 'P', lic: { exp: '31/12/2026' }, owners: [{ n: 'Hasan', rel: 'PROP', pct: '100' }] } }, {
      root: 'data',
      fields: { cbs_id: 'id', name: 'nm', customer_type: { path: 'typ', map: { P: 'proprietorship' } }, trade_license_expiry: { path: 'lic.exp', date: 'DD/MM/YYYY' }, branch_code: { value: 'HO' } },
      people: { path: 'owners', fields: { name: 'n', role: { path: 'rel', map: { PROP: 'proprietor' } }, share_percent: 'pct' } },
    }, '77');
    assert.deepEqual(c, {
      cbs_id: '77', name: 'Hasan Store', customer_type: 'proprietorship', branch_code: 'HO', trade_license_expiry: '2026-12-31',
      people: [{ role: 'proprietor', name: 'Hasan', share_percent: 100 }],
    });
    assert.equal(mapCustomer({ status: 'NOT_FOUND' }, { notFound: { path: 'status', equals: 'NOT_FOUND' } }, '1'), null);
  });

  it('calls the bank over HTTP with its credentials', async () => {
    const seen: string[] = [];
    const server = http.createServer((req, res) => {
      seen.push(`${req.url} ${req.headers['x-api-key']}`);
      if (req.url === '/api/v1/customer/1001') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ customerName: 'Bank Customer', customerType: 'company' })); return; }
      if (req.url === '/api/v1/customer/slow') return;
      res.statusCode = req.url === '/api/v1/customer/500' ? 500 : 404; res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const cbs = new HttpCbsAdapter({
      baseUrl: `http://127.0.0.1:${port}/api/v1`, customerPath: 'customer/{cbsId}', auth: 'header', authHeader: 'X-Api-Key', token: 'k1',
      timeoutMs: 300, rejectUnauthorized: true, mapping: { fields: { name: 'customerName', customer_type: 'customerType' } },
    });
    try {
      assert.deepEqual(await cbs.findCustomer('1001'), { cbs_id: '1001', name: 'Bank Customer', customer_type: 'company' });
      assert.equal(await cbs.findCustomer('9999'), null);
      await assert.rejects(cbs.findCustomer('500'), /answered 500/);
      await assert.rejects(cbs.findCustomer('slow'), /did not answer in time/);
      assert.equal(await cbs.findCustomer('../admin'), null, 'odd IDs never reach the bank');
      assert.equal(seen[0], '/api/v1/customer/1001 k1');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
