import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';
import JSZip from 'jszip';
import { signBillingWebhook, signNodeAgentPayload } from '../lib/security';

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-api-test-'));
process.env.NOVA_DB_PATH = path.join(testTempRoot, 'nova_test.db');
process.env.NOVA_TENANTS_ROOT = path.join(testTempRoot, 'tenants');
process.env.NOVA_BACKUPS_ROOT = path.join(testTempRoot, 'backups');
process.env.NOVA_CERTS_ROOT = path.join(testTempRoot, 'certs');
process.env.PAYMENTS_ENABLED = 'true';
process.env.DNS_PROVISIONING_ENABLED = 'true';
process.env.HOSTING_PROVISIONING_ENABLED = 'true';
process.env.NODE_AGENT_ENABLED = 'true';

const {
  db,
  DB_FILE_PATH,
  initSchemaAndSeed,
  hashPassword,
  suspendLegacyDemoCustomer,
  TENANTS_ROOT,
  BACKUPS_ROOT,
  CERTS_ROOT,
  getServerSecret,
} = await import('./db');
const { createApiRouter } = await import('./routes');

let server: http.Server;
let baseUrl = '';
const originalLoadavg = os.loadavg;
const deliveredMessages: Array<{ to: string; subject: string; text: string }> = [];
let failMailDelivery = false;
let mailSendGate: Promise<void> | null = null;
let mailSendStarted = 0;
const fakeMailSender = { async send(message: { to: string; subject: string; text: string }) {
  mailSendStarted += 1;
  deliveredMessages.push({ to: message.to, subject: message.subject, text: message.text });
  if (failMailDelivery) throw new Error('Mock delivery failure');
  if (mailSendGate) await mailSendGate;
}};

const runId = crypto.randomBytes(4).toString('hex');
const createdUserIds: number[] = [];
const createdAccountCodes: string[] = [];
const createdBackupPaths: string[] = [];
const createdCertPaths: string[] = [];
const createdDbDumpNames: string[] = [];
const createdWebhookEventIds: string[] = [];
const createdNodeCodes: string[] = [];

async function api(
  method: string,
  routePath: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; json: Record<string, unknown>; raw: Buffer }> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let bodyStr: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}/api${routePath}`, {
    method,
    headers,
    body: bodyStr,
  });
  const raw = Buffer.from(await res.arrayBuffer());
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, json, raw };
}

async function waitForMailSendCount(expected: number): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (mailSendStarted < expected && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(mailSendStarted >= expected, 'background mail sender did not start in time');
}

test.before(async () => {
  initSchemaAndSeed();
  // Keep provisioning tests deterministic; the seed metric above still uses the real host load.
  os.loadavg = () => [0, 0, 0];
  const app = express();
  // Tests model a directly connected Node origin: forwarded headers are untrusted.
  app.set('trust proxy', false);
  app.use(express.json({ limit: '16mb' }));
  app.use('/api', createApiRouter({ mailSender: fakeMailSender }));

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

/*
 * login_attempts is keyed partly by client IP. All requests to the shared local
 * test server originate from 127.0.0.1, so every top-level test must start and
 * finish with a clean limiter table to avoid leaking one test's attempts into
 * unrelated tests.
 */
test.beforeEach(() => {
  db.prepare('DELETE FROM login_attempts').run();
  db.prepare('DELETE FROM email_rate_limits').run();
});

test.afterEach(() => {
  db.prepare('DELETE FROM login_attempts').run();
  db.prepare('DELETE FROM email_rate_limits').run();
});

/*
 * Isolated local-only reproduction of the Node server's trust-proxy setting.
 * With trust proxy = 1, a direct caller can spoof X-Forwarded-For if the origin
 * is reachable without the trusted reverse proxy.
 */
test('Node trust proxy = 1 accepts a spoofed X-Forwarded-For from a direct local connection', async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.get('/__test/client-ip', (req, res) => res.json({ ip: req.ip }));
  const testServer = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => testServer.once('listening', resolve));
    const address = testServer.address();
    assert.ok(address && typeof address === 'object');
    const spoofedIp = '198.51.100.99';
    const response = await fetch(`http://127.0.0.1:${address.port}/__test/client-ip`, {
      headers: { 'x-forwarded-for': spoofedIp },
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { ip: string };
    assert.equal(result.ip, spoofedIp, 'direct callers can control req.ip when trust proxy = 1');
  } finally {
    await new Promise<void>((resolve, reject) => {
      testServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  os.loadavg = originalLoadavg;

  for (const evtId of createdWebhookEventIds) {
    db.prepare('DELETE FROM payment_webhook_events WHERE event_id = ?').run(evtId);
  }
  for (const code of createdNodeCodes) {
    db.prepare('DELETE FROM agent_nonces WHERE node_code = ?').run(code);
    db.prepare('DELETE FROM server_nodes WHERE node_code = ?').run(code);
  }
  for (const uid of createdUserIds) {
    db.prepare('DELETE FROM activity_logs WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  }
  for (const acctCode of createdAccountCodes) {
    const dir = path.join(TENANTS_ROOT, acctCode);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const bkpPath of createdBackupPaths) {
    if (bkpPath && fs.existsSync(bkpPath)) fs.rmSync(bkpPath, { force: true });
  }
  for (const certPath of createdCertPaths) {
    if (certPath && fs.existsSync(certPath)) fs.rmSync(certPath, { force: true });
  }
  for (const dbName of createdDbDumpNames) {
    const dumpPath = path.join(TENANTS_ROOT, 'db_dumps', `${dbName}.sql`);
    if (fs.existsSync(dumpPath)) fs.rmSync(dumpPath, { force: true });
  }

  try {
    db.close();
  } catch {
    // Already closed
  }
  if (fs.existsSync(testTempRoot)) {
    fs.rmSync(testTempRoot, { recursive: true, force: true });
  }
});

test('Seeded local node CPU utilization is normalized to a percentage', () => {
  const node = db.prepare("SELECT id, cpu_usage_pct FROM server_nodes WHERE node_code = 'node-01'").get() as
    | { id: number; cpu_usage_pct: number }
    | undefined;
  assert.ok(node);
  assert.ok(node.cpu_usage_pct >= 0 && node.cpu_usage_pct <= 100);
  db.prepare('UPDATE server_nodes SET cpu_usage_pct = 0 WHERE id = ?').run(node.id);
});

test('SQLite schema upgrade preserves active node credentials and adds the pending credential column', () => {
  const node = db.prepare("SELECT id FROM server_nodes WHERE node_code = 'node-01'").get() as
    | { id: number }
    | undefined;
  assert.ok(node);
  const activeHash = 'a'.repeat(64);
  db.prepare('UPDATE server_nodes SET agent_token_hash = ? WHERE id = ?').run(activeHash, node.id);
  db.exec('ALTER TABLE server_nodes DROP COLUMN pending_agent_token_hash');

  initSchemaAndSeed();

  const columns = db.prepare('PRAGMA table_info(server_nodes)').all() as Array<{ name: string }>;
  assert.ok(columns.some((column) => column.name === 'pending_agent_token_hash'));
  const upgraded = db.prepare(
    'SELECT agent_token_hash, pending_agent_token_hash FROM server_nodes WHERE id = ?',
  ).get(node.id) as { agent_token_hash: string; pending_agent_token_hash: string | null };
  assert.equal(upgraded.agent_token_hash, activeHash);
  assert.equal(upgraded.pending_agent_token_hash, null);
});

test('Guard: API tests use an isolated temp database and never touch storage/nova_control_plane.db', () => {
  const prodStorageDir = path.resolve(process.cwd(), 'storage');
  const prodDbPath = path.join(prodStorageDir, 'nova_control_plane.db');
  const resolvedDbPath = path.resolve(DB_FILE_PATH);
  assert.notEqual(
    resolvedDbPath,
    prodDbPath,
    `Refusing to run tests against production database: ${prodDbPath}`
  );
  assert.equal(
    resolvedDbPath.startsWith(prodStorageDir + path.sep),
    false,
    `Test DB_FILE_PATH (${resolvedDbPath}) must not be inside production storage directory (${prodStorageDir})`
  );
  for (const [label, dirPath] of [
    ['TENANTS_ROOT', TENANTS_ROOT],
    ['BACKUPS_ROOT', BACKUPS_ROOT],
    ['CERTS_ROOT', CERTS_ROOT],
  ] as const) {
    const resolvedDir = path.resolve(dirPath);
    assert.equal(
      resolvedDir.startsWith(prodStorageDir + path.sep),
      false,
      `${label} (${resolvedDir}) must not reside inside production storage directory (${prodStorageDir})`
    );
  }
});

test('Super Admin bootstrap fails closed, cannot take over an account, and succeeds once with the configured passcode', async () => {
  const previousPasscode = process.env.ADMIN_PASSCODE;
  delete process.env.ADMIN_PASSCODE;
  const existingEmail = `bootstrap-existing-${runId}@example.test`;
  const noPasscodeEmail = `bootstrap-disabled-${runId}@example.test`;

  try {
    const regular = await api('POST', '/auth/register', {
      body: { email: existingEmail, password: 'RegularAccount1!', fullName: 'Existing Customer' },
    });
    assert.equal(regular.status, 201);
    const existingUserId = (regular.json.user as { id: number }).id;
    createdUserIds.push(existingUserId);
    const originalUser = db.prepare('SELECT password_hash, full_name FROM users WHERE id = ?').get(existingUserId) as {
      password_hash: string;
      full_name: string;
    };

    const disabled = await api('POST', '/auth/claim-admin', {
      body: {
        email: noPasscodeEmail,
        fullName: 'Should Not Exist',
        password: 'NoPasscode1!',
        userId: existingUserId,
      },
    });
    assert.equal(disabled.status, 503);
    assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get(noPasscodeEmail), undefined);

    const passcode = crypto.randomBytes(32).toString('hex');
    process.env.ADMIN_PASSCODE = passcode;
    const takeover = await api('POST', '/auth/claim-admin', {
      body: {
        email: existingEmail,
        fullName: 'Attacker Name',
        password: 'ReplacementPassword1!',
        passcode,
      },
    });
    assert.equal(takeover.status, 409);

    const unchangedUser = db.prepare('SELECT password_hash, full_name FROM users WHERE id = ?').get(existingUserId) as typeof originalUser;
    assert.deepEqual(unchangedUser, originalUser);
    const unchangedRoles = db.prepare(`
        SELECT r.name FROM roles r
        JOIN user_roles ur ON ur.role_id = r.id
        WHERE ur.user_id = ?
      `).all(existingUserId) as Array<{ name: string }>;
    assert.deepEqual(unchangedRoles.map((role) => role.name), ['customer']);

    const wrongPasscode = await api('POST', '/auth/claim-admin', {
      body: {
        email: `bootstrap-wrong-${runId}@example.test`,
        fullName: 'Wrong Passcode',
        password: 'WrongPasscode1!',
        passcode: 'wrong',
      },
    });
    assert.equal(wrongPasscode.status, 403);

    const claimedEmail = `bootstrap-owner-${runId}@example.test`;
    const competingEmail = `bootstrap-competitor-${runId}@example.test`;
    const concurrentClaims = await Promise.all([
      api('POST', '/auth/claim-admin', {
        body: {
          email: claimedEmail,
          fullName: 'Platform Owner',
          password: 'BootstrapOwner1!',
          passcode,
          userId: existingUserId,
        },
      }),
      api('POST', '/auth/claim-admin', {
        body: {
          email: competingEmail,
          fullName: 'Competing Owner',
          password: 'CompetingOwner1!',
          passcode,
        },
      }),
    ]);
    assert.deepEqual(concurrentClaims.map((claim) => claim.status).sort(), [200, 409]);
    const claimed = concurrentClaims.find((claim) => claim.status === 200);
    assert.ok(claimed);
    const adminId = (claimed.json.user as { id: number }).id;
    createdUserIds.push(adminId);
    assert.notEqual(adminId, existingUserId);
    assert.deepEqual((claimed.json.user as { roles: string[] }).roles, ['super_admin']);
    assert.equal((await api('GET', '/admin/overview', { token: String(claimed.json.token) })).status, 200);
    const plans = await api('GET', '/admin/plans', { token: String(claimed.json.token) });
    assert.equal(plans.status, 200);
    assert.ok(Array.isArray(plans.json.plans));
    assert.equal((await api('GET', '/admin/plans')).status, 401);
    const invalidPlan = await api('POST', '/admin/plans', {
      token: String(claimed.json.token),
      body: { slug: 'invalid-plan-' + runId, name: 'Invalid Plan', diskMb: -1, bandwidthMb: 1024, maxWebsites: 1, maxDatabases: 1, maxDomains: 1, maxSubdomains: 1, monthlyPriceThb: 0, annualPriceThb: 0 },
    });
    assert.equal(invalidPlan.status, 400);
    const invalidPlanUpdate = await api('PATCH', '/admin/plans/999999', {
      token: String(claimed.json.token),
      body: { diskMb: 1024, bandwidthMb: 1024, maxWebsites: 1, maxDatabases: 1, maxDomains: 1, maxSubdomains: 1, monthlyPriceThb: -1, annualPriceThb: 0 },
    });
    assert.equal(invalidPlanUpdate.status, 400);
    const missingPlanUpdate = await api('PATCH', '/admin/plans/999999', {
      token: String(claimed.json.token),
      body: { diskMb: 1024, bandwidthMb: 1024, maxWebsites: 1, maxDatabases: 1, maxDomains: 1, maxSubdomains: 1, monthlyPriceThb: 0, annualPriceThb: 0 },
    });
    assert.equal(missingPlanUpdate.status, 404);

    const createdPlan = await api('POST', '/admin/plans', {
      token: String(claimed.json.token),
      body: { slug: 'api-test-' + runId, name: 'API Test Plan', tierType: 'premium', diskMb: 2048, bandwidthMb: 20480, maxWebsites: 2, maxDatabases: 2, maxDomains: 2, maxSubdomains: 4, monthlyPriceThb: 199, annualPriceThb: 1990 },
    });
    assert.equal(createdPlan.status, 201, JSON.stringify(createdPlan.json));
    const createdPlanId = Number(createdPlan.json.id);

    const customerToken = String(regular.json.token);
    assert.equal((await api('GET', '/admin/plans', { token: customerToken })).status, 403);
    assert.equal((await api('POST', '/admin/plans', {
      token: customerToken,
      body: { slug: 'customer-forbidden-' + runId, name: 'Customer Must Not Create' },
    })).status, 403);
    assert.equal((await api('PATCH', `/admin/plans/${createdPlanId}`, {
      token: customerToken,
      body: { monthlyPriceThb: 1 },
    })).status, 403);

    const updatedPlan = await api('PATCH', `/admin/plans/${createdPlanId}`, {
      token: String(claimed.json.token),
      body: { name: 'API Test Plan Updated', slug: 'api-test-updated-' + runId, tierType: 'free', diskMb: 4096, bandwidthMb: 40960, maxWebsites: 3, maxDatabases: 3, maxDomains: 3, maxSubdomains: 6, monthlyPriceThb: 99, annualPriceThb: 990 },
    });
    assert.equal(updatedPlan.status, 200, JSON.stringify(updatedPlan.json));
    const listedPlans = await api('GET', '/admin/plans', { token: String(claimed.json.token) });
    const savedPlan = (listedPlans.json.plans as Array<Record<string, unknown>>).find((plan) => Number(plan.id) === createdPlanId);
    assert.ok(savedPlan);
    assert.equal(savedPlan.name, 'API Test Plan Updated');
    assert.equal(savedPlan.slug, 'api-test-updated-' + runId);
    assert.equal(savedPlan.tier_type, 'free');
    assert.equal(savedPlan.max_subdomains, 6);
    assert.equal(savedPlan.monthly_price_thb, 99);

    const partialUpdate = await api('PATCH', `/admin/plans/${createdPlanId}`, {
      token: String(claimed.json.token),
      body: { monthlyPriceThb: 149 },
    });
    assert.equal(partialUpdate.status, 200, JSON.stringify(partialUpdate.json));
    const afterPartialUpdate = await api('GET', '/admin/plans', { token: String(claimed.json.token) });
    const partiallyUpdatedPlan = (afterPartialUpdate.json.plans as Array<Record<string, unknown>>).find((plan) => Number(plan.id) === createdPlanId);
    assert.ok(partiallyUpdatedPlan);
    assert.equal(partiallyUpdatedPlan.name, 'API Test Plan Updated');
    assert.equal(partiallyUpdatedPlan.disk_mb, 4096);
    assert.equal(partiallyUpdatedPlan.monthly_price_thb, 149);

    const duplicateSlugUpdate = await api('PATCH', `/admin/plans/${createdPlanId}`, {
      token: String(claimed.json.token),
      body: { slug: 'starter' },
    });
    assert.equal(duplicateSlugUpdate.status, 409);

    const invalidPlanTypes = await api('POST', '/admin/plans', {
      token: String(claimed.json.token),
      body: { slug: 123, name: 'Invalid Plan' },
    });
    assert.equal(invalidPlanTypes.status, 400);

    db.exec(`
      CREATE TRIGGER fail_plan_activity_logs
      BEFORE INSERT ON activity_logs
      WHEN NEW.action IN ('admin.plan_created', 'admin.plan_updated')
      BEGIN
        SELECT RAISE(FAIL, 'forced plan activity log failure');
      END;
    `);
    try {
      const logFailureCreate = await api('POST', '/admin/plans', {
        token: String(claimed.json.token),
        body: { slug: 'log-failure-' + runId, name: 'Plan Survives Log Failure' },
      });
      assert.equal(logFailureCreate.status, 201, JSON.stringify(logFailureCreate.json));
      const logFailurePlanId = Number(logFailureCreate.json.id);
      const createdDespiteLogFailure = db.prepare('SELECT name FROM hosting_plans WHERE id = ?').get(logFailurePlanId) as { name: string } | undefined;
      assert.equal(createdDespiteLogFailure?.name, 'Plan Survives Log Failure');

      const logFailureUpdate = await api('PATCH', `/admin/plans/${logFailurePlanId}`, {
        token: String(claimed.json.token),
        body: { name: 'Updated Despite Log Failure' },
      });
      assert.equal(logFailureUpdate.status, 200, JSON.stringify(logFailureUpdate.json));
      const updatedDespiteLogFailure = db.prepare('SELECT name FROM hosting_plans WHERE id = ?').get(logFailurePlanId) as { name: string } | undefined;
      assert.equal(updatedDespiteLogFailure?.name, 'Updated Despite Log Failure');
    } finally {
      db.exec('DROP TRIGGER IF EXISTS fail_plan_activity_logs');
    }


    const secondClaim = await api('POST', '/auth/claim-admin', {
      body: {
        email: `bootstrap-second-${runId}@example.test`,
        fullName: 'Second Owner',
        password: 'SecondOwner1!',
        passcode,
      },
    });
    assert.equal(secondClaim.status, 409);
    assert.equal((await api('GET', '/auth/status')).json.adminClaimed, true);
  } finally {
    if (previousPasscode === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = previousPasscode;
  }
});

test('claim-admin failures do not count toward login limits and Node ignores spoofed IP headers', async () => {
  const previousPasscode = process.env.ADMIN_PASSCODE;
  process.env.ADMIN_PASSCODE = crypto.randomBytes(32).toString('hex');
  const loginIp = '127.0.0.1';
  const spoofedIp = '203.0.113.77';
  try {
    // Isolate this test's shared loopback-IP bucket in the local test database.
    db.prepare('DELETE FROM login_attempts WHERE ip_address = ?').run(loginIp);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await api('POST', '/auth/claim-admin', {
        headers: {
          'cf-connecting-ip': spoofedIp,
          'x-forwarded-for': spoofedIp,
        },
        body: {
          email: `bootstrap-isolation-${runId}-${attempt}@example.test`,
          fullName: 'Invalid Bootstrap Attempt',
          password: 'InvalidBootstrap1!',
          passcode: 'wrong-passcode',
        },
      });
      assert.equal(response.status, 403);
    }

    const stored = db.prepare(`
      SELECT ip_address, COUNT(*) as c FROM login_attempts
      WHERE email = '__super_admin_bootstrap__'
        AND ip_address = ?
        AND reason = 'Invalid ADMIN_PASSCODE'
    `).get(loginIp) as { ip_address: string; c: number } | undefined;
    assert.equal(stored?.ip_address, loginIp, 'Node must use req.ip, not spoofed request headers');
    assert.equal(stored?.c, 5);

    const firstLoginFailure = await api('POST', '/auth/login', {
      body: { email: `missing-user-${runId}@example.test`, password: 'wrong-password' },
    });
    assert.equal(firstLoginFailure.status, 401, 'bootstrap failures must not consume the login limit');

    for (let attempt = 1; attempt < 8; attempt += 1) {
      const response = await api('POST', '/auth/login', {
        body: { email: `missing-user-${runId}@example.test`, password: 'wrong-password' },
      });
      assert.equal(response.status, 401, `login failure ${attempt + 1} should retain the existing 401 behavior`);
    }
    const limitedLogin = await api('POST', '/auth/login', {
      body: { email: `missing-user-${runId}@example.test`, password: 'wrong-password' },
    });
    assert.equal(limitedLogin.status, 429, 'the original 8-failure login limit must remain active');
  } finally {
    if (previousPasscode === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = previousPasscode;
  }
});

test('Super Admin bootstrap rate limit persists failed passcode attempts by Node-resolved client IP', async () => {
  const previousPasscode = process.env.ADMIN_PASSCODE;
  const passcode = crypto.randomBytes(32).toString('hex');
  const clientIp = '127.0.0.1';
  const spoofedIp = '198.51.100.42';
  process.env.ADMIN_PASSCODE = passcode;

  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await api('POST', '/auth/claim-admin', {
        headers: { 'cf-connecting-ip': spoofedIp, 'x-forwarded-for': spoofedIp },
        body: {
          email: `bootstrap-rate-limit-${runId}-${attempt}@example.test`,
          fullName: 'Invalid Bootstrap Attempt',
          password: 'InvalidBootstrap1!',
          passcode: 'incorrect-passcode',
        },
      });
      assert.equal(response.status, 403, `attempt ${attempt + 1} should be rejected as an invalid passcode`);
    }

    const blocked = await api('POST', '/auth/claim-admin', {
      headers: { 'cf-connecting-ip': spoofedIp, 'x-forwarded-for': spoofedIp },
      body: {
        email: `bootstrap-rate-limit-blocked-${runId}@example.test`,
        fullName: 'Blocked Bootstrap Attempt',
        password: 'InvalidBootstrap1!',
        passcode: 'incorrect-passcode',
      },
    });
    assert.equal(blocked.status, 429);

    const recordedFailures = db.prepare(`
      SELECT COUNT(*) as c FROM login_attempts
      WHERE email = '__super_admin_bootstrap__'
        AND ip_address = ?
        AND success = 0
        AND reason = 'Invalid ADMIN_PASSCODE'
    `).get(clientIp) as { c: number };
    assert.equal(recordedFailures.c, 5, 'Node must store req.ip and ignore spoofed forwarded headers');

    // A different claimed IP in headers is still the same direct TCP client on Node.
    const spoofedSecondAddress = await api('POST', '/auth/claim-admin', {
      headers: { 'cf-connecting-ip': '198.51.100.43', 'x-forwarded-for': '198.51.100.43' },
      body: {
        email: `bootstrap-rate-limit-spoofed-ip-${runId}@example.test`,
        fullName: 'Spoofed Address Attempt',
        password: 'InvalidBootstrap1!',
        passcode: 'incorrect-passcode',
      },
    });
    assert.equal(spoofedSecondAddress.status, 429, 'spoofed headers must not create a new Node IP bucket');
  } finally {
    if (previousPasscode === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = previousPasscode;
  }
});

test('Legacy demo customer is suspended, sessions are revoked, and demo login is unavailable', async () => {
  const demoEmail = 'maya@aurora-studio.io';
  assert.equal(db.prepare('SELECT id FROM users WHERE email = ?').get(demoEmail), undefined);

  const userId = Number(
    db.prepare('INSERT INTO users (email, password_hash, full_name, status) VALUES (?, ?, ?, ?)').run(
      demoEmail,
      hashPassword('legacy-demo-password'),
      'Legacy Demo Customer',
      'active'
    ).lastInsertRowid
  );
  createdUserIds.push(userId);
  db.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)').run(
    crypto.randomUUID(),
    userId,
    crypto.randomBytes(32).toString('hex'),
    new Date(Date.now() + 60_000).toISOString()
  );

  await suspendLegacyDemoCustomer();

  const user = db.prepare('SELECT status FROM users WHERE id = ?').get(userId) as { status: string };
  assert.equal(user.status, 'suspended');
  assert.equal(db.prepare('SELECT id FROM sessions WHERE user_id = ?').get(userId), undefined);

  const demoLogin = await api('POST', '/auth/demo-customer');
  assert.equal(demoLogin.status, 404);
  const credentialLogin = await api('POST', '/auth/login', {
    body: { email: demoEmail, password: 'legacy-demo-password' },
  });
  assert.equal(credentialLogin.status, 403);
});

test('Auth, RBAC, Public vs Admin PHP bundle export, and session revocation', async () => {
  const emailA = `audit-a-${runId}@example.test`;
  const emailB = `audit-b-${runId}@example.test`;

  const regA = await api('POST', '/auth/register', {
    body: {
      email: emailA,
      password: 'StrongPassword1!',
      fullName: 'Audit User A',
      company: 'Audit Co',
    },
  });
  assert.equal(regA.status, 201);
  const tokenA = String(regA.json.token);
  const userA = regA.json.user as { id: number };
  createdUserIds.push(userA.id);

  // Customer must NOT access admin routes or admin bundle export
  const adminOverview = await api('GET', '/admin/overview', { token: tokenA });
  assert.equal(adminOverview.status, 403);

  const adminExport = await api('GET', '/admin/export-php-bundle', { token: tokenA });
  assert.equal(adminExport.status, 403);

  const unauthOverview = await api('GET', '/admin/overview');
  assert.equal(unauthOverview.status, 401);

  // Public PHP source bundle must download cleanly as ZIP with no runtime .env/storage leaks
  const publicExport = await api('GET', '/public/php-bundle');
  assert.equal(publicExport.status, 200);
  assert.ok(publicExport.raw.byteLength > 1024);
  const exportedZip = await JSZip.loadAsync(publicExport.raw);
  const entryNames = Object.keys(exportedZip.files);
  assert.ok(entryNames.includes('nova-hosting/lang/th.php'));
  assert.ok(entryNames.includes('nova-hosting/lang/en.php'));
  assert.ok(entryNames.includes('nova-hosting/database/migrate_sqlite_to_mysql.php'));
  assert.ok(!entryNames.some((n) => n.endsWith('/.env') || n.includes('nova-hosting/storage/')));

  // Register second user for cross-tenant IDOR checks
  const regB = await api('POST', '/auth/register', {
    body: {
      email: emailB,
      password: 'StrongPassword2!',
      fullName: 'Audit User B',
    },
  });
  assert.equal(regB.status, 201);
  const userBId = (regB.json.user as { id: number }).id;
  createdUserIds.push(userBId);

  // Email verification sends a token, consumes it once, and applies pending_email.
  const pendingEmail = 'verified-' + runId + '@example.test';
  const verificationRequest = await api('POST', '/auth/request-email-verification', {
    token: String(regB.json.token), body: { newEmail: pendingEmail },
  });
  assert.equal(verificationRequest.status, 200);
  const verificationMessage = deliveredMessages.at(-1);
  assert.ok(verificationMessage?.text.includes('/verify-email?token='));
  const verificationToken = new URL(verificationMessage!.text.split(' ').find((part) => part.includes('/verify-email?token='))!).searchParams.get('token')!;
  const verified = await api('POST', '/auth/verify-email', { token: String(regB.json.token), body: { token: verificationToken } });
  assert.equal(verified.status, 200);
  assert.equal(verified.json.email, pendingEmail);
  assert.equal((db.prepare('SELECT email FROM users WHERE id = ?').get(userBId) as { email: string }).email, pendingEmail);
  const reusedVerification = await api('POST', '/auth/verify-email', { token: String(regB.json.token), body: { token: verificationToken } });
  assert.equal(reusedVerification.status, 400);
  const wrongVerification = await api('POST', '/auth/verify-email', { token: String(regB.json.token), body: { token: 'wrong-' + runId } });
  assert.equal(wrongVerification.status, 400);
  const expiredVerificationToken = 'expired-verification-' + runId;
  db.prepare('INSERT INTO email_verifications (user_id, pending_email, token_hash, expires_at) VALUES (?, ?, ?, ?)').run(
    userBId, 'expired-' + runId + '@example.test',
    crypto.createHash('sha256').update(expiredVerificationToken).digest('hex'),
    new Date(Date.now() - 60_000).toISOString()
  );
  const expiredVerification = await api('POST', '/auth/verify-email', { token: String(regB.json.token), body: { token: expiredVerificationToken } });
  assert.equal(expiredVerification.status, 409);

  // Verify uniqueness again at consumption time (simulates a concurrent claim after request).
  const collisionEmail = 'collision-' + runId + '@example.test';
  const collisionRequest = await api('POST', '/auth/request-email-verification', {
    token: String(regB.json.token), body: { newEmail: collisionEmail },
  });
  assert.equal(collisionRequest.status, 200);
  const collisionMessage = deliveredMessages.at(-1)!;
  const collisionToken = new URL(collisionMessage.text.split(' ').find((part) => part.includes('/verify-email?token='))!).searchParams.get('token')!;
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(collisionEmail, userA.id);
  const collisionVerify = await api('POST', '/auth/verify-email', { token: String(regB.json.token), body: { token: collisionToken } });
  assert.equal(collisionVerify.status, 409);
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(emailA, userA.id);

  // Known and unknown addresses receive the same neutral response; delivery runs in background.
  const forgotSendCount = mailSendStarted;
  const forgot = await api('POST', '/auth/forgot-password', { body: { email: emailA } });
  const forgotUnknown = await api('POST', '/auth/forgot-password', { body: { email: 'not-registered-' + runId + '@example.test' } });
  assert.equal(forgot.status, 200);
  assert.deepEqual(forgot.json, forgotUnknown.json);
  await waitForMailSendCount(forgotSendCount + 1);
  assert.equal(deliveredMessages.at(-1)?.to, emailA);

  // Provider failure must not alter the neutral response.
  const failedSendCount = mailSendStarted;
  failMailDelivery = true;
  const failedDeliveryResponse = await api('POST', '/auth/forgot-password', { body: { email: emailA } });
  assert.deepEqual(failedDeliveryResponse.json, forgotUnknown.json);
  await waitForMailSendCount(failedSendCount + 1);
  failMailDelivery = false;

  // Invalid, expired, and already-used reset tokens must be rejected.
  const wrongReset = await api('POST', '/auth/reset-password', {
    body: { email: emailA, token: 'wrong-' + runId, newPassword: 'UpdatedPassword9!' },
  });
  assert.equal(wrongReset.status, 400);
  const expiredResetToken = 'expired-' + runId;
  db.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(
    userA.id, crypto.createHash('sha256').update(expiredResetToken).digest('hex'), new Date(Date.now() - 60_000).toISOString()
  );
  const expiredReset = await api('POST', '/auth/reset-password', {
    body: { email: emailA, token: expiredResetToken, newPassword: 'UpdatedPassword9!' },
  });
  assert.equal(expiredReset.status, 400);
  const usedResetToken = 'used-' + runId;
  db.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at, used_at) VALUES (?, ?, ?, ?)').run(
    userA.id, crypto.createHash('sha256').update(usedResetToken).digest('hex'),
    new Date(Date.now() + 600_000).toISOString(), new Date().toISOString()
  );
  const usedReset = await api('POST', '/auth/reset-password', {
    body: { email: emailA, token: usedResetToken, newPassword: 'UpdatedPassword9!' },
  });
  assert.equal(usedReset.status, 400);

  // Issue a deterministic reset token directly into password_resets to test atomic single-use.
  const resetToken = `rst-${runId}-${crypto.randomBytes(6).toString('hex')}`;
  const resetHash = crypto.createHash('sha256').update(resetToken).digest('hex');
  db.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(
    userA.id,
    resetHash,
    new Date(Date.now() + 600_000).toISOString()
  );

  const concurrentResetResults = await Promise.all([
    api('POST', '/auth/reset-password', { body: { email: emailA, token: resetToken, newPassword: 'UpdatedPassword9!' } }),
    api('POST', '/auth/reset-password', { body: { email: emailA, token: resetToken, newPassword: 'UpdatedPassword9!' } }),
  ]);
  assert.equal(concurrentResetResults.filter((result) => result.status === 200).length, 1);
  assert.equal(concurrentResetResults.filter((result) => result.status === 400).length, 1);

  // Old tokenA must now be rejected (session invalidated on password reset)
  const staleMe = await api('GET', '/auth/me', { token: tokenA });
  assert.equal(staleMe.status, 401);

  // Sign in with new password
  const loginA = await api('POST', '/auth/login', {
    body: {
      email: emailA,
      password: 'UpdatedPassword9!',
    },
  });
  assert.equal(loginA.status, 200);
  const freshTokenA = String(loginA.json.token);

  // 2FA toggle generates 6 per-user recovery codes; static '246810' is rejected
  const toggle2fa = await api('POST', '/auth/2fa/toggle', {
    token: freshTokenA,
    body: { enable: true },
  });
  assert.equal(toggle2fa.status, 200);
  const codes = toggle2fa.json.recoveryCodes as string[];
  assert.equal(Array.isArray(codes) && codes.length === 6, true);

  const bad2faLogin = await api('POST', '/auth/login', {
    body: {
      email: emailA,
      password: 'UpdatedPassword9!',
      twoFactorCode: '246810',
    },
  });
  assert.equal(bad2faLogin.status, 401);

  const recoveryLogin = await api('POST', '/auth/login', {
    body: {
      email: emailA,
      password: 'UpdatedPassword9!',
      twoFactorCode: codes[0],
    },
  });
  assert.equal(recoveryLogin.status, 200);

  // Disable 2FA cleanly
  await api('POST', '/auth/2fa/toggle', {
    token: String(recoveryLogin.json.token),
    body: { enable: false },
  });
});

test('Customer and Admin API read endpoints reject unauthenticated requests', async () => {
  const protectedReadRoutes = [
    '/portal/overview',
    '/portal/domains',
    '/portal/dns/1',
    '/portal/files/1',
    '/portal/databases/1',
    '/portal/databases/db/1/inspect',
    '/portal/databases/db/1/export',
    '/portal/ssl',
    '/portal/backups',
    '/portal/backups/1/download',
    '/portal/billing',
    '/portal/tickets',
    '/admin/overview',
    '/admin/users',
    '/admin/hosting',
    '/admin/databases',
    '/admin/dns',
    '/admin/nodes',
    '/admin/jobs',
    '/admin/billing',
    '/admin/cloudflare',
    '/admin/tickets',
    '/admin/logs',
    '/admin/security',
    '/admin/settings',
    '/admin/plans',
  ];

  for (const route of protectedReadRoutes) {
    const response = await api('GET', route);
    assert.equal(response.status, 401, `${route} must require authentication; received ${response.status}`);
  }
});

test('End-to-end Tenant Isolation, File Manager security, Domains, Databases, SSL, and Backup/Restore Integrity', async () => {
  const emailOwner = `tenant-owner-${runId}@example.test`;
  const emailAttacker = `tenant-attacker-${runId}@example.test`;

  const regOwner = await api('POST', '/auth/register', {
    body: {
      email: emailOwner,
      password: 'OwnerPassword1!',
      fullName: 'Tenant Owner',
    },
  });
  assert.equal(regOwner.status, 201);
  const ownerToken = String(regOwner.json.token);
  const ownerId = (regOwner.json.user as { id: number }).id;
  createdUserIds.push(ownerId);

  const regAttacker = await api('POST', '/auth/register', {
    body: {
      email: emailAttacker,
      password: 'AttackerPassword1!',
      fullName: 'Tenant Attacker',
    },
  });
  assert.equal(regAttacker.status, 201);
  const attackerToken = String(regAttacker.json.token);
  createdUserIds.push((regAttacker.json.user as { id: number }).id);

  // Provision Free Hosting account on subdomain
  const freePlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'free'").get() as { id: number };
  const primarySubdomain = `site-${runId}.novahost.cloud`;
  const prov = await api('POST', '/portal/hosting', {
    token: ownerToken,
    body: {
      planId: freePlan.id,
      primaryDomain: primarySubdomain,
    },
  });
  assert.equal(prov.status, 201, JSON.stringify(prov.json));
  const account = prov.json.account as { id: number; account_code: string };
  createdAccountCodes.push(account.account_code);

  // Cross-tenant IDOR protection: Attacker cannot read owner's files, DBs, or delete owner's hosting
  const idorFiles = await api('GET', `/portal/files/${account.id}`, { token: attackerToken });
  assert.equal(idorFiles.status, 404);
  const idorStatus = await api('POST', `/portal/hosting/${account.id}/status`, {
    token: attackerToken,
    body: { action: 'delete' },
  });
  assert.equal(idorStatus.status, 404);

  // File Manager: Path traversal & disallowed extensions blocked
  const trav = await api('GET', `/portal/files/${account.id}?path=../../etc/passwd`, { token: ownerToken });
  assert.equal(trav.status, 400);

  const badUpload = await api('POST', `/portal/files/${account.id}/upload`, {
    token: ownerToken,
    body: {
      parentPath: '',
      filename: 'payload.exe',
      base64Content: Buffer.from('MZ').toString('base64'),
    },
  });
  assert.equal(badUpload.status, 400);

  // Symlink escape inside tenant directory must be rejected
  const tenantWebDir = path.join(TENANTS_ROOT, account.account_code, 'public_html');
  const outsideFile = path.join(TENANTS_ROOT, `outside-${runId}.txt`);
  fs.writeFileSync(outsideFile, 'forbidden', 'utf8');
  fs.symlinkSync(outsideFile, path.join(tenantWebDir, 'sym-escape.txt'));
  const symRead = await api('GET', `/portal/files/${account.id}?path=sym-escape.txt`, { token: ownerToken });
  assert.ok(symRead.status === 400 || symRead.status === 403);
  fs.unlinkSync(path.join(tenantWebDir, 'sym-escape.txt'));
  fs.unlinkSync(outsideFile);

  // Binary file preview blocked safely with isBinary flag
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  const uploadPng = await api('POST', `/portal/files/${account.id}/upload`, {
    token: ownerToken,
    body: {
      parentPath: '',
      filename: 'logo.png',
      base64Content: pngBytes.toString('base64'),
    },
  });
  assert.equal(uploadPng.status, 201);
  const previewPng = await api('GET', `/portal/files/${account.id}?path=logo.png`, { token: ownerToken });
  assert.equal(previewPng.status, 200);
  assert.equal(previewPng.json.isBinary, true);
  assert.equal(typeof previewPng.json.previewBlockedReason, 'string');

  // Safe text file save + rename allowed -> disallowed extension blocked
  const saveHtml = await api('POST', `/portal/files/${account.id}/save`, {
    token: ownerToken,
    body: { filePath: 'hello.html', content: '<h1>Hello NOVA</h1>' },
  });
  assert.equal(saveHtml.status, 200);

  const badRename = await api('POST', `/portal/files/${account.id}/rename`, {
    token: ownerToken,
    body: { fromPath: 'hello.html', toPath: 'hello.exe' },
  });
  assert.equal(badRename.status, 400);

  // External domain fail-closed verification (unverified external domain fails DNS check & blocks SSL)
  const extDomain = `audit-${runId}.example.invalid`;
  const addDom = await api('POST', '/portal/domains', {
    token: ownerToken,
    body: { accountId: account.id, domainName: extDomain, domainType: 'external', role: 'addon' },
  });
  assert.equal(addDom.status, 201);
  const extDomId = Number(addDom.json.domainId);

  const verifyFail = await api('POST', `/portal/domains/${extDomId}/verify`, { token: ownerToken });
  assert.equal(verifyFail.status, 400);

  const sslUnverified = await api('POST', '/portal/ssl/issue', {
    token: ownerToken,
    body: { domainId: extDomId, challengeType: 'HTTP-01' },
  });
  assert.equal(sslUnverified.status, 400);

  // Issue SSL on verified primary subdomain
  const primaryDomRow = db.prepare('SELECT id FROM domains WHERE domain_name = ?').get(primarySubdomain) as { id: number };
  const sslIssued = await api('POST', '/portal/ssl/issue', {
    token: ownerToken,
    body: { domainId: primaryDomRow.id, challengeType: 'DNS-01' },
  });
  assert.equal(sslIssued.status, 201);
  const certRow = db.prepare('SELECT cert_path FROM ssl_certificates WHERE id = ?').get(Number(sslIssued.json.id)) as {
    cert_path: string;
  };
  if (certRow?.cert_path) createdCertPaths.push(certRow.cert_path);

  // Create Database + import SQL + inspect tables + add/update/delete DB user
  const createDb = await api('POST', `/portal/databases/${account.id}`, {
    token: ownerToken,
    body: { suffixName: 'appdb', dbUsername: 'appuser', dbPassword: 'DbPassword123!' },
  });
  assert.equal(createDb.status, 201);
  const dbId = Number(createDb.json.id);
  const dbName = String(createDb.json.dbName);
  createdDbDumpNames.push(dbName);

  const importSql = await api('POST', `/portal/databases/db/${dbId}/import`, {
    token: ownerToken,
    body: { sqlContent: 'CREATE TABLE items (id INT PRIMARY KEY); INSERT INTO items VALUES (1);' },
  });
  assert.equal(importSql.status, 200);

  const inspectDb = await api('GET', `/portal/databases/db/${dbId}/inspect`, { token: ownerToken });
  assert.equal(inspectDb.status, 200);
  assert.deepEqual(inspectDb.json.tables, ['items']);

  // Create backup, delete hello.html, verify SHA-256 restore recovers hello.html, and tampered ZIP fails
  const createBkp = await api('POST', '/portal/backups', {
    token: ownerToken,
    body: { accountId: account.id, backupType: 'full' },
  });
  assert.equal(createBkp.status, 201);
  const bkpRow = db.prepare('SELECT id, file_path FROM backups WHERE account_id = ? ORDER BY id DESC LIMIT 1').get(account.id) as {
    id: number;
    file_path: string;
  };
  createdBackupPaths.push(bkpRow.file_path);

  fs.unlinkSync(path.join(tenantWebDir, 'hello.html'));
  const restoreOk = await api('POST', `/portal/backups/${bkpRow.id}/restore`, { token: ownerToken });
  assert.equal(restoreOk.status, 200);
  assert.equal(restoreOk.json.checksumVerified, true);
  assert.equal(fs.existsSync(path.join(tenantWebDir, 'hello.html')), true);

  // Tamper with backup ZIP on disk -> restore must reject SHA-256 mismatch
  const tamperedZip = new JSZip();
  tamperedZip.file('public_html/hello.html', '<h1>Tampered</h1>');
  fs.writeFileSync(bkpRow.file_path, await tamperedZip.generateAsync({ type: 'nodebuffer' }));
  const restoreTampered = await api('POST', `/portal/backups/${bkpRow.id}/restore`, { token: ownerToken });
  assert.equal(restoreTampered.status, 400);

  // Clean up hosting account via API so node capacity counters decrement cleanly
  const delAccount = await api('POST', `/portal/hosting/${account.id}/status`, {
    token: ownerToken,
    body: { action: 'delete' },
  });
  assert.equal(delAccount.status, 200);
});

test('Billing signed HMAC webhook idempotency and Node Agent anti-replay + overload detection', async () => {
  const email = `billing-user-${runId}@example.test`;
  const reg = await api('POST', '/auth/register', {
    body: {
      email,
      password: 'BillingPassword1!',
      fullName: 'Billing Tester',
    },
  });
  assert.equal(reg.status, 201);
  const token = String(reg.json.token);
  createdUserIds.push((reg.json.user as { id: number }).id);

  const starterPlan = db.prepare("SELECT id FROM hosting_plans WHERE slug = 'starter'").get() as { id: number };
  const checkoutDomain = `pay-${runId}.novahost.cloud`;
  const checkout = await api('POST', '/portal/billing/checkout', {
    token,
    body: {
      planId: starterPlan.id,
      billingCycle: 'monthly',
      gateway: 'stripe',
      promoCode: 'NOVA20',
      primaryDomain: checkoutDomain,
      simulatePending: true,
    },
  });
  assert.equal(checkout.status, 201, JSON.stringify(checkout.json));
  assert.equal(checkout.json.status, 'pending');
  const orderNumber = String(checkout.json.orderNumber);
  const acct = checkout.json.account as { id: number; account_code: string };
  createdAccountCodes.push(acct.account_code);

  // Bad signature webhook rejected (401)
  const evtId = `evt-${runId}-1`;
  createdWebhookEventIds.push(evtId);
  const payload = { eventId: evtId, eventType: 'payment.succeeded', orderNumber };
  const badWebhook = await api('POST', '/billing/webhook', {
    body: payload,
    headers: {
      'X-Nova-Timestamp': String(Date.now()),
      'X-Nova-Signature': 'deadbeef',
    },
  });
  assert.equal(badWebhook.status, 401);

  // Valid signed webhook transitions order -> paid and activates hosting account
  const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET?.trim() || getServerSecret();
  const ts = Date.now();
  const sig = signBillingWebhook(webhookSecret, ts, JSON.stringify(payload));
  const goodWebhook = await api('POST', '/billing/webhook', {
    body: payload,
    headers: {
      'X-Nova-Timestamp': String(ts),
      'X-Nova-Signature': sig,
    },
  });
  assert.equal(goodWebhook.status, 200);

  const orderRow = db.prepare('SELECT status FROM orders WHERE order_number = ?').get(orderNumber) as { status: string };
  assert.equal(orderRow.status, 'paid');

  // Replay same eventId -> idempotent duplicate=true
  const replayWebhook = await api('POST', '/billing/webhook', {
    body: payload,
    headers: {
      'X-Nova-Timestamp': String(ts),
      'X-Nova-Signature': sig,
    },
  });
  assert.equal(replayWebhook.status, 200);
  assert.equal(replayWebhook.json.duplicate, true);

  // Node Agent heartbeat: anti-replay nonce & CPU >= 95% overload guard on disposable test node
  const testNodeCode = `test-node-${runId}`;
  createdNodeCodes.push(testNodeCode);
  const agentToken = crypto.randomBytes(32).toString('hex');
  db.prepare(`
    INSERT INTO server_nodes (node_code, name, hostname, ip_address, region, status, total_disk_mb, total_ram_mb, max_accounts, node_agent_url, agent_token_hash)
    VALUES (?, 'Disposable Test Node', 'test.novahost.invalid', '198.51.100.10', 'ap-southeast-1', 'online', 100000, 16384, 50, 'https://test.novahost.invalid/agent', ?)
  `).run(testNodeCode, crypto.createHash('sha256').update(agentToken).digest('hex'));

  const agentSecret = process.env.NODE_AGENT_SHARED_SECRET?.trim() || getServerSecret();
  const agentTs = Date.now();
  const agentNonce = `nonce-${runId}-1`;
  const hbBody = {
    nodeCode: testNodeCode,
    cpuPct: 97.5,
    usedRamMb: 4096,
    usedDiskMb: 10000,
    bandwidthMbps: 120,
    uptimeSeconds: 3600,
  };
  const hbSig = signNodeAgentPayload(agentSecret, agentTs, agentNonce, JSON.stringify(hbBody));
  const hbHeaders = {
    'X-Nova-Timestamp': String(agentTs),
    'X-Nova-Signature': hbSig,
    'X-Nova-Node-Token': agentToken,
    'X-Nova-Nonce': agentNonce,
  };

  const hbOk = await api('POST', '/agent/heartbeat', { body: hbBody, headers: hbHeaders });
  assert.equal(hbOk.status, 200);
  assert.equal(hbOk.json.overloaded, true);
  assert.equal(hbOk.json.status, 'degraded');

  // Replay exact same nonce -> rejected (401)
  const hbReplay = await api('POST', '/agent/heartbeat', { body: hbBody, headers: hbHeaders });
  assert.equal(hbReplay.status, 401);
  const replayWithFreshNonce = await api('POST', '/agent/heartbeat', {
    body: hbBody,
    headers: { ...hbHeaders, 'X-Nova-Nonce': `fresh-${runId}-1` },
  });
  assert.equal(replayWithFreshNonce.status, 401);

  // Clean up disposable hosting account and disposable test node
  await api('POST', `/portal/hosting/${acct.id}/status`, {
    token,
    body: { action: 'delete' },
  });
  db.prepare('DELETE FROM agent_nonces WHERE node_code = ?').run(testNodeCode);
  db.prepare('DELETE FROM server_nodes WHERE node_code = ?').run(testNodeCode);
});

test('Per-node agent credentials isolate node identity and support staged rotation and revocation', async () => {
  const previousSharedSecret = process.env.NODE_AGENT_SHARED_SECRET;
  const sharedSecret = crypto.randomBytes(32).toString('hex');
  const adminEmail = `node-credential-admin-${runId}@example.test`;
  const adminReg = await api('POST', '/auth/register', {
    body: { email: adminEmail, password: 'NodeCredentialAdmin1!', fullName: 'Node Credential Admin' },
  });
  assert.equal(adminReg.status, 201);
  const adminId = (adminReg.json.user as { id: number }).id;
  createdUserIds.push(adminId);
  const superRole = db.prepare("SELECT id FROM roles WHERE name = 'super_admin'").get() as { id: number };
  db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(adminId, superRole.id);
  const adminToken = String(adminReg.json.token);

  const nodeACode = `credential-a-${runId}`;
  const nodeBCode = `credential-b-${runId}`;
  createdNodeCodes.push(nodeACode, nodeBCode);
  const tokenA = crypto.randomBytes(32).toString('hex');
  const tokenB = crypto.randomBytes(32).toString('hex');
  const tokenHashA = crypto.createHash('sha256').update(tokenA).digest('hex');
  const tokenHashB = crypto.createHash('sha256').update(tokenB).digest('hex');

  for (const [nodeCode, tokenHash] of [[nodeACode, tokenHashA], [nodeBCode, tokenHashB]]) {
    db.prepare(`
      INSERT INTO server_nodes (
        node_code, name, hostname, ip_address, region, status, total_disk_mb, total_ram_mb,
        max_accounts, agent_token_hash
      ) VALUES (?, 'Credential Test Node', ?, '198.51.100.11', 'ap-southeast-1', 'online', 100000, 16384, 50, ?)
    `).run(nodeCode, `${nodeCode}.novahost.invalid`, tokenHash);
  }
  const nodeAId = (db.prepare('SELECT id FROM server_nodes WHERE node_code = ?').get(nodeACode) as { id: number }).id;

  async function sendHeartbeat(
    payloadNodeCode: string,
    tokenHeader: string | null,
    signingSecret: string,
    nonce: string,
    timestamp = Date.now(),
    legacySignature = false,
  ) {
    const body = {
      nodeCode: payloadNodeCode,
      cpuPct: 25,
      usedRamMb: 4096,
      usedDiskMb: 12000,
      bandwidthMbps: 15,
      uptimeSeconds: 2400,
    };
    const headers: Record<string, string> = {
      'X-Nova-Timestamp': String(timestamp),
      'X-Nova-Signature': legacySignature
        ? crypto.createHmac('sha256', signingSecret).update(`${timestamp}.${JSON.stringify(body)}`).digest('hex')
        : signNodeAgentPayload(signingSecret, timestamp, nonce, JSON.stringify(body)),
      'X-Nova-Nonce': nonce,
    };
    if (tokenHeader) headers['X-Nova-Node-Token'] = tokenHeader;
    return api('POST', '/agent/heartbeat', { body, headers });
  }

  try {
    process.env.NODE_AGENT_SHARED_SECRET = sharedSecret;
    assert.equal((await sendHeartbeat(nodeACode, null, sharedSecret, `missing-${runId}`)).status, 401);
    assert.equal((await sendHeartbeat(nodeACode, 'invalid-token', sharedSecret, `invalid-${runId}`)).status, 401);
    assert.equal((await sendHeartbeat(nodeBCode, tokenA, tokenA, `spoof-${runId}`)).status, 401);

    const legacyValid = await sendHeartbeat(nodeACode, tokenA, sharedSecret, `legacy-valid-${runId}`);
    assert.equal(legacyValid.status, 200);
    const replay = await sendHeartbeat(nodeACode, tokenA, sharedSecret, `legacy-valid-${runId}`);
    assert.equal(replay.status, 401);
    const legacyTimestamp = Date.now();
    const legacyProtocol = await sendHeartbeat(
      nodeACode, tokenA, sharedSecret, `legacy-protocol-${runId}`, legacyTimestamp, true,
    );
    assert.equal(legacyProtocol.status, 200);
    const legacyReplay = await sendHeartbeat(
      nodeACode, tokenA, sharedSecret, `legacy-protocol-replay-${runId}`, legacyTimestamp, true,
    );
    assert.equal(legacyReplay.status, 401);
    assert.equal((await sendHeartbeat(nodeBCode, tokenB, tokenB, `valid-b-${runId}`)).status, 200);

    const rotation = await api('POST', `/admin/nodes/${nodeAId}/agent-credential/rotate`, {
      token: adminToken,
    });
    assert.equal(rotation.status, 200);
    const pendingToken = String(rotation.json.oneTimeAgentToken);
    const pendingHash = crypto.createHash('sha256').update(pendingToken).digest('hex');
    const staged = db.prepare('SELECT agent_token_hash, pending_agent_token_hash FROM server_nodes WHERE id = ?').get(nodeAId) as {
      agent_token_hash: string;
      pending_agent_token_hash: string;
    };
    assert.equal(staged.agent_token_hash, tokenHashA);
    assert.equal(staged.pending_agent_token_hash, pendingHash);

    assert.equal((await sendHeartbeat(nodeACode, tokenA, sharedSecret, `old-during-rotation-${runId}`)).status, 200);
    assert.equal((await sendHeartbeat(nodeACode, pendingToken, pendingToken, `new-activates-${runId}`)).status, 200);
    const activated = db.prepare('SELECT agent_token_hash, pending_agent_token_hash FROM server_nodes WHERE id = ?').get(nodeAId) as {
      agent_token_hash: string;
      pending_agent_token_hash: string | null;
    };
    assert.equal(activated.agent_token_hash, pendingHash);
    assert.equal(activated.pending_agent_token_hash, null);
    assert.equal((await sendHeartbeat(nodeACode, tokenA, sharedSecret, `old-after-rotation-${runId}`)).status, 401);

    const nodes = await api('GET', '/admin/nodes', { token: adminToken });
    assert.equal(nodes.status, 200);
    const nodeView = (nodes.json.nodes as Array<Record<string, unknown>>).find((node) => node.node_code === nodeACode);
    assert.equal(nodeView?.agent_credential_configured, true);
    assert.equal(nodeView?.agent_credential_rotation_pending, false);
    assert.equal('agent_token_hash' in (nodeView || {}), false);

    const revoked = await api('DELETE', `/admin/nodes/${nodeAId}/agent-credential`, { token: adminToken });
    assert.equal(revoked.status, 200);
    assert.equal((await sendHeartbeat(nodeACode, pendingToken, pendingToken, `revoked-${runId}`)).status, 401);
  } finally {
    for (const nodeCode of [nodeACode, nodeBCode]) {
      db.prepare('DELETE FROM agent_nonces WHERE node_code = ?').run(nodeCode);
      db.prepare('DELETE FROM server_nodes WHERE node_code = ?').run(nodeCode);
    }
    if (previousSharedSecret === undefined) delete process.env.NODE_AGENT_SHARED_SECRET;
    else process.env.NODE_AGENT_SHARED_SECRET = previousSharedSecret;
  }
});

test('GET /admin/nodes returns live CPU, memory, uptime, and chronological metricsHistory for all managed nodes', async () => {
  const adminEmail = `admin-mon-${runId}@example.test`;
  const reg = await api('POST', '/auth/register', {
    body: {
      email: adminEmail,
      password: 'AdminMonitor1!',
      fullName: 'Monitoring Admin',
    },
  });
  assert.equal(reg.status, 201);
  const userId = (reg.json.user as { id: number }).id;
  createdUserIds.push(userId);
  db.prepare("INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, (SELECT id FROM roles WHERE name = 'admin'))").run(userId);

  const login = await api('POST', '/auth/login', {
    body: { email: adminEmail, password: 'AdminMonitor1!' },
  });
  assert.equal(login.status, 200);
  const adminToken = String(login.json.token);

  const firstPoll = await api('GET', '/admin/nodes', { token: adminToken });
  assert.equal(firstPoll.status, 200);
  const firstNodes = firstPoll.json.nodes as Array<{
    node_code: string;
    cpu_usage_pct: number;
    used_ram_mb: number;
    total_ram_mb: number;
    uptime_seconds: number;
    metricsHistory: Array<{ cpu_pct: number; ram_pct: number; disk_pct: number; recorded_at: string }>;
  }>;
  assert.ok(firstNodes.length >= 1);
  assert.ok(firstNodes.some((n) => n.node_code === 'node-01'));

  for (const node of firstNodes) {
    assert.equal(typeof node.cpu_usage_pct, 'number');
    assert.equal(typeof node.used_ram_mb, 'number');
    assert.equal(typeof node.total_ram_mb, 'number');
    assert.equal(typeof node.uptime_seconds, 'number');
    assert.ok(Array.isArray(node.metricsHistory) && node.metricsHistory.length >= 1);
  }

  const localBefore = firstNodes.find((n) => n.node_code === 'node-01')!.metricsHistory.length;
  const secondPoll = await api('GET', '/admin/nodes', { token: adminToken });
  assert.equal(secondPoll.status, 200);
  const secondNodes = secondPoll.json.nodes as typeof firstNodes;
  const localAfter = secondNodes.find((n) => n.node_code === 'node-01')!.metricsHistory;
  assert.ok(localAfter.length >= Math.min(20, localBefore + 1));
  for (let i = 1; i < localAfter.length; i++) {
    assert.ok(localAfter[i - 1].recorded_at <= localAfter[i].recorded_at);
  }
});

test('Unified cluster storage pool, vRAM allocation, and package-free hosting provisioning', async () => {
  const poolRes = await api('GET', '/public/storage-pool');
  assert.equal(poolRes.status, 200);
  const pool = poolRes.json.storagePool as {
    totalClusterDiskMb: number;
    usedClusterDiskMb: number;
    availableClusterDiskMb: number;
    totalClusterRamMb: number;
    totalClusterVramMb: number;
    onlineNodesCount: number;
    nodes: Array<{ id: number; node_code: string; free_disk_mb: number; vram_mb: number }>;
  };
  assert.equal(pool.onlineNodesCount, 1);
  assert.equal(pool.totalClusterDiskMb, 652 * 1024);
  assert.equal(pool.totalClusterVramMb, 64 * 1024);
  assert.ok(pool.totalClusterRamMb >= 2048);
  assert.ok(pool.availableClusterDiskMb > 600_000);
  assert.ok(Array.isArray(pool.nodes) && pool.nodes.length === 1);
  assert.equal(pool.nodes[0].node_code, 'node-01');
  assert.equal(pool.nodes[0].vram_mb, 64 * 1024);

  const email = `unified-${runId}@example.test`;
  const reg = await api('POST', '/auth/register', {
    body: { email, password: 'UnifiedPass1!', fullName: 'Unified Pool User' },
  });
  assert.equal(reg.status, 201);
  const token = String(reg.json.token);
  createdUserIds.push((reg.json.user as { id: number }).id);

  // Provision hosting without planId (package-free mode)
  db.prepare("UPDATE server_nodes SET cpu_usage_pct = 0 WHERE node_code = 'node-01'").run();
  const prov = await api('POST', '/portal/hosting', {
    token,
    body: {
      primaryDomain: `pool-${runId}.novahost.cloud`,
      preferredRegion: 'ap-southeast-1',
    },
  });
  assert.equal(prov.status, 201);
  const account = prov.json.account as { id: number; account_code: string };
  createdAccountCodes.push(account.account_code);

  const overview = await api('GET', '/portal/overview', { token });
  assert.equal(overview.status, 200);
  assert.equal(overview.json.storageAvailable, true);
  const overviewPool = overview.json.storagePool as { availableClusterDiskMb: number };
  assert.ok(overviewPool.availableClusterDiskMb > 100_000);

  const accounts = overview.json.accounts as Array<{
    id: number;
    quota_disk_mb: number;
    max_websites: number;
    max_databases: number;
    max_domains: number;
  }>;
  const created = accounts.find((a) => a.id === account.id);
  assert.ok(created);
  assert.ok(created.quota_disk_mb >= overviewPool.availableClusterDiskMb);
  assert.ok(created.max_websites >= 200);
  assert.ok(created.max_databases >= 200);
  assert.ok(created.max_domains >= 200);

  const del = await api('POST', `/portal/hosting/${account.id}/status`, {
    token,
    body: { action: 'delete' },
  });
  assert.equal(del.status, 200);

  // Verify Admin vRAM allocation update reflects live in storagePool
  const uid = (reg.json.user as { id: number }).id;
  db.prepare("INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, (SELECT id FROM roles WHERE name = 'admin'))").run(uid);
  const patchVram = await api('PATCH', `/admin/nodes/${pool.nodes[0].id}`, {
    token,
    body: { vramMb: 128 * 1024 },
  });
  assert.equal(patchVram.status, 200);
  assert.equal(patchVram.json.vram_mb, 128 * 1024);

  const poolAfter = await api('GET', '/public/storage-pool');
  assert.equal(poolAfter.status, 200);
  assert.equal((poolAfter.json.storagePool as { totalClusterVramMb: number }).totalClusterVramMb, 128 * 1024);

  // Restore default 64 GB vRAM
  await api('PATCH', `/admin/nodes/${pool.nodes[0].id}`, {
    token,
    body: { vramMb: 64 * 1024 },
  });
});



test('concurrent email verification consumes a token exactly once', async () => {
  const accountEmail = 'verify-race-' + runId + '@example.test';
  const registration = await api('POST', '/auth/register', {
    body: { email: accountEmail, password: 'VerifyRacePass9!', fullName: 'Verification Race' },
  });
  assert.equal(registration.status, 201);
  createdUserIds.push((registration.json.user as { id: number }).id);

  const pendingEmail = 'verify-race-pending-' + runId + '@example.test';
  const request = await api('POST', '/auth/request-email-verification', {
    token: String(registration.json.token), body: { newEmail: pendingEmail },
  });
  assert.equal(request.status, 200);
  const message = deliveredMessages.at(-1)!;
  const token = new URL(message.text.split(' ').find((part) => part.includes('/verify-email?token='))!).searchParams.get('token')!;

  const results = await Promise.all([
    api('POST', '/auth/verify-email', { body: { token } }),
    api('POST', '/auth/verify-email', { body: { token } }),
  ]);
  assert.equal(results.filter((result) => result.status === 200).length, 1);
  assert.equal(results.filter((result) => result.status !== 200).length, 1);
});

test('forgot-password response does not wait for a slow mocked mail sender', async () => {
  const accountEmail = 'slow-forgot-' + runId + '@example.test';
  const registration = await api('POST', '/auth/register', {
    body: { email: accountEmail, password: 'SlowForgotPass9!', fullName: 'Slow Mail Test' },
  });
  assert.equal(registration.status, 201);
  createdUserIds.push((registration.json.user as { id: number }).id);

  let releaseSlowSend!: () => void;
  mailSendGate = new Promise<void>((resolve) => { releaseSlowSend = resolve; });
  const beforeSendCount = mailSendStarted;
  try {
    const response = await Promise.race([
      api('POST', '/auth/forgot-password', { body: { email: accountEmail } }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 750)),
    ]);
    assert.ok(response, 'forgot-password waited for the slow mocked sender');
    assert.equal(response.status, 200);
    await waitForMailSendCount(beforeSendCount + 1);
  } finally {
    releaseSlowSend();
    mailSendGate = null;
  }
});


test('public contact response does not promise an email notification that is not configured', async () => {
  const response = await api('POST', '/contact', {
    body: {
      name: `Contact Tester ${runId}`,
      email: `contact-${runId}@example.test`,
      subject: 'Contact notification audit',
      message: 'Confirm that the inquiry is recorded without claiming that an email was sent.',
    },
  });
  assert.equal(response.status, 200);
  assert.match(String(response.json.message), /Inquiry recorded successfully/);
  assert.doesNotMatch(String(response.json.message), /respond via email/i);
});

test('email request endpoints enforce persistent per-email and per-IP rate limits', async () => {
  const unknownEmail = `mail-rate-${runId}@example.test`;
  const responses = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    responses.push(await api('POST', '/auth/forgot-password', { body: { email: unknownEmail } }));
  }
  assert.ok(responses.every((response) => response.status === 200));
  assert.deepEqual(responses[0].json, responses[1].json);
  const limited = await api('POST', '/auth/forgot-password', { body: { email: unknownEmail } });
  assert.equal(limited.status, 429);
  assert.match(String(limited.json.error), /Too many password reset requests/);
});

test('email rate limiting also caps requests from one client IP across different addresses', async () => {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const response = await api('POST', '/auth/forgot-password', {
      body: { email: `mail-rate-ip-${runId}-${attempt}@example.test` },
    });
    assert.equal(response.status, 200, `IP allowance attempt ${attempt + 1}`);
  }
  const blocked = await api('POST', '/auth/forgot-password', {
    body: { email: `mail-rate-ip-blocked-${runId}@example.test` },
  });
  assert.equal(blocked.status, 429);
});

test('registration reports a clear email delivery failure while preserving the generic password-reset response', async () => {
  const email = `mail-register-failure-${runId}@example.test`;
  failMailDelivery = true;
  try {
    const registration = await api('POST', '/auth/register', {
      body: { email, password: 'RegisterFailure9!', fullName: 'Mail Failure Test' },
    });
    assert.equal(registration.status, 201);
    assert.equal(registration.json.emailDelivery, 'failed');
    assert.match(String(registration.json.message), /verification email could not be sent/i);
    createdUserIds.push((registration.json.user as { id: number }).id);
  } finally {
    failMailDelivery = false;
  }
});

test('new email and password reset links invalidate previously issued tokens', async () => {
  const email = `mail-token-rotation-${runId}@example.test`;
  const registration = await api('POST', '/auth/register', {
    body: { email, password: 'InitialPassword9!', fullName: 'Mail Token Rotation' },
  });
  assert.equal(registration.status, 201);
  const userId = (registration.json.user as { id: number }).id;
  createdUserIds.push(userId);
  const oldSession = String(registration.json.token);

  const firstVerificationRequest = await api('POST', '/auth/request-email-verification', {
    token: oldSession, body: { newEmail: `old-${runId}@example.test` },
  });
  assert.equal(firstVerificationRequest.status, 200);
  const firstVerificationMessage = deliveredMessages.at(-1)!;
  const firstVerificationToken = new URL(firstVerificationMessage.text.split(' ').find((part) => part.includes('/verify-email?token='))!).searchParams.get('token')!;

  const secondVerificationRequest = await api('POST', '/auth/request-email-verification', {
    token: oldSession, body: { newEmail: `new-${runId}@example.test` },
  });
  assert.equal(secondVerificationRequest.status, 200);
  const secondVerificationMessage = deliveredMessages.at(-1)!;
  const secondVerificationToken = new URL(secondVerificationMessage.text.split(' ').find((part) => part.includes('/verify-email?token='))!).searchParams.get('token')!;
  assert.equal((await api('POST', '/auth/verify-email', { body: { token: firstVerificationToken } })).status, 400);
  assert.equal((await api('POST', '/auth/verify-email', { body: { token: secondVerificationToken } })).status, 200);

  const verifiedEmail = `new-${runId}@example.test`;
  const beforeResetSends = mailSendStarted;
  assert.equal((await api('POST', '/auth/forgot-password', { body: { email: verifiedEmail } })).status, 200);
  await waitForMailSendCount(beforeResetSends + 1);
  assert.equal((await api('POST', '/auth/forgot-password', { body: { email: verifiedEmail } })).status, 200);
  await waitForMailSendCount(beforeResetSends + 2);
  const resetMessages = deliveredMessages.filter((message) => message.to === verifiedEmail && message.subject.includes('Reset your NOVA Hosting password')).slice(-2);
  assert.equal(resetMessages.length, 2);
  const oldResetToken = new URL(resetMessages[0].text.split(' ').find((part) => part.includes('/reset-password?email='))!).searchParams.get('token')!;
  const currentResetToken = new URL(resetMessages[1].text.split(' ').find((part) => part.includes('/reset-password?email='))!).searchParams.get('token')!;
  assert.equal((await api('POST', '/auth/reset-password', {
    body: { email: verifiedEmail, token: oldResetToken, newPassword: 'UpdatedPassword9!' },
  })).status, 400);
  assert.equal((await api('POST', '/auth/reset-password', {
    body: { email: verifiedEmail, token: currentResetToken, newPassword: 'UpdatedPassword9!' },
  })).status, 200);
  assert.equal((await api('GET', '/auth/me', { token: oldSession })).status, 401);
  assert.equal((await api('POST', '/auth/login', {
    body: { email: verifiedEmail, password: 'UpdatedPassword9!' },
  })).status, 200);
});

test('runtime feature flags fail closed before database or external work on every protected route', async () => {
  const flags = ['PAYMENTS_ENABLED', 'DNS_PROVISIONING_ENABLED', 'HOSTING_PROVISIONING_ENABLED', 'NODE_AGENT_ENABLED'] as const;
  const routeCases: Array<{ flag: typeof flags[number]; method: string; path: string }> = [
    { flag: 'PAYMENTS_ENABLED', method: 'POST', path: '/billing/webhook' },
    { flag: 'PAYMENTS_ENABLED', method: 'POST', path: '/portal/billing/checkout' },
    { flag: 'PAYMENTS_ENABLED', method: 'POST', path: '/portal/billing/subscriptions/1/toggle-renew' },
    { flag: 'PAYMENTS_ENABLED', method: 'POST', path: '/portal/billing/subscriptions/1/cancel' },
    { flag: 'PAYMENTS_ENABLED', method: 'POST', path: '/admin/billing/run-renewals' },
    { flag: 'PAYMENTS_ENABLED', method: 'POST', path: '/admin/payments/1/refund' },
    { flag: 'HOSTING_PROVISIONING_ENABLED', method: 'POST', path: '/portal/hosting' },
    { flag: 'HOSTING_PROVISIONING_ENABLED', method: 'POST', path: '/portal/billing/checkout' },
    { flag: 'DNS_PROVISIONING_ENABLED', method: 'POST', path: '/portal/domains' },
    { flag: 'DNS_PROVISIONING_ENABLED', method: 'POST', path: '/portal/domains/1/verify' },
    { flag: 'DNS_PROVISIONING_ENABLED', method: 'POST', path: '/portal/dns/1' },
    { flag: 'DNS_PROVISIONING_ENABLED', method: 'PATCH', path: '/portal/dns/record/1' },
    { flag: 'DNS_PROVISIONING_ENABLED', method: 'DELETE', path: '/portal/dns/record/1' },
    { flag: 'NODE_AGENT_ENABLED', method: 'POST', path: '/agent/heartbeat' },
    { flag: 'NODE_AGENT_ENABLED', method: 'POST', path: '/admin/nodes' },
    { flag: 'NODE_AGENT_ENABLED', method: 'POST', path: '/admin/nodes/1/agent-credential/rotate' },
    { flag: 'NODE_AGENT_ENABLED', method: 'DELETE', path: '/admin/nodes/1/agent-credential' },
    { flag: 'NODE_AGENT_ENABLED', method: 'POST', path: '/admin/nodes/1/service-restart' },
  ];
  const states: Array<string | undefined> = [undefined, 'false', 'true', 'enabled'];
  for (const route of routeCases) {
    for (const state of states) {
      for (const flag of flags) process.env[flag] = 'true';
      if (state === undefined) delete process.env[route.flag]; else process.env[route.flag] = state;
      const result = await api(route.method, route.path, { ...(route.method === 'GET' ? {} : { body: {} }) });
      if (state === 'true') {
        assert.notEqual(result.status, 503, `${route.method} ${route.path} should pass its enabled feature gate`);
      } else {
        assert.equal(result.status, 503, `${route.method} ${route.path} must fail closed for ${String(state)}`);
        assert.equal(result.json.code, 'FEATURE_DISABLED');
        assert.equal(result.json.feature, route.flag);
        assert.equal(typeof result.json.error, 'string');
      }
    }
  }
  // Domain deletion and propagation lookup are deliberately not provisioning-gated.
  for (const flag of flags) delete process.env[flag];
  const user = await api('POST', '/auth/register', { body: { email: `unguarded-domain-${runId}@example.test`, password: 'UnguardedRoute1!', fullName: 'Unguarded Route Test' } });
  assert.equal(user.status, 201);
  const token = String(user.json.token);
  createdUserIds.push((user.json.user as { id: number }).id);
  for (const [method, routePath] of [['DELETE', '/portal/domains/999999'], ['GET', '/portal/dns/999999/propagate']] as const) {
    const result = await api(method, routePath, { token });
    assert.notEqual(result.status, 503, `${method} ${routePath} must reach its normal handler when DNS provisioning is disabled`);
    assert.notEqual(result.json.code, 'FEATURE_DISABLED');
  }
  assert.equal((await api('GET', '/portal/billing')).status, 401);
  assert.equal((await api('GET', '/portal/dns/1')).status, 401);
  assert.equal((await api('GET', '/health')).status, 200);
  process.env.PAYMENTS_ENABLED = 'true';
  process.env.DNS_PROVISIONING_ENABLED = 'true';
  process.env.HOSTING_PROVISIONING_ENABLED = 'true';
  process.env.NODE_AGENT_ENABLED = 'true';
});
