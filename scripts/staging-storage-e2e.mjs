#!/usr/bin/env node
/**
 * Staging-only storage E2E harness.
 * Requires env: STAGING_APP_URL, STAGING_E2E_USER_EMAIL, STAGING_E2E_USER_PASSWORD
 * Optional: STAGING_E2E_ACCOUNT_ID (numeric hosting account id owned by the test user)
 * Optional: STAGING_E2E_RUN_BACKUP=true (backup only; restore is never run)
 *
 * Never logs passwords or bearer tokens.
 */

import crypto from 'node:crypto';

const PRODUCTION_HOST_MARKERS = [
  'nova-hosting.somwang4874.workers.dev',
  // bare production worker name without -stg
];

const REQUIRED_HOST_MARKERS = ['nova-hosting-stg', 'workers.dev'];

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function assertStagingUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    fail('STAGING_APP_URL is not a valid URL');
  }
  if (url.protocol !== 'https:') {
    fail('STAGING_APP_URL must use https');
  }
  const host = url.hostname.toLowerCase();
  for (const marker of PRODUCTION_HOST_MARKERS) {
    if (host === marker) {
      fail(`Refusing production host: ${host}`);
    }
  }
  // Require explicit staging marker in hostname
  if (!host.includes('stg') && !host.includes('staging')) {
    fail(`STAGING_APP_URL host must include stg/staging (got ${host})`);
  }
  return url.origin.replace(/\/$/, '');
}

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) fail(`Missing required environment variable: ${name}`);
  return value;
}

async function api(base, method, path, { token, body } = {}) {
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'nova-staging-storage-e2e',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: payload });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, json, text };
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function main() {
  const base = assertStagingUrl(requiredEnv('STAGING_APP_URL'));
  const email = requiredEnv('STAGING_E2E_USER_EMAIL');
  const password = requiredEnv('STAGING_E2E_USER_PASSWORD');
  const accountIdEnv = process.env.STAGING_E2E_ACCOUNT_ID?.trim();
  const runBackup = process.env.STAGING_E2E_RUN_BACKUP === 'true';

  console.log(`Target: ${base}`);
  console.log('Step: login');

  const login = await api(base, 'POST', '/api/auth/login', {
    body: { email, password, rememberMe: false },
  });
  if (login.status !== 200 || !login.json?.token) {
    fail(`Login failed (HTTP ${login.status}): ${login.json?.error || 'no token'}`);
  }
  const token = String(login.json.token);
  const roles = login.json.user?.roles || [];
  if (roles.includes('super_admin')) {
    fail('Refusing to run storage E2E as super_admin; use a dedicated customer test user');
  }
  console.log(`Login OK (roles: ${(roles || []).join(',') || 'none'})`);

  let accountId = accountIdEnv ? Number(accountIdEnv) : NaN;
  if (!Number.isFinite(accountId)) {
    console.log('Step: resolve hosting account via /api/portal/overview');
    const overview = await api(base, 'GET', '/api/portal/overview', { token });
    if (overview.status !== 200) {
      fail(`overview HTTP ${overview.status}: ${overview.json?.error || 'failed'}`);
    }
    const accounts =
      overview.json?.accounts ||
      overview.json?.hostingAccounts ||
      overview.json?.hosting_accounts ||
      [];
    if (!Array.isArray(accounts) || accounts.length === 0) {
      fail(
        'No hosting account for test user. Create/provision a dedicated staging test account first, then set STAGING_E2E_ACCOUNT_ID. (Harness does not auto-provision.)',
      );
    }
    accountId = Number(accounts[0].id ?? accounts[0].accountId);
    if (!Number.isFinite(accountId)) {
      fail('Could not parse hosting account id from overview');
    }
  }
  console.log(`Using accountId=${accountId}`);

  const filename = 'nova-storage-e2e.txt';
  const content = `nova-storage-e2e ${new Date().toISOString()}\n`;
  const contentBuf = Buffer.from(content, 'utf8');
  const expectedSha = sha256Hex(contentBuf);
  const base64Content = contentBuf.toString('base64');

  console.log('Step: upload');
  const upload = await api(base, 'POST', `/api/portal/files/${accountId}/upload`, {
    token,
    body: { parentPath: '/', filename, base64Content },
  });
  if (upload.status < 200 || upload.status >= 300) {
    fail(`Upload HTTP ${upload.status}: ${upload.json?.error || upload.text.slice(0, 160)}`);
  }
  console.log(`Upload OK (HTTP ${upload.status})`);

  console.log('Step: download');
  const downloadPath = encodeURIComponent(filename);
  const download = await api(
    base,
    'GET',
    `/api/portal/files/${accountId}/download?path=${downloadPath}`,
    { token },
  );
  if (download.status !== 200) {
    fail(`Download HTTP ${download.status}: ${download.json?.error || download.text.slice(0, 160)}`);
  }
  const downloadedBuf = Buffer.from(download.text, 'utf8');
  // If server returned binary via raw body, text is fine for utf8 test file
  const actualSha = sha256Hex(downloadedBuf);
  if (actualSha !== expectedSha) {
    // Retry: some stacks return JSON error shapes only on failure; compare bytes if content-type was binary
    fail(`SHA-256 mismatch: expected ${expectedSha}, got ${actualSha}`);
  }
  console.log('Download OK (SHA-256 match)');

  console.log('Step: IDOR probe (other account id)');
  const idorId = accountId === 1 ? 999999 : 1;
  const idor = await api(base, 'GET', `/api/portal/files/${idorId}`, { token });
  if (idor.status === 200) {
    fail(`IDOR: unexpected HTTP 200 listing account ${idorId}`);
  }
  if (![401, 403, 404].includes(idor.status)) {
    fail(`IDOR: expected 401/403/404, got ${idor.status}`);
  }
  console.log(`IDOR OK (HTTP ${idor.status})`);

  console.log('Step: delete test object');
  const del = await api(base, 'DELETE', `/api/portal/files/${accountId}`, {
    token,
    body: { path: filename },
  });
  // Accept 200/204 or 404 if already gone; fail on 5xx
  if (del.status >= 500) {
    fail(`Delete HTTP ${del.status}: ${del.json?.error || del.text.slice(0, 160)}`);
  }
  if (![200, 204, 404].includes(del.status) && del.status >= 400) {
    // Some handlers may use different body field names; report but try path variants not implemented
    console.warn(`WARN: Delete returned HTTP ${del.status}: ${del.json?.error || 'see API'}`);
  } else {
    console.log(`Delete OK (HTTP ${del.status})`);
  }

  if (runBackup) {
    console.log('Step: backup (create only; restore disabled)');
    const backup = await api(base, 'POST', '/api/portal/backups', {
      token,
      body: { accountId, backupType: 'website' },
    });
    if (backup.status < 200 || backup.status >= 300) {
      fail(`Backup HTTP ${backup.status}: ${backup.json?.error || backup.text.slice(0, 160)}`);
    }
    console.log(`Backup create OK (HTTP ${backup.status})`);
  } else {
    console.log('Step: backup skipped (STAGING_E2E_RUN_BACKUP!=true); restore never runs');
  }

  console.log('PASS: staging storage E2E completed');
}

main().catch((err) => {
  fail(err?.message || String(err));
});
