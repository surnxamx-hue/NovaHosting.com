/**
 * Phase 17D-A2 (remediated in 17D-A3E) — DNS feature-gate vs ownership separation
 * Test A: DNS_PROVISIONING_ENABLED=false → 503 FEATURE_DISABLED, no DB mutation
 * Test B: flag true + Cloudflare unconfigured (local_store) → ownership 404 cross-tenant
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-phase17d-a2-'));
process.env.NOVA_DB_PATH = path.join(testTempRoot, 'nova_test.db');
process.env.NOVA_TENANTS_ROOT = path.join(testTempRoot, 'tenants');
process.env.NOVA_BACKUPS_ROOT = path.join(testTempRoot, 'backups');
process.env.NOVA_CERTS_ROOT = path.join(testTempRoot, 'certs');
process.env.PAYMENTS_ENABLED = 'false';
process.env.DNS_PROVISIONING_ENABLED = 'false';
process.env.HOSTING_PROVISIONING_ENABLED = 'true';
process.env.NODE_AGENT_ENABLED = 'false';
process.env.APP_URL = 'http://127.0.0.1:0';

const { db, initSchemaAndSeed } = await import('./db');
const { createApiRouter } = await import('./routes');
const { syncDnsRecordToCloudflare } = await import('./cloudflare');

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

function selectOwnedRecord(recordId: number) {
  return db
    .prepare(
      `
      SELECT dr.id as recordId, dr.content, d.user_id as ownerUserId
      FROM domain_records dr
      JOIN domains d ON d.id = dr.domain_id
      WHERE dr.id = ?
    `,
    )
    .get(recordId) as { recordId: number; content: string; ownerUserId: number } | undefined;
}

test.before(async () => {
  initSchemaAndSeed();
  db.prepare(
    "UPDATE dns_providers SET is_configured = 0, encrypted_api_token = NULL WHERE provider_name = 'cloudflare'",
  ).run();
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
  process.env.DNS_PROVISIONING_ENABLED = 'false';
  if (server) await new Promise<void>((r) => server.close(() => r()));
  try {
    fs.rmSync(testTempRoot, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

test('D17A2-ENV local isolation', () => {
  assert.ok(process.env.NOVA_DB_PATH?.includes('nova-phase17d-a2-'));
  assert.ok(baseUrl.startsWith('http://127.0.0.1:'));
});

test('D17A2-A feature disabled returns 503 without DB mutation', async () => {
  process.env.DNS_PROVISIONING_ENABLED = 'false';
  db.prepare('DELETE FROM login_attempts').run();
  const freePlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'free'").get() as { id: number };

  const regA = await api('POST', '/auth/register', {
    body: { email: `a2a-a-${runId}@example.test`, password: 'A2A-A-Pass1!', fullName: 'A2A A' },
  });
  assert.equal(regA.status, 201, regA.raw);
  const tokenA = String(regA.json.token);

  const regB = await api('POST', '/auth/register', {
    body: { email: `a2a-b-${runId}@example.test`, password: 'A2A-B-Pass1!', fullName: 'A2A B' },
  });
  assert.equal(regB.status, 201, regB.raw);
  const userB = regB.json.user as { id: number };

  const provB = await api('POST', '/portal/hosting', {
    token: String(regB.json.token),
    body: { planId: freePlan.id, primaryDomain: `b-a2a-${runId}.novahost.cloud` },
  });
  assert.equal(provB.status, 201, provB.raw);
  const acctB = provB.json.account as { id: number };

  const domIns = db
    .prepare(
      `
      INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, expires_at)
      VALUES (?, ?, ?, 'external', 'addon', 'active', datetime('now', '+30 days'))
    `,
    )
    .run(userB.id, acctB.id, `dom-a2a-b-${runId}.example.test`);
  assert.equal(domIns.changes, 1);
  const domainIdB = Number(domIns.lastInsertRowid);

  const recIns = db
    .prepare(
      `
      INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied)
      VALUES (?, 'A', 'www', '2.2.2.2', 300, 0)
    `,
    )
    .run(domainIdB);
  assert.equal(recIns.changes, 1);
  const recordIdB = Number(recIns.lastInsertRowid);
  assert.ok(selectOwnedRecord(recordIdB));

  const del = await api('DELETE', `/portal/dns/record/${recordIdB}`, { token: tokenA });
  assert.equal(del.status, 503, del.raw);
  assert.equal(del.json.code, 'FEATURE_DISABLED');
  assert.equal(del.json.feature, 'DNS_PROVISIONING_ENABLED');
  assert.ok(selectOwnedRecord(recordIdB), 'record must remain when feature disabled');
  assert.equal(selectOwnedRecord(recordIdB)?.content, '2.2.2.2');

  const patch = await api('PATCH', `/portal/dns/record/${recordIdB}`, {
    token: tokenA,
    body: { content: '9.9.9.9', ttl: 60 },
  });
  assert.equal(patch.status, 503);
  assert.equal(patch.json.code, 'FEATURE_DISABLED');
  assert.equal(selectOwnedRecord(recordIdB)?.content, '2.2.2.2');
});

test('D17A2-B ownership when DNS provisioning enabled (local_store)', async () => {
  process.env.DNS_PROVISIONING_ENABLED = 'true';
  db.prepare(
    "UPDATE dns_providers SET is_configured = 0, encrypted_api_token = NULL WHERE provider_name = 'cloudflare'",
  ).run();
  const probe = await syncDnsRecordToCloudflare('delete', null, null);
  assert.equal(probe.mode, 'local_store');

  db.prepare('DELETE FROM login_attempts').run();
  const freePlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'free'").get() as { id: number };

  const regA = await api('POST', '/auth/register', {
    body: { email: `a2b-a-${runId}@example.test`, password: 'A2B-A-Pass1!', fullName: 'A2B A' },
  });
  assert.equal(regA.status, 201, regA.raw);
  const tokenA = String(regA.json.token);
  const userA = regA.json.user as { id: number };

  const regB = await api('POST', '/auth/register', {
    body: { email: `a2b-b-${runId}@example.test`, password: 'A2B-B-Pass1!', fullName: 'A2B B' },
  });
  assert.equal(regB.status, 201, regB.raw);
  const tokenB = String(regB.json.token);
  const userB = regB.json.user as { id: number };

  const provA = await api('POST', '/portal/hosting', {
    token: tokenA,
    body: { planId: freePlan.id, primaryDomain: `a-a2b-${runId}.novahost.cloud` },
  });
  assert.equal(provA.status, 201, provA.raw);
  const acctA = provA.json.account as { id: number };

  const provB = await api('POST', '/portal/hosting', {
    token: tokenB,
    body: { planId: freePlan.id, primaryDomain: `b-a2b-${runId}.novahost.cloud` },
  });
  assert.equal(provB.status, 201, provB.raw);
  const acctB = provB.json.account as { id: number };

  const insDom = db.prepare(`
    INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, expires_at)
    VALUES (?, ?, ?, 'external', 'addon', 'active', datetime('now', '+30 days'))
  `);
  const domainIdA = Number(insDom.run(userA.id, acctA.id, `dom-a2b-a-${runId}.example.test`).lastInsertRowid);
  const domainIdB = Number(insDom.run(userB.id, acctB.id, `dom-a2b-b-${runId}.example.test`).lastInsertRowid);

  const insRec = db.prepare(`
    INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied)
    VALUES (?, 'A', ?, ?, 300, 0)
  `);
  const recA = Number(insRec.run(domainIdA, 'own-a', '1.1.1.1').lastInsertRowid);
  const recB = Number(insRec.run(domainIdB, 'own-b', '2.2.2.2').lastInsertRowid);
  assert.equal(Number(selectOwnedRecord(recB)?.ownerUserId), Number(userB.id));

  const delCross = await api('DELETE', `/portal/dns/record/${recB}`, { token: tokenA });
  assert.notEqual(delCross.status, 503, 'must reach ownership handler');
  assert.equal(delCross.status, 404, delCross.raw);
  assert.ok(selectOwnedRecord(recB));
  assert.equal(selectOwnedRecord(recB)?.content, '2.2.2.2');

  const patchCross = await api('PATCH', `/portal/dns/record/${recB}`, {
    token: tokenA,
    body: { content: '8.8.8.8', ttl: 60 },
  });
  assert.notEqual(patchCross.status, 503);
  assert.equal(patchCross.status, 404);
  assert.equal(selectOwnedRecord(recB)?.content, '2.2.2.2');

  const delOwn = await api('DELETE', `/portal/dns/record/${recA}`, { token: tokenA });
  assert.ok(delOwn.status >= 200 && delOwn.status < 300, delOwn.raw);
  assert.equal(selectOwnedRecord(recA), undefined);
  assert.ok(selectOwnedRecord(recB));
});
