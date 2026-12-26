/**
 * Phase 17D-A3I follow-up — Two-node Node Agent isolation (TEST-ONLY)
 * Local temp DB + 127.0.0.1 only. Synthetic tokens/secrets. No production changes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';
import { signNodeAgentPayload } from '../lib/security';

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-phase17d-a3i-agent-'));
process.env.NOVA_DB_PATH = path.join(testTempRoot, 'nova_test.db');
process.env.NOVA_TENANTS_ROOT = path.join(testTempRoot, 'tenants');
process.env.NOVA_BACKUPS_ROOT = path.join(testTempRoot, 'backups');
process.env.NOVA_CERTS_ROOT = path.join(testTempRoot, 'certs');
process.env.PAYMENTS_ENABLED = 'false';
process.env.DNS_PROVISIONING_ENABLED = 'false';
process.env.HOSTING_PROVISIONING_ENABLED = 'true';
process.env.NODE_AGENT_ENABLED = 'true';
process.env.NODE_AGENT_SHARED_SECRET = crypto.randomBytes(32).toString('hex');
process.env.APP_URL = 'http://127.0.0.1:0';

const { db, initSchemaAndSeed } = await import('./db');
const { createApiRouter } = await import('./routes');

let server: http.Server;
let baseUrl = '';
const runId = crypto.randomBytes(4).toString('hex');
const sharedSecret = String(process.env.NODE_AGENT_SHARED_SECRET);

type ApiResult = { status: number; json: Record<string, unknown>; raw: string };

async function api(
  method: string,
  routePath: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers || {}) };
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

function snap(nodeCode: string) {
  return db
    .prepare(
      `
      SELECT id, node_code, status, cpu_usage_pct, used_ram_mb, used_disk_mb,
             agent_token_hash, pending_agent_token_hash, last_heartbeat_at
      FROM server_nodes WHERE node_code = ?
    `,
    )
    .get(nodeCode) as {
    id: number;
    node_code: string;
    status: string;
    cpu_usage_pct: number;
    used_ram_mb: number;
    used_disk_mb: number;
    agent_token_hash: string | null;
    pending_agent_token_hash: string | null;
    last_heartbeat_at: string | null;
  };
}

function metricsCount(nodeId: number): number {
  return (db.prepare('SELECT COUNT(*) as c FROM node_metrics WHERE node_id = ?').get(nodeId) as { c: number }).c;
}

type HeartbeatResult = ApiResult & {
  signature: string;
  timestamp: number;
  nonce: string;
  body: Record<string, unknown>;
};

async function sendHeartbeat(opts: {
  nodeCode: string;
  token: string | null;
  signingSecret: string;
  nonce: string;
  timestamp?: number;
  legacy?: boolean;
  omitNonce?: boolean;
  cpuPct?: number;
  usedRamMb?: number;
  /** When set, reuse this exact signature bytes (no recompute). */
  signatureOverride?: string;
}): Promise<HeartbeatResult> {
  const timestamp = opts.timestamp ?? Date.now();
  const body = {
    nodeCode: opts.nodeCode,
    cpuPct: opts.cpuPct ?? 22,
    usedRamMb: opts.usedRamMb ?? 2048,
    usedDiskMb: 8000,
    bandwidthMbps: 10,
    uptimeSeconds: 1000,
  };
  const bodyJson = JSON.stringify(body);
  const signature =
    opts.signatureOverride ??
    (opts.legacy
      ? crypto.createHmac('sha256', opts.signingSecret).update(`${timestamp}.${bodyJson}`).digest('hex')
      : signNodeAgentPayload(opts.signingSecret, timestamp, opts.nonce, bodyJson));
  const headers: Record<string, string> = {
    'X-Nova-Timestamp': String(timestamp),
    'X-Nova-Signature': signature,
  };
  if (!opts.omitNonce) headers['X-Nova-Nonce'] = opts.nonce;
  if (opts.token) headers['X-Nova-Node-Token'] = opts.token;
  const result = await api('POST', '/agent/heartbeat', { body, headers });
  return { ...result, signature, timestamp, nonce: opts.nonce, body };
}

const nodeACode = `iso-a-${runId}`;
const nodeBCode = `iso-b-${runId}`;
const tokenA = crypto.randomBytes(32).toString('hex');
const tokenB = crypto.randomBytes(32).toString('hex');
const tokenHashA = crypto.createHash('sha256').update(tokenA).digest('hex');
const tokenHashB = crypto.createHash('sha256').update(tokenB).digest('hex');
let nodeAId = 0;
let nodeBId = 0;
let adminToken = '';

test.before(async () => {
  initSchemaAndSeed();
  for (const [code, hash] of [
    [nodeACode, tokenHashA],
    [nodeBCode, tokenHashB],
  ] as const) {
    db.prepare(
      `
      INSERT INTO server_nodes (
        node_code, name, hostname, ip_address, region, status,
        total_disk_mb, total_ram_mb, max_accounts, agent_token_hash
      ) VALUES (?, ?, ?, '198.51.100.50', 'ap-southeast-1', 'online', 100000, 16384, 50, ?)
    `,
    ).run(code, `ISO ${code}`, `${code}.example.test`, hash);
  }
  nodeAId = snap(nodeACode).id;
  nodeBId = snap(nodeBCode).id;

  const app = express();
  app.set('trust proxy', false);
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createApiRouter({ mailSender: { async send() {} } }));
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  db.prepare('DELETE FROM login_attempts').run();
  const reg = await api('POST', '/auth/register', {
    body: {
      email: `agent-admin-${runId}@example.test`,
      password: 'AgentAdmin-Pass1!',
      fullName: 'Agent Admin',
    },
  });
  assert.equal(reg.status, 201, reg.raw);
  const adminId = (reg.json.user as { id: number }).id;
  const superRole = db.prepare("SELECT id FROM roles WHERE name = 'super_admin'").get() as { id: number };
  db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(adminId, superRole.id);
  adminToken = String(reg.json.token);
});

test.after(async () => {
  process.env.NODE_AGENT_ENABLED = 'true';
  if (server) await new Promise<void>((r) => server.close(() => r()));
  try {
    fs.rmSync(testTempRoot, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

test('A3I-ENV local isolation', () => {
  assert.ok(process.env.NOVA_DB_PATH?.includes('nova-phase17d-a3i-agent-'));
  assert.ok(baseUrl.startsWith('http://127.0.0.1:'));
  assert.equal(process.env.NODE_AGENT_ENABLED, 'true');
  assert.notEqual(nodeAId, nodeBId);
});

test('A3I-01 token A against node B is 401 and B unchanged', async () => {
  process.env.NODE_AGENT_ENABLED = 'true';
  const before = snap(nodeBCode);
  const beforeMetrics = metricsCount(nodeBId);
  const res = await sendHeartbeat({
    nodeCode: nodeBCode,
    token: tokenA,
    signingSecret: tokenA,
    nonce: `spoof-${runId}`,
    cpuPct: 88,
  });
  assert.equal(res.status, 401, res.raw);
  const after = snap(nodeBCode);
  assert.equal(after.cpu_usage_pct, before.cpu_usage_pct);
  assert.equal(after.used_ram_mb, before.used_ram_mb);
  assert.equal(after.last_heartbeat_at, before.last_heartbeat_at);
  assert.equal(metricsCount(nodeBId), beforeMetrics);
});

test('A3I-02 authenticated A cannot mutate B via foreign nodeCode in body', async () => {
  process.env.NODE_AGENT_ENABLED = 'true';
  // Route inventory: the only /agent/* endpoint is POST /agent/heartbeat.
  // It accepts nodeCode in the body only — no jobId/resourceId path or field.
  // Cross-node isolation is therefore nodeCode + matching per-node token.
  const beforeB = snap(nodeBCode);
  const beforeMetricsB = metricsCount(nodeBId);
  const res = await sendHeartbeat({
    nodeCode: nodeBCode,
    token: tokenA,
    signingSecret: sharedSecret,
    nonce: `foreign-body-${runId}`,
    cpuPct: 91,
    usedRamMb: 9000,
  });
  assert.equal(res.status, 401, res.raw);
  const afterB = snap(nodeBCode);
  assert.equal(afterB.cpu_usage_pct, beforeB.cpu_usage_pct);
  assert.equal(afterB.used_ram_mb, beforeB.used_ram_mb);
  assert.equal(afterB.status, beforeB.status);
  assert.equal(afterB.last_heartbeat_at, beforeB.last_heartbeat_at);
  assert.equal(metricsCount(nodeBId), beforeMetricsB);
});

test('A3I-03 modern signed request replay with same nonce is rejected', async () => {
  process.env.NODE_AGENT_ENABLED = 'true';
  const nonce = `modern-${runId}`;
  const first = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: tokenA,
    nonce,
    cpuPct: 30,
  });
  assert.equal(first.status, 200, first.raw);
  const afterFirst = snap(nodeACode);
  assert.equal(Number(afterFirst.cpu_usage_pct), 30);
  const replay = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: tokenA,
    nonce,
    cpuPct: 30,
  });
  assert.equal(replay.status, 401, replay.raw);
});

test('A3I-04 legacy signature requests — record real HTTP status per call', async () => {
  process.env.NODE_AGENT_ENABLED = 'true';
  const ts = Date.now();
  const statuses: Array<{ step: string; status: number }> = [];

  const first = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: sharedSecret,
    nonce: `legacy-first-${runId}`,
    timestamp: ts,
    legacy: true,
    cpuPct: 33,
  });
  statuses.push({ step: 'legacy_first_with_nonce', status: first.status });
  // Known product behavior: legacy protocol is still accepted (F17D-A3I-01 INFORMATIONAL).
  // Security requirement: replay of the same identity must not succeed.
  assert.equal(first.status, 200, `legacy_first_with_nonce expected 200 got ${first.status} ${first.raw}`);

  const replaySameNonce = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: sharedSecret,
    nonce: `legacy-first-${runId}`,
    timestamp: ts,
    legacy: true,
    cpuPct: 33,
  });
  statuses.push({ step: 'legacy_replay_same_nonce', status: replaySameNonce.status });
  if (replaySameNonce.status === 200) {
    // Security finding: legacy same-nonce replay accepted — fail the suite, do not weaken assertion.
    assert.fail(
      `FINDING F17D-A3I-04-REPLAY: legacy_replay_same_nonce returned 200 (expected denial). statuses=${JSON.stringify(statuses)}`,
    );
  }
  assert.equal(
    replaySameNonce.status,
    401,
    `legacy_replay_same_nonce expected 401 got ${replaySameNonce.status} ${replaySameNonce.raw}`,
  );

  // Same body + timestamp + signature + token; only nonce changes.
  // Capture the exact signature from the first request — do not recompute for this step.
  const originalNonce = `legacy-first-${runId}`;
  const newNonce = `legacy-new-${runId}`;
  assert.notEqual(newNonce, originalNonce);
  const beforeReplayNew = snap(nodeACode);
  const beforeMetricsA = metricsCount(nodeAId);
  const replayNewNonce = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: sharedSecret,
    nonce: newNonce,
    timestamp: first.timestamp,
    legacy: true,
    cpuPct: 33,
    signatureOverride: first.signature,
  });
  assert.equal(replayNewNonce.timestamp, first.timestamp, 'timestamp must stay identical');
  assert.equal(replayNewNonce.signature, first.signature, 'signature must be reused byte-for-byte');
  assert.equal(JSON.stringify(replayNewNonce.body), JSON.stringify(first.body), 'body must stay identical');
  assert.notEqual(replayNewNonce.nonce, first.nonce, 'nonce must change');
  const evidence = {
    step: 'legacy_replay_new_nonce',
    status: replayNewNonce.status,
    originalNonce: originalNonce.slice(0, 8) + '…',
    newNonce: newNonce.slice(0, 8) + '…',
    timestamp: first.timestamp,
    signatureReused: replayNewNonce.signature === first.signature,
    bodyReused: JSON.stringify(replayNewNonce.body) === JSON.stringify(first.body),
    expected: 'HTTP != 200',
    actual: replayNewNonce.status,
  };
  statuses.push({ step: 'legacy_replay_new_nonce', status: replayNewNonce.status });
  console.log('A3I-04 legacy_replay_new_nonce evidence:', JSON.stringify(evidence));
  console.log('A3I-04 status log after new_nonce:', JSON.stringify(statuses));
  if (replayNewNonce.status === 200) {
    assert.fail(
      `FINDING F17D-A3I-04-LEGACY-NEW-NONCE: returned 200 with identical body/timestamp/signature/token and a fresh nonce. ` +
        `F17D-A3I-01 elevated to LOW (legacy MAC omits nonce). evidence=${JSON.stringify(evidence)} statuses=${JSON.stringify(statuses)}`,
    );
  }
  if (replayNewNonce.status !== 200) {
    assert.equal(Number(snap(nodeACode).cpu_usage_pct), Number(beforeReplayNew.cpu_usage_pct));
    assert.equal(metricsCount(nodeAId), beforeMetricsA);
  }

  // Exact omit-nonce replay: same body/timestamp/signature/token, no nonce on either request.
  const beforeB = snap(nodeBCode);
  const beforeMetricsB = metricsCount(nodeBId);
  const omitTs = Date.now();
  const omit = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: sharedSecret,
    nonce: '',
    timestamp: omitTs,
    legacy: true,
    omitNonce: true,
    cpuPct: 41,
  });
  statuses.push({ step: 'legacy_omit_nonce_first', status: omit.status });
  console.log(
    'A3I-04 omit first evidence:',
    JSON.stringify({
      step: 'legacy_omit_nonce_first',
      status: omit.status,
      timestamp_reused: false,
      nonce_present: false,
    }),
  );

  assert.equal(Number(snap(nodeBCode).cpu_usage_pct), Number(beforeB.cpu_usage_pct));
  assert.equal(metricsCount(nodeBId), beforeMetricsB);

  if (omit.status === 200) {
    assert.equal(Number(snap(nodeACode).cpu_usage_pct), 41);
  }

  const beforeAMetricsCount = metricsCount(nodeAId);
  const omit2 = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: sharedSecret,
    nonce: '',
    timestamp: omit.timestamp,
    legacy: true,
    omitNonce: true,
    cpuPct: 41,
    signatureOverride: omit.signature,
  });
  assert.equal(omit2.timestamp, omit.timestamp, 'omit replay must reuse timestamp');
  assert.equal(omit2.signature, omit.signature, 'omit replay must reuse signature bytes');
  assert.equal(JSON.stringify(omit2.body), JSON.stringify(omit.body), 'omit replay must reuse body');
  statuses.push({ step: 'legacy_omit_nonce_second', status: omit2.status });
  console.log(
    'A3I-04 omit second evidence:',
    JSON.stringify({
      step: 'legacy_omit_nonce_second',
      status: omit2.status,
      timestamp_reused: omit2.timestamp === omit.timestamp,
      signature_reused: omit2.signature === omit.signature,
      body_reused: JSON.stringify(omit2.body) === JSON.stringify(omit.body),
      token_reused: true,
      nonce_present: false,
      expected: omit.status === 200 ? 401 : 'not 200',
    }),
  );
  console.log('A3I-04 status log final:', JSON.stringify(statuses));

  // B remains isolated regardless of omit outcome.
  assert.equal(Number(snap(nodeBCode).cpu_usage_pct), Number(beforeB.cpu_usage_pct));
  assert.equal(metricsCount(nodeBId), beforeMetricsB);

  if (omit.status === 200 && omit2.status === 200) {
    assert.fail(
      `FINDING F17D-A3I-04-OMIT-REPLAY: exact same omit-nonce request accepted twice. statuses=${JSON.stringify(statuses)}`,
    );
  }
  if (omit.status === 200) {
    assert.equal(
      omit2.status,
      401,
      `exact omit-nonce replay expected 401 after first 200; got ${omit2.status}. statuses=${JSON.stringify(statuses)}`,
    );
    assert.equal(metricsCount(nodeAId), beforeAMetricsCount, 'replay must not append metrics for A');
  }
  if (omit.status !== 200) {
    assert.notEqual(omit2.status, 200, `unexpected success on second omit. statuses=${JSON.stringify(statuses)}`);
  }
});

test('A3I-05 concurrent identical nonce allows at most one success', async () => {
  process.env.NODE_AGENT_ENABLED = 'true';
  const nonce = `concurrent-${runId}`;
  const results = await Promise.all(
    Array.from({ length: 8 }, () =>
      sendHeartbeat({
        nodeCode: nodeBCode,
        token: tokenB,
        signingSecret: tokenB,
        nonce,
        cpuPct: 27,
      }),
    ),
  );
  const successes = results.filter((r) => r.status === 200).length;
  const unauthorized = results.filter((r) => r.status === 401).length;
  assert.equal(successes, 1, `expected exactly one success, got ${successes}`);
  assert.equal(successes + unauthorized, results.length, results.map((r) => r.status).join(','));
  assert.equal(Number(snap(nodeBCode).cpu_usage_pct), 27);
});

test('A3I-06 timestamp outside ±5 minutes is rejected without B mutation', async () => {
  process.env.NODE_AGENT_ENABLED = 'true';
  const beforeA = snap(nodeACode);
  const beforeB = snap(nodeBCode);
  const stale = Date.now() - 6 * 60 * 1000;
  const res = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: tokenA,
    nonce: `stale-${runId}`,
    timestamp: stale,
    cpuPct: 55,
  });
  assert.equal(res.status, 401, res.raw);
  assert.equal(snap(nodeACode).cpu_usage_pct, beforeA.cpu_usage_pct);
  assert.equal(snap(nodeBCode).cpu_usage_pct, beforeB.cpu_usage_pct);
  assert.equal(snap(nodeBCode).last_heartbeat_at, beforeB.last_heartbeat_at);
});

test('A3I-07 rotate and revoke A; old A fails; B still works', async () => {
  process.env.NODE_AGENT_ENABLED = 'true';
  const beforeB = snap(nodeBCode);
  const rotate = await api('POST', `/admin/nodes/${nodeAId}/agent-credential/rotate`, {
    token: adminToken,
    body: {},
  });
  assert.equal(rotate.status, 200, rotate.raw);
  const pendingToken = String(rotate.json.oneTimeAgentToken);
  assert.ok(pendingToken.length > 10);

  // Old token still works until pending activates (documented product behavior in api.test.ts)
  const oldDuring = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: sharedSecret,
    nonce: `old-during-${runId}`,
    cpuPct: 18,
  });
  assert.equal(oldDuring.status, 200, oldDuring.raw);

  const activate = await sendHeartbeat({
    nodeCode: nodeACode,
    token: pendingToken,
    signingSecret: pendingToken,
    nonce: `activate-${runId}`,
    cpuPct: 19,
  });
  assert.equal(activate.status, 200, activate.raw);

  const oldAfter = await sendHeartbeat({
    nodeCode: nodeACode,
    token: tokenA,
    signingSecret: sharedSecret,
    nonce: `old-after-${runId}`,
    cpuPct: 20,
  });
  assert.equal(oldAfter.status, 401, oldAfter.raw);

  // Isolation evidence uses persisted cpu_usage_pct (not last_heartbeat_at string).
  const bBaselineCpu = Number(beforeB.cpu_usage_pct);
  const bOk = await sendHeartbeat({
    nodeCode: nodeBCode,
    token: tokenB,
    signingSecret: tokenB,
    nonce: `b-after-rotate-${runId}`,
    cpuPct: 21.5,
    usedRamMb: 3000,
  });
  assert.equal(bOk.status, 200, bOk.raw);
  assert.equal(Number(snap(nodeBCode).cpu_usage_pct), 21.5);
  assert.notEqual(Number(snap(nodeBCode).cpu_usage_pct), bBaselineCpu);

  const revoke = await api('DELETE', `/admin/nodes/${nodeAId}/agent-credential`, { token: adminToken });
  assert.equal(revoke.status, 200, revoke.raw);
  const afterRevoke = await sendHeartbeat({
    nodeCode: nodeACode,
    token: pendingToken,
    signingSecret: pendingToken,
    nonce: `revoked-${runId}`,
    cpuPct: 23,
  });
  assert.equal(afterRevoke.status, 401, afterRevoke.raw);
  assert.equal(Number(snap(nodeBCode).cpu_usage_pct), 21.5, 'failed A heartbeat must not change B');

  const bStill = await sendHeartbeat({
    nodeCode: nodeBCode,
    token: tokenB,
    signingSecret: tokenB,
    nonce: `b-after-revoke-${runId}`,
    cpuPct: 24.25,
    usedRamMb: 3100,
  });
  assert.equal(bStill.status, 200, bStill.raw);
  assert.equal(Number(snap(nodeBCode).cpu_usage_pct), 24.25);
  console.log(
    'A3I-07 isolation evidence:',
    JSON.stringify({
      nodeB_before_cpu: bBaselineCpu,
      nodeB_after_own_hb_cpu: 21.5,
      nodeA_revoked_hb_status: afterRevoke.status,
      nodeB_unchanged_after_a_fail: true,
      nodeB_after_second_own_hb_cpu: Number(snap(nodeBCode).cpu_usage_pct),
    }),
  );
});


test('A3I-08 NODE_AGENT_ENABLED=false returns 503 FEATURE_DISABLED', async () => {
  process.env.NODE_AGENT_ENABLED = 'false';
  const beforeB = snap(nodeBCode);
  const res = await sendHeartbeat({
    nodeCode: nodeBCode,
    token: tokenB,
    signingSecret: tokenB,
    nonce: `flag-off-${runId}`,
    cpuPct: 66,
  });
  assert.equal(res.status, 503, res.raw);
  assert.equal(res.json.code, 'FEATURE_DISABLED');
  assert.equal(res.json.feature, 'NODE_AGENT_ENABLED');
  assert.equal(snap(nodeBCode).cpu_usage_pct, beforeB.cpu_usage_pct);
  process.env.NODE_AGENT_ENABLED = 'true';
});
