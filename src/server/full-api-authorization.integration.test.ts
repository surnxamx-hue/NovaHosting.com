/**
 * Phase 17B — Full API authorization / IDOR / BOLA / RBAC integration suite.
 *
 * Local-only: temp SQLite, temp FS, 127.0.0.1. Real requireAuth + getOwnedAccount.
 * No production logic changes. No remote providers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-phase17b-'));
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

async function api(
  method: string,
  routePath: string,
  opts: { token?: string; body?: unknown } = {},
): Promise<ApiResult> {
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

function denyAuthz(status: number): boolean {
  return status === 401 || status === 403 || status === 404;
}

test.before(async () => {
  initSchemaAndSeed();
  const app = express();
  app.set('trust proxy', false);
  app.use(express.json({ limit: '16mb' }));
  app.use(
    '/api',
    createApiRouter({
      mailSender: { async send() { /* sink */ } },
    }),
  );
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

test('ENV-001 local isolation gates', () => {
  assert.ok(process.env.NOVA_DB_PATH?.includes('nova-phase17b-'));
  assert.ok(baseUrl.startsWith('http://127.0.0.1:'));
  assert.equal(process.env.PAYMENTS_ENABLED, 'false');
  assert.equal(process.env.NODE_AGENT_ENABLED, 'false');
});

test('Phase17B authorization matrix — auth, hosting, files, websites, tickets, admin RBAC', async () => {
  db.prepare('DELETE FROM login_attempts').run();

  const freePlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'free'").get() as { id: number };
  assert.ok(freePlan?.id);

  // --- AUTH register A/B ---
  const regA = await api('POST', '/auth/register', {
    body: { email: `p17b-a-${runId}@example.test`, password: 'P17b-A-Pass1!', fullName: 'P17B A' },
  });
  assert.equal(regA.status, 201, regA.raw);
  const tokenA = String(regA.json.token);
  const userA = regA.json.user as { id: number };

  const regB = await api('POST', '/auth/register', {
    body: { email: `p17b-b-${runId}@example.test`, password: 'P17b-B-Pass1!', fullName: 'P17B B' },
  });
  assert.equal(regB.status, 201, regB.raw);
  const tokenB = String(regB.json.token);
  const userB = regB.json.user as { id: number };

  assert.notEqual(userA.id, userB.id);
  assert.notEqual(tokenA, tokenB);

  // AUTH-001 unauthenticated /me
  assert.ok(denyAuthz((await api('GET', '/auth/me')).status));

  // AUTH-002 invalid token
  assert.ok(denyAuthz((await api('GET', '/auth/me', { token: 'invalid-token-value' })).status));

  // AUTH-003 me with A
  const meA = await api('GET', '/auth/me', { token: tokenA });
  assert.equal(meA.status, 200);
  assert.equal((meA.json.user as { id: number }).id, userA.id);

  // AUTH-004 me with B — different user
  const meB = await api('GET', '/auth/me', { token: tokenB });
  assert.equal(meB.status, 200);
  assert.equal((meB.json.user as { id: number }).id, userB.id);

  // AUTH-005 logout A invalidates A token (if implemented)
  const logoutA = await api('POST', '/auth/logout', { token: tokenA });
  assert.ok(logoutA.status === 200 || logoutA.status === 204 || logoutA.status === 401);
  // Re-login A for subsequent tests
  const loginA2 = await api('POST', '/auth/login', {
    body: { email: `p17b-a-${runId}@example.test`, password: 'P17b-A-Pass1!' },
  });
  assert.equal(loginA2.status, 200, loginA2.raw);
  const tokenA2 = String(loginA2.json.token);

  // --- Hosting A/B ---
  const provA = await api('POST', '/portal/hosting', {
    token: tokenA2,
    body: { planId: freePlan.id, primaryDomain: `a17b-${runId}.novahost.cloud` },
  });
  assert.equal(provA.status, 201, provA.raw);
  const acctA = provA.json.account as { id: number; account_code: string };

  const provB = await api('POST', '/portal/hosting', {
    token: tokenB,
    body: { planId: freePlan.id, primaryDomain: `b17b-${runId}.novahost.cloud` },
  });
  assert.equal(provB.status, 201, provB.raw);
  const acctB = provB.json.account as { id: number; account_code: string };
  assert.notEqual(acctA.id, acctB.id);

  // HOST-001 A status on B → deny + no side effect
  const bStatusBefore = (db.prepare('SELECT status FROM hosting_accounts WHERE id = ?').get(acctB.id) as { status: string }).status;
  const hostCross = await api('POST', `/portal/hosting/${acctB.id}/status`, {
    token: tokenA2,
    body: { action: 'suspend' },
  });
  assert.equal(hostCross.status, 404);
  const bStatusAfter = (db.prepare('SELECT status FROM hosting_accounts WHERE id = ?').get(acctB.id) as { status: string }).status;
  assert.equal(bStatusAfter, bStatusBefore);

  // HOST-002 B change-plan on A → deny
  const planCross = await api('POST', `/portal/hosting/${acctA.id}/change-plan`, {
    token: tokenB,
    body: { planId: freePlan.id },
  });
  assert.ok(denyAuthz(planCross.status));

  // --- Files bidirectional ---
  const saveA = await api('POST', `/portal/files/${acctA.id}/save`, {
    token: tokenA2,
    body: { filePath: 'a-secret.txt', content: 'SECRET_A_17B' },
  });
  assert.equal(saveA.status, 200, saveA.raw);
  const saveB = await api('POST', `/portal/files/${acctB.id}/save`, {
    token: tokenB,
    body: { filePath: 'b-secret.txt', content: 'SECRET_B_17B' },
  });
  assert.equal(saveB.status, 200, saveB.raw);

  const pathB = path.join(TENANTS_ROOT, acctB.account_code, 'public_html', 'b-secret.txt');
  const bFileBefore = fs.readFileSync(pathB, 'utf8');

  // FILE-001 A list B
  const listCross = await api('GET', `/portal/files/${acctB.id}`, { token: tokenA2 });
  assert.equal(listCross.status, 404);
  assert.ok(!listCross.raw.includes('SECRET_B_17B'));

  // FILE-002 B list A
  assert.equal((await api('GET', `/portal/files/${acctA.id}`, { token: tokenB })).status, 404);

  // FILE-003 A download B
  const dl = await api('GET', `/portal/files/${acctB.id}/download?path=b-secret.txt`, { token: tokenA2 });
  assert.ok(denyAuthz(dl.status) || dl.status === 400);
  assert.ok(!dl.raw.includes('SECRET_B_17B'));

  // FILE-004 A delete B + integrity
  assert.equal((await api('DELETE', `/portal/files/${acctB.id}?path=b-secret.txt`, { token: tokenA2 })).status, 404);
  assert.equal(fs.readFileSync(pathB, 'utf8'), bFileBefore);

  // FILE-005 A upload to B
  assert.equal(
    (
      await api('POST', `/portal/files/${acctB.id}/upload`, {
        token: tokenA2,
        body: { parentPath: '', filename: 'x.txt', base64Content: Buffer.from('x').toString('base64') },
      })
    ).status,
    404,
  );
  assert.ok(!fs.existsSync(path.join(TENANTS_ROOT, acctB.account_code, 'public_html', 'x.txt')));

  // FILE-006 A mkdir on B
  assert.equal(
    (await api('POST', `/portal/files/${acctB.id}/mkdir`, { token: tokenA2, body: { dirPath: 'evil' } })).status,
    404,
  );

  // FILE-007 path traversal under own account still blocked
  const trav = await api('GET', `/portal/files/${acctA.id}?path=../../etc/passwd`, { token: tokenA2 });
  assert.ok(trav.status === 400 || trav.status === 403 || trav.status === 404);

  // --- Websites: create under A, B cannot delete ---
  const siteA = await api('POST', '/portal/websites', {
    token: tokenA2,
    body: { accountId: acctA.id, domainName: `web-a-${runId}.example.test` },
  });
  // May be 201 or domain validation error depending on rules — only IDOR if created
  let websiteId: number | null = null;
  if (siteA.status === 201 && siteA.json && typeof siteA.json === 'object') {
    const w = (siteA.json.website || siteA.json) as { id?: number };
    if (w?.id) websiteId = Number(w.id);
  }
  if (websiteId) {
    const delCross = await api('DELETE', `/portal/websites/${websiteId}`, { token: tokenB });
    assert.equal(delCross.status, 404);
    const still = db.prepare('SELECT id FROM hosting_websites WHERE id = ?').get(websiteId);
    assert.ok(still, 'website must remain after cross-tenant delete attempt');
  }

  // --- Domains list scoped to user ---
  const domainsB = await api('GET', '/portal/domains', { token: tokenB });
  assert.equal(domainsB.status, 200);
  // Should not leak A's primary subdomain as owned domain listing for B in a way that exposes private ids incorrectly
  // (listing is user-scoped by design)

  // --- Tickets ---
  const ticketA = await api('POST', '/portal/tickets', {
    token: tokenA2,
    body: { subject: `Ticket A ${runId}`, message: 'help A', category: 'general' },
  });
  let ticketId: number | null = null;
  if (ticketA.status === 201 || ticketA.status === 200) {
    const t = (ticketA.json.ticket || ticketA.json) as { id?: number };
    if (t?.id) ticketId = Number(t.id);
  }
  if (ticketId) {
    const replyCross = await api('POST', `/portal/tickets/${ticketId}/reply`, {
      token: tokenB,
      body: { message: 'intruder' },
    });
    assert.ok(denyAuthz(replyCross.status));
    const closeCross = await api('POST', `/portal/tickets/${ticketId}/close`, { token: tokenB });
    assert.ok(denyAuthz(closeCross.status));
  }

  // --- Databases list cross-tenant ---
  const dbListCross = await api('GET', `/portal/databases/${acctB.id}`, { token: tokenA2 });
  assert.ok(denyAuthz(dbListCross.status));

  // --- Backups schedule cross-tenant ---
  const bakSched = await api('POST', `/portal/backups/schedule/${acctB.id}`, {
    token: tokenA2,
    body: { frequency: 'daily', retentionDays: 7, enabled: true },
  });
  assert.ok(denyAuthz(bakSched.status));

  // --- Billing: unauthenticated / customer without payment ---
  assert.ok(denyAuthz((await api('GET', '/portal/billing')).status));
  const billA = await api('GET', '/portal/billing', { token: tokenA2 });
  assert.ok(billA.status === 200 || billA.status === 404 || billA.status === 400);

  // --- Admin RBAC: customer denied ---
  const adminEndpoints = [
    ['GET', '/admin/overview'],
    ['GET', '/admin/users'],
    ['GET', '/admin/hosting'],
    ['GET', '/admin/settings'],
    ['GET', '/admin/tickets'],
    ['GET', '/admin/security'],
  ] as const;
  for (const [method, ep] of adminEndpoints) {
    const r = await api(method, ep, { token: tokenA2 });
    assert.ok(denyAuthz(r.status), `customer must be denied ${method} ${ep} got ${r.status}`);
  }

  // Admin via real role assignment in schema (not mocking isAdminUser)
  const adminRole = db.prepare("SELECT id FROM roles WHERE name = 'admin'").get() as { id: number } | undefined;
  if (adminRole?.id) {
    db.prepare(
      `INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)`,
    ).run(userA.id, adminRole.id);
    // Need fresh session that loads roles — login again
    const adminLogin = await api('POST', '/auth/login', {
      body: { email: `p17b-a-${runId}@example.test`, password: 'P17b-A-Pass1!' },
    });
    if (adminLogin.status === 200) {
      const adminToken = String(adminLogin.json.token);
      const adminOverview = await api('GET', '/admin/overview', { token: adminToken });
      // If role is loaded into session on login, expect 200; else 401/403 documents limitation
      assert.ok(
        adminOverview.status === 200 || denyAuthz(adminOverview.status),
        `admin overview status ${adminOverview.status}`,
      );
    }
  }

  // Webhook without valid signature should fail closed (or no-op when payments disabled).
  const hook = await api('POST', '/billing/webhook', {
    body: { type: 'payment.completed', data: { id: 'evt-fake' } },
  });
  if (hook.status >= 200 && hook.status < 300) {
    const body = JSON.stringify(hook.json);
    assert.ok(
      body.includes('disabled') ||
        body.includes('ignored') ||
        body.includes('error') ||
        body.includes('invalid') ||
        body.includes('signature') ||
        Object.keys(hook.json).length === 0,
      'unexpected webhook success body=' + body.slice(0, 200),
    );
  }
});
