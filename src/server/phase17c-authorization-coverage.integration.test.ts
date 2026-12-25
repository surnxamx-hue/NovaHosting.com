/**
 * Phase 17C — Authorization coverage completion (DNS/SSL/DB/Backup/Billing/Admin/Agent/Webhook)
 * Local temp SQLite + 127.0.0.1 only. Real requireAuth + ownership. No production logic changes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-phase17c-'));
process.env.NOVA_DB_PATH = path.join(testTempRoot, 'nova_test.db');
process.env.NOVA_TENANTS_ROOT = path.join(testTempRoot, 'tenants');
process.env.NOVA_BACKUPS_ROOT = path.join(testTempRoot, 'backups');
process.env.NOVA_CERTS_ROOT = path.join(testTempRoot, 'certs');
process.env.PAYMENTS_ENABLED = 'false';
process.env.DNS_PROVISIONING_ENABLED = 'false';
process.env.HOSTING_PROVISIONING_ENABLED = 'true';
process.env.NODE_AGENT_ENABLED = 'false';
process.env.APP_URL = 'http://127.0.0.1:0';

const { db, initSchemaAndSeed, TENANTS_ROOT } = await import('./db');
const { createApiRouter } = await import('./routes');

let server: http.Server;
let baseUrl = '';
const runId = crypto.randomBytes(4).toString('hex');

type ApiResult = { status: number; json: Record<string, unknown>; raw: string };

async function api(method: string, routePath: string, opts: { token?: string; body?: unknown } = {}): Promise<ApiResult> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}/api${routePath}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const raw = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  return { status: res.status, json, raw };
}

function isDeny(status: number): boolean {
  return status === 401 || status === 403 || status === 404;
}

test.before(async () => {
  initSchemaAndSeed();
  const app = express();
  app.set('trust proxy', false);
  app.use(express.json({ limit: '16mb' }));
  app.use('/api', createApiRouter({ mailSender: { async send() {} } }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) await new Promise<void>((r) => server.close(() => r()));
  try {
    fs.rmSync(testTempRoot, { recursive: true, force: true });
  } catch { /* ignore */ }
});

test('17C-ENV local isolation', () => {
  assert.ok(process.env.NOVA_DB_PATH?.includes('nova-phase17c-'));
  assert.ok(baseUrl.startsWith('http://127.0.0.1:'));
  assert.equal(process.env.PAYMENTS_ENABLED, 'false');
  assert.equal(process.env.DNS_PROVISIONING_ENABLED, 'false');
  assert.equal(process.env.NODE_AGENT_ENABLED, 'false');
});

test('17C authorization coverage — multi-resource two-account matrix', async () => {
  db.prepare('DELETE FROM login_attempts').run();
  const freePlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'free'").get() as { id: number };

  const regA = await api('POST', '/auth/register', {
    body: { email: `p17c-a-${runId}@example.test`, password: 'P17c-A-Pass1!', fullName: 'P17C A' },
  });
  assert.equal(regA.status, 201, regA.raw);
  const tokenA = String(regA.json.token);
  const userA = regA.json.user as { id: number };

  const regB = await api('POST', '/auth/register', {
    body: { email: `p17c-b-${runId}@example.test`, password: 'P17c-B-Pass1!', fullName: 'P17C B' },
  });
  assert.equal(regB.status, 201, regB.raw);
  const tokenB = String(regB.json.token);
  const userB = regB.json.user as { id: number };
  assert.notEqual(userA.id, userB.id);
  assert.notEqual(tokenA, tokenB);

  const provA = await api('POST', '/portal/hosting', {
    token: tokenA,
    body: { planId: freePlan.id, primaryDomain: `a17c-${runId}.novahost.cloud` },
  });
  assert.equal(provA.status, 201, provA.raw);
  const acctA = provA.json.account as { id: number; account_code: string };

  const provB = await api('POST', '/portal/hosting', {
    token: tokenB,
    body: { planId: freePlan.id, primaryDomain: `b17c-${runId}.novahost.cloud` },
  });
  assert.equal(provB.status, 201, provB.raw);
  const acctB = provB.json.account as { id: number; account_code: string };

  // Seed domain rows owned by each user (schema-aligned fixture; ownership uses user_id)
  const insDom = db.prepare(`
    INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, expires_at)
    VALUES (?, ?, ?, 'external', 'addon', 'active', datetime('now', '+30 days'))
  `);
  const domA = insDom.run(userA.id, acctA.id, `dom-a-${runId}.example.test`);
  const domB = insDom.run(userB.id, acctB.id, `dom-b-${runId}.example.test`);
  const domainIdA = Number(domA.lastInsertRowid);
  const domainIdB = Number(domB.lastInsertRowid);

  // --- DNS ---
  const dnsReadCross = await api('GET', `/portal/dns/${domainIdB}`, { token: tokenA });
  assert.ok(isDeny(dnsReadCross.status) || dnsReadCross.status === 503, 'dns read cross status=' + dnsReadCross.status);
  assert.ok(!dnsReadCross.raw.includes(`dom-b-${runId}`));

  const dnsReadOwn = await api('GET', `/portal/dns/${domainIdA}`, { token: tokenA });
  assert.ok(dnsReadOwn.status === 200 || isDeny(dnsReadOwn.status));

  const dnsCreateCross = await api('POST', `/portal/dns/${domainIdB}`, {
    token: tokenA,
    body: { type: 'A', name: 'evil', content: '1.2.3.4', ttl: 300 },
  });
  // 404 ownership deny, or 503 when DNS provider disabled after authz — either must not mutate B records.
  assert.ok(isDeny(dnsCreateCross.status) || dnsCreateCross.status === 503, 'dns create cross status=' + dnsCreateCross.status);
  const recCountB = (db.prepare('SELECT COUNT(*) as c FROM domain_records WHERE domain_id = ?').get(domainIdB) as { c: number }).c;
  assert.equal(recCountB, 0, 'no DNS record side effect on B');

  const dnsPropCross = await api('GET', `/portal/dns/${domainIdB}/propagate`, { token: tokenA });
  assert.ok(isDeny(dnsPropCross.status));

  // Fake record for B then cross delete
  const recIns = db.prepare(`
    INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied)
    VALUES (?, 'A', 'www', '9.9.9.9', 300, 0)
  `).run(domainIdB);
  const recordIdB = Number(recIns.lastInsertRowid);
  const dnsDelCross = await api('DELETE', `/portal/dns/record/${recordIdB}`, { token: tokenA });
  const recStill = db.prepare('SELECT id, content FROM domain_records WHERE id = ?').get(recordIdB) as
    | { id: number; content: string }
    | undefined;
  // Primary security evidence is absence of mutation, not only status code.
  assert.ok(recStill, 'record B must remain after cross-tenant DELETE (status=' + dnsDelCross.status + ')');

  const dnsPatchCross = await api('PATCH', `/portal/dns/record/${recordIdB}`, {
    token: tokenA,
    body: { content: '8.8.8.8', ttl: 60 },
  });
  const recAfter = db.prepare('SELECT content FROM domain_records WHERE id = ?').get(recordIdB) as { content: string };
  assert.equal(recAfter.content, '9.9.9.9', 'record B content must not change (status=' + dnsPatchCross.status + ')');

  // Customer → admin DNS
  assert.ok(isDeny((await api('GET', '/admin/dns', { token: tokenA })).status));

  // --- SSL (list + cross id operations) ---
  const sslListA = await api('GET', '/portal/ssl', { token: tokenA });
  assert.ok(sslListA.status === 200 || isDeny(sslListA.status));

  // Insert synthetic cert owned by B if table allows
  let certIdB: number | null = null;
  try {
    const certIns = db.prepare(`
      INSERT INTO ssl_certificates (user_id, domain_name, status, auto_renew, force_https)
      VALUES (?, ?, 'active', 1, 0)
    `).run(userB.id, `ssl-b-${runId}.example.test`);
    certIdB = Number(certIns.lastInsertRowid);
  } catch {
    certIdB = null;
  }
  if (certIdB) {
    for (const [method, pathSuffix] of [
      ['POST', `/portal/ssl/${certIdB}/toggle-https`],
      ['POST', `/portal/ssl/${certIdB}/toggle-auto-renew`],
      ['POST', `/portal/ssl/${certIdB}/renew`],
      ['POST', `/portal/ssl/${certIdB}/revoke`],
      ['DELETE', `/portal/ssl/${certIdB}`],
    ] as const) {
      const r = await api(method, pathSuffix, { token: tokenA, body: {} });
      assert.ok(isDeny(r.status), `SSL cross ${method} ${pathSuffix} got ${r.status}`);
    }
    assert.ok(db.prepare('SELECT id FROM ssl_certificates WHERE id = ?').get(certIdB), 'cert B remains');
  }

  // --- Databases ---
  assert.ok(isDeny((await api('GET', `/portal/databases/${acctB.id}`, { token: tokenA })).status));
  assert.ok(isDeny((await api('POST', `/portal/databases/${acctB.id}`, {
    token: tokenA,
    body: { dbName: 'evil_db' },
  })).status));

  let dbIdB: number | null = null;
  try {
    const dbIns = db.prepare(`
      INSERT INTO databases (account_id, db_name, db_user, status)
      VALUES (?, ?, ?, 'active')
    `).run(acctB.id, `db_b_${runId}`, `u_b_${runId}`);
    dbIdB = Number(dbIns.lastInsertRowid);
  } catch {
    try {
      const dbIns2 = db.prepare(`
        INSERT INTO databases (account_id, db_name, status)
        VALUES (?, ?, 'active')
      `).run(acctB.id, `db_b_${runId}`);
      dbIdB = Number(dbIns2.lastInsertRowid);
    } catch {
      dbIdB = null;
    }
  }
  if (dbIdB) {
    assert.ok(isDeny((await api('GET', `/portal/databases/db/${dbIdB}/inspect`, { token: tokenA })).status));
    assert.ok(isDeny((await api('GET', `/portal/databases/db/${dbIdB}/export`, { token: tokenA })).status));
    assert.ok(isDeny((await api('DELETE', `/portal/databases/db/${dbIdB}`, { token: tokenA })).status));
    assert.ok(db.prepare('SELECT id FROM databases WHERE id = ?').get(dbIdB), 'db B remains');
  }
  assert.ok(isDeny((await api('GET', '/admin/databases', { token: tokenA })).status));

  // --- Backups ---
  const bakList = await api('GET', '/portal/backups', { token: tokenA });
  assert.ok(bakList.status === 200 || isDeny(bakList.status));

  const schedCross = await api('POST', `/portal/backups/schedule/${acctB.id}`, {
    token: tokenA,
    body: { frequency: 'daily', retentionDays: 3, enabled: true },
  });
  assert.ok(isDeny(schedCross.status));

  let backupIdB: number | null = null;
  try {
    const bIns = db.prepare(`
      INSERT INTO backups (account_id, user_id, backup_type, filename, file_path, size_bytes, status)
      VALUES (?, ?, 'full', ?, ?, 10, 'completed')
    `).run(acctB.id, userB.id, `b-${runId}.zip`, path.join(testTempRoot, `b-${runId}.zip`));
    backupIdB = Number(bIns.lastInsertRowid);
    fs.writeFileSync(path.join(testTempRoot, `b-${runId}.zip`), 'fake');
  } catch {
    backupIdB = null;
  }
  if (backupIdB) {
    const beforePath = (db.prepare('SELECT file_path FROM backups WHERE id = ?').get(backupIdB) as { file_path: string }).file_path;
    assert.ok(isDeny((await api('POST', `/portal/backups/${backupIdB}/restore`, { token: tokenA, body: {} })).status));
    assert.ok(isDeny((await api('GET', `/portal/backups/${backupIdB}/download`, { token: tokenA })).status));
    assert.ok(isDeny((await api('DELETE', `/portal/backups/${backupIdB}`, { token: tokenA })).status));
    assert.ok(db.prepare('SELECT id FROM backups WHERE id = ?').get(backupIdB), 'backup B remains');
    assert.equal(
      (db.prepare('SELECT file_path FROM backups WHERE id = ?').get(backupIdB) as { file_path: string }).file_path,
      beforePath,
    );
  }
  assert.ok(isDeny((await api('POST', '/admin/backups/trigger', { token: tokenA, body: {} })).status));

  // --- Billing ---
  // Feature-disabled path (PAYMENTS_ENABLED=false): expect 503 FEATURE_DISABLED, no mutation.
  process.env.PAYMENTS_ENABLED = 'false';
  {
    let subIdFeat: number | null = null;
    try {
      const sIns = db.prepare(`
        INSERT INTO subscriptions (user_id, account_id, plan_id, billing_cycle, auto_renew, status, current_period_end)
        VALUES (?, ?, ?, 'monthly', 1, 'active', datetime('now', '+30 days'))
      `).run(userB.id, acctB.id, freePlan.id);
      subIdFeat = Number(sIns.lastInsertRowid);
    } catch {
      subIdFeat = null;
    }
    if (subIdFeat) {
      const cancelFeat = await api('POST', `/portal/billing/subscriptions/${subIdFeat}/cancel`, { token: tokenA, body: {} });
      assert.equal(cancelFeat.status, 503, cancelFeat.raw);
      assert.equal(cancelFeat.json.code, 'FEATURE_DISABLED');
      assert.equal(cancelFeat.json.feature, 'PAYMENTS_ENABLED');
      const rowFeat = db.prepare('SELECT status, auto_renew FROM subscriptions WHERE id = ?').get(subIdFeat) as {
        status: string;
        auto_renew: number;
      };
      assert.equal(rowFeat.status, 'active');
      assert.equal(Number(rowFeat.auto_renew), 1);
    }
  }

  // Ownership path: enable payments feature only in-process (no live provider required for cancel/toggle).
  process.env.PAYMENTS_ENABLED = 'true';
  assert.ok(isDeny((await api('GET', '/portal/billing')).status));
  const billA = await api('GET', '/portal/billing', { token: tokenA });
  assert.ok(billA.status === 200 || isDeny(billA.status) || billA.status === 400);

  let subIdB: number | null = null;
  try {
    const sIns = db.prepare(`
      INSERT INTO subscriptions (user_id, account_id, plan_id, billing_cycle, auto_renew, status, current_period_end)
      VALUES (?, ?, ?, 'monthly', 1, 'active', datetime('now', '+30 days'))
    `).run(userB.id, acctB.id, freePlan.id);
    subIdB = Number(sIns.lastInsertRowid);
  } catch {
    subIdB = null;
  }
  if (subIdB) {
    const cancelCross = await api('POST', `/portal/billing/subscriptions/${subIdB}/cancel`, { token: tokenA, body: {} });
    assert.notEqual(cancelCross.status, 503, 'payments flag on must reach ownership');
    assert.equal(cancelCross.status, 404, cancelCross.raw);
    const toggleCross = await api('POST', `/portal/billing/subscriptions/${subIdB}/toggle-renew`, { token: tokenA, body: {} });
    assert.notEqual(toggleCross.status, 503);
    assert.equal(toggleCross.status, 404, toggleCross.raw);
    const subRow = db.prepare('SELECT status, auto_renew FROM subscriptions WHERE id = ?').get(subIdB) as {
      status: string;
      auto_renew: number;
    };
    assert.equal(subRow.status, 'active');
    assert.equal(Number(subRow.auto_renew), 1);
  }
  assert.ok(isDeny((await api('GET', '/admin/billing', { token: tokenA })).status));
  assert.ok(isDeny((await api('POST', '/admin/billing/run-renewals', { token: tokenA, body: {} })).status));
  process.env.PAYMENTS_ENABLED = 'false';

  // Webhook with payments disabled — must not look like successful payment processing
  const hook = await api('POST', '/billing/webhook', { body: { id: 'evt-17c', type: 'x' } });
  if (hook.status >= 200 && hook.status < 300) {
    const body = JSON.stringify(hook.json);
    assert.ok(
      body.includes('disabled') ||
        body.includes('ignored') ||
        body.includes('error') ||
        body.includes('invalid') ||
        body.includes('signature') ||
        Object.keys(hook.json).length === 0,
      'unexpected payment webhook success: ' + body.slice(0, 200),
    );
  }

  // --- Node agent ---
  // Feature gate runs before auth/signature checks (routes.ts requireRuntimeFeature on /agent/*).
  // With NODE_AGENT_ENABLED=false (this suite default), expect 503 FEATURE_DISABLED — not isDeny.
  assert.equal(process.env.NODE_AGENT_ENABLED, 'false');
  const hb = await api('POST', '/agent/heartbeat', { body: { node_code: 'nope', status: 'ok' } });
  assert.equal(hb.status, 503, hb.raw);
  assert.equal(hb.json.code, 'FEATURE_DISABLED');
  assert.equal(hb.json.feature, 'NODE_AGENT_ENABLED');

  // --- Admin RBAC sample ---
  for (const ep of ['/admin/overview', '/admin/users', '/admin/hosting', '/admin/settings', '/admin/security']) {
    assert.ok(isDeny((await api('GET', ep, { token: tokenA })).status), `customer denied ${ep}`);
  }

  // Files regression sample bidirectional
  await api('POST', `/portal/files/${acctA.id}/save`, {
    token: tokenA,
    body: { filePath: 'a17c.txt', content: 'A17C' },
  });
  await api('POST', `/portal/files/${acctB.id}/save`, {
    token: tokenB,
    body: { filePath: 'b17c.txt', content: 'B17C' },
  });
  assert.equal((await api('GET', `/portal/files/${acctB.id}`, { token: tokenA })).status, 404);
  assert.equal((await api('GET', `/portal/files/${acctA.id}`, { token: tokenB })).status, 404);
  const bFile = path.join(TENANTS_ROOT, acctB.account_code, 'public_html', 'b17c.txt');
  if (fs.existsSync(bFile)) {
    const before = fs.readFileSync(bFile, 'utf8');
    assert.equal((await api('DELETE', `/portal/files/${acctB.id}?path=b17c.txt`, { token: tokenA })).status, 404);
    assert.equal(fs.readFileSync(bFile, 'utf8'), before);
  }
});
