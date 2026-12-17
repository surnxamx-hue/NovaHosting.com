#!/usr/bin/env node
/**
 * Staging-only storage E2E harness.
 *
 * Required env:
 *   STAGING_APP_URL
 *   STAGING_E2E_USER_EMAIL / STAGING_E2E_USER_PASSWORD
 *   STAGING_E2E_ACCOUNT_ID
 *   STAGING_E2E_USER_B_EMAIL / STAGING_E2E_USER_B_PASSWORD
 *   STAGING_E2E_ACCOUNT_B_ID
 *
 * Optional:
 *   STAGING_E2E_RUN_BACKUP=true  (create backup only; restore never runs)
 *
 * Never logs passwords or bearer tokens.
 */

import crypto from 'node:crypto';

/** Exact staging hostnames only — no substring matching. */
export const STAGING_ALLOWED_HOSTS = Object.freeze([
  'nova-hosting-stg.somwang4874.workers.dev',
]);

export const PRODUCTION_BLOCKED_HOSTS = Object.freeze([
  'nova-hosting.somwang4874.workers.dev',
]);

export function assertStagingAppUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('STAGING_APP_URL is not a valid URL');
  }
  if (url.protocol !== 'https:') {
    throw new Error('STAGING_APP_URL must use https');
  }
  if (url.username || url.password) {
    throw new Error('STAGING_APP_URL must not embed credentials');
  }
  const host = url.hostname.toLowerCase();
  if (PRODUCTION_BLOCKED_HOSTS.includes(host)) {
    throw new Error(`Refusing production host: ${host}`);
  }
  if (!STAGING_ALLOWED_HOSTS.includes(host)) {
    throw new Error(
      `Host not in staging allowlist: ${host}. Allowed: ${STAGING_ALLOWED_HOSTS.join(', ')}`,
    );
  }
  if (url.pathname && url.pathname !== '/') {
    throw new Error('STAGING_APP_URL must be origin only (no path)');
  }
  return url.origin;
}

export function requiredEnv(name, env = process.env) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function parsePositiveInt(name, raw) {
  const n = Number(String(raw || '').trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return n;
}

export function buildTestFilename(runId = crypto.randomUUID()) {
  const safe = String(runId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'run';
  return `nova-e2e-${safe}.txt`;
}

export function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function isJsonContentType(contentType) {
  if (!contentType) return false;
  return contentType.toLowerCase().includes('application/json');
}

async function api(base, method, path, { token, body, raw } = {}) {
  const headers = {
    Accept: raw ? '*/*' : 'application/json',
    'User-Agent': 'nova-staging-storage-e2e',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: payload,
    redirect: 'error',
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get('content-type') || '';
  let json = null;
  if (!raw && isJsonContentType(contentType)) {
    try {
      json = JSON.parse(buf.toString('utf8'));
    } catch {
      json = null;
    }
  }
  return { status: res.status, buf, contentType, json };
}

async function login(base, email, password) {
  const res = await api(base, 'POST', '/api/auth/login', {
    body: { email, password, rememberMe: false },
  });
  if (res.status !== 200 || !res.json?.token) {
    throw new Error(`Login failed (HTTP ${res.status}): ${res.json?.error || 'no token'}`);
  }
  const roles = res.json.user?.roles || [];
  if (roles.includes('super_admin')) {
    throw new Error('Refusing super_admin as E2E test user; use a dedicated customer account');
  }
  return {
    token: String(res.json.token),
    userId: Number(res.json.user?.id),
    roles,
  };
}

async function assertAccountOwnedByUser(base, token, accountId) {
  const overview = await api(base, 'GET', '/api/portal/overview', { token });
  if (overview.status !== 200) {
    throw new Error(`overview HTTP ${overview.status}: ${overview.json?.error || 'failed'}`);
  }
  const accounts = overview.json?.accounts;
  if (!Array.isArray(accounts)) {
    throw new Error('overview did not return accounts array');
  }
  const match = accounts.find((a) => Number(a.id) === Number(accountId));
  if (!match) {
    throw new Error(
      `Account ${accountId} is not owned by the logged-in user (not listed in overview)`,
    );
  }
  return match;
}

async function uploadFile(base, token, accountId, filename, contentBuf) {
  const res = await api(base, 'POST', `/api/portal/files/${accountId}/upload`, {
    token,
    body: {
      parentPath: '/',
      filename,
      base64Content: contentBuf.toString('base64'),
    },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Upload HTTP ${res.status}: ${res.json?.error || res.buf.toString('utf8').slice(0, 160)}`);
  }
  return res;
}

async function downloadFile(base, token, accountId, filename) {
  const path = `/api/portal/files/${accountId}/download?path=${encodeURIComponent(filename)}`;
  const res = await api(base, 'GET', path, { token, raw: true });
  if (res.status !== 200) {
    let err = res.buf.toString('utf8').slice(0, 160);
    if (isJsonContentType(res.contentType)) {
      try {
        err = JSON.parse(res.buf.toString('utf8'))?.error || err;
      } catch {
        /* keep */
      }
    }
    throw new Error(`Download HTTP ${res.status}: ${err}`);
  }
  if (isJsonContentType(res.contentType)) {
    throw new Error('Download returned application/json; refusing to treat error JSON as file bytes');
  }
  return res.buf;
}

/** Delete test object. 404 means already gone (OK for cleanup). */
export async function deleteTestObject(base, token, accountId, filename) {
  const path = `/api/portal/files/${accountId}?path=${encodeURIComponent(filename)}`;
  const res = await api(base, 'DELETE', path, { token });
  if (res.status === 404) {
    return { status: 404, alreadyGone: true };
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Delete HTTP ${res.status}: ${res.json?.error || res.buf.toString('utf8').slice(0, 160)}`);
  }
  return { status: res.status, alreadyGone: false };
}

export async function verifyObjectAbsent(base, token, accountId, filename) {
  const path = `/api/portal/files/${accountId}/download?path=${encodeURIComponent(filename)}`;
  const res = await api(base, 'GET', path, { token, raw: true });
  if (res.status !== 404) {
    throw new Error(`Post-delete verify expected HTTP 404, got ${res.status}`);
  }
}

/**
 * Best-effort cleanup for a unique per-run object.
 * Accepts 404 on delete; requires download 404 afterward unless delete said alreadyGone
 * and verify also 404.
 */
export async function cleanupTestObject(base, token, accountId, filename) {
  const del = await deleteTestObject(base, token, accountId, filename);
  await verifyObjectAbsent(base, token, accountId, filename);
  return del;
}

async function main() {
  const base = assertStagingAppUrl(requiredEnv('STAGING_APP_URL'));
  const emailA = requiredEnv('STAGING_E2E_USER_EMAIL');
  const passwordA = requiredEnv('STAGING_E2E_USER_PASSWORD');
  const accountIdA = parsePositiveInt('STAGING_E2E_ACCOUNT_ID', requiredEnv('STAGING_E2E_ACCOUNT_ID'));
  const emailB = requiredEnv('STAGING_E2E_USER_B_EMAIL');
  const passwordB = requiredEnv('STAGING_E2E_USER_B_PASSWORD');
  const accountIdB = parsePositiveInt('STAGING_E2E_ACCOUNT_B_ID', requiredEnv('STAGING_E2E_ACCOUNT_B_ID'));
  const runBackup = process.env.STAGING_E2E_RUN_BACKUP === 'true';

  if (accountIdA === accountIdB) {
    throw new Error('STAGING_E2E_ACCOUNT_ID and STAGING_E2E_ACCOUNT_B_ID must differ');
  }
  if (emailA.toLowerCase() === emailB.toLowerCase()) {
    throw new Error('User A and User B emails must differ');
  }

  console.log(`Target origin: ${base}`);
  console.log('Step: login user A');
  const userA = await login(base, emailA, passwordA);
  await assertAccountOwnedByUser(base, userA.token, accountIdA);
  console.log(`User A OK (userId=${userA.userId}, accountId=${accountIdA})`);

  console.log('Step: login user B');
  const userB = await login(base, emailB, passwordB);
  await assertAccountOwnedByUser(base, userB.token, accountIdB);
  console.log(`User B OK (userId=${userB.userId}, accountId=${accountIdB})`);

  const filename = buildTestFilename();
  const content = `nova-storage-e2e ${filename} ${new Date().toISOString()}\n`;
  const contentBuf = Buffer.from(content, 'utf8');
  const expectedSha = sha256Hex(contentBuf);
  console.log(`Test object filename: ${filename}`);

  // Any upload attempt (including ambiguous client failures after server write) triggers cleanup.
  let uploadAttempted = false;
  let primaryError = null;

  try {
    console.log('Step: upload (user A)');
    uploadAttempted = true;
    await uploadFile(base, userA.token, accountIdA, filename, contentBuf);
    console.log('Upload OK');

    console.log('Step: download + SHA-256');
    const downloaded = await downloadFile(base, userA.token, accountIdA, filename);
    const actualSha = sha256Hex(downloaded);
    if (actualSha !== expectedSha) {
      throw new Error(`SHA-256 mismatch: expected ${expectedSha}, got ${actualSha}`);
    }
    if (downloaded.toString('utf8') !== content) {
      throw new Error('Downloaded bytes do not match uploaded content');
    }
    console.log('Download OK (SHA-256 + bytes match)');

    console.log('Step: IDOR — user A must not access account B');
    const idorList = await api(base, 'GET', `/api/portal/files/${accountIdB}`, {
      token: userA.token,
    });
    if (idorList.status === 200) {
      throw new Error(`IDOR list: user A got HTTP 200 for account B (${accountIdB})`);
    }
    if (![401, 403, 404].includes(idorList.status)) {
      throw new Error(`IDOR list: expected 401/403/404, got ${idorList.status}`);
    }
    const idorDl = await api(
      base,
      'GET',
      `/api/portal/files/${accountIdB}/download?path=${encodeURIComponent(filename)}`,
      { token: userA.token, raw: true },
    );
    if (idorDl.status === 200) {
      throw new Error('IDOR download: user A downloaded from account B');
    }
    if (![401, 403, 404].includes(idorDl.status)) {
      throw new Error(`IDOR download: expected 401/403/404, got ${idorDl.status}`);
    }
    console.log(`IDOR OK (list HTTP ${idorList.status}, download HTTP ${idorDl.status})`);

    if (runBackup) {
      console.log('Step: backup create only (restore disabled)');
      const backup = await api(base, 'POST', '/api/portal/backups', {
        token: userA.token,
        body: { accountId: accountIdA, backupType: 'website' },
      });
      if (backup.status < 200 || backup.status >= 300) {
        throw new Error(`Backup HTTP ${backup.status}: ${backup.json?.error || 'failed'}`);
      }
      console.log(`Backup create OK (HTTP ${backup.status})`);
    } else {
      console.log('Step: backup skipped; restore never runs');
    }
  } catch (err) {
    primaryError = err;
  } finally {
    if (uploadAttempted) {
      console.log('Step: cleanup delete + verify (always after upload attempt)');
      try {
        await cleanupTestObject(base, userA.token, accountIdA, filename);
        console.log(`Cleanup OK for ${filename}`);
      } catch (cleanupErr) {
        const msg = cleanupErr?.message || String(cleanupErr);
        console.error(`CLEANUP FAIL for test object: ${filename}`);
        console.error(`CLEANUP ERROR: ${msg}`);
        console.error('Manual check may be required on staging for that filename only.');
        // Cleanup failure always fails the job
        if (primaryError) {
          console.error(`PRIMARY ERROR: ${primaryError?.message || primaryError}`);
        }
        throw cleanupErr;
      }
    }
  }

  if (primaryError) {
    throw primaryError;
  }

  console.log('PASS: staging storage E2E completed');
}

const isMain = process.argv[1] && process.argv[1].endsWith('staging-storage-e2e.mjs');

if (isMain) {
  main().catch((err) => {
    console.error(`FAIL: ${err?.message || err}`);
    process.exit(1);
  });
}
