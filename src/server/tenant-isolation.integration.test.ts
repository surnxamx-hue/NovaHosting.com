/**
 * Phase 16E — Local two-account empirical tenant isolation harness.
 *
 * Uses a temporary SQLite DB + temp tenants root + localhost-only HTTP server.
 * Does not mock getOwnedAccount / requireAuth / ownership enforcement.
 * Does not touch production, staging, remote D1, or real R2.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-phase16e-'));
process.env.NOVA_DB_PATH = path.join(testTempRoot, 'nova_test.db');
process.env.NOVA_TENANTS_ROOT = path.join(testTempRoot, 'tenants');
process.env.NOVA_BACKUPS_ROOT = path.join(testTempRoot, 'backups');
process.env.NOVA_CERTS_ROOT = path.join(testTempRoot, 'certs');
process.env.PAYMENTS_ENABLED = 'false';
process.env.DNS_PROVISIONING_ENABLED = 'false';
process.env.HOSTING_PROVISIONING_ENABLED = 'true';
process.env.NODE_AGENT_ENABLED = 'false';
// Isolate mail to log-only path where applicable
process.env.APP_URL = process.env.APP_URL || 'http://127.0.0.1:0';

const {
  db,
  initSchemaAndSeed,
  TENANTS_ROOT,
} = await import('./db');
const { createApiRouter } = await import('./routes');
const {
  tenantObjectKey,
  assertSafeTenantAccountCode,
  normalizeRelativeStoragePath,
} = await import('./object-storage');
const { resolveSafeTenantPath } = await import('../lib/security');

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

test.before(async () => {
  initSchemaAndSeed();
  const app = express();
  app.set('trust proxy', false);
  app.use(express.json({ limit: '16mb' }));
  app.use(
    '/api',
    createApiRouter({
      mailSender: {
        async send() {
          /* sink — no real email */
        },
      },
    }),
  );

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  try {
    fs.rmSync(testTempRoot, { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
});

test('Phase16E environment is local-only (temp DB, localhost, no remote bindings)', () => {
  assert.ok(process.env.NOVA_DB_PATH?.includes('nova-phase16e-'));
  assert.ok(process.env.NOVA_TENANTS_ROOT?.includes('nova-phase16e-'));
  assert.ok(baseUrl.startsWith('http://127.0.0.1:'));
  assert.equal(process.env.PAYMENTS_ENABLED, 'false');
  assert.equal(process.env.NODE_AGENT_ENABLED, 'false');
});

test('Phase16E two-account empirical isolation matrix', async () => {
  db.prepare('DELETE FROM login_attempts').run();

  const freePlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'free'").get() as { id: number };
  assert.ok(freePlan?.id, 'free plan must exist from seed');

  // --- Register A and B (real auth flow) ---
  const regA = await api('POST', '/auth/register', {
    body: {
      email: `phase16e-a-${runId}@example.test`,
      password: 'Phase16eA-Pass1!',
      fullName: 'Phase16E User A',
    },
  });
  assert.equal(regA.status, 201, `A register: ${regA.raw}`);
  const tokenA = String(regA.json.token);
  const userA = regA.json.user as { id: number };
  assert.ok(userA?.id);
  assert.ok(tokenA.length > 10);

  const regB = await api('POST', '/auth/register', {
    body: {
      email: `phase16e-b-${runId}@example.test`,
      password: 'Phase16eB-Pass1!',
      fullName: 'Phase16E User B',
    },
  });
  assert.equal(regB.status, 201, `B register: ${regB.raw}`);
  const tokenB = String(regB.json.token);
  const userB = regB.json.user as { id: number };
  assert.ok(userB?.id);
  assert.notEqual(userA.id, userB.id);
  assert.notEqual(tokenA, tokenB);

  // --- Provision independent hosting accounts ---
  const provA = await api('POST', '/portal/hosting', {
    token: tokenA,
    body: { planId: freePlan.id, primaryDomain: `a-${runId}.novahost.cloud` },
  });
  assert.equal(provA.status, 201, `A hosting: ${provA.raw}`);
  const acctA = provA.json.account as { id: number; account_code: string };
  assert.ok(acctA?.id && acctA.account_code);

  const provB = await api('POST', '/portal/hosting', {
    token: tokenB,
    body: { planId: freePlan.id, primaryDomain: `b-${runId}.novahost.cloud` },
  });
  assert.equal(provB.status, 201, `B hosting: ${provB.raw}`);
  const acctB = provB.json.account as { id: number; account_code: string };
  assert.ok(acctB?.id && acctB.account_code);
  assert.notEqual(acctA.id, acctB.id);
  assert.notEqual(acctA.account_code, acctB.account_code);

  // T01/T02 own file write + list
  const saveA = await api('POST', `/portal/files/${acctA.id}/save`, {
    token: tokenA,
    body: { filePath: 'a-private.txt', content: 'SECRET_A_ONLY' },
  });
  assert.equal(saveA.status, 200, `A save: ${saveA.raw}`);

  const saveB = await api('POST', `/portal/files/${acctB.id}/save`, {
    token: tokenB,
    body: { filePath: 'b-private.txt', content: 'SECRET_B_ONLY' },
  });
  assert.equal(saveB.status, 200, `B save: ${saveB.raw}`);

  const listA = await api('GET', `/portal/files/${acctA.id}`, { token: tokenA });
  assert.equal(listA.status, 200);
  assert.ok(!JSON.stringify(listA.json).includes('SECRET_B_ONLY'));
  assert.ok(!JSON.stringify(listA.json).includes('b-private.txt') || JSON.stringify(listA.json).includes('a-private'));

  const listB = await api('GET', `/portal/files/${acctB.id}`, { token: tokenB });
  assert.equal(listB.status, 200);
  assert.ok(!JSON.stringify(listB.json).includes('SECRET_A_ONLY'));

  // Snapshot B file for side-effect checks
  const bWeb = path.join(TENANTS_ROOT, acctB.account_code, 'public_html', 'b-private.txt');
  const bBefore = fs.readFileSync(bWeb, 'utf8');
  assert.equal(bBefore, 'SECRET_B_ONLY');

  // T07 A lists B files → DENY
  const aListB = await api('GET', `/portal/files/${acctB.id}`, { token: tokenA });
  assert.equal(aListB.status, 404);
  assert.ok(!aListB.raw.includes('SECRET_B_ONLY'));
  assert.ok(!aListB.raw.includes('b-private.txt'));

  // T08 B lists A files → DENY
  const bListA = await api('GET', `/portal/files/${acctA.id}`, { token: tokenB });
  assert.equal(bListA.status, 404);
  assert.ok(!bListA.raw.includes('SECRET_A_ONLY'));

  // T09 A downloads B file → DENY
  const aDlB = await api('GET', `/portal/files/${acctB.id}/download?path=b-private.txt`, { token: tokenA });
  assert.ok(aDlB.status === 404 || aDlB.status === 403 || aDlB.status === 400);
  assert.ok(!aDlB.raw.includes('SECRET_B_ONLY'));

  // T11 A deletes B file → DENY + no side effect
  const aDelB = await api('DELETE', `/portal/files/${acctB.id}?path=b-private.txt`, { token: tokenA });
  assert.equal(aDelB.status, 404);
  assert.equal(fs.readFileSync(bWeb, 'utf8'), bBefore, 'B file must be unchanged after A delete attempt');

  // T13 A uploads into B account → DENY
  const aUpB = await api('POST', `/portal/files/${acctB.id}/upload`, {
    token: tokenA,
    body: {
      parentPath: '',
      filename: 'intruder.txt',
      base64Content: Buffer.from('INTRUDE').toString('base64'),
    },
  });
  assert.equal(aUpB.status, 404);
  assert.ok(!fs.existsSync(path.join(TENANTS_ROOT, acctB.account_code, 'public_html', 'intruder.txt')));

  // Symmetric B → A
  const aWeb = path.join(TENANTS_ROOT, acctA.account_code, 'public_html', 'a-private.txt');
  const aBefore = fs.readFileSync(aWeb, 'utf8');
  const bDelA = await api('DELETE', `/portal/files/${acctA.id}?path=a-private.txt`, { token: tokenB });
  assert.equal(bDelA.status, 404);
  assert.equal(fs.readFileSync(aWeb, 'utf8'), aBefore);

  // Hosting status cross-tenant
  const aStatusB = await api('POST', `/portal/hosting/${acctB.id}/status`, {
    token: tokenA,
    body: { action: 'suspend' },
  });
  assert.equal(aStatusB.status, 404);
  const bRow = db
    .prepare('SELECT status FROM hosting_accounts WHERE id = ?')
    .get(acctB.id) as { status: string };
  assert.notEqual(bRow.status, 'suspended');

  // Unauthenticated
  const unauth = await api('GET', `/portal/files/${acctA.id}`);
  assert.ok(unauth.status === 401 || unauth.status === 403);

  // Invalid token
  const badTok = await api('GET', `/portal/files/${acctA.id}`, { token: 'not-a-real-session-token' });
  assert.ok(badTok.status === 401 || badTok.status === 403);

  // Object key cross-tenant prefix construction (unit path, real helpers — no mock)
  const keyA = tenantObjectKey(acctA.account_code, 'a-private.txt');
  const keyB = tenantObjectKey(acctB.account_code, 'b-private.txt');
  assert.ok(keyA.startsWith(`tenants/${acctA.account_code}/`));
  assert.ok(keyB.startsWith(`tenants/${acctB.account_code}/`));
  assert.ok(!keyA.includes(acctB.account_code));
  assert.throws(() => tenantObjectKey(acctA.account_code, '../' + acctB.account_code + '/x'));
  assert.throws(() => assertSafeTenantAccountCode('../evil'));
  assert.throws(() => normalizeRelativeStoragePath('a/../../b'));

  // Path confinement under A root
  const baseA = path.join(TENANTS_ROOT, acctA.account_code);
  assert.throws(() => resolveSafeTenantPath(baseA, '../' + acctB.account_code + '/public_html/b-private.txt'));
});
