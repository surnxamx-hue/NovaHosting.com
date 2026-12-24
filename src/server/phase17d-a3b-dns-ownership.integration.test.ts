/**
 * Phase 17D-A3B — DNS ownership integration (two tenants)
 * DNS_PROVISIONING_ENABLED=true so ownership handler runs.
 * Cloudflare provider left unconfigured → syncDnsRecordToCloudflare uses local_store (no network).
 * No production source changes. Real auth + middleware + ownership SQL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-phase17d-a3b-'));
process.env.NOVA_DB_PATH = path.join(testTempRoot, 'nova_test.db');
process.env.NOVA_TENANTS_ROOT = path.join(testTempRoot, 'tenants');
process.env.NOVA_BACKUPS_ROOT = path.join(testTempRoot, 'backups');
process.env.NOVA_CERTS_ROOT = path.join(testTempRoot, 'certs');
process.env.PAYMENTS_ENABLED = 'false';
/** Must be true so feature middleware does not return 503 before ownership. */
process.env.DNS_PROVISIONING_ENABLED = 'true';
process.env.HOSTING_PROVISIONING_ENABLED = 'true';
process.env.NODE_AGENT_ENABLED = 'false';
process.env.APP_URL = 'http://127.0.0.1:0';

const { db, initSchemaAndSeed } = await import('./db');
const { createApiRouter } = await import('./routes');
const { isRuntimeFeatureEnabled } = await import('./runtime-feature-flags');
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

type OwnedRecord = {
  recordId: number;
  domainId: number;
  ownerUserId: number;
  content: string;
  name: string;
  recordType: string;
  ttl: number;
  proxied: number;
};

function selectOwnedRecord(recordId: number): OwnedRecord | null {
  const row = db
    .prepare(
      `
      SELECT dr.id as recordId, dr.domain_id as domainId, d.user_id as ownerUserId,
             dr.content, dr.name, dr.record_type as recordType, dr.ttl, dr.proxied
      FROM domain_records dr
      JOIN domains d ON d.id = dr.domain_id
      WHERE dr.id = ?
    `,
    )
    .get(recordId) as OwnedRecord | undefined;
  return row || null;
}

function assertNotFeatureDisabled(result: ApiResult, label: string): void {
  assert.notEqual(result.status, 503, `${label}: must not be blocked by FEATURE_DISABLED (got 503)`);
  assert.notEqual(result.json.code, 'FEATURE_DISABLED', `${label}: FEATURE_DISABLED code`);
}

function insertDomain(userId: number, accountId: number, domainName: string): number {
  const result = db
    .prepare(
      `
      INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, expires_at)
      VALUES (?, ?, ?, 'external', 'addon', 'active', datetime('now', '+30 days'))
    `,
    )
    .run(userId, accountId, domainName);
  assert.equal(result.changes, 1, 'domain INSERT changes');
  const domainId = Number(result.lastInsertRowid);
  const verify = db.prepare('SELECT id, user_id FROM domains WHERE id = ?').get(domainId) as
    | { id: number; user_id: number }
    | undefined;
  assert.ok(verify);
  assert.equal(Number(verify.user_id), Number(userId));
  return domainId;
}

function insertDnsRecord(domainId: number, expectedOwner: number, name: string, content: string): OwnedRecord {
  const result = db
    .prepare(
      `
      INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied)
      VALUES (?, 'A', ?, ?, 300, 0)
    `,
    )
    .run(domainId, name, content);
  assert.equal(result.changes, 1, 'record INSERT changes');
  const recordId = Number(result.lastInsertRowid);
  const owned = selectOwnedRecord(recordId);
  assert.ok(owned, 'JOIN SELECT after INSERT');
  assert.equal(Number(owned.ownerUserId), Number(expectedOwner));
  assert.equal(owned.content, content);
  return owned;
}

test.before(async () => {
  initSchemaAndSeed();
  // Ensure Cloudflare provider is not configured (no live API).
  db.prepare(
    "UPDATE dns_providers SET is_configured = 0, encrypted_api_token = NULL WHERE provider_name = 'cloudflare'",
  ).run();
  const syncProbe = await syncDnsRecordToCloudflare('delete', null, null);
  assert.equal(syncProbe.mode, 'local_store', 'provider must stay local_store without token/zone');
  assert.equal(syncProbe.synced, false);

  assert.equal(isRuntimeFeatureEnabled('DNS_PROVISIONING_ENABLED'), true);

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
  } catch {
    /* ignore */
  }
});

test('A3B-ENV feature on + provider local_store', () => {
  assert.ok(baseUrl.startsWith('http://127.0.0.1:'));
  assert.equal(process.env.DNS_PROVISIONING_ENABLED, 'true');
  assert.equal(isRuntimeFeatureEnabled('DNS_PROVISIONING_ENABLED'), true);
  const row = db
    .prepare("SELECT is_configured, encrypted_api_token FROM dns_providers WHERE provider_name = 'cloudflare'")
    .get() as { is_configured: number; encrypted_api_token: string | null } | undefined;
  assert.ok(row);
  assert.equal(Number(row.is_configured), 0);
  assert.ok(row.encrypted_api_token == null || row.encrypted_api_token === '');
});

test('A3B DNS ownership matrix — fixture integrity then A/B isolation', async () => {
  db.prepare('DELETE FROM login_attempts').run();
  const freePlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'free'").get() as { id: number };

  const regA = await api('POST', '/auth/register', {
    body: { email: `a3b-a-${runId}@example.test`, password: 'A3B-A-Pass1!', fullName: 'A3B A' },
  });
  assert.equal(regA.status, 201, regA.raw);
  const tokenA = String(regA.json.token);
  const userA = regA.json.user as { id: number };

  const regB = await api('POST', '/auth/register', {
    body: { email: `a3b-b-${runId}@example.test`, password: 'A3B-B-Pass1!', fullName: 'A3B B' },
  });
  assert.equal(regB.status, 201, regB.raw);
  const tokenB = String(regB.json.token);
  const userB = regB.json.user as { id: number };
  assert.notEqual(Number(userA.id), Number(userB.id));

  const provA = await api('POST', '/portal/hosting', {
    token: tokenA,
    body: { planId: freePlan.id, primaryDomain: `a-a3b-${runId}.novahost.cloud` },
  });
  assert.equal(provA.status, 201, provA.raw);
  const acctA = provA.json.account as { id: number };

  const provB = await api('POST', '/portal/hosting', {
    token: tokenB,
    body: { planId: freePlan.id, primaryDomain: `b-a3b-${runId}.novahost.cloud` },
  });
  assert.equal(provB.status, 201, provB.raw);
  const acctB = provB.json.account as { id: number };

  const domainIdA = insertDomain(Number(userA.id), Number(acctA.id), `dom-a3b-a-${runId}.example.test`);
  const domainIdB = insertDomain(Number(userB.id), Number(acctB.id), `dom-a3b-b-${runId}.example.test`);
  assert.notEqual(domainIdA, domainIdB);

  // Separate records for PATCH deny tests vs DELETE tests
  const recAPatch = insertDnsRecord(domainIdA, Number(userA.id), 'patch-a', '10.0.0.1');
  const recBPatch = insertDnsRecord(domainIdB, Number(userB.id), 'patch-b', '10.0.0.2');
  const recADel = insertDnsRecord(domainIdA, Number(userA.id), 'del-a', '10.0.1.1');
  const recBDel = insertDnsRecord(domainIdB, Number(userB.id), 'del-b', '10.0.1.2');

  assert.notEqual(recAPatch.recordId, recBPatch.recordId);
  assert.notEqual(recADel.recordId, recBDel.recordId);

  // ----- PATCH cross-tenant DENY (A3B-06, A3B-08) -----
  const patchAB = await api('PATCH', `/portal/dns/record/${recBPatch.recordId}`, {
    token: tokenA,
    body: { content: '203.0.113.1', ttl: 60 },
  });
  assertNotFeatureDisabled(patchAB, 'A3B-06');
  assert.equal(patchAB.status, 404, `A3B-06 status=${patchAB.status} body=${patchAB.raw.slice(0, 180)}`);
  const bAfterPatchAB = selectOwnedRecord(recBPatch.recordId);
  assert.ok(bAfterPatchAB);
  assert.equal(bAfterPatchAB.content, '10.0.0.2');
  assert.equal(Number(bAfterPatchAB.ttl), 300);

  const patchBA = await api('PATCH', `/portal/dns/record/${recAPatch.recordId}`, {
    token: tokenB,
    body: { content: '203.0.113.2', ttl: 60 },
  });
  assertNotFeatureDisabled(patchBA, 'A3B-08');
  assert.equal(patchBA.status, 404);
  assert.equal(selectOwnedRecord(recAPatch.recordId)?.content, '10.0.0.1');

  // ----- PATCH own ALLOW (A3B-05, A3B-07) -----
  const patchAA = await api('PATCH', `/portal/dns/record/${recAPatch.recordId}`, {
    token: tokenA,
    body: { content: '10.0.0.11', ttl: 120 },
  });
  assertNotFeatureDisabled(patchAA, 'A3B-05');
  assert.ok(patchAA.status >= 200 && patchAA.status < 300, `A3B-05 status=${patchAA.status} ${patchAA.raw.slice(0, 180)}`);
  assert.equal(selectOwnedRecord(recAPatch.recordId)?.content, '10.0.0.11');
  assert.equal(selectOwnedRecord(recBPatch.recordId)?.content, '10.0.0.2');

  const patchBB = await api('PATCH', `/portal/dns/record/${recBPatch.recordId}`, {
    token: tokenB,
    body: { content: '10.0.0.22', ttl: 120 },
  });
  assertNotFeatureDisabled(patchBB, 'A3B-07');
  assert.ok(patchBB.status >= 200 && patchBB.status < 300, `A3B-07 status=${patchBB.status}`);
  assert.equal(selectOwnedRecord(recBPatch.recordId)?.content, '10.0.0.22');

  // ----- DELETE cross-tenant DENY (A3B-02, A3B-04) -----
  const delAB = await api('DELETE', `/portal/dns/record/${recBDel.recordId}`, { token: tokenA });
  assertNotFeatureDisabled(delAB, 'A3B-02');
  assert.equal(delAB.status, 404, `A3B-02 status=${delAB.status} body=${delAB.raw.slice(0, 180)}`);
  assert.ok(selectOwnedRecord(recBDel.recordId), 'A3B-02 B record must remain');
  assert.equal(selectOwnedRecord(recBDel.recordId)?.content, '10.0.1.2');

  const delBA = await api('DELETE', `/portal/dns/record/${recADel.recordId}`, { token: tokenB });
  assertNotFeatureDisabled(delBA, 'A3B-04');
  assert.equal(delBA.status, 404);
  assert.ok(selectOwnedRecord(recADel.recordId), 'A3B-04 A record must remain');

  // ----- DELETE own ALLOW (A3B-01, A3B-03) -----
  const delAA = await api('DELETE', `/portal/dns/record/${recADel.recordId}`, { token: tokenA });
  assertNotFeatureDisabled(delAA, 'A3B-01');
  assert.ok(delAA.status >= 200 && delAA.status < 300, `A3B-01 status=${delAA.status}`);
  assert.equal(selectOwnedRecord(recADel.recordId), null);
  assert.ok(selectOwnedRecord(recBDel.recordId), 'B must survive A self-delete');

  const delBB = await api('DELETE', `/portal/dns/record/${recBDel.recordId}`, { token: tokenB });
  assertNotFeatureDisabled(delBB, 'A3B-03');
  assert.ok(delBB.status >= 200 && delBB.status < 300, `A3B-03 status=${delBB.status}`);
  assert.equal(selectOwnedRecord(recBDel.recordId), null);

  // Provider still unconfigured after mutations
  const provider = db
    .prepare("SELECT is_configured FROM dns_providers WHERE provider_name = 'cloudflare'")
    .get() as { is_configured: number };
  assert.equal(Number(provider.is_configured), 0);
});
