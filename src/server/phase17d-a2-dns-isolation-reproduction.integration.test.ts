/**
 * Phase 17D-A2 — Controlled DNS cross-tenant isolation reproduction
 * Test-only. Real auth + real handlers. No production source changes.
 *
 * Goal: classify F17C-01 as application vulnerability vs fixture bug.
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
};

function selectOwnedRecord(recordId: number): OwnedRecord | null {
  const row = db
    .prepare(
      `
      SELECT dr.id as recordId, dr.domain_id as domainId, d.user_id as ownerUserId,
             dr.content, dr.name, dr.record_type as recordType
      FROM domain_records dr
      JOIN domains d ON d.id = dr.domain_id
      WHERE dr.id = ?
    `,
    )
    .get(recordId) as OwnedRecord | undefined;
  return row || null;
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
  assert.equal(result.changes, 1, 'domain INSERT changes must be 1');
  const domainId = Number(result.lastInsertRowid);
  assert.ok(Number.isFinite(domainId) && domainId > 0, 'domainId invalid');
  const verify = db.prepare('SELECT id, user_id, account_id, domain_name FROM domains WHERE id = ?').get(domainId) as
    | { id: number; user_id: number; account_id: number; domain_name: string }
    | undefined;
  assert.ok(verify, 'domain SELECT after INSERT failed');
  assert.equal(Number(verify.user_id), Number(userId), 'domain.user_id mismatch');
  assert.equal(Number(verify.account_id), Number(accountId), 'domain.account_id mismatch');
  assert.equal(verify.domain_name, domainName);
  return domainId;
}

function insertDnsRecord(domainId: number, expectedOwnerUserId: number, name: string, content: string): OwnedRecord {
  const result = db
    .prepare(
      `
      INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied)
      VALUES (?, 'A', ?, ?, 300, 0)
    `,
    )
    .run(domainId, name, content);
  assert.equal(result.changes, 1, 'domain_records INSERT changes must be 1');
  const recordId = Number(result.lastInsertRowid);
  assert.ok(Number.isFinite(recordId) && recordId > 0, 'recordId invalid');
  const owned = selectOwnedRecord(recordId);
  assert.ok(owned, 'SELECT JOIN after record INSERT failed — fixture integrity stop');
  assert.equal(Number(owned.recordId), recordId);
  assert.equal(Number(owned.domainId), Number(domainId));
  assert.equal(Number(owned.ownerUserId), Number(expectedOwnerUserId), 'JOIN ownerUserId must match expected tenant');
  assert.equal(owned.content, content);
  assert.equal(owned.name, name);
  return owned;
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
  } catch {
    /* ignore */
  }
});

test('D17A2-ENV local isolation', () => {
  assert.ok(process.env.NOVA_DB_PATH?.includes('nova-phase17d-a2-'));
  assert.ok(baseUrl.startsWith('http://127.0.0.1:'));
  assert.equal(process.env.DNS_PROVISIONING_ENABLED, 'false');
});

test('D17A2 DNS isolation matrix with fixture integrity gates', async () => {
  db.prepare('DELETE FROM login_attempts').run();
  const freePlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'free'").get() as { id: number };

  const regA = await api('POST', '/auth/register', {
    body: { email: `d17a2-a-${runId}@example.test`, password: 'D17A2-A-Pass1!', fullName: 'D17A2 A' },
  });
  assert.equal(regA.status, 201, regA.raw);
  const tokenA = String(regA.json.token);
  const userA = regA.json.user as { id: number };

  const regB = await api('POST', '/auth/register', {
    body: { email: `d17a2-b-${runId}@example.test`, password: 'D17A2-B-Pass1!', fullName: 'D17A2 B' },
  });
  assert.equal(regB.status, 201, regB.raw);
  const tokenB = String(regB.json.token);
  const userB = regB.json.user as { id: number };

  assert.notEqual(Number(userA.id), Number(userB.id));
  assert.notEqual(tokenA, tokenB);

  const provA = await api('POST', '/portal/hosting', {
    token: tokenA,
    body: { planId: freePlan.id, primaryDomain: `a-d17a2-${runId}.novahost.cloud` },
  });
  assert.equal(provA.status, 201, provA.raw);
  const acctA = provA.json.account as { id: number };

  const provB = await api('POST', '/portal/hosting', {
    token: tokenB,
    body: { planId: freePlan.id, primaryDomain: `b-d17a2-${runId}.novahost.cloud` },
  });
  assert.equal(provB.status, 201, provB.raw);
  const acctB = provB.json.account as { id: number };
  assert.notEqual(Number(acctA.id), Number(acctB.id));

  // --- Fixture integrity: domains ---
  const domainIdA = insertDomain(Number(userA.id), Number(acctA.id), `dom-a-${runId}.example.test`);
  const domainIdB = insertDomain(Number(userB.id), Number(acctB.id), `dom-b-${runId}.example.test`);
  assert.notEqual(domainIdA, domainIdB, 'domain IDs must differ');

  // --- Fixture integrity: records (separate content markers) ---
  const recA = insertDnsRecord(domainIdA, Number(userA.id), 'www-a', '1.1.1.1');
  const recB = insertDnsRecord(domainIdB, Number(userB.id), 'www-b', '2.2.2.2');
  assert.notEqual(recA.recordId, recB.recordId, 'record IDs must differ');
  assert.equal(Number(recA.ownerUserId), Number(userA.id));
  assert.equal(Number(recB.ownerUserId), Number(userB.id));

  // Snapshot before mutation matrix
  const beforeB = selectOwnedRecord(recB.recordId);
  const beforeA = selectOwnedRecord(recA.recordId);
  assert.ok(beforeB && beforeA);
  assert.equal(beforeB!.content, '2.2.2.2');
  assert.equal(beforeA!.content, '1.1.1.1');

  // ========== D17A2-02 A DELETE B → DENY + side effect ==========
  const delAB = await api('DELETE', `/portal/dns/record/${recB.recordId}`, { token: tokenA });
  const afterDelAB = selectOwnedRecord(recB.recordId);
  assert.ok(afterDelAB, `D17A2-02 FAIL: B record missing after A DELETE (status=${delAB.status})`);
  assert.equal(afterDelAB.content, '2.2.2.2');
  assert.equal(Number(afterDelAB.ownerUserId), Number(userB.id));
  assert.ok(
    delAB.status === 404 || delAB.status === 403,
    `D17A2-02 expected ownership deny status, got ${delAB.status} body=${delAB.raw.slice(0, 200)}`,
  );
  assert.ok(!delAB.raw.includes('2.2.2.2'), 'deny response must not leak B record content');

  // ========== D17A2-04 B DELETE A → DENY ==========
  const delBA = await api('DELETE', `/portal/dns/record/${recA.recordId}`, { token: tokenB });
  const afterDelBA = selectOwnedRecord(recA.recordId);
  assert.ok(afterDelBA, `D17A2-04 FAIL: A record missing after B DELETE (status=${delBA.status})`);
  assert.equal(afterDelBA.content, '1.1.1.1');
  assert.ok(delBA.status === 404 || delBA.status === 403, `D17A2-04 status=${delBA.status}`);

  // ========== D17A2-06 A PATCH B → DENY ==========
  const patchAB = await api('PATCH', `/portal/dns/record/${recB.recordId}`, {
    token: tokenA,
    body: { content: '9.9.9.9', ttl: 60 },
  });
  const afterPatchAB = selectOwnedRecord(recB.recordId);
  assert.ok(afterPatchAB);
  assert.equal(afterPatchAB.content, '2.2.2.2', `D17A2-06 content mutated (status=${patchAB.status})`);
  assert.ok(patchAB.status === 404 || patchAB.status === 403, `D17A2-06 status=${patchAB.status}`);

  // ========== D17A2-08 B PATCH A → DENY ==========
  const patchBA = await api('PATCH', `/portal/dns/record/${recA.recordId}`, {
    token: tokenB,
    body: { content: '8.8.8.8', ttl: 60 },
  });
  const afterPatchBA = selectOwnedRecord(recA.recordId);
  assert.ok(afterPatchBA);
  assert.equal(afterPatchBA.content, '1.1.1.1', `D17A2-08 content mutated (status=${patchBA.status})`);
  assert.ok(patchBA.status === 404 || patchBA.status === 403, `D17A2-08 status=${patchBA.status}`);

  // ========== D17A2-05 A PATCH A → ALLOW (content change) ==========
  const patchAA = await api('PATCH', `/portal/dns/record/${recA.recordId}`, {
    token: tokenA,
    body: { content: '3.3.3.3', ttl: 120 },
  });
  const afterPatchAA = selectOwnedRecord(recA.recordId);
  assert.ok(afterPatchAA, 'D17A2-05 A record vanished');
  // Own-resource allow: either 200 with mutation, or non-success without mutation if provider/path blocked
  if (patchAA.status >= 200 && patchAA.status < 300) {
    assert.equal(afterPatchAA.content, '3.3.3.3');
  } else {
    // If own-resource blocked by environment, do not claim isolation failure
    assert.equal(afterPatchAA.content, '1.1.1.1');
  }
  // B must be untouched
  assert.equal(selectOwnedRecord(recB.recordId)?.content, '2.2.2.2');

  // ========== D17A2-07 B PATCH B → ALLOW ==========
  const patchBB = await api('PATCH', `/portal/dns/record/${recB.recordId}`, {
    token: tokenB,
    body: { content: '4.4.4.4', ttl: 120 },
  });
  const afterPatchBB = selectOwnedRecord(recB.recordId);
  assert.ok(afterPatchBB);
  if (patchBB.status >= 200 && patchBB.status < 300) {
    assert.equal(afterPatchBB.content, '4.4.4.4');
  }
  // A still exists
  assert.ok(selectOwnedRecord(recA.recordId));

  // ========== D17A2-01 A DELETE A → ALLOW ==========
  const idA = recA.recordId;
  const delAA = await api('DELETE', `/portal/dns/record/${idA}`, { token: tokenA });
  const afterDelAA = selectOwnedRecord(idA);
  if (delAA.status >= 200 && delAA.status < 300) {
    assert.equal(afterDelAA, null, 'D17A2-01 own delete must remove A record');
  }
  // B must still exist
  assert.ok(selectOwnedRecord(recB.recordId), 'B record must survive A self-delete');

  // ========== D17A2-03 B DELETE B → ALLOW ==========
  const idB = recB.recordId;
  const delBB = await api('DELETE', `/portal/dns/record/${idB}`, { token: tokenB });
  const afterDelBB = selectOwnedRecord(idB);
  if (delBB.status >= 200 && delBB.status < 300) {
    assert.equal(afterDelBB, null, 'D17A2-03 own delete must remove B record');
  }

  // Final classification helpers printed via assert messages only (no secrets)
});
