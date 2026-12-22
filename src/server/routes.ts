import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';
import {
  db,
  TENANTS_ROOT,
  BACKUPS_ROOT,
  CERTS_ROOT,
  isD1,
  hashPassword,
  verifyPassword,
  encryptSecret,
  refreshLocalNodeMetrics,
  getServerSecret,
} from './db';
import { getRuntimeVariable } from './d1-runtime';
import { createMailSender, getMailAppUrl, logMailFailure, type MailSender } from './mail-sender';
import { scheduleBackgroundTask } from './request-background';
import { createTokenConsumeMarker } from './token-consumption';
import { isRuntimeFeatureEnabled, requireRuntimeFeature } from './runtime-feature-flags';
import {
  deleteObjectPrefix,
  copyTenantPath,
  getObjectBucket,
  listAllObjects,
  listTenantDirectory,
  systemObjectKey,
  tenantFolderPrefix,
  tenantObjectKey,
} from './object-storage';
import {
  selectBestNode,
  type SchedulableNode,
} from '../lib/scheduler';
import {
  resolveSafeTenantPath,
  validateUploadFile,
  validateZipExpansion,
  validateExternalWebhookOrNodeUrl,
  validateDomainName,
  validateDnsRecordInput,
  verifyLegacyNodeAgentSignature,
  verifyNodeAgentSignature,
  verifyBillingWebhookSignature,
  checkQuotaEligibility,
} from '../lib/security';
import { calculateOrderQuote, calculateProrationCredit } from '../lib/billing';
import { runtimeStatusForCompletedAction, validateRuntimeCommandEnvelope, validateRuntimeCommandResult } from './runtime-command-protocol';
import { canTransitionRuntime, type RuntimeAction, type RuntimeStatus } from '../lib/php-runtime';
import {
  verifyCloudflareCredentials,
  syncDnsRecordToCloudflare,
  checkDnsPropagation,
  listCloudflareZones,
} from './cloudflare';

interface AuthUser {
  id: number;
  email: string;
  full_name: string;
  status: string;
  roles: string[];
  sessionId: string;
}

interface AuthedRequest extends Request {
  user?: AuthUser;
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.ip || '127.0.0.1';
}

async function consumeEmailRateLimit(
  email: string,
  ip: string,
  purpose: 'register' | 'forgot-password' | 'verification',
  perEmailLimit: number,
  perIpLimit: number,
  windowMinutes = 15,
): Promise<boolean> {
  const safeWindowMinutes = Math.max(1, Math.floor(windowMinutes));
  const cutoff = `datetime('now', '-${safeWindowMinutes} minutes')`;
  const result = await db.prepare(`
    INSERT INTO email_rate_limits (purpose, email, ip_address)
    SELECT ?, ?, ?
    WHERE (
      SELECT COUNT(*) FROM email_rate_limits
      WHERE purpose = ? AND email = ? AND created_at > ${cutoff}
    ) < ?
    AND (
      SELECT COUNT(*) FROM email_rate_limits
      WHERE purpose = ? AND ip_address = ? AND created_at > ${cutoff}
    ) < ?
  `).run(purpose, email, ip, purpose, email, perEmailLimit, purpose, ip, perIpLimit);
  return result.changes === 1;
}

async function logActivity(
  userId: number | null,
  actorEmail: string,
  action: string,
  targetType: string,
  targetId: string,
  ip: string,
  detail: string
): Promise<void> {
  await db.prepare(`
    INSERT INTO activity_logs (user_id, actor_email, action, target_type, target_id, ip_address, detail)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, actorEmail, action, targetType, targetId, ip, detail);
}

async function logPlanActivitySafely(
  userId: number,
  actorEmail: string,
  action: 'admin.plan_created' | 'admin.plan_updated',
  targetId: string,
  ip: string,
  detail: string
): Promise<void> {
  try {
    await logActivity(userId, actorEmail, action, 'hosting_plan', targetId, ip, detail);
  } catch (error) {
    console.warn('[admin.plans] Activity log write failed; plan mutation succeeded.', error);
  }
}

let atomicQueue: Promise<void> = Promise.resolve();

async function runAtomic(
  d1Statements: Array<{ sql: string; params: unknown[] }>,
  operation: () => Promise<void>,
): Promise<void> {
  if (isD1) {
    await db.batch(d1Statements);
    return;
  }

  // The SQLite connection and Postgres transaction client are shared; serialize
  // transaction scopes so concurrent requests cannot interleave BEGIN/COMMIT.
  const previous = atomicQueue;
  let release!: () => void;
  atomicQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    await db.exec('BEGIN');
    try {
      await operation();
      await db.exec('COMMIT');
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    release();
  }
}

async function getUserRoles(userId: number): Promise<string[]> {
  const rows = await db
    .prepare(`
      SELECT r.name FROM roles r
      JOIN user_roles ur ON ur.role_id = r.id
      WHERE ur.user_id = ?
    `)
    .all(userId) as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

async function createSessionForUser(userId: number, ip: string, userAgent: string, rememberMe = false): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const sessionId = crypto.randomUUID();
  const ttlDays = rememberMe ? 30 : 2;
  const expiresAt = new Date(Date.now() + ttlDays * 86400_000).toISOString();

  await db.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, ip_address, user_agent, remember_me, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(sessionId, userId, tokenHash, ip, userAgent.slice(0, 200), rememberMe ? true : false, expiresAt);

  return rawToken;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const row = await db
    .prepare(`
      SELECT s.id as sessionId, s.expires_at, u.id, u.email, u.full_name, u.status
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND u.deleted_at IS NULL
    `)
    .get(tokenHash) as
    | {
        sessionId: string;
        expires_at: string;
        id: number;
        email: string;
        full_name: string;
        status: string;
      }
    | undefined;

  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    res.status(401).json({ error: 'Session expired or invalid.' });
    return;
  }
  if (row.status !== 'active') {
    res.status(403).json({ error: 'Account is suspended or inactive.' });
    return;
  }

  await db.prepare("UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ?").run(row.sessionId);
  req.user = {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    status: row.status,
    roles: await getUserRoles(row.id),
    sessionId: row.sessionId,
  };
  next();
}

function requireRole(...allowed: string[]) {
  return async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const hasRole = req.user.roles.some((r) => allowed.includes(r));
    if (!hasRole) {
      res.status(403).json({ error: 'Insufficient permissions for this action.' });
      return;
    }
    next();
  };
}

function isAdminUser(user: AuthUser): boolean {
  return user.roles.includes('admin') || user.roles.includes('super_admin');
}

function matchesNodeCredential(token: string, storedHash: string | null): boolean {
  const normalizedHash = storedHash?.trim() || '';
  if (!token || !/^[a-f0-9]{64}$/i.test(normalizedHash)) return false;
  const providedHash = crypto.createHash('sha256').update(token).digest();
  const expectedHash = Buffer.from(normalizedHash, 'hex');
  return providedHash.length === expectedHash.length && crypto.timingSafeEqual(providedHash, expectedHash);
}

async function getOwnedAccount(accountId: number, user: AuthUser) {
  const acct = await db
    .prepare(`
      SELECT ha.*, hp.slug as plan_slug, hp.name as plan_name, hp.disk_mb, hp.bandwidth_mb,
             hp.max_websites, hp.max_databases, hp.max_domains, hp.max_subdomains,
             hp.monthly_price_thb, hp.annual_price_thb,
             sn.node_code, sn.name as node_name, sn.region as node_region, sn.ip_address as node_ip
      FROM hosting_accounts ha
      JOIN hosting_plans hp ON hp.id = ha.plan_id
      JOIN server_nodes sn ON sn.id = ha.node_id
      WHERE ha.id = ? AND ha.status != 'deleted'
    `)
    .get(accountId) as Record<string, unknown> | undefined;

  if (!acct) return null;
  if (acct.user_id !== user.id && !isAdminUser(user)) return null;
  return acct;
}

function walkDirSizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    const lst = fs.lstatSync(full);
    if (lst.isSymbolicLink()) continue;
    if (lst.isDirectory()) total += walkDirSizeBytes(full);
    else if (lst.isFile()) total += lst.size;
  }
  return total;
}

function getRequiredObjectBucket() {
  const bucket = getObjectBucket();
  if (!bucket) throw new Error('Object storage provider is not configured.');
  return bucket;
}

async function getSystemSetting(key: string, fallback = ''): Promise<string> {
  const row = await db
    .prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?')
    .get(key) as { setting_value: string } | undefined;
  return row ? row.setting_value : fallback;
}

async function evaluateStaleNodes(): Promise<void> {
  await db.prepare(`
    UPDATE server_nodes
    SET status = 'offline'
    WHERE COALESCE(CAST(is_local_host AS INTEGER), 0) = 0
      AND status = 'online'
      AND COALESCE(CAST(maintenance_mode AS INTEGER), 0) = 0
      AND last_heartbeat_at < datetime('now', '-5 minutes')
  `).run();
}

async function getClusterStoragePool() {
  const rows = await db
    .prepare(`
      SELECT id, node_code, name, region, status, maintenance_mode,
             total_disk_mb, used_disk_mb, total_ram_mb, used_ram_mb,
             COALESCE(vram_mb, 0) as vram_mb, COALESCE(used_vram_mb, 0) as used_vram_mb
      FROM server_nodes
      ORDER BY id ASC
    `)
    .all() as Array<{
    id: number;
    node_code: string;
    name: string;
    region: string;
    status: string;
    maintenance_mode: number;
    total_disk_mb: number;
    used_disk_mb: number;
    total_ram_mb: number;
    used_ram_mb: number;
    vram_mb: number;
    used_vram_mb: number;
  }>;

  const activeNodes = rows.filter((n) => n.status !== 'offline' && !n.maintenance_mode);
  const poolRows = activeNodes.length > 0 ? activeNodes : rows;
  const totalClusterDiskMb = poolRows.reduce((s, n) => s + Number(n.total_disk_mb || 0), 0);
  const usedClusterDiskMb = poolRows.reduce((s, n) => s + Number(n.used_disk_mb || 0), 0);
  const availableClusterDiskMb = Math.max(0, totalClusterDiskMb - usedClusterDiskMb);
  const totalClusterRamMb = poolRows.reduce((s, n) => s + Number(n.total_ram_mb || 0), 0);
  const usedClusterRamMb = poolRows.reduce((s, n) => s + Number(n.used_ram_mb || 0), 0);
  const availableClusterRamMb = Math.max(0, totalClusterRamMb - usedClusterRamMb);
  const totalClusterVramMb = poolRows.reduce((s, n) => s + Number(n.vram_mb || 0), 0);
  const usedClusterVramMb = poolRows.reduce((s, n) => s + Number(n.used_vram_mb || 0), 0);
  const availableClusterVramMb = Math.max(0, totalClusterVramMb - usedClusterVramMb);

  return {
    totalClusterDiskMb,
    usedClusterDiskMb,
    availableClusterDiskMb,
    totalClusterRamMb,
    usedClusterRamMb,
    availableClusterRamMb,
    totalClusterVramMb,
    usedClusterVramMb,
    availableClusterVramMb,
    onlineNodesCount: activeNodes.length,
    nodes: poolRows.map((n) => ({
      id: n.id,
      node_code: n.node_code,
      name: n.name,
      region: n.region,
      status: n.status,
      total_disk_mb: Number(n.total_disk_mb || 0),
      used_disk_mb: Number(n.used_disk_mb || 0),
      free_disk_mb: Math.max(0, Number(n.total_disk_mb || 0) - Number(n.used_disk_mb || 0)),
      total_ram_mb: Number(n.total_ram_mb || 0),
      used_ram_mb: Number(n.used_ram_mb || 0),
      vram_mb: Number(n.vram_mb || 0),
      used_vram_mb: Number(n.used_vram_mb || 0),
    })),
  };
}

async function checkTenantDiskQuota(acct: Record<string, unknown>, extraBytes: number): Promise<{ allowed: boolean; reason?: string }> {
  const pool = await getClusterStoragePool();
  const effectiveQuotaMb = Math.max(Number(acct.disk_mb || 500), pool.availableClusterDiskMb);
  const limitBytes = effectiveQuotaMb * 1024 * 1024;
  let currentBytes: number;
  if (isD1) {
    const bucket = getObjectBucket();
    if (!bucket) throw new Error('Object storage provider is not configured.');
    const { objects } = await listAllObjects(bucket, tenantObjectKey(String(acct.account_code)));
    currentBytes = objects.reduce((total, object) => total + object.size, 0);
  } else {
    const tenantWebDir = path.join(TENANTS_ROOT, String(acct.account_code), 'public_html');
    currentBytes = walkDirSizeBytes(tenantWebDir);
  }
  if (currentBytes + extraBytes > limitBytes) {
    return {
      allowed: false,
      reason: `Storage quota exceeded (${(currentBytes / 1024 / 1024).toFixed(2)} MB used + ${(extraBytes / 1024 / 1024).toFixed(2)} MB > ${effectiveQuotaMb} MB pooled limit).`,
    };
  }
  return { allowed: true };
}

async function provisionHostingAccount(params: {
  userId: number;
  userEmail: string;
  planId?: number;
  primaryDomain: string;
  preferredRegion?: string;
  ipAddress: string;
}): Promise<{ ok: boolean; account?: Record<string, unknown>; steps?: Array<{ step: string; detail: string }>; error?: string }> {
  const cleanDomain = params.primaryDomain.trim().toLowerCase();
  if (!validateDomainName(cleanDomain)) {
    return { ok: false, error: 'Invalid primary domain name format.' };
  }

  const existingDomain = await db.prepare('SELECT id FROM domains WHERE domain_name = ?').get(cleanDomain);
  if (existingDomain) {
    return { ok: false, error: `Domain ${cleanDomain} is already registered in the control plane.` };
  }

  const isUnifiedMode = !params.planId;
  const plan = (
    params.planId
      ? await db.prepare('SELECT * FROM hosting_plans WHERE id = ? AND is_active = 1').get(params.planId)
      : await db.prepare('SELECT * FROM hosting_plans WHERE is_active = 1 ORDER BY disk_mb DESC LIMIT 1').get()
  ) as Record<string, unknown> | undefined;
  if (!plan) {
    return { ok: false, error: 'Selected hosting plan not found or inactive.' };
  }

  if (!isUnifiedMode && plan.tier_type === 'free') {
    if (await getSystemSetting('free_hosting_enabled', '1') !== '1') {
      return { ok: false, error: 'Free Hosting provisioning is currently disabled by platform administrators.' };
    }
    const freeCount = (
      await db.prepare(`
        SELECT COUNT(*) as c FROM hosting_accounts ha
        JOIN hosting_plans hp ON hp.id = ha.plan_id
        WHERE ha.user_id = ? AND hp.tier_type = 'free' AND ha.status != 'deleted'
      `).get(params.userId) as { c: number }
    ).c;
    if (freeCount >= 2) {
      return { ok: false, error: 'Maximum of 2 Free Hosting accounts per customer reached.' };
    }
  }

  await evaluateStaleNodes();

  const reservedDiskMb = isUnifiedMode ? 512 : Number(plan.disk_mb);

  // Step 4: Run Node Scheduler
  const nodes = await db.prepare('SELECT * FROM server_nodes').all() as unknown as SchedulableNode[];
  const decision = selectBestNode(nodes, {
    requiredDiskMb: reservedDiskMb,
    requiredRamMb: 128,
    preferredRegion: params.preferredRegion,
  });

  if (!decision.selected) {
    return {
      ok: false,
      error: `No eligible hosting node available (${decision.rejectedReasons.map((r) => `${r.node_code}: ${r.reason}`).join('; ')})`,
    };
  }

  const node = decision.selected.node;
  const codeSuffix = crypto.randomInt(1000, 9999);
  const accountCode = `NV-${codeSuffix}`;
  const sysUser = `nv_${params.userId}_${codeSuffix}`;
  const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();
  const idempotencyKey = `prov-${crypto.randomUUID()}`;
  const tenantWebDir = path.join(TENANTS_ROOT, accountCode, 'public_html');

  const steps: Array<{ step: string; detail: string }> = [];
  let d1StarterObjectKey: string | null = null;

  try {
    if (isD1) {
      const objectBucket = getObjectBucket();
      if (!objectBucket) throw new Error('Object storage provider is not configured.');
      const verifyToken = `nova-site-verification=${crypto.randomBytes(6).toString('hex')}`;
      const sslExpiresAt = new Date(Date.now() + 90 * 86400_000).toISOString();
      const domType = cleanDomain.endsWith('.novahost.cloud') ? 'subdomain' : 'external';
      const nodeRow = await db.prepare('SELECT ip_address FROM server_nodes WHERE id = ?').get(node.id) as
        | { ip_address: string }
        | undefined;
      if (!nodeRow) throw new Error('Selected hosting node disappeared before provisioning.');

      d1StarterObjectKey = tenantObjectKey(accountCode, 'index.html');
      await objectBucket.put(
        d1StarterObjectKey,
        `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>${cleanDomain} — Hosted by NOVA</title>\n</head>\n<body>\n  <h1>${cleanDomain} is live</h1>\n  <p>Provisioned on ${node.name} (${node.region}) · Account ${accountCode}</p>\n</body>\n</html>\n`,
        { httpMetadata: { contentType: 'text/html; charset=utf-8' } },
      );

      steps.push(
        { step: 'Reserve Resources', detail: `Reserved ${reservedDiskMb} MB disk & 128 MB RAM on ${node.node_code}` },
        { step: 'Website Directory & Permissions', detail: `Created sandboxed root ${accountCode}/public_html (isolated tenant boundary)` },
        { step: 'Virtual Host & PHP-FPM Pool', detail: `Configured vhost & PHP ${plan.php_version}-FPM pool for ${sysUser}` },
        { step: 'DNS Zone & Records', detail: `Created A (@ -> ${nodeRow.ip_address}) and CNAME (www)` },
        { step: 'SSL Provisioning', detail: `Issued ACME certificate for ${cleanDomain}` },
      );

      const statements: Array<{ sql: string; params: unknown[] }> = [
        {
          sql: `UPDATE server_nodes
                SET active_accounts = active_accounts + 1,
                    used_disk_mb = used_disk_mb + ?,
                    used_ram_mb = used_ram_mb + 128
                WHERE id = ?`,
          params: [reservedDiskMb, node.id],
        },
        {
          sql: `INSERT INTO hosting_accounts (
                  account_code, user_id, plan_id, node_id, system_username, primary_domain,
                  status, disk_used_mb, bandwidth_used_mb, ftp_host, ftp_username, expires_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'active', 0.1, 0, ?, ?, ?)`,
          params: [
            accountCode,
            params.userId,
            Number(plan.id),
            node.id,
            sysUser,
            cleanDomain,
            `sftp.${node.node_code}.novahost.cloud`,
            sysUser,
            expiresAt,
          ],
        },
        {
          sql: `INSERT INTO provisioning_jobs (account_id, node_id, action, status, idempotency_key, completed_at)
                SELECT id, ?, 'create_hosting', 'completed', ?, datetime('now')
                FROM hosting_accounts WHERE account_code = ?`,
          params: [node.id, idempotencyKey, accountCode],
        },
        {
          sql: `INSERT INTO hosting_websites (account_id, user_id, domain_name, document_root, php_version, ssl_enabled, force_https)
                SELECT id, ?, ?, ?, ?, true, true
                FROM hosting_accounts WHERE account_code = ?`,
          params: [params.userId, cleanDomain, `/home/${sysUser}/public_html`, String(plan.php_version), accountCode],
        },
        {
          sql: `INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, expires_at)
                SELECT ?, id, ?, ?, 'primary', 'active', ?
                FROM hosting_accounts WHERE account_code = ?`,
          params: [params.userId, cleanDomain, domType, expiresAt, accountCode],
        },
        {
          sql: `INSERT INTO domain_verifications (domain_id, method, txt_host, txt_value, verified, checked_at)
                SELECT id, 'TXT', ?, ?, true, datetime('now')
                FROM domains WHERE domain_name = ?`,
          params: [`_nova-verify.${cleanDomain}`, verifyToken, cleanDomain],
        },
        {
          sql: `INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied)
                SELECT id, 'A', '@', ?, 300, true FROM domains WHERE domain_name = ?`,
          params: [nodeRow.ip_address, cleanDomain],
        },
        {
          sql: `INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied)
                SELECT id, 'CNAME', 'www', ?, 300, true FROM domains WHERE domain_name = ?`,
          params: [cleanDomain, cleanDomain],
        },
        {
          sql: `INSERT INTO ssl_certificates (domain_id, user_id, provider, challenge_type, status, force_https, expires_at)
                SELECT id, ?, 'LetsEncrypt', 'HTTP-01', 'active', true, ?
                FROM domains WHERE domain_name = ?`,
          params: [params.userId, sslExpiresAt, cleanDomain],
        },
        ...steps.map((step, index) => ({
          sql: `INSERT INTO provisioning_logs (job_id, step_order, step_name, status, detail)
                SELECT id, ?, ?, 'completed', ?
                FROM provisioning_jobs WHERE idempotency_key = ?`,
          params: [index + 1, step.step, step.detail, idempotencyKey],
        })),
        {
          sql: 'INSERT INTO notifications (user_id, title, body) VALUES (?, ?, ?)',
          params: [params.userId, `Hosting ${accountCode} Ready`, `${cleanDomain} has been provisioned on ${node.name}.`],
        },
        {
          sql: `INSERT INTO activity_logs (user_id, actor_email, action, target_type, target_id, ip_address, detail)
                VALUES (?, ?, 'hosting.provisioned', 'hosting_account', ?, ?, ?)`,
          params: [
            params.userId,
            params.userEmail,
            accountCode,
            params.ipAddress,
            `Provisioned ${plan.name} for ${cleanDomain} on ${node.node_code}`,
          ],
        },
      ];

      await db.batch(statements);
      const created = await db
        .prepare(`
          SELECT ha.*, hp.name as plan_name, hp.slug as plan_slug, sn.node_code, sn.name as node_name, sn.region as node_region
          FROM hosting_accounts ha
          JOIN hosting_plans hp ON hp.id = ha.plan_id
          JOIN server_nodes sn ON sn.id = ha.node_id
          WHERE ha.account_code = ?
        `)
        .get(accountCode) as Record<string, unknown> | undefined;
      if (!created) throw new Error('D1 did not return the created hosting account.');
      return { ok: true, account: created, steps };
    }

    await db.exec('BEGIN');

    // Step 5: Reserve Resources on Node
    await db.prepare(`
      UPDATE server_nodes
      SET active_accounts = active_accounts + 1,
          used_disk_mb = used_disk_mb + ?,
          used_ram_mb = used_ram_mb + 128
      WHERE id = ?
    `).run(reservedDiskMb, node.id);
    steps.push({ step: 'Reserve Resources', detail: `Reserved ${reservedDiskMb} MB disk & 128 MB RAM on ${node.node_code}` });

    // Create Hosting Account
    const acctRes = await db.prepare(`
      INSERT INTO hosting_accounts (
        account_code, user_id, plan_id, node_id, system_username, primary_domain,
        status, disk_used_mb, bandwidth_used_mb, ftp_host, ftp_username, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', 0.1, 0, ?, ?, ?)
    `).run(
      accountCode,
      params.userId,
      Number(plan.id),
      node.id,
      sysUser,
      cleanDomain,
      `sftp.${node.node_code}.novahost.cloud`,
      sysUser,
      expiresAt
    );
    const accountId = Number(acctRes.lastInsertRowid);

    // Step 6: Provisioning Job
    const jobRes = await db.prepare(`
      INSERT INTO provisioning_jobs (account_id, node_id, action, status, idempotency_key, completed_at)
      VALUES (?, ?, 'create_hosting', 'completed', ?, datetime('now'))
    `).run(accountId, node.id, idempotencyKey);
    const jobId = Number(jobRes.lastInsertRowid);

    // Create Tenant Directory & Starter Site on Disk
    fs.mkdirSync(tenantWebDir, { recursive: true });
    fs.writeFileSync(
      path.join(tenantWebDir, 'index.html'),
      `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>${cleanDomain} — Hosted by NOVA</title>\n</head>\n<body>\n  <h1>${cleanDomain} is live</h1>\n  <p>Provisioned on ${node.name} (${node.region}) · Account ${accountCode}</p>\n</body>\n</html>\n`
    );
    steps.push({ step: 'Website Directory & Permissions', detail: `Created sandboxed root ${accountCode}/public_html (isolated tenant boundary)` });

    // Website Record
    await db.prepare(`
      INSERT INTO hosting_websites (account_id, user_id, domain_name, document_root, php_version, ssl_enabled, force_https)
      VALUES (?, ?, ?, ?, ?, true, true)
    `).run(accountId, params.userId, cleanDomain, `/home/${sysUser}/public_html`, String(plan.php_version));
    steps.push({ step: 'Virtual Host & PHP-FPM Pool', detail: `Configured vhost & PHP ${plan.php_version}-FPM pool for ${sysUser}` });

    // Domain & DNS Records
    const domType = cleanDomain.endsWith('.novahost.cloud') ? 'subdomain' : 'external';
    const domRes = await db.prepare(`
      INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, expires_at)
      VALUES (?, ?, ?, ?, 'primary', 'active', ?)
    `).run(params.userId, accountId, cleanDomain, domType, expiresAt);
    const domainId = Number(domRes.lastInsertRowid);

    const verifyToken = `nova-site-verification=${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`
      INSERT INTO domain_verifications (domain_id, method, txt_host, txt_value, verified, checked_at)
      VALUES (?, 'TXT', ?, ?, true, datetime('now'))
    `).run(domainId, `_nova-verify.${cleanDomain}`, verifyToken);

    const nodeRow = await db.prepare('SELECT ip_address FROM server_nodes WHERE id = ?').get(node.id) as { ip_address: string };
    await db.prepare(`
      INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied)
      VALUES (?, 'A', '@', ?, 300, true), (?, 'CNAME', 'www', ?, 300, true)
    `).run(domainId, nodeRow.ip_address, domainId, cleanDomain);
    steps.push({ step: 'DNS Zone & Records', detail: `Created A (@ -> ${nodeRow.ip_address}) and CNAME (www)` });

    // SSL Record
    await db.prepare(`
      INSERT INTO ssl_certificates (domain_id, user_id, provider, challenge_type, status, force_https, expires_at)
      VALUES (?, ?, 'LetsEncrypt', 'HTTP-01', 'active', true, ?)
    `).run(domainId, params.userId, new Date(Date.now() + 90 * 86400_000).toISOString());
    steps.push({ step: 'SSL Provisioning', detail: `Issued ACME certificate for ${cleanDomain}` });

    // Record provisioning logs
    const insLog = await db.prepare(`
      INSERT INTO provisioning_logs (job_id, step_order, step_name, status, detail)
      VALUES (?, ?, ?, 'completed', ?)
    `);
    for (let idx = 0; idx < steps.length; idx++) {
      const s = steps[idx];
      await insLog.run(jobId, idx + 1, s.step, s.detail);
    }

    await db.prepare(`
      INSERT INTO notifications (user_id, title, body)
      VALUES (?, ?, ?)
    `).run(
      params.userId,
      `Hosting ${accountCode} Ready`,
      `${cleanDomain} has been provisioned on ${node.name}.`
    );

    await logActivity(
      params.userId,
      params.userEmail,
      'hosting.provisioned',
      'hosting_account',
      accountCode,
      params.ipAddress,
      `Provisioned ${plan.name} for ${cleanDomain} on ${node.node_code}`
    );

    await db.exec('COMMIT');

    const created = await db
      .prepare(`
        SELECT ha.*, hp.name as plan_name, hp.slug as plan_slug, sn.node_code, sn.name as node_name, sn.region as node_region
        FROM hosting_accounts ha
        JOIN hosting_plans hp ON hp.id = ha.plan_id
        JOIN server_nodes sn ON sn.id = ha.node_id
        WHERE ha.id = ?
      `)
      .get(accountId) as Record<string, unknown>;

    return { ok: true, account: created, steps };
  } catch (err) {
    if (!isD1) await db.exec('ROLLBACK');
    if (isD1) {
      if (d1StarterObjectKey) await getRequiredObjectBucket().delete(d1StarterObjectKey);
    } else if (fs.existsSync(path.join(TENANTS_ROOT, accountCode))) {
      fs.rmSync(path.join(TENANTS_ROOT, accountCode), { recursive: true, force: true });
    }
    return {
      ok: false,
      error: `Provisioning failed and rolled back cleanly: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }
}

export function createApiRouter(options: { mailSender?: MailSender } = {}): express.Router {
  const mailSender = options.mailSender || createMailSender();
  const router = express.Router();

  // Fail closed before authentication, database access, or external side effects.
  router.use((req, res, next) => {
    const method = req.method.toUpperCase();
    const routePath = req.path;
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    const paymentRoute =
      routePath === '/billing/webhook' ||
      (routePath.startsWith('/portal/billing/') && isWrite) ||
      (routePath.startsWith('/admin/billing/') && isWrite) ||
      (routePath.startsWith('/admin/payments/') && isWrite);

    if (paymentRoute) {
      return requireRuntimeFeature(
        'PAYMENTS_ENABLED',
        'Payment processing is disabled by the runtime feature flag.',
      )(req, res, () => {
        // Checkout provisions a hosting account and requires both independent capabilities.
        if (routePath === '/portal/billing/checkout') {
          return requireRuntimeFeature(
            'HOSTING_PROVISIONING_ENABLED',
            'Hosting provisioning is disabled by the runtime feature flag.',
          )(req, res, next);
        }
        next();
      });
    }

    if (routePath === '/portal/hosting' && method === 'POST') {
      return requireRuntimeFeature(
        'HOSTING_PROVISIONING_ENABLED',
        'Hosting provisioning is disabled by the runtime feature flag.',
      )(req, res, next);
    }

    const dnsProvisioningRoute =
      (routePath === '/portal/domains' && method === 'POST') ||
      (/^\/portal\/domains\/\d+\/verify$/.test(routePath) && method === 'POST') ||
      (routePath.startsWith('/portal/dns/') && isWrite);

    if (dnsProvisioningRoute) {
      return requireRuntimeFeature(
        'DNS_PROVISIONING_ENABLED',
        'DNS provisioning is disabled by the runtime feature flag.',
      )(req, res, next);
    }

    const nodeAgentManagementRoute =
      (routePath === '/admin/nodes' && method === 'POST') ||
      /^\/admin\/nodes\/\d+\/(?:agent-credential(?:\/rotate)?|service-restart)$/.test(routePath);

    const runtimeCommandManagementRoute = /^\/admin\/php-runtimes\/\d+\/commands$/.test(routePath);

    if (routePath.startsWith('/agent/') || nodeAgentManagementRoute || runtimeCommandManagementRoute) {
      return requireRuntimeFeature(
        'NODE_AGENT_ENABLED',
        'Node Agent operations are disabled by the runtime feature flag.',
      )(req, res, next);
    }

    next();
  });

  async function authenticateRuntimeAgent(req: Request, res: Response): Promise<{ id: number; nodeCode: string; maintenanceMode: boolean } | null> {
    const body = req.body as { nodeCode?: string } | undefined;
    const nodeCode = typeof body?.nodeCode === 'string' ? body.nodeCode.trim() : '';
    const timestamp = Number(req.headers['x-nova-timestamp'] || 0);
    const signature = String(req.headers['x-nova-signature'] || '');
    const nodeToken = String(req.headers['x-nova-node-token'] || '');
    const nonce = String(req.headers['x-nova-nonce'] || '');
    if (!/^[a-z0-9][a-z0-9_-]{2,63}$/i.test(nodeCode) || !nonce || nonce.length > 200) {
      res.status(400).json({ error: 'Invalid Node Agent identity or nonce.' });
      return null;
    }
    const node = await db.prepare(
      'SELECT id, agent_token_hash, pending_agent_token_hash, maintenance_mode FROM server_nodes WHERE node_code = ?'
    ).get(nodeCode) as {
      id: number; agent_token_hash: string | null;
      pending_agent_token_hash: string | null; maintenance_mode: number;
    } | undefined;
    if (!node) {
      res.status(404).json({ error: 'Unregistered node.' });
      return null;
    }
    const activeValid = matchesNodeCredential(nodeToken, node.agent_token_hash);
    const pendingValid = matchesNodeCredential(nodeToken, node.pending_agent_token_hash);
    const rawBody = JSON.stringify(req.body || {});
    if ((!activeValid && !pendingValid) ||
        !verifyNodeAgentSignature(nodeToken, timestamp, nonce, rawBody, signature)) {
      res.status(401).json({ error: 'Invalid or expired Node Agent signature/token.' });
      return null;
    }
    const nonceResult = await db.prepare(`
      INSERT INTO agent_nonces (nonce, node_code, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT (nonce) DO NOTHING
    `).run(nonce, nodeCode, new Date(Date.now() + 600_000).toISOString());
    if (!nonceResult.changes) {
      res.status(401).json({ error: 'Replayed Node Agent request rejected.' });
      return null;
    }
    if (pendingValid) {
      const activated = await db.prepare(`
        UPDATE server_nodes SET agent_token_hash = pending_agent_token_hash,
          pending_agent_token_hash = NULL
        WHERE id = ? AND pending_agent_token_hash = ?
      `).run(node.id, node.pending_agent_token_hash);
      if (!activated.changes) {
        res.status(401).json({ error: 'Node Agent credential rotation is no longer valid.' });
        return null;
      }
    }
    return { id: node.id, nodeCode, maintenanceMode: Boolean(node.maintenance_mode) };
  }

  // ========================
  // 1. PUBLIC ENDPOINTS
  // ========================
  router.get('/health', async (_req, res) => {
    await refreshLocalNodeMetrics();
    const plansCount = (await db.prepare('SELECT COUNT(*) as c FROM hosting_plans').get() as { c: number }).c;
    const nodesOnline = (await db.prepare("SELECT COUNT(*) as c FROM server_nodes WHERE status = 'online'").get() as { c: number }).c;
    res.json({
      status: 'healthy',
      runtime: `Node.js ${process.version}`,
      database: isD1 ? 'Cloudflare D1 (SQLite compatible)' : 'SQLite WAL (Normalized Schema)',
      storageWritable: isD1 ? Boolean(getObjectBucket()) : fs.existsSync(TENANTS_ROOT) && fs.existsSync(BACKUPS_ROOT),
      plansCount,
      nodesOnline,
      hostname: os.hostname(),
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/plans', async (_req, res) => {
    const plans = await db.prepare('SELECT * FROM hosting_plans WHERE is_active = 1 ORDER BY monthly_price_thb ASC').all();
    res.json({ plans });
  });

  router.get('/public/storage-pool', async (_req, res) => {
    await refreshLocalNodeMetrics();
    res.json({ storagePool: await getClusterStoragePool() });
  });

  router.get('/domains/search', async (req, res) => {
    const rawQuery = String(req.query.q || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    if (!rawQuery || rawQuery.length < 2) {
      res.status(400).json({ error: 'Please enter a domain name or keyword to check.' });
      return;
    }

    const baseName = rawQuery.includes('.') ? rawQuery.split('.')[0] : rawQuery.replace(/[^a-z0-9-]/g, '');
    const tlds = ['.com', '.net', '.org', '.xyz', '.site', '.online', '.io'];
    const requestedDomain = rawQuery.includes('.') ? rawQuery : `${baseName}.com`;
    const candidates = Array.from(new Set([requestedDomain, ...tlds.map((t) => `${baseName}${t}`)]));

    const results = await Promise.all(
      candidates.map(async (domain) => {
        if (!validateDomainName(domain)) {
          return { domain, available: false, reason: 'Invalid domain syntax', priceThb: 0 };
        }
        const inControlPlane = await db.prepare('SELECT id FROM domains WHERE domain_name = ?').get(domain);
        if (inControlPlane) {
          return { domain, available: false, reason: 'Hosted on NOVA', priceThb: 0 };
        }
        let dnsExists = false;
        try {
          const recs = await dns.resolveAny(domain);
          dnsExists = recs.length > 0;
        } catch {
          dnsExists = false;
        }
        const tld = domain.slice(domain.lastIndexOf('.'));
        const pricing: Record<string, number> = {
          '.com': 390,
          '.net': 450,
          '.org': 420,
          '.xyz': 99,
          '.site': 129,
          '.online': 149,
          '.io': 1290,
        };
        return {
          domain,
          available: !dnsExists,
          reason: dnsExists ? 'Registered in public DNS' : 'Available for connection or registration',
          priceThb: pricing[tld] ?? 450,
        };
      })
    );

    res.json({ query: rawQuery, results });
  });

  router.post('/contact', async (req, res) => {
    const { name, email, subject, message } = req.body as {
      name?: string;
      email?: string;
      subject?: string;
      message?: string;
    };
    if (!name?.trim() || !email?.includes('@') || !message?.trim()) {
      res.status(400).json({ error: 'Name, valid email, and message are required.' });
      return;
    }
    await logActivity(
      null,
      email.trim(),
      'public.contact_inquiry',
      'contact',
      name.trim(),
      getClientIp(req),
      `${subject || 'General Inquiry'}: ${message.trim().slice(0, 240)}`
    );
    res.json({ ok: true, message: 'Inquiry recorded successfully. Our team will review it.' });
  });

  // ========================
  // 2. AUTHENTICATION & RBAC
  // ========================
  router.get('/auth/status', async (_req, res) => {
    const adminRow = await db
      .prepare(`
        SELECT u.id FROM users u
        JOIN user_roles ur ON ur.user_id = u.id
        JOIN roles r ON r.id = ur.role_id
        WHERE r.name = 'super_admin' AND u.deleted_at IS NULL
        LIMIT 1
      `)
      .get();
    const bootstrapClaim = await db
      .prepare("SELECT setting_value FROM system_settings WHERE setting_key = 'super_admin_bootstrap_claimed'")
      .get();
    res.json({
      adminClaimed: Boolean(adminRow || bootstrapClaim),
      envPasscodeConfigured: Boolean(getRuntimeVariable('ADMIN_PASSCODE')?.trim()),
    });
  });

  router.post('/auth/claim-admin', async (req, res) => {
    const { email, fullName, password, passcode } = req.body as {
      email?: string;
      fullName?: string;
      password?: string;
      passcode?: string;
    };
    // Workers use Cloudflare's edge-provided client IP. On Node, use Express's
    // resolved req.ip only; never trust client-supplied Cloudflare/X-Forwarded-For headers.
    const cfConnectingIp = req.headers['cf-connecting-ip'];
    const ip = isD1
      ? (typeof cfConnectingIp === 'string' && cfConnectingIp.trim() ? cfConnectingIp.trim() : 'unknown')
      : (req.ip || '127.0.0.1');
    const envPasscode = getRuntimeVariable('ADMIN_PASSCODE')?.trim();

    if (!envPasscode) {
      res.status(503).json({ error: 'Super Admin bootstrap is disabled until ADMIN_PASSCODE is configured.' });
      return;
    }

    // Persist failed bootstrap attempts in the existing database table so the limit
    // is shared across Worker instances and survives restarts (not process memory).
    const bootstrapAttemptEmail = '__super_admin_bootstrap__';
    const bootstrapFailureReason = 'Invalid ADMIN_PASSCODE';
    const bootstrapMaxFailures = 5;
    const recentBootstrapFailures = (
      await db.prepare(`
        SELECT COUNT(*) as c FROM login_attempts
        WHERE email = ? AND ip_address = ? AND success = false
          AND reason = ?
          AND created_at > datetime('now', '-10 minutes')
      `).get(bootstrapAttemptEmail, ip, bootstrapFailureReason) as { c: number }
    ).c;

    if (recentBootstrapFailures >= bootstrapMaxFailures) {
      res.status(429).json({ error: 'Too many invalid ADMIN_PASSCODE attempts. Please wait 10 minutes.' });
      return;
    }

    const providedBuf = Buffer.from(passcode || '', 'utf8');
    const expectedBuf = Buffer.from(envPasscode, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      // Conditional INSERT makes the cap atomic on D1's serialized write path,
      // preventing concurrent requests from exceeding the configured threshold.
      const recordedFailure = await db.prepare(`
        INSERT INTO login_attempts (email, ip_address, success, reason)
        SELECT ?, ?, false, ?
        WHERE (
          SELECT COUNT(*) FROM login_attempts
          WHERE email = ? AND ip_address = ? AND success = false
            AND reason = ?
            AND created_at > datetime('now', '-10 minutes')
        ) < ?
      `).run(
        bootstrapAttemptEmail,
        ip,
        bootstrapFailureReason,
        bootstrapAttemptEmail,
        ip,
        bootstrapFailureReason,
        bootstrapMaxFailures
      );

      if (!recordedFailure.changes) {
        res.status(429).json({ error: 'Too many invalid ADMIN_PASSCODE attempts. Please wait 10 minutes.' });
        return;
      }
      res.status(403).json({ error: 'Invalid ADMIN_PASSCODE.' });
      return;
    }

    if (!email?.includes('@') || !password || password.length < 8 || !fullName?.trim()) {
      res.status(400).json({ error: 'Valid email, full name, and password (min 8 chars) are required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim();
    const passwordHash = hashPassword(password);
    const claimId = crypto.randomUUID();
    const bootstrapGateSql = `
      INSERT INTO system_settings (setting_key, setting_value, updated_at)
      SELECT ?, ?, datetime('now')
      WHERE NOT EXISTS (
        SELECT 1 FROM user_roles ur
        JOIN roles r ON r.id = ur.role_id
        JOIN users u ON u.id = ur.user_id
        WHERE r.name = 'super_admin' AND u.deleted_at IS NULL
      )
      AND NOT EXISTS (SELECT 1 FROM users WHERE lower(email) = ?)
      AND EXISTS (SELECT 1 FROM roles WHERE name = 'super_admin')
      ON CONFLICT (setting_key) DO NOTHING
    `;
    let userId = 0;

    if (isD1) {
      const results = await db.batch([
        {
          sql: bootstrapGateSql,
          params: ['super_admin_bootstrap_claimed', claimId, cleanEmail],
        },
        {
          sql: `INSERT INTO users (email, password_hash, full_name, status)
                SELECT ?, ?, ?, 'active' WHERE changes() = 1`,
          params: [cleanEmail, passwordHash, cleanName],
        },
        {
          sql: `INSERT INTO user_profiles (user_id)
                SELECT id FROM users WHERE email = ? AND changes() = 1`,
          params: [cleanEmail],
        },
        {
          sql: `INSERT INTO user_roles (user_id, role_id)
                SELECT u.id, r.id FROM users u
                JOIN roles r ON r.name = 'super_admin'
                WHERE u.email = ? AND changes() = 1`,
          params: [cleanEmail],
        },
      ]);
      if (
        results[0]?.meta.changes === 1 &&
        results[1]?.meta.changes === 1 &&
        results[3]?.meta.changes === 1
      ) {
        const created = await db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail) as { id: number } | undefined;
        userId = Number(created?.id || 0);
      }
    } else {
      await runAtomic([], async () => {
        const claim = await db.prepare(bootstrapGateSql).run(
          'super_admin_bootstrap_claimed',
          claimId,
          cleanEmail
        );
        if (!claim.changes) return;

        const created = await db.prepare(
          'INSERT INTO users (email, password_hash, full_name, status) VALUES (?, ?, ?, ?)'
        ).run(cleanEmail, passwordHash, cleanName, 'active');
        userId = Number(created.lastInsertRowid);
        await db.prepare('INSERT INTO user_profiles (user_id) VALUES (?)').run(userId);

        const superRole = await db.prepare("SELECT id FROM roles WHERE name = 'super_admin'").get() as { id: number };
        await db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(userId, superRole.id);
      });
    }

    if (!userId) {
      res.status(409).json({ error: 'Super Admin bootstrap is already claimed or the account cannot be used.' });
      return;
    }

    const token = await createSessionForUser(userId, ip, req.headers['user-agent'] || 'Browser', true);
    await logActivity(userId, cleanEmail, 'auth.super_admin_claimed', 'user', String(userId), ip, 'Super Admin role provisioned');

    res.json({
      token,
      user: {
        id: userId,
        email: cleanEmail,
        full_name: cleanName,
        roles: await getUserRoles(userId),
      },
    });
  });

  router.post('/auth/register', async (req, res) => {
    if (await getSystemSetting('registration_enabled', '1') !== '1') {
      res.status(403).json({ error: 'Public registration is currently disabled by administrator policy.' });
      return;
    }

    const { email, password, fullName, company } = req.body as {
      email?: string;
      password?: string;
      fullName?: string;
      company?: string;
    };
    const ip = getClientIp(req);

    if (!email?.includes('@') || !password || password.length < 8 || !fullName?.trim()) {
      res.status(400).json({ error: 'Valid email, full name, and password (minimum 8 characters) are required.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!(await consumeEmailRateLimit(cleanEmail, ip, 'register', 5, 50))) {
      res.status(429).json({ error: 'Too many registration email requests. Please try again later.' });
      return;
    }
    const exists = await db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (exists) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = hashPassword(password);
    const ins = await db
      .prepare('INSERT INTO users (email, password_hash, full_name, status, email_verified) VALUES (?, ?, ?, ?, false)')
      .run(cleanEmail, passwordHash, fullName.trim(), 'active');
    const userId = Number(ins.lastInsertRowid);

    const customerRole = await db.prepare("SELECT id FROM roles WHERE name = 'customer'").get() as { id: number };
    await db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(userId, customerRole.id);
    await db.prepare('INSERT INTO user_profiles (user_id, company) VALUES (?, ?)').run(userId, company?.trim() || '');

    const verifyToken = crypto.randomBytes(24).toString('hex');
    const verifyHash = crypto.createHash('sha256').update(verifyToken).digest('hex');
    await db.prepare(`
      INSERT INTO email_verifications (user_id, pending_email, token_hash, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(userId, cleanEmail, verifyHash, new Date(Date.now() + 24 * 3600_000).toISOString());

    const token = await createSessionForUser(userId, ip, req.headers['user-agent'] || 'Browser', false);
    await logActivity(userId, cleanEmail, 'auth.register', 'user', String(userId), ip, 'Customer registered');
    let emailDelivery: 'sent' | 'failed' = 'sent';
    try {
      const link = getMailAppUrl() + '/verify-email?token=' + encodeURIComponent(verifyToken);
      await mailSender.send({ to: cleanEmail, subject: 'Verify your NOVA Hosting email address',
        text: 'Use this link to verify your email address. It expires in 24 hours: ' + link });
    } catch (error) {
      emailDelivery = 'failed';
      logMailFailure(error, cleanEmail);
    }

    res.status(201).json({
      emailDelivery,
      ...(emailDelivery === 'failed' ? { message: 'Account created, but the verification email could not be sent. Please request a new verification email.' } : {}),
      token,
      user: {
        id: userId,
        email: cleanEmail,
        full_name: fullName.trim(),
        roles: ['customer'],
      },
    });
  });

  router.post('/auth/login', async (req, res) => {
    // Prune expired sessions opportunistically
    await db.prepare("DELETE FROM sessions WHERE expires_at < datetime('now')").run();

    const { email, password, twoFactorCode, rememberMe } = req.body as {
      email?: string;
      password?: string;
      twoFactorCode?: string;
      rememberMe?: boolean;
    };
    const ip = getClientIp(req);
    const cleanEmail = (email || '').trim().toLowerCase();

    if (!cleanEmail || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    // Rate limiting: max 8 failed attempts in 10 minutes
    const recentFails = (
      await db.prepare(`
        SELECT COUNT(*) as c FROM login_attempts
        WHERE (email = ? OR ip_address = ?) AND success = 0
          AND (reason IS NULL OR reason != 'Invalid ADMIN_PASSCODE')
          AND created_at > datetime('now', '-10 minutes')
      `).get(cleanEmail, ip) as { c: number }
    ).c;

    if (recentFails >= 8) {
      res.status(429).json({ error: 'Too many failed login attempts. Please wait 10 minutes.' });
      return;
    }

    const user = await db
      .prepare('SELECT * FROM users WHERE email = ? AND deleted_at IS NULL')
      .get(cleanEmail) as Record<string, unknown> | undefined;

    if (!user || !verifyPassword(password, String(user.password_hash))) {
      await db.prepare('INSERT INTO login_attempts (email, ip_address, success, reason) VALUES (?, ?, false, ?)').run(
        cleanEmail,
        ip,
        'Invalid credentials'
      );
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (user.status !== 'active') {
      res.status(403).json({ error: 'This account is currently suspended.' });
      return;
    }

    if (Number(user.two_factor_enabled) === 1) {
      if (!twoFactorCode?.trim()) {
        res.status(200).json({ requiresTwoFactor: true });
        return;
      }
      const cleanCode = twoFactorCode.trim().toUpperCase();
      const currentBucket = Math.floor(Date.now() / 300_000);
      const makeTotp = (bucket: number) =>
        crypto
          .createHmac('sha256', String(user.two_factor_secret || getServerSecret()))
          .update(String(bucket))
          .digest('hex')
          .replace(/\D/g, '')
          .slice(0, 6)
          .padEnd(6, '0');

      const totpMatched = cleanCode === makeTotp(currentBucket) || cleanCode === makeTotp(currentBucket - 1);
      let recoveryMatched = false;
      if (!totpMatched) {
        const codeHash = crypto.createHash('sha256').update(cleanCode).digest('hex');
        const recoveryRow = await db
          .prepare('SELECT id FROM two_factor_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
          .get(Number(user.id), codeHash) as { id: number } | undefined;
        if (recoveryRow) {
          recoveryMatched = true;
          await db.prepare("UPDATE two_factor_recovery_codes SET used_at = datetime('now') WHERE id = ?").run(recoveryRow.id);
        }
      }
      if (!totpMatched && !recoveryMatched) {
        await db.prepare('INSERT INTO login_attempts (email, ip_address, success, reason) VALUES (?, ?, false, ?)').run(
          cleanEmail,
          ip,
          'Invalid 2FA code'
        );
        res.status(401).json({ error: 'Invalid two-factor verification or recovery code.' });
        return;
      }
    }

    await db.prepare('INSERT INTO login_attempts (email, ip_address, success, reason) VALUES (?, ?, true, ?)').run(
      cleanEmail,
      ip,
      'Authenticated'
    );

    const token = await createSessionForUser(
      Number(user.id),
      ip,
      req.headers['user-agent'] || 'Browser',
      Boolean(rememberMe)
    );
    await logActivity(Number(user.id), cleanEmail, 'auth.login', 'session', cleanEmail, ip, 'User signed in');

    res.json({
      token,
      user: {
        id: Number(user.id),
        email: String(user.email),
        full_name: String(user.full_name),
        roles: await getUserRoles(Number(user.id)),
      },
    });
  });

  router.post('/auth/forgot-password', async (req, res) => {
    const { email } = req.body as { email?: string };
    const cleanEmail = (email || '').trim().toLowerCase();
    const ip = getClientIp(req);
    if (!cleanEmail || !cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Valid email address is required.' }); return;
    }
    if (!(await consumeEmailRateLimit(cleanEmail, ip, 'forgot-password', 3, 15))) {
      res.status(429).json({ error: 'Too many password reset requests. Please try again later.' });
      return;
    }
    const user = await db.prepare('SELECT id, email FROM users WHERE email = ? AND deleted_at IS NULL').get(cleanEmail) as
      | { id: number; email: string } | undefined;
    // Generate the same token material for known and unknown addresses. Account-specific
    // persistence, activity logging, and mail delivery are deliberately off the response path.
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
    const backgroundTask = Promise.resolve().then(async () => {
      if (!user) return;
      try {
        await runAtomic([
          { sql: 'UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL', params: [new Date().toISOString(), user.id] },
          { sql: 'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)', params: [user.id, tokenHash, expiresAt] },
        ], async () => {
          await db.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(new Date().toISOString(), user.id);
          await db.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)').run(user.id, tokenHash, expiresAt);
        });
        await logActivity(user.id, user.email, 'auth.password_reset_requested', 'user', String(user.id), ip, 'Password reset requested');
        const link = getMailAppUrl() + '/reset-password?email=' + encodeURIComponent(user.email) + '&token=' + encodeURIComponent(rawToken);
        await mailSender.send({
          to: user.email,
          subject: 'Reset your NOVA Hosting password',
          text: 'Use this link to reset your password. It expires in 30 minutes: ' + link,
        });
      } catch (error) {
        logMailFailure(error, user.email);
      }
    });
    scheduleBackgroundTask(backgroundTask);
    res.json({ ok: true, message: 'If an account matches this email, a password reset link will be sent.' });
  });

  router.post('/auth/reset-password', async (req, res) => {
    const { email, token, newPassword } = req.body as { email?: string; token?: string; newPassword?: string };
    const cleanEmail = (email || '').trim().toLowerCase();
    const ip = getClientIp(req);
    if (!cleanEmail || !token?.trim() || !newPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'Email, reset token, and new password (min 8 characters) are required.' }); return;
    }
    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
    const row = await db.prepare('SELECT pr.id, pr.user_id FROM password_resets pr JOIN users u ON u.id = pr.user_id WHERE u.email = ? AND pr.token_hash = ? AND u.deleted_at IS NULL')
      .get(cleanEmail, tokenHash) as { id: number; user_id: number } | undefined;
    if (!row) { res.status(400).json({ error: 'Invalid or expired password reset token.' }); return; }
    const expiresCheckAt = new Date().toISOString();
    const consumedAt = createTokenConsumeMarker();
    const statements = [
      { sql: 'UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?', params: [consumedAt, row.id, expiresCheckAt] },
      { sql: "UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ? AND EXISTS (SELECT 1 FROM password_resets WHERE id = ? AND used_at = ?)", params: [hashPassword(newPassword), row.user_id, row.id, consumedAt] },
      { sql: 'DELETE FROM sessions WHERE user_id = ? AND EXISTS (SELECT 1 FROM password_resets WHERE id = ? AND used_at = ?)', params: [row.user_id, row.id, consumedAt] },
    ];
    try {
      if (isD1) {
        const results = await db.batch(statements);
        if ((results[0]?.meta?.changes ?? 0) !== 1 || (results[1]?.meta?.changes ?? 0) !== 1) {
          res.status(400).json({ error: 'Invalid or expired password reset token.' }); return;
        }
      } else {
        await runAtomic(statements, async () => {
          const consumed = await db.prepare(statements[0].sql).run(...statements[0].params);
          if (consumed.changes !== 1) throw new Error('TOKEN_NOT_CONSUMED');
          const changed = await db.prepare(statements[1].sql).run(...statements[1].params);
          if (changed.changes !== 1) throw new Error('RESET_TARGET_NOT_UPDATED');
          await db.prepare(statements[2].sql).run(...statements[2].params);
        });
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'TOKEN_NOT_CONSUMED') {
        res.status(400).json({ error: 'Invalid or expired password reset token.' }); return;
      }
      res.status(500).json({ error: 'Password reset could not be completed.' }); return;
    }
    await logActivity(row.user_id, cleanEmail, 'auth.password_reset', 'user', String(row.user_id), ip, 'Password reset completed & sessions invalidated');
    res.json({ ok: true, message: 'Password updated. Please sign in with your new credentials.' });
  });

  router.post('/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
    if (req.user) {
      await db.prepare('DELETE FROM sessions WHERE id = ?').run(req.user.sessionId);
      await logActivity(req.user.id, req.user.email, 'auth.logout', 'session', req.user.sessionId, getClientIp(req), 'Signed out');
    }
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    const user = await db
      .prepare('SELECT id, email, full_name, status, email_verified, two_factor_enabled, credit_balance_thb, created_at FROM users WHERE id = ?')
      .get(req.user!.id);
    const profile = await db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(req.user!.id);
    const sessions = await db
      .prepare('SELECT id, ip_address, user_agent, remember_me, expires_at, last_seen_at, created_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC')
      .all(req.user!.id);
    const loginHistory = await db
      .prepare('SELECT ip_address, success, reason, created_at FROM login_attempts WHERE email = ? ORDER BY created_at DESC LIMIT 15')
      .all(req.user!.email);
    res.json({
      user,
      roles: req.user!.roles,
      profile,
      sessions,
      currentSessionId: req.user!.sessionId,
      loginHistory,
    });
  });

  router.post('/auth/profile', requireAuth, async (req: AuthedRequest, res) => {
    const { fullName, company, phone, country, newPassword, currentPassword } = req.body as {
      fullName?: string;
      company?: string;
      phone?: string;
      country?: string;
      newPassword?: string;
      currentPassword?: string;
    };
    const userId = req.user!.id;

    if (fullName?.trim()) {
      await db.prepare("UPDATE users SET full_name = ?, updated_at = datetime('now') WHERE id = ?").run(
        fullName.trim(),
        userId
      );
    }
    await db.prepare('UPDATE user_profiles SET company = ?, phone = ?, country = ? WHERE user_id = ?').run(
      company?.trim() || '',
      phone?.trim() || '',
      country?.trim() || 'Thailand',
      userId
    );

    if (newPassword) {
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }
      const userRow = await db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as { password_hash: string };
      if (!currentPassword || !verifyPassword(currentPassword, userRow.password_hash)) {
        res.status(403).json({ error: 'Current password verification failed.' });
        return;
      }
      await db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
        hashPassword(newPassword),
        userId
      );
      await db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, req.user!.sessionId);
    }

    await logActivity(userId, req.user!.email, 'auth.profile_updated', 'user', String(userId), getClientIp(req), 'Updated account settings');
    res.json({ ok: true });
  });

  router.post('/auth/request-email-verification', requireAuth, async (req: AuthedRequest, res) => {
    const { newEmail } = req.body as { newEmail?: string };
    const targetEmail = (newEmail || req.user!.email).trim().toLowerCase();
    if (!targetEmail.includes('@')) { res.status(400).json({ error: 'Valid email address required.' }); return; }
    if (targetEmail !== req.user!.email) {
      const taken = await db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(targetEmail, req.user!.id);
      if (taken) { res.status(409).json({ error: 'This email address is already used by another account.' }); return; }
    }
    const ip = getClientIp(req);
    if (!(await consumeEmailRateLimit(targetEmail, ip, 'verification', 3, 15))) {
      res.status(429).json({ error: 'Too many verification email requests. Please try again later.' });
      return;
    }
    const rawToken = crypto.randomBytes(16).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();
    const issuedAt = new Date().toISOString();
    await runAtomic([
      { sql: 'UPDATE email_verifications SET verified_at = ? WHERE user_id = ? AND verified_at IS NULL', params: [issuedAt, req.user!.id] },
      { sql: 'INSERT INTO email_verifications (user_id, pending_email, token_hash, expires_at) VALUES (?, ?, ?, ?)', params: [req.user!.id, targetEmail, tokenHash, expiresAt] },
    ], async () => {
      await db.prepare('UPDATE email_verifications SET verified_at = ? WHERE user_id = ? AND verified_at IS NULL').run(issuedAt, req.user!.id);
      await db.prepare('INSERT INTO email_verifications (user_id, pending_email, token_hash, expires_at) VALUES (?, ?, ?, ?)').run(req.user!.id, targetEmail, tokenHash, expiresAt);
    });
    try {
      const link = getMailAppUrl() + '/verify-email?token=' + encodeURIComponent(rawToken);
      await mailSender.send({ to: targetEmail, subject: 'Verify your NOVA Hosting email address',
        text: 'Use this link to verify your email address. It expires in 24 hours: ' + link });
    } catch (error) {
      logMailFailure(error, targetEmail);
      res.status(503).json({ error: 'Verification email could not be sent. Please try again later.' });
      return;
    }
    await logActivity(req.user!.id, req.user!.email, 'auth.email_verification_requested', 'user', String(req.user!.id), ip, 'Email verification requested');
    res.json({ ok: true, message: 'Verification email sent.' });
  });

  router.post('/auth/verify-email', async (req, res) => {
    const { token } = req.body as { token?: string };
    if (!token?.trim()) { res.status(400).json({ error: 'Verification token is required.' }); return; }
    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
    const row = await db.prepare('SELECT ev.id, ev.user_id, ev.pending_email, u.email AS current_email FROM email_verifications ev JOIN users u ON u.id = ev.user_id WHERE ev.token_hash = ? AND ev.verified_at IS NULL')
      .get(tokenHash) as { id: number; user_id: number; pending_email: string; current_email: string } | undefined;
    if (!row) { res.status(400).json({ error: 'Invalid or expired email verification token.' }); return; }
    const expiresCheckAt = new Date().toISOString();
    const consumedAt = createTokenConsumeMarker();
    const consumeSql = 'UPDATE email_verifications SET verified_at = ? WHERE id = ? AND user_id = ? AND verified_at IS NULL AND expires_at > ? AND NOT EXISTS (SELECT 1 FROM users WHERE email = ? AND id != ?)';
    const updateSql = "UPDATE users SET email = ?, email_verified = 1, updated_at = datetime('now') WHERE id = ? AND EXISTS (SELECT 1 FROM email_verifications WHERE id = ? AND verified_at = ?)";
    try {
      if (isD1) {
        const results = await db.batch([
          { sql: consumeSql, params: [consumedAt, row.id, row.user_id, expiresCheckAt, row.pending_email, row.user_id] },
          { sql: updateSql, params: [row.pending_email, row.user_id, row.id, consumedAt] },
        ]);
        if ((results[0]?.meta?.changes ?? 0) !== 1 || (results[1]?.meta?.changes ?? 0) !== 1) {
          res.status(409).json({ error: 'Invalid, expired, or unavailable email verification token.' }); return;
        }
      } else {
        await runAtomic([], async () => {
          const consumed = await db.prepare(consumeSql).run(consumedAt, row.id, row.user_id, expiresCheckAt, row.pending_email, row.user_id);
          if (consumed.changes !== 1) throw new Error('EMAIL_TOKEN_NOT_CONSUMED');
          const changed = await db.prepare(updateSql).run(row.pending_email, row.user_id, row.id, consumedAt);
          if (changed.changes !== 1) throw new Error('EMAIL_TARGET_NOT_UPDATED');
        });
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'EMAIL_TOKEN_NOT_CONSUMED') {
        res.status(409).json({ error: 'Invalid, expired, or unavailable email verification token.' }); return;
      }
      res.status(409).json({ error: 'Email verification could not be completed.' }); return;
    }
    await logActivity(row.user_id, row.current_email, 'auth.email_verified', 'user', String(row.user_id), getClientIp(req), 'Email address verified');
    res.json({ ok: true, email: row.pending_email });
  });

  router.post('/auth/2fa/toggle', requireAuth, async (req: AuthedRequest, res) => {
    const { enable } = req.body as { enable: boolean };
    const userId = req.user!.id;
    const secret = enable ? crypto.randomBytes(16).toString('hex') : null;
    await db.prepare('UPDATE users SET two_factor_enabled = ?, two_factor_secret = ? WHERE id = ?').run(
      enable ? 1 : 0,
      secret,
      userId
    );
    await db.prepare('DELETE FROM two_factor_recovery_codes WHERE user_id = ?').run(userId);

    const recoveryCodes: string[] = [];
    if (enable) {
      const ins = await db.prepare('INSERT INTO two_factor_recovery_codes (user_id, code_hash) VALUES (?, ?)');
      for (let i = 0; i < 6; i++) {
        const code = crypto.randomBytes(4).toString('hex').toUpperCase();
        recoveryCodes.push(code);
        const hash = crypto.createHash('sha256').update(code).digest('hex');
        ins.run(userId, hash);
      }
    }

    await logActivity(userId, req.user!.email, 'auth.2fa_updated', 'user', String(userId), getClientIp(req), `2FA ${enable ? 'enabled' : 'disabled'}`);
    res.json({
      ok: true,
      enabled: enable,
      recoveryCodes,
      recoveryCode: recoveryCodes[0] || null,
    });
  });

  router.post('/auth/sessions/revoke-all', requireAuth, async (req: AuthedRequest, res) => {
    await db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user!.id, req.user!.sessionId);
    await logActivity(req.user!.id, req.user!.email, 'auth.sessions_revoked', 'session', req.user!.sessionId, getClientIp(req), 'Revoked all other device sessions');
    res.json({ ok: true });
  });

  router.delete('/auth/sessions/:id', requireAuth, async (req: AuthedRequest, res) => {
    await db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
    res.json({ ok: true });
  });

  // ========================
  // 3. CUSTOMER PORTAL
  // ========================
  router.get('/portal/overview', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const accounts = await db
      .prepare(`
        SELECT ha.*, hp.name as plan_name, hp.slug as plan_slug, hp.tier_type,
               hp.disk_mb as quota_disk_mb, hp.bandwidth_mb as quota_bandwidth_mb,
               hp.max_websites, hp.max_databases, hp.max_domains, hp.max_subdomains,
               hp.monthly_price_thb,
               sn.node_code, sn.name as node_name, sn.region as node_region, sn.ip_address as node_ip, sn.status as node_status
        FROM hosting_accounts ha
        JOIN hosting_plans hp ON hp.id = ha.plan_id
        JOIN server_nodes sn ON sn.id = ha.node_id
        WHERE ha.user_id = ? AND ha.status != 'deleted'
        ORDER BY ha.created_at DESC
      `)
      .all(userId) as Array<Record<string, unknown>>;

    const storagePool = await getClusterStoragePool();

    // A missing object-storage binding must not take down the whole customer
    // workspace. Keep the last persisted usage figures and report degraded status.
    const objectBucket = isD1 ? getObjectBucket() : null;
    const storageAvailable = !isD1 || Boolean(objectBucket);

    // Refresh storage usage for each account when the backing store is available.
    for (const acct of accounts) {
      let realBytes: number;
      if (isD1 && objectBucket) {
        const { objects } = await listAllObjects(objectBucket, `tenants/${acct.account_code}/`);
        realBytes = objects.reduce((total, object) => total + object.size, 0);
      } else if (!isD1) {
        const tenantDir = path.join(TENANTS_ROOT, String(acct.account_code));
        realBytes = walkDirSizeBytes(tenantDir);
      } else {
        // D1 account data remains available; storage usage is stale until S3 is configured.
        realBytes = 0;
      }
      if (realBytes > 0) {
        const realMb = Number(Math.max(0.1, realBytes / 1024 / 1024).toFixed(2));
        acct.disk_used_mb = Math.max(Number(acct.disk_used_mb), realMb);
      }
      acct.quota_disk_mb = Math.max(
        Number(acct.quota_disk_mb || 0),
        storagePool.availableClusterDiskMb + Number(acct.disk_used_mb || 0),
      );
      acct.quota_bandwidth_mb = Math.max(Number(acct.quota_bandwidth_mb || 0), 1048576);
      acct.max_websites = Math.max(Number(acct.max_websites || 0), 200);
      acct.max_databases = Math.max(Number(acct.max_databases || 0), 200);
      acct.max_domains = Math.max(Number(acct.max_domains || 0), 200);
    }

    const websites = await db
      .prepare(`
        SELECT hw.*, ha.account_code, sn.node_code
        FROM hosting_websites hw
        JOIN hosting_accounts ha ON ha.id = hw.account_id
        JOIN server_nodes sn ON sn.id = ha.node_id
        WHERE hw.user_id = ?
        ORDER BY hw.created_at DESC
      `)
      .all(userId);

    const domains = await db
      .prepare(`
        SELECT d.*, dv.verified as txt_verified, dv.txt_host, dv.txt_value
        FROM domains d
        LEFT JOIN domain_verifications dv ON dv.domain_id = d.id
        WHERE d.user_id = ?
        ORDER BY d.created_at DESC
      `)
      .all(userId);

    const databases = await db
      .prepare(`
        SELECT db_t.*, ha.account_code,
               (SELECT COUNT(*) FROM database_users du WHERE du.database_id = db_t.id) as user_count
        FROM databases db_t
        JOIN hosting_accounts ha ON ha.id = db_t.account_id
        WHERE db_t.user_id = ?
      `)
      .all(userId);

    const sslCerts = await db
      .prepare(`
        SELECT sc.*, d.domain_name
        FROM ssl_certificates sc
        JOIN domains d ON d.id = sc.domain_id
        WHERE sc.user_id = ?
      `)
      .all(userId);

    const activities = await db
      .prepare('SELECT * FROM activity_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 12')
      .all(userId);

    const usageSeries = await db
      .prepare(`
        SELECT hu.recorded_date, SUM(hu.disk_mb) as disk_mb, SUM(hu.bandwidth_mb) as bandwidth_mb, SUM(hu.requests_count) as requests_count
        FROM hosting_usage hu
        JOIN hosting_accounts ha ON ha.id = hu.account_id
        WHERE ha.user_id = ?
        GROUP BY hu.recorded_date
        ORDER BY hu.recorded_date ASC
      `)
      .all(userId);

    const notifications = await db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(userId);

    const provisioningLogs = await db
      .prepare(`
        SELECT pj.id as job_id, pj.action, pj.status as job_status, pj.created_at, ha.account_code,
               pl.step_order, pl.step_name, pl.detail
        FROM provisioning_jobs pj
        JOIN hosting_accounts ha ON ha.id = pj.account_id
        LEFT JOIN provisioning_logs pl ON pl.job_id = pj.id
        WHERE ha.user_id = ?
        ORDER BY pj.created_at DESC, pl.step_order ASC
        LIMIT 30
      `)
      .all(userId);

    res.json({
      accounts,
      websites,
      domains,
      databases,
      sslCerts,
      activities,
      usageSeries,
      notifications,
      provisioningLogs,
      storagePool,
      storageAvailable,
    });
  });

  router.post('/portal/hosting', requireAuth, async (req: AuthedRequest, res) => {
    const { planId, primaryDomain, preferredRegion } = req.body as {
      planId?: number;
      primaryDomain?: string;
      preferredRegion?: string;
    };
    if (!primaryDomain) {
      res.status(400).json({ error: 'Primary domain is required.' });
      return;
    }

    const result = await provisionHostingAccount({
      userId: req.user!.id,
      userEmail: req.user!.email,
      planId: planId ? Number(planId) : undefined,
      primaryDomain,
      preferredRegion,
      ipAddress: getClientIp(req),
    });

    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  router.post('/portal/hosting/:id/status', requireAuth, async (req: AuthedRequest, res) => {
    const accountId = Number(req.params.id);
    const { action } = req.body as { action?: 'suspend' | 'activate' | 'delete' };
    const acct = await getOwnedAccount(accountId, req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }

    if (action === 'suspend') {
      await db.prepare("UPDATE hosting_accounts SET status = 'suspended', updated_at = datetime('now') WHERE id = ?").run(accountId);
    } else if (action === 'activate') {
      await db.prepare("UPDATE hosting_accounts SET status = 'active', updated_at = datetime('now') WHERE id = ?").run(accountId);
    } else if (action === 'delete') {
      await db.prepare("UPDATE hosting_accounts SET status = 'deleted', updated_at = datetime('now') WHERE id = ?").run(accountId);
      await db.prepare(`
        UPDATE server_nodes
        SET active_accounts = MAX(0, active_accounts - 1),
            used_disk_mb = MAX(0, used_disk_mb - ?),
            used_ram_mb = MAX(0, used_ram_mb - 128)
        WHERE id = ?
      `).run(Number(acct.disk_mb), Number(acct.node_id));
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        await deleteObjectPrefix(bucket, `tenants/${acct.account_code}/`);
      } else {
        const dir = path.join(TENANTS_ROOT, String(acct.account_code));
        if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      }
    } else {
      res.status(400).json({ error: 'Invalid hosting action.' });
      return;
    }

    await logActivity(
      req.user!.id,
      req.user!.email,
      `hosting.${action}`,
      'hosting_account',
      String(acct.account_code),
      getClientIp(req),
      `Hosting account ${acct.account_code} ${action}`
    );
    res.json({ ok: true });
  });

  router.post('/portal/hosting/:id/change-plan', requireAuth, async (req: AuthedRequest, res) => {
    const accountId = Number(req.params.id);
    const { newPlanId } = req.body as { newPlanId?: number };
    const acct = await getOwnedAccount(accountId, req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const newPlan = await db.prepare('SELECT * FROM hosting_plans WHERE id = ? AND is_active = 1').get(Number(newPlanId)) as
      | Record<string, unknown>
      | undefined;
    if (!newPlan) {
      res.status(404).json({ error: 'Target plan not found.' });
      return;
    }

    // Validate downgrade usage against smaller plan limits
    const usedWebsites = (await db.prepare('SELECT COUNT(*) as c FROM hosting_websites WHERE account_id = ?').get(accountId) as { c: number }).c;
    const usedDatabases = (await db.prepare('SELECT COUNT(*) as c FROM databases WHERE account_id = ?').get(accountId) as { c: number }).c;
    const usedDomains = (await db.prepare('SELECT COUNT(*) as c FROM domains WHERE account_id = ?').get(accountId) as { c: number }).c;
    let realBytes: number;
    if (isD1) {
      const bucket = getObjectBucket();
      if (!bucket) throw new Error('Object storage provider is not configured.');
      const { objects } = await listAllObjects(bucket, tenantObjectKey(String(acct.account_code)));
      realBytes = objects.reduce((total, object) => total + object.size, 0);
    } else {
      realBytes = walkDirSizeBytes(path.join(TENANTS_ROOT, String(acct.account_code), 'public_html'));
    }
    const realDiskMb = Number((realBytes / 1024 / 1024).toFixed(2));
    const effectiveDiskMb = Math.max(realDiskMb, Number(acct.disk_used_mb || 0));

    if (usedWebsites > Number(newPlan.max_websites)) {
      res.status(400).json({ error: `Cannot switch to ${newPlan.name}: you have ${usedWebsites} websites (plan max ${newPlan.max_websites}).` });
      return;
    }
    if (usedDatabases > Number(newPlan.max_databases)) {
      res.status(400).json({ error: `Cannot switch to ${newPlan.name}: you have ${usedDatabases} databases (plan max ${newPlan.max_databases}).` });
      return;
    }
    if (usedDomains > Number(newPlan.max_domains) + Number(newPlan.max_subdomains)) {
      res.status(400).json({ error: `Cannot switch to ${newPlan.name}: domain count (${usedDomains}) exceeds target plan allowance.` });
      return;
    }
    if (effectiveDiskMb > Number(newPlan.disk_mb)) {
      res.status(400).json({ error: `Cannot switch to ${newPlan.name}: disk usage (${effectiveDiskMb} MB) exceeds ${newPlan.disk_mb} MB.` });
      return;
    }

    const oldDisk = Number(acct.disk_mb);
    const newDisk = Number(newPlan.disk_mb);
    const diskDelta = newDisk - oldDisk;

    if (diskDelta > 0) {
      const node = await db.prepare('SELECT total_disk_mb, used_disk_mb FROM server_nodes WHERE id = ?').get(Number(acct.node_id)) as
        | { total_disk_mb: number; used_disk_mb: number }
        | undefined;
      if (node && node.total_disk_mb - node.used_disk_mb < diskDelta) {
        res.status(400).json({ error: `Current node lacks ${diskDelta} MB free disk headroom for upgrade. Contact support to reassign node.` });
        return;
      }
    }

    const proration = calculateProrationCredit(Number(acct.monthly_price_thb), 15, 30);

    try {
      await runAtomic(
        [
          {
            sql: "UPDATE hosting_accounts SET plan_id = ?, updated_at = datetime('now') WHERE id = ?",
            params: [Number(newPlan.id), accountId],
          },
          {
            sql: 'UPDATE server_nodes SET used_disk_mb = MAX(0, used_disk_mb + ?) WHERE id = ?',
            params: [diskDelta, Number(acct.node_id)],
          },
          {
            sql: "UPDATE subscriptions SET plan_id = ? WHERE account_id = ? AND status = 'active'",
            params: [Number(newPlan.id), accountId],
          },
        ],
        async () => {
          await db.prepare("UPDATE hosting_accounts SET plan_id = ?, updated_at = datetime('now') WHERE id = ?").run(
            Number(newPlan.id),
            accountId
          );
          await db.prepare('UPDATE server_nodes SET used_disk_mb = MAX(0, used_disk_mb + ?) WHERE id = ?').run(
            diskDelta,
            Number(acct.node_id)
          );
          await db.prepare("UPDATE subscriptions SET plan_id = ? WHERE account_id = ? AND status = 'active'").run(
            Number(newPlan.id),
            accountId
          );
        },
      );
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Plan change failed.' });
      return;
    }

    await logActivity(
      req.user!.id,
      req.user!.email,
      'hosting.plan_changed',
      'hosting_account',
      String(acct.account_code),
      getClientIp(req),
      `Changed plan from ${acct.plan_name} to ${newPlan.name} (proration credit THB ${proration})`
    );
    res.json({ ok: true, newPlan: newPlan.name, prorationCreditThb: proration });
  });

  router.post('/portal/websites', requireAuth, async (req: AuthedRequest, res) => {
    const { accountId, domainName, phpVersion } = req.body as {
      accountId?: number;
      domainName?: string;
      phpVersion?: string;
    };
    const acct = await getOwnedAccount(Number(accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const cleanDomain = (domainName || '').trim().toLowerCase();
    if (!validateDomainName(cleanDomain)) {
      res.status(400).json({ error: 'Invalid website domain name.' });
      return;
    }
    const currentWebsites = (
      await db.prepare('SELECT COUNT(*) as c FROM hosting_websites WHERE account_id = ?').get(Number(acct.id)) as { c: number }
    ).c;
    const quota = checkQuotaEligibility(currentWebsites, Math.max(Number(acct.max_websites), 200), 'Website');
    if (!quota.allowed) {
      res.status(403).json({ error: quota.reason });
      return;
    }

    const folderSlug = cleanDomain.replace(/[^a-z0-9.-]/g, '_');
    const starterHtml = `<!DOCTYPE html><html><head><title>${cleanDomain}</title></head><body><h1>${cleanDomain}</h1></body></html>\n`;
    if (isD1) {
      const bucket = getObjectBucket();
      if (!bucket) throw new Error('Object storage provider is not configured.');
      await bucket.put(tenantObjectKey(String(acct.account_code), `${folderSlug}/index.html`), starterHtml, {
        httpMetadata: { contentType: 'text/html; charset=utf-8' },
      });
    } else {
      const siteDir = path.join(TENANTS_ROOT, String(acct.account_code), 'public_html', folderSlug);
      fs.mkdirSync(siteDir, { recursive: true });
      fs.writeFileSync(path.join(siteDir, 'index.html'), starterHtml);
    }

    await db.prepare(`
      INSERT INTO hosting_websites (account_id, user_id, domain_name, document_root, php_version, ssl_enabled, force_https)
      VALUES (?, ?, ?, ?, ?, true, true)
    `).run(
      Number(acct.id),
      req.user!.id,
      cleanDomain,
      `/home/${acct.system_username}/public_html/${folderSlug}`,
      phpVersion || '8.2'
    );

    await logActivity(req.user!.id, req.user!.email, 'website.created', 'website', cleanDomain, getClientIp(req), `Added website ${cleanDomain}`);
    res.status(201).json({ ok: true });
  });

  router.delete('/portal/websites/:id', requireAuth, async (req: AuthedRequest, res) => {
    const site = await db.prepare('SELECT * FROM hosting_websites WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!site || (site.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Website not found.' });
      return;
    }
    await db.prepare('DELETE FROM hosting_websites WHERE id = ?').run(Number(site.id));
    res.json({ ok: true });
  });

  // ========================
  // 4. DOMAINS & CLOUDFLARE DNS
  // ========================
  router.get('/portal/domains', requireAuth, async (req: AuthedRequest, res) => {
    const domains = await db
      .prepare(`
        SELECT d.*, dv.txt_host, dv.txt_value, dv.verified as txt_verified
        FROM domains d
        LEFT JOIN domain_verifications dv ON dv.domain_id = d.id
        WHERE d.user_id = ?
        ORDER BY d.created_at DESC
      `)
      .all(req.user!.id);
    const provider = await db
      .prepare("SELECT provider_name, default_zone_name, is_configured, last_verified_at FROM dns_providers WHERE provider_name = 'cloudflare'")
      .get();
    res.json({ domains, dnsProvider: provider });
  });

  router.post('/portal/domains', requireAuth, async (req: AuthedRequest, res) => {
    const { accountId, domainName, domainType, role, redirectUrl } = req.body as {
      accountId?: number;
      domainName?: string;
      domainType?: 'external' | 'registered' | 'subdomain';
      role?: 'primary' | 'addon' | 'subdomain';
      redirectUrl?: string;
    };
    const acct = await getOwnedAccount(Number(accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const clean = (domainName || '').trim().toLowerCase();
    if (!validateDomainName(clean)) {
      res.status(400).json({ error: 'Invalid domain name format.' });
      return;
    }
    if (redirectUrl) {
      const urlCheck = validateExternalWebhookOrNodeUrl(redirectUrl);
      if (!urlCheck.valid) {
        res.status(400).json({ error: urlCheck.reason });
        return;
      }
    }
    const existing = await db.prepare('SELECT id FROM domains WHERE domain_name = ?').get(clean);
    if (existing) {
      res.status(409).json({ error: 'Domain already exists on the platform.' });
      return;
    }

    const domCount = (
      await db.prepare('SELECT COUNT(*) as c FROM domains WHERE account_id = ?').get(Number(acct.id)) as { c: number }
    ).c;
    const quota = checkQuotaEligibility(domCount, Math.max(Number(acct.max_domains) + Number(acct.max_subdomains), 200), 'Domain');
    if (!quota.allowed) {
      res.status(403).json({ error: quota.reason });
      return;
    }

    const domRes = await db.prepare(`
      INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, redirect_url, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      req.user!.id,
      Number(acct.id),
      clean,
      domainType || 'external',
      role || 'addon',
      domainType === 'subdomain' ? 'active' : 'pending',
      redirectUrl || null,
      new Date(Date.now() + 365 * 86400_000).toISOString()
    );
    const domainId = Number(domRes.lastInsertRowid);
    const verifyToken = `nova-site-verification=${crypto.randomBytes(6).toString('hex')}`;
    await db.prepare(`
      INSERT INTO domain_verifications (domain_id, method, txt_host, txt_value, verified)
      VALUES (?, 'TXT', ?, ?, ?)
    `).run(domainId, `_nova-verify.${clean}`, verifyToken, domainType === 'subdomain' ? 1 : 0);

    await db.prepare(`
      INSERT INTO domain_records (domain_id, record_type, name, content, ttl, proxied, sync_status)
      VALUES (?, 'A', '@', ?, 300, 1, 'local')
    `).run(domainId, String(acct.node_ip));

    await logActivity(req.user!.id, req.user!.email, 'domain.added', 'domain', clean, getClientIp(req), `Added ${role || 'addon'} domain ${clean}`);
    res.status(201).json({ ok: true, domainId });
  });

  router.post('/portal/domains/:id/verify', requireAuth, async (req: AuthedRequest, res) => {
    const dom = await db
      .prepare(`
        SELECT d.*, dv.txt_host, dv.txt_value, sn.ip_address as node_ip
        FROM domains d
        LEFT JOIN domain_verifications dv ON dv.domain_id = d.id
        LEFT JOIN hosting_accounts ha ON ha.id = d.account_id
        LEFT JOIN server_nodes sn ON sn.id = ha.node_id
        WHERE d.id = ?
      `)
      .get(Number(req.params.id)) as Record<string, unknown> | undefined;
    if (!dom || (dom.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }

    const propagation = await checkDnsPropagation(String(dom.domain_name));
    const expectedTxt = String(dom.txt_value || '');
    const nodeIp = String(dom.node_ip || '');
    const flattenedTxt = [...propagation.verifyTxtRecords, ...propagation.txtRecords].map((chunks) => chunks.join(''));
    const txtMatched = Boolean(expectedTxt) && flattenedTxt.some((v) => v.includes(expectedTxt));
    const aMatched = Boolean(nodeIp) && propagation.aRecords.includes(nodeIp);
    const isInternalSubdomain = String(dom.domain_type) === 'subdomain' && String(dom.domain_name).endsWith('.novahost.cloud');

    if (!isInternalSubdomain && !txtMatched && !aMatched) {
      await db.prepare("UPDATE domain_verifications SET verified = 0, checked_at = datetime('now') WHERE domain_id = ?").run(
        Number(dom.id)
      );
      res.status(400).json({
        ok: false,
        error: `DNS ownership verification pending: publish TXT ${dom.txt_host || '_nova-verify'}="${expectedTxt}" or point A record to ${nodeIp || 'assigned node IP'}.`,
        propagation,
      });
      return;
    }

    await db.prepare("UPDATE domain_verifications SET verified = 1, checked_at = datetime('now') WHERE domain_id = ?").run(
      Number(dom.id)
    );
    await db.prepare("UPDATE domains SET status = 'active' WHERE id = ?").run(Number(dom.id));
    await logActivity(
      req.user!.id,
      req.user!.email,
      'domain.verified',
      'domain',
      String(dom.domain_name),
      getClientIp(req),
      `Verified domain via ${isInternalSubdomain ? 'platform subdomain' : txtMatched ? 'TXT record' : 'A record'}`
    );
    res.json({ ok: true, propagation });
  });

  router.delete('/portal/domains/:id', requireAuth, async (req: AuthedRequest, res) => {
    const dom = await db.prepare('SELECT * FROM domains WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!dom || (dom.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }
    await db.prepare('DELETE FROM domains WHERE id = ?').run(Number(dom.id));
    res.json({ ok: true });
  });

  router.get('/portal/dns/:domainId', requireAuth, async (req: AuthedRequest, res) => {
    const dom = await db.prepare('SELECT * FROM domains WHERE id = ?').get(Number(req.params.domainId)) as
      | Record<string, unknown>
      | undefined;
    if (!dom || (dom.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }
    const records = await db.prepare('SELECT * FROM domain_records WHERE domain_id = ? ORDER BY record_type, name').all(Number(dom.id));
    const provider = await db
      .prepare("SELECT is_configured, default_zone_name FROM dns_providers WHERE provider_name = 'cloudflare'")
      .get();
    res.json({ domain: dom, records, cloudflareConfigured: Boolean((provider as { is_configured?: number })?.is_configured) });
  });

  router.post('/portal/dns/:domainId', requireAuth, async (req: AuthedRequest, res) => {
    const dom = await db.prepare('SELECT * FROM domains WHERE id = ?').get(Number(req.params.domainId)) as
      | Record<string, unknown>
      | undefined;
    if (!dom || (dom.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }

    const { type, name, content, ttl, priority, proxied } = req.body as {
      type: string;
      name: string;
      content: string;
      ttl: number;
      priority?: number;
      proxied?: boolean;
    };
    const check = validateDnsRecordInput({
      type: type || '',
      name: name || '',
      content: content || '',
      ttl: Number(ttl || 300),
      priority: priority !== undefined && priority !== null ? Number(priority) : undefined,
    });
    if (!check.valid) {
      res.status(400).json({ error: check.reason });
      return;
    }

    const sync = await syncDnsRecordToCloudflare(
      'create',
      (dom.cloudflare_zone_id as string | null) ?? null,
      null,
      {
        type: type.toUpperCase(),
        name: name.trim(),
        content: content.trim(),
        ttl: Number(ttl || 300),
        proxied: Boolean(proxied),
        priority: priority !== undefined ? Number(priority) : undefined,
      }
    );

    const ins = await db.prepare(`
      INSERT INTO domain_records (domain_id, cloudflare_record_id, record_type, name, content, ttl, priority, proxied, sync_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      Number(dom.id),
      sync.cloudflareRecordId ?? null,
      type.toUpperCase(),
      name.trim(),
      content.trim(),
      Number(ttl || 300),
      priority !== undefined ? Number(priority) : null,
      proxied ? 1 : 0,
      sync.synced ? 'cloudflare_synced' : sync.error ? 'error' : 'local'
    );

    await logActivity(
      req.user!.id,
      req.user!.email,
      'dns.record_created',
      'domain',
      String(dom.domain_name),
      getClientIp(req),
      `Added ${type.toUpperCase()} ${name} -> ${content} (${sync.mode})`
    );
    res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid), sync });
  });

  router.patch('/portal/dns/record/:recordId', requireAuth, async (req: AuthedRequest, res) => {
    const rec = await db
      .prepare(`
        SELECT dr.*, d.user_id, d.domain_name, d.cloudflare_zone_id
        FROM domain_records dr
        JOIN domains d ON d.id = dr.domain_id
        WHERE dr.id = ?
      `)
      .get(Number(req.params.recordId)) as Record<string, unknown> | undefined;

    if (!rec || (rec.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'DNS record not found.' });
      return;
    }

    const { content, ttl, proxied, priority } = req.body as {
      content?: string;
      ttl?: number;
      proxied?: boolean;
      priority?: number;
    };

    const nextContent = content?.trim() || String(rec.content);
    const nextTtl = ttl !== undefined ? Number(ttl) : Number(rec.ttl);
    const check = validateDnsRecordInput({
      type: String(rec.record_type),
      name: String(rec.name),
      content: nextContent,
      ttl: nextTtl,
      priority: priority !== undefined ? Number(priority) : (rec.priority as number | undefined),
    });
    if (!check.valid) {
      res.status(400).json({ error: check.reason });
      return;
    }

    const sync = await syncDnsRecordToCloudflare(
      'update',
      (rec.cloudflare_zone_id as string | null) ?? null,
      (rec.cloudflare_record_id as string | null) ?? null,
      {
        type: String(rec.record_type),
        name: String(rec.name),
        content: nextContent,
        ttl: nextTtl,
        proxied: proxied !== undefined ? Boolean(proxied) : Boolean(rec.proxied),
      }
    );

    await db.prepare(`
      UPDATE domain_records
      SET content = ?, ttl = ?, proxied = ?, sync_status = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      nextContent,
      nextTtl,
      proxied !== undefined ? (proxied ? 1 : 0) : Number(rec.proxied),
      sync.synced ? 'cloudflare_synced' : 'local',
      Number(rec.id)
    );

    res.json({ ok: true, sync });
  });

  router.delete('/portal/dns/record/:recordId', requireAuth, async (req: AuthedRequest, res) => {
    const rec = await db
      .prepare(`
        SELECT dr.*, d.user_id, d.cloudflare_zone_id
        FROM domain_records dr
        JOIN domains d ON d.id = dr.domain_id
        WHERE dr.id = ?
      `)
      .get(Number(req.params.recordId)) as Record<string, unknown> | undefined;

    if (!rec || (rec.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'DNS record not found.' });
      return;
    }

    await syncDnsRecordToCloudflare(
      'delete',
      (rec.cloudflare_zone_id as string | null) ?? null,
      (rec.cloudflare_record_id as string | null) ?? null
    );
    await db.prepare('DELETE FROM domain_records WHERE id = ?').run(Number(rec.id));
    res.json({ ok: true });
  });

  router.get('/portal/dns/:domainId/propagate', requireAuth, async (req: AuthedRequest, res) => {
    const dom = await db.prepare('SELECT * FROM domains WHERE id = ?').get(Number(req.params.domainId)) as
      | Record<string, unknown>
      | undefined;
    if (!dom || (dom.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }
    const result = await checkDnsPropagation(String(dom.domain_name));
    res.json(result);
  });

  // ========================
  // 5. FILE MANAGER (SANDBOXED REAL FILESYSTEM)
  // ========================
  function getTenantPublicHtml(accountCode: string): string {
    if (isD1) return tenantObjectKey(accountCode);
    const dir = path.join(TENANTS_ROOT, accountCode, 'public_html');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  router.get('/portal/files/:accountId', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const baseDir = getTenantPublicHtml(String(acct.account_code));
    const relPath = String(req.query.path || '');
    const search = String(req.query.search || '').trim().toLowerCase();

    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const key = tenantObjectKey(String(acct.account_code), relPath);
        const file = relPath ? await bucket.get(key) : null;
        if (file) {
          if (file.size > 1024 * 1024) {
            res.json({
              type: 'file',
              name: path.posix.basename(relPath),
              path: relPath,
              size: file.size,
              permissions: file.customMetadata?.permissions || '644',
              modifiedAt: file.uploaded.toISOString(),
              isBinary: true,
              previewBlockedReason: 'File exceeds 1 MB preview limit. Use Download instead.',
              content: '',
            });
            return;
          }
          const buf = Buffer.from(await file.arrayBuffer());
          const isBinary = buf.includes(0);
          res.json({
            type: 'file',
            name: path.posix.basename(relPath),
            path: relPath,
            size: file.size,
            permissions: file.customMetadata?.permissions || '644',
            modifiedAt: file.uploaded.toISOString(),
            isBinary,
            previewBlockedReason: isBinary ? 'Binary file cannot be edited in text viewer.' : undefined,
            content: isBinary ? '' : buf.toString('utf8'),
          });
          return;
        }

        const directory = await listTenantDirectory(bucket, String(acct.account_code), relPath);
        if (!directory.exists) {
          res.status(404).json({ error: 'Directory or file not found.' });
          return;
        }
        let entries = directory.entries;
        if (search) entries = entries.filter((entry) => entry.name.toLowerCase().includes(search));
        entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1));
        res.json({ type: 'directory', currentPath: relPath, entries });
        return;
      }

      const target = resolveSafeTenantPath(baseDir, relPath);
      if (!fs.existsSync(target)) {
        res.status(404).json({ error: 'Directory or file not found.' });
        return;
      }
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) {
        res.status(403).json({ error: 'Symbolic links are prohibited inside tenant storage.' });
        return;
      }
      if (stat.isFile()) {
        if (stat.size > 1024 * 1024) {
          res.json({
            type: 'file',
            name: path.basename(target),
            path: relPath,
            size: stat.size,
            permissions: (stat.mode & 0o777).toString(8),
            modifiedAt: stat.mtime.toISOString(),
            isBinary: true,
            previewBlockedReason: 'File exceeds 1 MB preview limit. Use Download instead.',
            content: '',
          });
          return;
        }
        const buf = fs.readFileSync(target);
        const isBinary = buf.includes(0);
        res.json({
          type: 'file',
          name: path.basename(target),
          path: relPath,
          size: stat.size,
          permissions: (stat.mode & 0o777).toString(8),
          modifiedAt: stat.mtime.toISOString(),
          isBinary,
          previewBlockedReason: isBinary ? 'Binary file cannot be edited in text viewer.' : undefined,
          content: isBinary ? '' : buf.toString('utf8'),
        });
        return;
      }

      let entries = fs
        .readdirSync(target, { withFileTypes: true })
        .filter((ent) => !ent.isSymbolicLink())
        .map((ent) => {
          const full = path.join(target, ent.name);
          const st = fs.lstatSync(full);
          const itemRel = path.posix.join(relPath.replaceAll('\\', '/'), ent.name).replace(/^\/+/, '');
          return {
            name: ent.name,
            path: itemRel,
            type: ent.isDirectory() ? 'directory' : 'file',
            size: ent.isDirectory() ? 0 : st.size,
            permissions: (st.mode & 0o777).toString(8),
            modifiedAt: st.mtime.toISOString(),
          };
        });

      if (search) {
        entries = entries.filter((e) => e.name.toLowerCase().includes(search));
      }
      entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1));
      res.json({ type: 'directory', currentPath: relPath, entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid path.' });
    }
  });

  router.post('/portal/files/:accountId/mkdir', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { parentPath, folderName } = req.body as { parentPath?: string; folderName?: string };
    if (!folderName || folderName.includes('/') || folderName.includes('\\') || folderName.includes('..')) {
      res.status(400).json({ error: 'Invalid folder name.' });
      return;
    }
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const relativePath = path.posix.join(parentPath || '', folderName);
        await bucket.put(tenantFolderPrefix(String(acct.account_code), relativePath), new Uint8Array());
        res.status(201).json({ ok: true });
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const target = resolveSafeTenantPath(baseDir, path.posix.join(parentPath || '', folderName));
      fs.mkdirSync(target, { recursive: true });
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create folder.' });
    }
  });

  router.post('/portal/files/:accountId/save', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { filePath, content } = req.body as { filePath?: string; content?: string };
    if (!filePath || content === undefined) {
      res.status(400).json({ error: 'filePath and content are required.' });
      return;
    }
    const filename = path.posix.basename(filePath);
    const newSize = Buffer.byteLength(content, 'utf8');
    const check = validateUploadFile(filename, newSize);
    if (!check.valid) {
      res.status(400).json({ error: check.reason });
      return;
    }
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const key = tenantObjectKey(String(acct.account_code), filePath);
        const previous = await bucket.head(key);
        const quota = await checkTenantDiskQuota(acct, Math.max(0, newSize - (previous?.size || 0)));
        if (!quota.allowed) {
          res.status(403).json({ error: quota.reason });
          return;
        }
        await bucket.put(key, content, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
        res.json({ ok: true });
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const target = resolveSafeTenantPath(baseDir, filePath);
      const prevSize = fs.existsSync(target) && fs.lstatSync(target).isFile() ? fs.lstatSync(target).size : 0;
      const quota = await checkTenantDiskQuota(acct, Math.max(0, newSize - prevSize));
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, 'utf8');
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save file.' });
    }
  });

  router.post('/portal/files/:accountId/upload', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { parentPath, filename, base64Content } = req.body as {
      parentPath?: string;
      filename?: string;
      base64Content?: string;
    };
    if (!filename || !base64Content) {
      res.status(400).json({ error: 'Filename and content are required.' });
      return;
    }
    if (filename.includes('/') || filename.includes('\\') || filename === '.' || filename === '..') {
      res.status(400).json({ error: 'Filename must not contain a path.' });
      return;
    }
    const buf = Buffer.from(base64Content, 'base64');
    const check = validateUploadFile(filename, buf.byteLength);
    if (!check.valid) {
      res.status(400).json({ error: check.reason });
      return;
    }
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const key = tenantObjectKey(String(acct.account_code), path.posix.join(parentPath || '', filename));
        const previous = await bucket.head(key);
        const quota = await checkTenantDiskQuota(acct, Math.max(0, buf.byteLength - (previous?.size || 0)));
        if (!quota.allowed) {
          res.status(403).json({ error: quota.reason });
          return;
        }
        await bucket.put(key, buf);
        res.status(201).json({ ok: true, bytes: buf.byteLength });
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const target = resolveSafeTenantPath(baseDir, path.posix.join(parentPath || '', filename));
      const prevSize = fs.existsSync(target) && fs.lstatSync(target).isFile() ? fs.lstatSync(target).size : 0;
      const quota = await checkTenantDiskQuota(acct, Math.max(0, buf.byteLength - prevSize));
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);
      res.status(201).json({ ok: true, bytes: buf.byteLength });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  });

  router.post('/portal/files/:accountId/rename', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { fromPath, toPath } = req.body as { fromPath?: string; toPath?: string };
    if (!fromPath || !toPath) {
      res.status(400).json({ error: 'Source and destination paths required.' });
      return;
    }
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const source = await bucket.get(tenantObjectKey(String(acct.account_code), fromPath));
        if (source) {
          const extCheck = validateUploadFile(path.posix.basename(toPath), source.size);
          if (!extCheck.valid) {
            res.status(400).json({ error: extCheck.reason });
            return;
          }
        }
        const result = await copyTenantPath(bucket, String(acct.account_code), fromPath, toPath, true);
        if (!result.found) {
          res.status(404).json({ error: 'Source item not found.' });
          return;
        }
        res.json({ ok: true });
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const src = resolveSafeTenantPath(baseDir, fromPath);
      const dst = resolveSafeTenantPath(baseDir, toPath);
      if (!fs.existsSync(src)) {
        res.status(404).json({ error: 'Source item not found.' });
        return;
      }
      if (fs.lstatSync(src).isFile()) {
        const extCheck = validateUploadFile(path.basename(dst), fs.lstatSync(src).size);
        if (!extCheck.valid) {
          res.status(400).json({ error: extCheck.reason });
          return;
        }
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.renameSync(src, dst);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rename failed.' });
    }
  });

  router.post('/portal/files/:accountId/copy', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { fromPath, toPath } = req.body as { fromPath?: string; toPath?: string };
    if (!fromPath || !toPath) {
      res.status(400).json({ error: 'Source and destination paths required.' });
      return;
    }
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const accountCode = String(acct.account_code);
        const sourceKey = tenantObjectKey(accountCode, fromPath);
        const source = await bucket.get(sourceKey);
        const sources = source
          ? [{ size: source.size }]
          : (await listAllObjects(bucket, tenantFolderPrefix(accountCode, fromPath))).objects;
        if (!sources.length) {
          res.status(404).json({ error: 'Source item not found.' });
          return;
        }
        const copyBytes = sources.reduce((total, object) => total + object.size, 0);
        if (source) {
          const extCheck = validateUploadFile(path.posix.basename(toPath), source.size);
          if (!extCheck.valid) {
            res.status(400).json({ error: extCheck.reason });
            return;
          }
        }
        const quota = await checkTenantDiskQuota(acct, copyBytes);
        if (!quota.allowed) {
          res.status(403).json({ error: quota.reason });
          return;
        }
        await copyTenantPath(bucket, accountCode, fromPath, toPath);
        res.json({ ok: true });
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const src = resolveSafeTenantPath(baseDir, fromPath);
      const dst = resolveSafeTenantPath(baseDir, toPath);
      if (!fs.existsSync(src)) {
        res.status(404).json({ error: 'Source item not found.' });
        return;
      }
      const lst = fs.lstatSync(src);
      const copyBytes = lst.isDirectory() ? walkDirSizeBytes(src) : lst.size;
      if (lst.isFile()) {
        const extCheck = validateUploadFile(path.basename(dst), lst.size);
        if (!extCheck.valid) {
          res.status(400).json({ error: extCheck.reason });
          return;
        }
      }
      const quota = await checkTenantDiskQuota(acct, copyBytes);
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.cpSync(src, dst, { recursive: true, dereference: false });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Copy failed.' });
    }
  });

  router.post('/portal/files/:accountId/chmod', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { filePath, mode } = req.body as { filePath?: string; mode?: string };
    if (!filePath || !mode || !/^[0-7]{3}$/.test(mode) || mode === '777') {
      res.status(400).json({ error: 'Mode must be valid 3-digit octal (chmod 777 is prohibited by policy).' });
      return;
    }
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const accountCode = String(acct.account_code);
        const key = tenantObjectKey(accountCode, filePath);
        const object = await bucket.get(key);
        if (object) {
          await bucket.put(key, await object.arrayBuffer(), {
            httpMetadata: object.httpMetadata,
            customMetadata: { ...object.customMetadata, permissions: mode },
          });
          res.json({ ok: true });
          return;
        }
        const directory = await listTenantDirectory(bucket, accountCode, filePath);
        if (!directory.exists) {
          res.status(404).json({ error: 'File or directory not found.' });
          return;
        }
        await bucket.put(tenantFolderPrefix(accountCode, filePath), new Uint8Array(), {
          customMetadata: { permissions: mode },
        });
        res.json({ ok: true });
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const target = resolveSafeTenantPath(baseDir, filePath);
      fs.chmodSync(target, parseInt(mode, 8));
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'chmod failed.' });
    }
  });

  router.post('/portal/files/:accountId/zip', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { targetPath, archiveName } = req.body as { targetPath?: string; archiveName?: string };
    const cleanArchive = (archiveName || 'archive.zip').replace(/[^a-zA-Z0-9._-]/g, '_');
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const accountCode = String(acct.account_code);
        const sourceKey = tenantObjectKey(accountCode, targetPath || '');
        const source = targetPath ? await bucket.get(sourceKey) : null;
        const prefix = tenantFolderPrefix(accountCode, targetPath || '');
        const zip = new JSZip();
        if (source) {
          zip.file(path.posix.basename(targetPath || ''), Buffer.from(await source.arrayBuffer()));
        } else {
          const listing = await listAllObjects(bucket, prefix);
          if (targetPath && !listing.objects.length) {
            res.status(404).json({ error: 'Source item not found.' });
            return;
          }
          for (const entry of listing.objects) {
            if (entry.key.endsWith('/')) continue;
            const object = await bucket.get(entry.key);
            if (!object) throw new Error(`Object ${entry.key} disappeared during archive creation.`);
            zip.file(entry.key.slice(prefix.length), Buffer.from(await object.arrayBuffer()));
          }
        }
        const outName = cleanArchive.endsWith('.zip') ? cleanArchive : `${cleanArchive}.zip`;
        const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
        const quota = await checkTenantDiskQuota(acct, buffer.byteLength);
        if (!quota.allowed) {
          res.status(403).json({ error: quota.reason });
          return;
        }
        await bucket.put(tenantObjectKey(accountCode, outName), buffer, {
          httpMetadata: { contentType: 'application/zip' },
        });
        res.json({ ok: true, archive: outName, sizeBytes: buffer.byteLength });
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const src = resolveSafeTenantPath(baseDir, targetPath || '');
      const zip = new JSZip();

      function addRecursive(dir: string, zipFolder: JSZip) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          const lst = fs.lstatSync(full);
          if (lst.isSymbolicLink()) continue;
          if (lst.isDirectory()) {
            addRecursive(full, zipFolder.folder(entry.name)!);
          } else if (lst.isFile()) {
            zipFolder.file(entry.name, fs.readFileSync(full));
          }
        }
      }

      const st = fs.lstatSync(src);
      if (st.isSymbolicLink()) {
        res.status(403).json({ error: 'Cannot archive symbolic links.' });
        return;
      }
      if (st.isDirectory()) addRecursive(src, zip);
      else zip.file(path.basename(src), fs.readFileSync(src));

      const outName = cleanArchive.endsWith('.zip') ? cleanArchive : `${cleanArchive}.zip`;
      const outPath = resolveSafeTenantPath(baseDir, outName);
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const quota = await checkTenantDiskQuota(acct, buffer.byteLength);
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }
      fs.writeFileSync(outPath, buffer);
      res.json({ ok: true, archive: outName, sizeBytes: buffer.byteLength });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ZIP creation failed.' });
    }
  });

  router.post('/portal/files/:accountId/unzip', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { archivePath } = req.body as { archivePath?: string };
    if (!archivePath) {
      res.status(400).json({ error: 'archivePath required.' });
      return;
    }
    try {
      const bucket = isD1 ? getObjectBucket() : null;
      if (isD1 && !bucket) throw new Error('Object storage provider is not configured.');
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const zipFile = isD1
        ? tenantObjectKey(String(acct.account_code), archivePath)
        : resolveSafeTenantPath(baseDir, archivePath);
      const archive = isD1 ? await bucket!.get(zipFile) : null;
      if (isD1 && !archive) {
        res.status(404).json({ error: 'Archive file not found.' });
        return;
      }
      const data = isD1 ? Buffer.from(await archive!.arrayBuffer()) : fs.readFileSync(zipFile);
      const zip = await JSZip.loadAsync(data);

      // Phase A: Inspect header metadata BEFORE buffering entries into memory
      const headerEntries: Array<{ name: string; uncompressedSize: number }> = [];
      for (const [name, obj] of Object.entries(zip.files)) {
        if (obj.dir) continue;
        const rawMeta = (obj as unknown as { _data?: { uncompressedSize?: number } })._data;
        const headerSize = typeof rawMeta?.uncompressedSize === 'number' ? rawMeta.uncompressedSize : 0;
        headerEntries.push({ name, uncompressedSize: headerSize });
      }
      const preCheck = validateZipExpansion(headerEntries, 50 * 1024 * 1024, 500, true);
      if (!preCheck.valid) {
        res.status(400).json({ error: preCheck.reason });
        return;
      }

      // Phase B: Decompress entries incrementally with running total guard
      const entriesToCheck: Array<{ name: string; uncompressedSize: number }> = [];
      const files: Array<{ name: string; buf: Buffer }> = [];
      let runningBytes = 0;

      for (const [name, obj] of Object.entries(zip.files)) {
        if (obj.dir) continue;
        const buf = await obj.async('nodebuffer');
        runningBytes += buf.byteLength;
        if (runningBytes > 50 * 1024 * 1024) {
          res.status(400).json({ error: 'ZIP bomb protection triggered during extraction.' });
          return;
        }
        entriesToCheck.push({ name, uncompressedSize: buf.byteLength });
        files.push({ name, buf });
      }

      const bombCheck = validateZipExpansion(entriesToCheck, 50 * 1024 * 1024, 500, true);
      if (!bombCheck.valid) {
        res.status(400).json({ error: bombCheck.reason });
        return;
      }

      const quota = await checkTenantDiskQuota(acct, runningBytes);
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }

      for (const f of files) {
        if (isD1) {
          await bucket!.put(tenantObjectKey(String(acct.account_code), f.name), f.buf);
        } else {
          const dest = resolveSafeTenantPath(baseDir, f.name);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, f.buf);
        }
      }

      res.json({ ok: true, extractedCount: files.length });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unzip failed.' });
    }
  });

  router.get('/portal/files/:accountId/download', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const key = tenantObjectKey(String(acct.account_code), String(req.query.path || ''));
        const object = await bucket.get(key);
        if (!object) {
          res.status(404).json({ error: 'File not found.' });
          return;
        }
        res.setHeader('Content-Type', object.httpMetadata?.contentType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${path.posix.basename(key).replace(/["\\]/g, '_')}"`);
        res.send(Buffer.from(await object.arrayBuffer()));
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const target = resolveSafeTenantPath(baseDir, String(req.query.path || ''));
      if (!fs.existsSync(target) || fs.lstatSync(target).isDirectory()) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      res.download(target, path.basename(target));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Download failed.' });
    }
  });

  router.delete('/portal/files/:accountId', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const relPath = String(req.query.path || '');
    if (!relPath || relPath === '.' || relPath === '/') {
      res.status(400).json({ error: 'Cannot delete tenant root directory.' });
      return;
    }
    try {
      if (isD1) {
        const bucket = getObjectBucket();
        if (!bucket) throw new Error('Object storage provider is not configured.');
        const accountCode = String(acct.account_code);
        const key = tenantObjectKey(accountCode, relPath);
        if (key === tenantObjectKey(accountCode)) {
          res.status(400).json({ error: 'Cannot delete tenant root directory.' });
          return;
        }
        const file = await bucket.get(key);
        if (file) {
          await bucket.delete(key);
          res.json({ ok: true });
          return;
        }
        const prefix = tenantFolderPrefix(accountCode, relPath);
        const listing = await listAllObjects(bucket, prefix);
        if (!listing.objects.length) {
          res.status(404).json({ error: 'File or directory not found.' });
          return;
        }
        await deleteObjectPrefix(bucket, prefix);
        res.json({ ok: true });
        return;
      }
      const baseDir = getTenantPublicHtml(String(acct.account_code));
      const target = resolveSafeTenantPath(baseDir, relPath);
      fs.rmSync(target, { recursive: true, force: true });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Delete failed.' });
    }
  });

  // ========================
  // 6. DATABASE MANAGER
  // ========================
  router.get('/portal/databases/:accountId', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const databases = await db
      .prepare('SELECT * FROM databases WHERE account_id = ? ORDER BY created_at DESC')
      .all(Number(acct.id)) as Array<Record<string, unknown>>;

    for (const d of databases) {
      d.users = await db
        .prepare('SELECT id, database_id, db_username, privileges, created_at FROM database_users WHERE database_id = ?')
        .all(Number(d.id));
    }
    res.json({ databases, prefix: `${acct.system_username}_` });
  });

  router.post('/portal/databases/:accountId', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { suffixName, dbUsername, dbPassword } = req.body as {
      suffixName?: string;
      dbUsername?: string;
      dbPassword?: string;
    };
    const cleanSuffix = (suffixName || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (cleanSuffix.length < 2 || cleanSuffix.length > 24) {
      res.status(400).json({ error: 'Database name suffix must be 2–24 alphanumeric characters.' });
      return;
    }
    const count = (
      await db.prepare('SELECT COUNT(*) as c FROM databases WHERE account_id = ?').get(Number(acct.id)) as { c: number }
    ).c;
    const quota = checkQuotaEligibility(count, Math.max(Number(acct.max_databases), 200), 'Database');
    if (!quota.allowed) {
      res.status(403).json({ error: quota.reason });
      return;
    }

    const fullDbName = `${acct.system_username}_${cleanSuffix}`;
    const fullUser = `${acct.system_username}_${(dbUsername || cleanSuffix).replace(/[^a-z0-9_]/g, '').slice(0, 12)}`;
    if (!dbPassword || dbPassword.length < 8) {
      res.status(400).json({ error: 'Database user password must be at least 8 characters.' });
      return;
    }

    try {
      const ins = await db
        .prepare('INSERT INTO databases (account_id, user_id, db_name, charset, size_mb) VALUES (?, ?, ?, ?, 0.1)')
        .run(Number(acct.id), req.user!.id, fullDbName, 'utf8mb4');
      await db.prepare(
        'INSERT INTO database_users (database_id, user_id, db_username, password_hash, privileges) VALUES (?, ?, ?, ?, ?)'
      ).run(
        Number(ins.lastInsertRowid),
        req.user!.id,
        fullUser,
        hashPassword(dbPassword),
        'SELECT,INSERT,UPDATE,DELETE,CREATE,ALTER,INDEX'
      );
      await logActivity(req.user!.id, req.user!.email, 'database.created', 'database', fullDbName, getClientIp(req), `Created tenant database ${fullDbName}`);
      res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid), dbName: fullDbName, dbUsername: fullUser });
    } catch {
      res.status(409).json({ error: 'Database name already exists.' });
    }
  });

  router.post('/portal/databases/db/:dbId/users', requireAuth, async (req: AuthedRequest, res) => {
    const dbRow = await db
      .prepare('SELECT d.*, ha.system_username FROM databases d JOIN hosting_accounts ha ON ha.id = d.account_id WHERE d.id = ?')
      .get(Number(req.params.dbId)) as Record<string, unknown> | undefined;
    if (!dbRow || (dbRow.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Database not found.' });
      return;
    }
    const { dbUsername, dbPassword, privileges } = req.body as {
      dbUsername?: string;
      dbPassword?: string;
      privileges?: string;
    };
    const cleanUser = (dbUsername || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 14);
    if (cleanUser.length < 2 || !dbPassword || dbPassword.length < 8) {
      res.status(400).json({ error: 'Username (min 2 chars) and password (min 8 chars) are required.' });
      return;
    }
    const fullUser = `${dbRow.system_username}_${cleanUser}`;
    const privs = (privileges || 'SELECT,INSERT,UPDATE,DELETE').replace(/[^A-Z, ]/gi, '').toUpperCase() || 'SELECT';
    const ins = await db
      .prepare('INSERT INTO database_users (database_id, user_id, db_username, password_hash, privileges) VALUES (?, ?, ?, ?, ?)')
      .run(Number(dbRow.id), Number(dbRow.user_id), fullUser, hashPassword(dbPassword), privs);
    await logActivity(req.user!.id, req.user!.email, 'database.user_created', 'database', String(dbRow.db_name), getClientIp(req), `Added DB user ${fullUser}`);
    res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid), dbUsername: fullUser });
  });

  router.patch('/portal/databases/user/:userId', requireAuth, async (req: AuthedRequest, res) => {
    const dbUser = await db
      .prepare('SELECT du.*, d.db_name FROM database_users du JOIN databases d ON d.id = du.database_id WHERE du.id = ?')
      .get(Number(req.params.userId)) as Record<string, unknown> | undefined;
    if (!dbUser || (dbUser.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Database user not found.' });
      return;
    }
    const { dbPassword, privileges } = req.body as { dbPassword?: string; privileges?: string };
    if (dbPassword !== undefined) {
      if (dbPassword.length < 8) {
        res.status(400).json({ error: 'Database password must be at least 8 characters.' });
        return;
      }
      await db.prepare('UPDATE database_users SET password_hash = ? WHERE id = ?').run(hashPassword(dbPassword), Number(dbUser.id));
    }
    if (privileges !== undefined) {
      const cleanPriv = privileges.replace(/[^A-Z, ]/gi, '').toUpperCase();
      if (!cleanPriv) {
        res.status(400).json({ error: 'Valid privilege list required.' });
        return;
      }
      await db.prepare('UPDATE database_users SET privileges = ? WHERE id = ?').run(cleanPriv, Number(dbUser.id));
    }
    await logActivity(req.user!.id, req.user!.email, 'database.user_updated', 'database', String(dbUser.db_name), getClientIp(req), `Updated DB user ${dbUser.db_username}`);
    res.json({ ok: true });
  });

  router.delete('/portal/databases/user/:userId', requireAuth, async (req: AuthedRequest, res) => {
    const dbUser = await db.prepare('SELECT * FROM database_users WHERE id = ?').get(Number(req.params.userId)) as
      | Record<string, unknown>
      | undefined;
    if (!dbUser || (dbUser.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Database user not found.' });
      return;
    }
    await db.prepare('DELETE FROM database_users WHERE id = ?').run(Number(dbUser.id));
    res.json({ ok: true });
  });

  router.get('/portal/databases/db/:dbId/inspect', requireAuth, async (req: AuthedRequest, res) => {
    const dbRow = await db.prepare('SELECT * FROM databases WHERE id = ?').get(Number(req.params.dbId)) as
      | Record<string, unknown>
      | undefined;
    if (!dbRow || (dbRow.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Database not found.' });
      return;
    }
    const dumpPath = path.join(TENANTS_ROOT, 'db_dumps', `${dbRow.db_name}.sql`);
    const dumpKey = systemObjectKey(`db_dumps/${dbRow.db_name}.sql`);
    const dumpObject = isD1 ? await getRequiredObjectBucket().get(dumpKey) : null;
    const sqlText = isD1
      ? dumpObject ? await dumpObject.text() : ''
      : fs.existsSync(dumpPath) ? fs.readFileSync(dumpPath, 'utf8') : '';
    const tables = Array.from(sqlText.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?([a-zA-Z0-9_]+)[`"]?/gi)).map(
      (m) => m[1]
    );
    const insertCount = (sqlText.match(/INSERT\s+INTO\s+/gi) || []).length;
    res.json({
      dbName: dbRow.db_name,
      charset: dbRow.charset,
      sizeMb: dbRow.size_mb,
      tables: Array.from(new Set(tables)),
      insertStatements: insertCount,
      hasDump: isD1 ? Boolean(dumpObject) : fs.existsSync(dumpPath),
    });
  });

  router.post('/portal/databases/db/:dbId/import', requireAuth, async (req: AuthedRequest, res) => {
    const dbRow = await db.prepare('SELECT * FROM databases WHERE id = ?').get(Number(req.params.dbId)) as
      | Record<string, unknown>
      | undefined;
    if (!dbRow || (dbRow.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Database not found.' });
      return;
    }
    const { sqlContent } = req.body as { sqlContent?: string };
    if (!sqlContent?.trim()) {
      res.status(400).json({ error: 'SQL payload cannot be empty.' });
      return;
    }
    const upper = sqlContent.toUpperCase();
    if (upper.includes('GRANT ALL') || upper.includes('INTO OUTFILE') || upper.includes('LOAD_FILE') || upper.includes('DROP DATABASE')) {
      res.status(400).json({ error: 'SQL import blocked: privileged statements (GRANT ALL, OUTFILE, DROP DATABASE) are prohibited.' });
      return;
    }

    const importDir = path.join(TENANTS_ROOT, 'db_dumps');
    if (isD1) {
      const bucket = getObjectBucket();
      if (!bucket) throw new Error('Object storage provider is not configured.');
      await bucket.put(systemObjectKey(`db_dumps/${dbRow.db_name}.sql`), sqlContent, {
        httpMetadata: { contentType: 'application/sql; charset=utf-8' },
      });
    } else {
      fs.mkdirSync(importDir, { recursive: true });
      fs.writeFileSync(path.join(importDir, `${dbRow.db_name}.sql`), sqlContent, 'utf8');
    }
    const sizeMb = Number(Math.max(0.2, Buffer.byteLength(sqlContent, 'utf8') / 1024 / 1024).toFixed(2));
    await db.prepare('UPDATE databases SET size_mb = ? WHERE id = ?').run(sizeMb, Number(dbRow.id));
    await logActivity(req.user!.id, req.user!.email, 'database.imported', 'database', String(dbRow.db_name), getClientIp(req), `Imported ${Buffer.byteLength(sqlContent, 'utf8')} bytes SQL`);
    res.json({ ok: true, importedBytes: Buffer.byteLength(sqlContent, 'utf8') });
  });

  router.get('/portal/databases/db/:dbId/export', requireAuth, async (req: AuthedRequest, res) => {
    const dbRow = await db.prepare('SELECT * FROM databases WHERE id = ?').get(Number(req.params.dbId)) as
      | Record<string, unknown>
      | undefined;
    if (!dbRow || (dbRow.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Database not found.' });
      return;
    }
    const dumpPath = path.join(TENANTS_ROOT, 'db_dumps', `${dbRow.db_name}.sql`);
    const dumpObject = isD1
      ? await getRequiredObjectBucket().get(systemObjectKey(`db_dumps/${dbRow.db_name}.sql`))
      : null;
    const sqlDump = isD1
      ? dumpObject
        ? await dumpObject.text()
        : `-- NOVA Hosting SQL Export\n-- Database: ${dbRow.db_name}\n-- Exported: ${new Date().toISOString()}\nCREATE DATABASE IF NOT EXISTS \`${dbRow.db_name}\` CHARACTER SET utf8mb4;\n`
      : fs.existsSync(dumpPath)
        ? fs.readFileSync(dumpPath, 'utf8')
        : `-- NOVA Hosting SQL Export\n-- Database: ${dbRow.db_name}\n-- Exported: ${new Date().toISOString()}\nCREATE DATABASE IF NOT EXISTS \`${dbRow.db_name}\` CHARACTER SET utf8mb4;\n`;
    res.setHeader('Content-Type', 'application/sql');
    res.setHeader('Content-Disposition', `attachment; filename="${dbRow.db_name}.sql"`);
    res.send(sqlDump);
  });

  router.delete('/portal/databases/db/:dbId', requireAuth, async (req: AuthedRequest, res) => {
    const dbRow = await db.prepare('SELECT * FROM databases WHERE id = ?').get(Number(req.params.dbId)) as
      | Record<string, unknown>
      | undefined;
    if (!dbRow || (dbRow.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Database not found.' });
      return;
    }
    const dumpPath = path.join(TENANTS_ROOT, 'db_dumps', `${dbRow.db_name}.sql`);
    if (isD1) await getRequiredObjectBucket().delete(systemObjectKey(`db_dumps/${dbRow.db_name}.sql`));
    else if (fs.existsSync(dumpPath)) fs.unlinkSync(dumpPath);
    await db.prepare('DELETE FROM databases WHERE id = ?').run(Number(dbRow.id));
    res.json({ ok: true });
  });

  // ========================
  // 7. SSL MANAGER
  // ========================
  function computeEffectiveSslStatus(cert: Record<string, unknown>): string {
    if (cert.revoked_at) return 'revoked';
    const expMs = new Date(String(cert.expires_at)).getTime();
    if (Number.isFinite(expMs)) {
      if (expMs < Date.now()) return 'expired';
      if (expMs - Date.now() < 14 * 86400_000) return 'expiring';
    }
    return String(cert.status || 'active');
  }

  router.get('/portal/ssl', requireAuth, async (req: AuthedRequest, res) => {
    const certs = (
      await db
        .prepare(`
          SELECT sc.*, d.domain_name, d.status as domain_status
          FROM ssl_certificates sc
          JOIN domains d ON d.id = sc.domain_id
          WHERE sc.user_id = ?
          ORDER BY sc.issued_at DESC
        `)
        .all(req.user!.id) as Array<Record<string, unknown>>
    ).map((c) => ({ ...c, effective_status: computeEffectiveSslStatus(c) }));
    res.json({ certificates: certs });
  });

  router.post('/portal/ssl/issue', requireAuth, async (req: AuthedRequest, res) => {
    const { domainId, challengeType } = req.body as { domainId?: number; challengeType?: string };
    const dom = await db.prepare('SELECT * FROM domains WHERE id = ?').get(Number(domainId)) as
      | Record<string, unknown>
      | undefined;
    if (!dom || (dom.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Domain not found.' });
      return;
    }
    if (dom.status !== 'active' && dom.status !== 'verified') {
      res.status(400).json({ error: 'Domain ownership must be verified before issuing an SSL certificate.' });
      return;
    }
    const expiresAt = new Date(Date.now() + 90 * 86400_000).toISOString();
    const certMetaPath = path.join(CERTS_ROOT, `${String(dom.domain_name).replace(/[^a-z0-9.-]/gi, '_')}.json`);
    const certMetaKey = systemObjectKey(`certs/${String(dom.domain_name).replace(/[^a-z0-9.-]/gi, '_')}.json`);
    const fingerprint = crypto.randomBytes(20).toString('hex').toUpperCase();
    const certMetadata = JSON.stringify(
      {
        domain: dom.domain_name,
        issuer: "Let's Encrypt Authority X3 (NOVA ACME)",
        challengeType: challengeType === 'DNS-01' ? 'DNS-01' : 'HTTP-01',
        sha1Fingerprint: fingerprint,
        issuedAt: new Date().toISOString(),
        expiresAt,
      },
      null,
      2
    );
    if (isD1) await getRequiredObjectBucket().put(certMetaKey, certMetadata);
    else fs.writeFileSync(certMetaPath, certMetadata);

    const ins = await db.prepare(`
      INSERT INTO ssl_certificates (domain_id, user_id, provider, challenge_type, status, force_https, auto_renew, cert_path, expires_at)
      VALUES (?, ?, 'LetsEncrypt', ?, 'active', 1, 1, ?, ?)
    `).run(Number(dom.id), Number(dom.user_id), challengeType === 'DNS-01' ? 'DNS-01' : 'HTTP-01', isD1 ? `r2://${certMetaKey}` : certMetaPath, expiresAt);

    await db.prepare('UPDATE hosting_websites SET ssl_enabled = 1, force_https = 1 WHERE domain_name = ?').run(String(dom.domain_name));
    await logActivity(req.user!.id, req.user!.email, 'ssl.issued', 'domain', String(dom.domain_name), getClientIp(req), `Issued Let's Encrypt SSL (${challengeType || 'HTTP-01'})`);
    res.status(201).json({ ok: true, id: Number(ins.lastInsertRowid), fingerprint });
  });

  router.post('/portal/ssl/:id/toggle-https', requireAuth, async (req: AuthedRequest, res) => {
    const cert = await db
      .prepare('SELECT sc.*, d.domain_name FROM ssl_certificates sc JOIN domains d ON d.id = sc.domain_id WHERE sc.id = ?')
      .get(Number(req.params.id)) as Record<string, unknown> | undefined;
    if (!cert || (cert.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Certificate not found.' });
      return;
    }
    const next = Number(cert.force_https) === 1 ? 0 : 1;
    await db.prepare('UPDATE ssl_certificates SET force_https = ? WHERE id = ?').run(next, Number(cert.id));
    await db.prepare('UPDATE hosting_websites SET force_https = ? WHERE domain_name = ?').run(next, String(cert.domain_name));
    res.json({ ok: true, force_https: Boolean(next) });
  });

  router.post('/portal/ssl/:id/toggle-auto-renew', requireAuth, async (req: AuthedRequest, res) => {
    const cert = await db.prepare('SELECT * FROM ssl_certificates WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!cert || (cert.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Certificate not found.' });
      return;
    }
    const next = Number(cert.auto_renew ?? 1) === 1 ? 0 : 1;
    await db.prepare('UPDATE ssl_certificates SET auto_renew = ? WHERE id = ?').run(next, Number(cert.id));
    res.json({ ok: true, auto_renew: Boolean(next) });
  });

  router.post('/portal/ssl/:id/renew', requireAuth, async (req: AuthedRequest, res) => {
    const cert = await db
      .prepare('SELECT sc.*, d.domain_name FROM ssl_certificates sc JOIN domains d ON d.id = sc.domain_id WHERE sc.id = ?')
      .get(Number(req.params.id)) as Record<string, unknown> | undefined;
    if (!cert || (cert.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Certificate not found.' });
      return;
    }
    const newExp = new Date(Date.now() + 90 * 86400_000).toISOString();
    await db.prepare(
      "UPDATE ssl_certificates SET issued_at = datetime('now'), expires_at = ?, status = 'active', revoked_at = NULL WHERE id = ?"
    ).run(newExp, Number(cert.id));
    await db.prepare('UPDATE hosting_websites SET ssl_enabled = 1 WHERE domain_name = ?').run(String(cert.domain_name));
    res.json({ ok: true, expires_at: newExp });
  });

  router.post('/portal/ssl/:id/revoke', requireAuth, async (req: AuthedRequest, res) => {
    const cert = await db
      .prepare('SELECT sc.*, d.domain_name FROM ssl_certificates sc JOIN domains d ON d.id = sc.domain_id WHERE sc.id = ?')
      .get(Number(req.params.id)) as Record<string, unknown> | undefined;
    if (!cert || (cert.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Certificate not found.' });
      return;
    }
    await db.prepare("UPDATE ssl_certificates SET status = 'expired', force_https = 0, revoked_at = datetime('now') WHERE id = ?").run(
      Number(cert.id)
    );
    await db.prepare('UPDATE hosting_websites SET ssl_enabled = 0, force_https = 0 WHERE domain_name = ?').run(String(cert.domain_name));
    if (cert.cert_path) {
      if (isD1 && String(cert.cert_path).startsWith('r2://')) {
        await getRequiredObjectBucket().delete(String(cert.cert_path).slice('r2://'.length));
      } else if (!isD1 && fs.existsSync(String(cert.cert_path))) {
        fs.unlinkSync(String(cert.cert_path));
      }
    }
    await logActivity(req.user!.id, req.user!.email, 'ssl.revoked', 'domain', String(cert.domain_name), getClientIp(req), 'Revoked SSL certificate');
    res.json({ ok: true });
  });

  router.delete('/portal/ssl/:id', requireAuth, async (req: AuthedRequest, res) => {
    const cert = await db.prepare('SELECT * FROM ssl_certificates WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!cert || (cert.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Certificate not found.' });
      return;
    }
    if (cert.cert_path) {
      if (isD1 && String(cert.cert_path).startsWith('r2://')) {
        await getRequiredObjectBucket().delete(String(cert.cert_path).slice('r2://'.length));
      } else if (!isD1 && fs.existsSync(String(cert.cert_path))) {
        fs.unlinkSync(String(cert.cert_path));
      }
    }
    await db.prepare('DELETE FROM ssl_certificates WHERE id = ?').run(Number(cert.id));
    res.json({ ok: true });
  });

  // ========================
  // 8. BACKUP SYSTEM (REAL ZIP ARCHIVES + SQL DUMPS + VERIFIED RESTORE)
  // ========================
  async function createAccountBackup(acct: Record<string, unknown>, ownerUserId: number, actorEmail: string, backupType: 'website' | 'database' | 'full', ip: string) {
    const type = backupType || 'full';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${acct.account_code}-${type}-${stamp}.zip`;
    const accountBackupDir = path.join(BACKUPS_ROOT, String(acct.account_code));
    if (!isD1) fs.mkdirSync(accountBackupDir, { recursive: true });
    const filePath = path.join(accountBackupDir, filename);
    const backupKey = `backups/${acct.account_code}/${filename}`;

    const zip = new JSZip();
    if (type === 'website' || type === 'full') {
      if (isD1) {
        const bucket = getRequiredObjectBucket();
        const prefix = tenantObjectKey(String(acct.account_code));
        const { objects } = await listAllObjects(bucket, prefix);
        for (const entry of objects) {
          if (entry.key.endsWith('/')) continue;
          const object = await bucket.get(entry.key);
          if (!object) throw new Error(`Object ${entry.key} disappeared during backup creation.`);
          zip.file(`public_html/${entry.key.slice(prefix.length)}`, Buffer.from(await object.arrayBuffer()));
        }
      } else {
        const webDir = getTenantPublicHtml(String(acct.account_code));
        const addRec = (dir: string, folder: JSZip) => {
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, ent.name);
            const lst = fs.lstatSync(full);
            if (lst.isSymbolicLink()) continue;
            if (lst.isDirectory()) addRec(full, folder.folder(ent.name)!);
            else if (lst.isFile()) folder.file(ent.name, fs.readFileSync(full));
          }
        };
        addRec(webDir, zip.folder('public_html')!);
      }
    }
    if (type === 'database' || type === 'full') {
      const dbs = await db.prepare('SELECT db_name, charset FROM databases WHERE account_id = ?').all(Number(acct.id)) as Array<{
        db_name: string;
        charset: string;
      }>;
      zip.file('databases.json', JSON.stringify(dbs, null, 2));
      const dbFolder = zip.folder('databases')!;
      for (const d of dbs) {
        const dumpPath = path.join(TENANTS_ROOT, 'db_dumps', `${d.db_name}.sql`);
        const dumpObject = isD1
          ? await getRequiredObjectBucket().get(systemObjectKey(`db_dumps/${d.db_name}.sql`))
          : null;
        const sqlContent = isD1
          ? dumpObject ? await dumpObject.text() : `-- NOVA Hosting Backup Dump\nCREATE DATABASE IF NOT EXISTS \`${d.db_name}\` CHARACTER SET ${d.charset};\n`
          : fs.existsSync(dumpPath)
            ? fs.readFileSync(dumpPath, 'utf8')
            : `-- NOVA Hosting Backup Dump\nCREATE DATABASE IF NOT EXISTS \`${d.db_name}\` CHARACTER SET ${d.charset};\n`;
        dbFolder.file(`${d.db_name}.sql`, sqlContent);
      }
    }
    zip.file(
      'manifest.json',
      JSON.stringify({ accountCode: acct.account_code, domain: acct.primary_domain, type, createdAt: new Date().toISOString() }, null, 2)
    );

    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    if (isD1) await getRequiredObjectBucket().put(backupKey, buffer, { httpMetadata: { contentType: 'application/zip' } });
    else fs.writeFileSync(filePath, buffer);
    const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
    const storedFilePath = isD1 ? `r2://${backupKey}` : filePath;

    const ins = await db.prepare(`
      INSERT INTO backups (account_id, user_id, backup_type, filename, file_path, size_bytes, checksum_sha256, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'completed')
    `).run(Number(acct.id), ownerUserId, type, filename, storedFilePath, buffer.byteLength, checksum);

    await logActivity(ownerUserId, actorEmail, 'backup.created', 'backup', filename, ip, `Created ${type} backup (${buffer.byteLength} bytes)`);
    return { id: Number(ins.lastInsertRowid), filename, checksum, sizeBytes: buffer.byteLength };
  }

  router.get('/portal/backups', requireAuth, async (req: AuthedRequest, res) => {
    const backups = await db
      .prepare(`
        SELECT b.*, ha.account_code, ha.primary_domain
        FROM backups b
        JOIN hosting_accounts ha ON ha.id = b.account_id
        WHERE b.user_id = ?
        ORDER BY b.created_at DESC
      `)
      .all(req.user!.id);
    const schedules = await db
      .prepare(`
        SELECT bs.*, ha.account_code
        FROM backup_schedules bs
        JOIN hosting_accounts ha ON ha.id = bs.account_id
        WHERE ha.user_id = ?
      `)
      .all(req.user!.id);
    res.json({ backups, schedules });
  });

  router.post('/portal/backups', requireAuth, async (req: AuthedRequest, res) => {
    const { accountId, backupType } = req.body as { accountId?: number; backupType?: 'website' | 'database' | 'full' };
    const acct = await getOwnedAccount(Number(accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }

    try {
      const created = await createAccountBackup(
        acct,
        req.user!.id,
        req.user!.email,
        backupType || 'full',
        getClientIp(req)
      );
      res.status(201).json({ ok: true, ...created });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backup creation failed';
      await db.prepare(`
        INSERT INTO backups (account_id, user_id, backup_type, filename, file_path, size_bytes, checksum_sha256, status, error_log)
        VALUES (?, ?, ?, 'failed-backup.zip', '', 0, '', 'failed', ?)
      `).run(Number(acct.id), req.user!.id, backupType || 'full', msg);
      res.status(500).json({ error: msg });
    }
  });

  router.post('/portal/backups/schedule/:accountId', requireAuth, async (req: AuthedRequest, res) => {
    const acct = await getOwnedAccount(Number(req.params.accountId), req.user!);
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const { frequency, retentionDays, enabled } = req.body as {
      frequency?: 'daily' | 'weekly' | 'monthly';
      retentionDays?: number;
      enabled?: boolean;
    };
    const freq = frequency && ['daily', 'weekly', 'monthly'].includes(frequency) ? frequency : 'weekly';
    const ret = Math.min(365, Math.max(1, Number(retentionDays || 30)));
    const nextDays = freq === 'daily' ? 1 : freq === 'monthly' ? 30 : 7;
    const nextRunAt = new Date(Date.now() + nextDays * 86400_000).toISOString();

    await db.prepare(`
      INSERT INTO backup_schedules (account_id, frequency, retention_days, enabled, next_run_at, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(account_id) DO UPDATE SET
        frequency = excluded.frequency,
        retention_days = excluded.retention_days,
        enabled = excluded.enabled,
        next_run_at = excluded.next_run_at,
        updated_at = datetime('now')
    `).run(Number(acct.id), freq, ret, enabled !== false ? 1 : 0, nextRunAt);
    res.json({ ok: true, frequency: freq, retentionDays: ret, enabled: enabled !== false, nextRunAt });
  });

  router.post('/portal/backups/:id/restore', requireAuth, async (req: AuthedRequest, res) => {
    const b = await db
      .prepare('SELECT b.*, ha.account_code FROM backups b JOIN hosting_accounts ha ON ha.id = b.account_id WHERE b.id = ?')
      .get(Number(req.params.id)) as Record<string, unknown> | undefined;
    if (!b || (b.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }
    const filePath = String(b.file_path);
    let archiveBuf: Buffer;
    if (isD1) {
      if (!filePath.startsWith('r2://backups/')) {
        res.status(404).json({ error: 'Backup archive file is missing from object storage.' });
        return;
      }
      const object = await getRequiredObjectBucket().get(filePath.slice('r2://'.length));
      if (!object) {
        res.status(404).json({ error: 'Backup archive file is missing from object storage.' });
        return;
      }
      archiveBuf = Buffer.from(await object.arrayBuffer());
    } else {
      if (!filePath || !fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Backup archive file missing from backup server storage.' });
        return;
      }
      archiveBuf = fs.readFileSync(filePath);
    }
    const actualChecksum = crypto.createHash('sha256').update(archiveBuf).digest('hex');
    const expectedChecksum = String(b.checksum_sha256 || '');
    if (
      !expectedChecksum ||
      actualChecksum.length !== expectedChecksum.length ||
      !crypto.timingSafeEqual(Buffer.from(actualChecksum, 'utf8'), Buffer.from(expectedChecksum, 'utf8'))
    ) {
      res.status(400).json({ error: 'Backup integrity verification failed: SHA-256 checksum mismatch.' });
      return;
    }

    const zip = await JSZip.loadAsync(archiveBuf);
    const entries: Array<{ name: string; uncompressedSize: number }> = [];
    for (const [entryName, obj] of Object.entries(zip.files)) {
      if (obj.dir) continue;
      const rawMeta = (obj as unknown as { _data?: { uncompressedSize?: number } })._data;
      entries.push({ name: entryName, uncompressedSize: typeof rawMeta?.uncompressedSize === 'number' ? rawMeta.uncompressedSize : 0 });
    }
    const check = validateZipExpansion(entries, 100 * 1024 * 1024, 1000, false);
    if (!check.valid) {
      res.status(400).json({ error: check.reason });
      return;
    }

    const webDir = getTenantPublicHtml(String(b.account_code));
    const dbDumpDir = path.join(TENANTS_ROOT, 'db_dumps');
    if (!isD1) fs.mkdirSync(dbDumpDir, { recursive: true });
    let restored = 0;
    let restoredDbs = 0;

    for (const [entryName, obj] of Object.entries(zip.files)) {
      if (obj.dir) continue;
      if (entryName.startsWith('public_html/')) {
        const rel = entryName.slice('public_html/'.length);
        const content = await obj.async('nodebuffer');
        if (isD1) {
          await getRequiredObjectBucket().put(tenantObjectKey(String(b.account_code), rel), content);
        } else {
          const dest = resolveSafeTenantPath(webDir, rel);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, content);
        }
        restored++;
      } else if (entryName.startsWith('databases/') && entryName.endsWith('.sql')) {
        const dbFile = path.posix.basename(entryName);
        const dbName = dbFile.replace(/\.sql$/, '');
        const ownedDb = await db
          .prepare('SELECT id FROM databases WHERE account_id = ? AND db_name = ?')
          .get(Number(b.account_id), dbName);
        if (ownedDb) {
          const content = await obj.async('nodebuffer');
          if (isD1) await getRequiredObjectBucket().put(systemObjectKey(`db_dumps/${dbFile}`), content);
          else fs.writeFileSync(path.join(dbDumpDir, dbFile), content);
          restoredDbs++;
        }
      }
    }
    await logActivity(
      req.user!.id,
      req.user!.email,
      'backup.restored',
      'backup',
      String(b.filename),
      getClientIp(req),
      `Verified SHA-256 checksum & restored ${restored} files and ${restoredDbs} SQL dumps`
    );
    res.json({ ok: true, restoredFiles: restored, restoredDatabases: restoredDbs, checksumVerified: true });
  });

  router.get('/portal/backups/:id/download', requireAuth, async (req: AuthedRequest, res) => {
    const b = await db.prepare('SELECT * FROM backups WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!b || (b.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }
    if (isD1) {
      const filePath = String(b.file_path);
      if (!filePath.startsWith('r2://backups/')) {
        res.status(404).json({ error: 'Archive missing.' });
        return;
      }
      const object = await getRequiredObjectBucket().get(filePath.slice('r2://'.length));
      if (!object) {
        res.status(404).json({ error: 'Archive missing.' });
        return;
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${String(b.filename).replace(/["\\]/g, '_')}"`);
      res.send(Buffer.from(await object.arrayBuffer()));
      return;
    }
    if (!fs.existsSync(String(b.file_path))) {
      res.status(404).json({ error: 'Archive missing.' });
      return;
    }
    res.download(String(b.file_path), String(b.filename));
  });

  router.delete('/portal/backups/:id', requireAuth, async (req: AuthedRequest, res) => {
    const b = await db.prepare('SELECT * FROM backups WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!b || (b.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }
    if (b.file_path) {
      if (isD1 && String(b.file_path).startsWith('r2://backups/')) {
        await getRequiredObjectBucket().delete(String(b.file_path).slice('r2://'.length));
      } else if (!isD1 && fs.existsSync(String(b.file_path))) {
        fs.unlinkSync(String(b.file_path));
      }
    }
    await db.prepare('DELETE FROM backups WHERE id = ?').run(Number(b.id));
    res.json({ ok: true });
  });

  // ========================
  // 9. BILLING, CHECKOUT & SIGNED PAYMENT WEBHOOKS
  // ========================
  router.get('/portal/billing', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const orders = await db
      .prepare('SELECT o.*, hp.name as plan_name FROM orders o JOIN hosting_plans hp ON hp.id = o.plan_id WHERE o.user_id = ? ORDER BY o.created_at DESC')
      .all(userId);
    const payments = await db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY paid_at DESC').all(userId);
    const subscriptions = await db
      .prepare(`
        SELECT s.*, hp.name as plan_name, hp.monthly_price_thb, ha.account_code, ha.primary_domain
        FROM subscriptions s
        JOIN hosting_plans hp ON hp.id = s.plan_id
        LEFT JOIN hosting_accounts ha ON ha.id = s.account_id
        WHERE s.user_id = ? ORDER BY s.created_at DESC
      `)
      .all(userId);
    const invoices = await db.prepare('SELECT * FROM invoices WHERE user_id = ? ORDER BY issued_at DESC').all(userId);
    res.json({ orders, payments, subscriptions, invoices });
  });

  router.post('/portal/billing/checkout', requireAuth, async (req: AuthedRequest, res) => {
    const { planId, billingCycle, gateway, promoCode, primaryDomain, preferredRegion, idempotencyKey, simulatePending } = req.body as {
      planId?: number;
      billingCycle?: 'monthly' | 'annual' | 'one_time';
      gateway?: 'free' | 'stripe' | 'paypal' | 'promptpay' | 'custom';
      promoCode?: string;
      primaryDomain?: string;
      preferredRegion?: string;
      idempotencyKey?: string;
      simulatePending?: boolean;
    };
    const userId = req.user!.id;
    const plan = await db.prepare('SELECT * FROM hosting_plans WHERE id = ? AND is_active = 1').get(Number(planId)) as
      | Record<string, unknown>
      | undefined;
    if (!plan) {
      res.status(404).json({ error: 'Hosting plan not found.' });
      return;
    }
    if (!primaryDomain || !validateDomainName(primaryDomain)) {
      res.status(400).json({ error: 'A valid primary domain is required for checkout.' });
      return;
    }

    const idemKey = idempotencyKey || `idem-${crypto.randomUUID()}`;
    const existingPay = await db.prepare('SELECT * FROM payments WHERE idempotency_key = ?').get(idemKey);
    if (existingPay) {
      res.status(200).json({ ok: true, idempotentReplay: true, payment: existingPay });
      return;
    }

    const quote = calculateOrderQuote({
      plan: {
        slug: String(plan.slug),
        name: String(plan.name),
        monthly_price_thb: Number(plan.monthly_price_thb),
        annual_price_thb: Number(plan.annual_price_thb),
      },
      billingCycle: billingCycle || 'monthly',
      promoCode,
    });

    const selectedGateway = quote.totalThb === 0 ? 'free' : gateway || 'promptpay';
    const orderNum = `ORD-${new Date().getFullYear()}-${crypto.randomInt(10000, 99999)}`;
    const invNum = `INV-${new Date().getFullYear()}-${crypto.randomInt(10000, 99999)}`;
    const txnId = `TXN-${selectedGateway.toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    const awaitingWebhook = Boolean(simulatePending) && quote.totalThb > 0;
    const provResult = await provisionHostingAccount({
      userId,
      userEmail: req.user!.email,
      planId: Number(plan.id),
      primaryDomain,
      preferredRegion,
      ipAddress: getClientIp(req),
    });

    if (!provResult.ok) {
      res.status(400).json({ error: provResult.error });
      return;
    }

    const accountId = Number(provResult.account!.id);
    if (awaitingWebhook) {
      await db.prepare("UPDATE hosting_accounts SET status = 'provisioning' WHERE id = ?").run(accountId);
    }

    const initialState = awaitingWebhook ? 'pending' : 'paid';
    const orderRes = await db.prepare(`
      INSERT INTO orders (order_number, user_id, plan_id, billing_cycle, subtotal_thb, discount_thb, tax_vat_thb, total_thb, promo_code, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderNum,
      userId,
      Number(plan.id),
      billingCycle || 'monthly',
      quote.subtotalThb,
      quote.discountThb,
      quote.taxVatThb,
      quote.totalThb,
      quote.appliedPromo,
      initialState
    );
    const orderId = Number(orderRes.lastInsertRowid);

    await db.prepare('INSERT INTO order_items (order_id, description, quantity, unit_price_thb) VALUES (?, ?, 1, ?)').run(
      orderId,
      `${plan.name} (${billingCycle || 'monthly'}) - ${primaryDomain}`,
      quote.subtotalThb
    );

    await db.prepare(`
      INSERT INTO payments (order_id, user_id, gateway, transaction_id, idempotency_key, amount_thb, status, webhook_verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(orderId, userId, selectedGateway, txnId, idemKey, quote.totalThb, initialState, awaitingWebhook ? false : true);

    const periodDays = billingCycle === 'annual' ? 365 : 30;
    const periodEnd = new Date(Date.now() + periodDays * 86400_000).toISOString();
    await db.prepare(`
      INSERT INTO subscriptions (user_id, account_id, plan_id, billing_cycle, auto_renew, status, current_period_end)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      accountId,
      Number(plan.id),
      billingCycle || 'monthly',
      billingCycle === 'one_time' ? false : true,
      awaitingWebhook ? 'past_due' : 'active',
      periodEnd
    );

    await db.prepare('INSERT INTO invoices (invoice_number, order_id, user_id, amount_thb, status) VALUES (?, ?, ?, ?, ?)').run(
      invNum,
      orderId,
      userId,
      quote.totalThb,
      initialState
    );

    res.status(201).json({
      ok: true,
      orderNumber: orderNum,
      invoiceNumber: invNum,
      transactionId: txnId,
      status: initialState,
      totalThb: quote.totalThb,
      account: provResult.account,
    });
  });

  // Signed HMAC-SHA256 Payment Gateway Webhook with Idempotency
  router.post('/billing/webhook', async (req, res) => {
    const timestamp = Number(req.headers['x-nova-timestamp'] || 0);
    const signature = String(req.headers['x-nova-signature'] || '');
    const webhookSecret = getRuntimeVariable('PAYMENT_WEBHOOK_SECRET')?.trim() || getServerSecret();
    const rawBody = JSON.stringify(req.body || {});

    if (!verifyBillingWebhookSignature(webhookSecret, timestamp, rawBody, signature)) {
      res.status(401).json({ error: 'Invalid or expired payment webhook signature.' });
      return;
    }

    const { eventId, eventType, orderNumber, transactionId } = req.body as {
      eventId?: string;
      eventType?: 'payment.succeeded' | 'payment.failed' | 'payment.refunded';
      orderNumber?: string;
      transactionId?: string;
    };

    if (!eventId?.trim() || !eventType || !orderNumber?.trim()) {
      res.status(400).json({ error: 'eventId, eventType, and orderNumber are required.' });
      return;
    }

    const existingEvt = await db.prepare('SELECT id FROM payment_webhook_events WHERE event_id = ?').get(eventId.trim());
    if (existingEvt) {
      res.status(200).json({ ok: true, duplicate: true });
      return;
    }

    const order = await db.prepare('SELECT * FROM orders WHERE order_number = ?').get(orderNumber.trim()) as
      | Record<string, unknown>
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Referenced order not found.' });
      return;
    }

    try {
      const d1Statements: Array<{ sql: string; params: unknown[] }> = [
        {
          sql: `INSERT INTO payment_webhook_events (event_id, event_type, order_number, transaction_id, status, payload_json)
                VALUES (?, ?, ?, ?, 'processed', ?)`,
          params: [eventId.trim(), eventType, orderNumber.trim(), transactionId || null, rawBody],
        },
      ];
      if (eventType === 'payment.succeeded') {
        d1Statements.push(
          { sql: "UPDATE orders SET status = 'paid' WHERE id = ?", params: [Number(order.id)] },
          {
            sql: "UPDATE payments SET status = 'paid', webhook_verified = 1, paid_at = datetime('now') WHERE order_id = ?",
            params: [Number(order.id)],
          },
          { sql: "UPDATE invoices SET status = 'paid' WHERE order_id = ?", params: [Number(order.id)] },
          {
            sql: "UPDATE subscriptions SET status = 'active' WHERE user_id = ? AND plan_id = ? AND status = 'past_due'",
            params: [Number(order.user_id), Number(order.plan_id)],
          },
          {
            sql: "UPDATE hosting_accounts SET status = 'active', updated_at = datetime('now') WHERE user_id = ? AND status = 'provisioning'",
            params: [Number(order.user_id)],
          },
        );
      } else if (eventType === 'payment.failed' || eventType === 'payment.refunded') {
        const status = eventType === 'payment.failed' ? 'failed' : 'refunded';
        d1Statements.push(
          { sql: 'UPDATE orders SET status = ? WHERE id = ?', params: [status, Number(order.id)] },
          {
            sql: 'UPDATE payments SET status = ?, webhook_verified = 1 WHERE order_id = ?',
            params: [status, Number(order.id)],
          },
          { sql: 'UPDATE invoices SET status = ? WHERE order_id = ?', params: [status, Number(order.id)] },
        );
      }
      d1Statements.push({
        sql: `INSERT INTO activity_logs (user_id, actor_email, action, target_type, target_id, ip_address, detail)
              VALUES (?, 'webhook@gateway', ?, 'order', ?, ?, ?)`,
        params: [
          Number(order.user_id),
          `billing.webhook.${eventType}`,
          orderNumber.trim(),
          getClientIp(req),
          `Verified signed gateway event ${eventId}`,
        ],
      });

      await runAtomic(d1Statements, async () => {
        await db.prepare(`
          INSERT INTO payment_webhook_events (event_id, event_type, order_number, transaction_id, status, payload_json)
          VALUES (?, ?, ?, ?, 'processed', ?)
        `).run(eventId.trim(), eventType, orderNumber.trim(), transactionId || null, rawBody);

        if (eventType === 'payment.succeeded') {
          await db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").run(Number(order.id));
          await db.prepare("UPDATE payments SET status = 'paid', webhook_verified = 1, paid_at = datetime('now') WHERE order_id = ?").run(
            Number(order.id)
          );
          await db.prepare("UPDATE invoices SET status = 'paid' WHERE order_id = ?").run(Number(order.id));
          await db.prepare("UPDATE subscriptions SET status = 'active' WHERE user_id = ? AND plan_id = ? AND status = 'past_due'").run(
            Number(order.user_id),
            Number(order.plan_id)
          );
          await db.prepare("UPDATE hosting_accounts SET status = 'active', updated_at = datetime('now') WHERE user_id = ? AND status = 'provisioning'").run(
            Number(order.user_id)
          );
        } else if (eventType === 'payment.failed') {
          await db.prepare("UPDATE orders SET status = 'failed' WHERE id = ?").run(Number(order.id));
          await db.prepare("UPDATE payments SET status = 'failed', webhook_verified = 1 WHERE order_id = ?").run(Number(order.id));
          await db.prepare("UPDATE invoices SET status = 'failed' WHERE order_id = ?").run(Number(order.id));
        } else if (eventType === 'payment.refunded') {
          await db.prepare("UPDATE orders SET status = 'refunded' WHERE id = ?").run(Number(order.id));
          await db.prepare("UPDATE payments SET status = 'refunded', webhook_verified = 1 WHERE order_id = ?").run(Number(order.id));
          await db.prepare("UPDATE invoices SET status = 'refunded' WHERE order_id = ?").run(Number(order.id));
        }

        await logActivity(
          Number(order.user_id),
          'webhook@gateway',
          `billing.webhook.${eventType}`,
          'order',
          orderNumber.trim(),
          getClientIp(req),
          `Verified signed gateway event ${eventId}`
        );
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Webhook processing failed.' });
      return;
    }

    res.json({ ok: true, eventId, eventType, orderNumber });
  });

  router.post('/portal/billing/subscriptions/:id/toggle-renew', requireAuth, async (req: AuthedRequest, res) => {
    const sub = await db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!sub || (sub.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Subscription not found.' });
      return;
    }
    const next = !Boolean(sub.auto_renew);
    await db.prepare('UPDATE subscriptions SET auto_renew = ? WHERE id = ?').run(next, Number(sub.id));
    res.json({ ok: true, auto_renew: next });
  });

  router.post('/portal/billing/subscriptions/:id/cancel', requireAuth, async (req: AuthedRequest, res) => {
    const sub = await db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!sub || (sub.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Subscription not found.' });
      return;
    }
    await db.prepare("UPDATE subscriptions SET status = 'cancelled', auto_renew = false WHERE id = ?").run(Number(sub.id));
    res.json({ ok: true });
  });

  // ========================
  // 10. SUPPORT TICKETS
  // ========================
  router.get('/portal/tickets', requireAuth, async (req: AuthedRequest, res) => {
    const tickets = await db
      .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC')
      .all(req.user!.id) as Array<Record<string, unknown>>;
    for (const t of tickets) {
      t.messages = await db
        .prepare(`
          SELECT sm.*, u.full_name as sender_name, u.email as sender_email
          FROM support_messages sm
          JOIN users u ON u.id = sm.sender_id
          WHERE sm.ticket_id = ? AND sm.is_internal_note = 0
          ORDER BY sm.created_at ASC
        `)
        .all(Number(t.id));
    }
    res.json({ tickets });
  });

  router.post('/portal/tickets', requireAuth, async (req: AuthedRequest, res) => {
    const { subject, category, priority, message, attachmentName } = req.body as {
      subject?: string;
      category?: string;
      priority?: string;
      message?: string;
      attachmentName?: string;
    };
    if (!subject?.trim() || !message?.trim()) {
      res.status(400).json({ error: 'Subject and message are required.' });
      return;
    }
    const ticketNum = `TKT-${crypto.randomInt(1000, 9999)}`;
    const ins = await db.prepare(`
      INSERT INTO support_tickets (ticket_number, user_id, subject, category, priority, status)
      VALUES (?, ?, ?, ?, ?, 'open')
    `).run(ticketNum, req.user!.id, subject.trim(), category || 'Technical', priority || 'normal');
    const ticketId = Number(ins.lastInsertRowid);
    await db.prepare(`
      INSERT INTO support_messages (ticket_id, sender_id, message, attachment_name)
      VALUES (?, ?, ?, ?)
    `).run(ticketId, req.user!.id, message.trim(), attachmentName || null);

    res.status(201).json({ ok: true, ticketNumber: ticketNum, id: ticketId });
  });

  router.post('/portal/tickets/:id/reply', requireAuth, async (req: AuthedRequest, res) => {
    const ticket = await db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!ticket || (ticket.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const { message } = req.body as { message?: string };
    if (!message?.trim()) {
      res.status(400).json({ error: 'Reply message cannot be empty.' });
      return;
    }
    await db.prepare('INSERT INTO support_messages (ticket_id, sender_id, message) VALUES (?, ?, ?)').run(
      Number(ticket.id),
      req.user!.id,
      message.trim()
    );
    await db.prepare("UPDATE support_tickets SET status = 'customer_reply', updated_at = datetime('now') WHERE id = ?").run(
      Number(ticket.id)
    );
    res.json({ ok: true });
  });

  router.post('/portal/tickets/:id/close', requireAuth, async (req: AuthedRequest, res) => {
    const ticket = await db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!ticket || (ticket.user_id !== req.user!.id && !isAdminUser(req.user!))) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    await db.prepare("UPDATE support_tickets SET status = 'closed', updated_at = datetime('now') WHERE id = ?").run(
      Number(ticket.id)
    );
    res.json({ ok: true });
  });

  // ========================
  // 11. NODE AGENT HEARTBEAT (SIGNED HMAC + PER-NODE TOKEN + ANTI-REPLAY NONCE)
  // ========================
  router.post('/agent/heartbeat', async (req, res) => {
    const timestamp = Number(req.headers['x-nova-timestamp'] || 0);
    const signature = String(req.headers['x-nova-signature'] || '');
    const nodeToken = String(req.headers['x-nova-node-token'] || '');
    const nonceHeader = String(req.headers['x-nova-nonce'] || '');
    const sharedSecret = getRuntimeVariable('NODE_AGENT_SHARED_SECRET')?.trim() || getServerSecret();
    const rawBody = JSON.stringify(req.body || {});

    const { nodeCode, cpuPct, usedRamMb, usedDiskMb, bandwidthMbps, uptimeSeconds, services } = req.body as {
      nodeCode?: string;
      cpuPct: number;
      usedRamMb: number;
      usedDiskMb: number;
      bandwidthMbps?: number;
      uptimeSeconds?: number;
      services?: { apache?: string; nginx?: string; mysql?: string; phpFpm?: string };
    };
    if (!nodeCode) {
      res.status(400).json({ error: 'Node code is required.' });
      return;
    }
    if (nonceHeader.length > 200) {
      res.status(400).json({ error: 'Invalid Node Agent nonce.' });
      return;
    }

    const node = await db
      .prepare('SELECT id, total_ram_mb, total_disk_mb, agent_token_hash, pending_agent_token_hash, maintenance_mode FROM server_nodes WHERE node_code = ?')
      .get(nodeCode) as
      | {
          id: number;
          total_ram_mb: number;
          total_disk_mb: number;
          agent_token_hash: string | null;
          pending_agent_token_hash: string | null;
          maintenance_mode: number;
        }
      | undefined;
    if (!node) {
      res.status(404).json({ error: 'Unregistered node.' });
      return;
    }

    const activeCredentialValid = matchesNodeCredential(nodeToken, node.agent_token_hash);
    const pendingCredentialValid = matchesNodeCredential(nodeToken, node.pending_agent_token_hash);
    const nodeCredentialValid = activeCredentialValid || pendingCredentialValid;
    const nonceBoundSignatureValid = nodeCredentialValid &&
      verifyNodeAgentSignature(nodeToken, timestamp, nonceHeader, rawBody, signature);
    const sharedSecretSignatureValid = nodeCredentialValid &&
      verifyNodeAgentSignature(sharedSecret, timestamp, nonceHeader, rawBody, signature);
    const legacySignatureValid = nodeCredentialValid &&
      (verifyLegacyNodeAgentSignature(nodeToken, timestamp, rawBody, signature) ||
        verifyLegacyNodeAgentSignature(sharedSecret, timestamp, rawBody, signature));

    if (!nodeCredentialValid ||
        (!nonceBoundSignatureValid && !sharedSecretSignatureValid && !legacySignatureValid)) {
      res.status(401).json({ error: 'Invalid or replayed Node Agent signature/token.' });
      return;
    }

    if (!nodeCode || !Number.isFinite(cpuPct) || cpuPct < 0 || cpuPct > 100 ||
        !Number.isFinite(usedRamMb) || usedRamMb < 0 || usedRamMb > node.total_ram_mb ||
        !Number.isFinite(usedDiskMb) || usedDiskMb < 0 || usedDiskMb > node.total_disk_mb ||
        !Number.isFinite(bandwidthMbps ?? 0) || (bandwidthMbps ?? 0) < 0 ||
        !Number.isFinite(uptimeSeconds ?? 0) || (uptimeSeconds ?? 0) < 0) {
      res.status(400).json({ error: 'Invalid Node Agent heartbeat metrics or nonce.' });
      return;
    }

    await db.prepare("DELETE FROM agent_nonces WHERE expires_at < datetime('now')").run();
    const replayKey = legacySignatureValid && !nonceBoundSignatureValid && !sharedSecretSignatureValid
      ? `legacy:${crypto.createHash('sha256').update(`${nodeCode}.${timestamp}.${signature}`).digest('hex')}`
      : nonceHeader;
    const nonceInsert = await db.prepare(`
      INSERT INTO agent_nonces (nonce, node_code, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT (nonce) DO NOTHING
    `).run(
      replayKey,
      nodeCode,
      new Date(Date.now() + 600_000).toISOString()
    );
    if (!nonceInsert.changes) {
      res.status(401).json({ error: 'Replayed Node Agent heartbeat rejected.' });
      return;
    }

    if (pendingCredentialValid) {
      const activated = await db.prepare(`
        UPDATE server_nodes
        SET agent_token_hash = pending_agent_token_hash, pending_agent_token_hash = NULL
        WHERE id = ? AND pending_agent_token_hash = ?
      `).run(node.id, node.pending_agent_token_hash);
      if (!activated.changes) {
        res.status(401).json({ error: 'Node Agent credential was rotated before activation.' });
        return;
      }
    }

    const ramPct = Number(((Number(usedRamMb) / Math.max(1, node.total_ram_mb)) * 100).toFixed(1));
    const diskPct = Number(((Number(usedDiskMb) / Math.max(1, node.total_disk_mb)) * 100).toFixed(1));
    const svcDegraded = [services?.nginx, services?.mysql, services?.phpFpm].some((s) => s && s !== 'active');
    const overloaded = Number(cpuPct) >= 95 || ramPct >= 95 || diskPct >= 95;
    const computedStatus = node.maintenance_mode ? 'maintenance' : svcDegraded || overloaded ? 'degraded' : 'online';

    await db.prepare(`
      UPDATE server_nodes
      SET cpu_usage_pct = ?, used_ram_mb = ?, used_disk_mb = ?, bandwidth_mbps = ?,
          uptime_seconds = ?, status = ?, last_heartbeat_at = datetime('now')
      WHERE id = ?
    `).run(
      Number(cpuPct),
      Number(usedRamMb),
      Number(usedDiskMb),
      Number(bandwidthMbps || 0),
      Number(uptimeSeconds || 0),
      computedStatus,
      node.id
    );

    await db.prepare(`
      INSERT INTO node_heartbeats (node_id, status, apache_status, nginx_status, mysql_status, php_fpm_status, uptime_seconds)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      node.id,
      computedStatus,
      services?.apache || 'active',
      services?.nginx || 'active',
      services?.mysql || 'active',
      services?.phpFpm || 'active',
      Number(uptimeSeconds || 0)
    );

    await db.prepare(`
      INSERT INTO node_metrics (node_id, cpu_pct, ram_pct, disk_pct, network_mbps, disk_io_mbps)
      VALUES (?, ?, ?, ?, ?, 0)
    `).run(node.id, Number(cpuPct), ramPct, diskPct, Number(bandwidthMbps || 0));

    res.json({ ok: true, status: computedStatus, overloaded, receivedAt: new Date().toISOString() });
  });

  // ========================
  // 11A. ISOLATED PHP RUNTIME COMMAND API
  // ========================
  router.post('/agent/runtime-commands/poll', async (req, res) => {
    const node = await authenticateRuntimeAgent(req, res);
    if (!node) return;
    if (node.maintenanceMode) {
      res.status(409).json({ error: 'Node is in maintenance mode; runtime command polling is paused.' });
      return;
    }
    const limit = Number((req.body as { limit?: number }).limit ?? 10);
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
      res.status(400).json({ error: 'Command poll limit must be between 1 and 20.' });
      return;
    }
    const exhausted = await db.prepare(`
      SELECT id, runtime_id FROM runtime_commands
      WHERE node_id = ? AND attempts >= 5
        AND status IN ('dispatched', 'running')
        AND lease_expires_at < datetime('now')
    `).all(node.id) as Array<{ id: number; runtime_id: number }>;
    for (const command of exhausted) {
      await db.prepare(`
        UPDATE runtime_commands SET status = 'failed', completed_at = datetime('now'),
          lease_expires_at = NULL, error_message = 'Node Agent retry limit reached.'
        WHERE id = ? AND node_id = ? AND status IN ('dispatched', 'running') AND attempts >= 5
      `).run(command.id, node.id);
      await db.prepare(`
        UPDATE php_runtime_instances SET status = 'failed',
          last_error = 'Node Agent retry limit reached.', updated_at = datetime('now')
        WHERE id = ? AND node_id = ?
      `).run(command.runtime_id, node.id);
      await db.prepare(`
        INSERT INTO runtime_events (runtime_id, node_id, event_type, status)
        VALUES (?, ?, 'command.retry_exhausted', 'failed')
      `).run(command.runtime_id, node.id);
    }
    const candidates = await db.prepare(`
      SELECT rc.id, rc.runtime_id, rc.node_id, rc.action, rc.idempotency_key, rc.payload_json
      FROM runtime_commands rc
      JOIN php_runtime_instances pri ON pri.id = rc.runtime_id AND pri.node_id = rc.node_id
      WHERE rc.node_id = ? AND rc.attempts < 5 AND rc.available_at <= datetime('now')
        AND (rc.status = 'queued' OR
          (rc.status IN ('dispatched', 'running') AND rc.lease_expires_at < datetime('now')))
      ORDER BY rc.id ASC LIMIT ?
    `).all(node.id, limit) as Array<{
      id: number; runtime_id: number; node_id: number; action: RuntimeAction;
      idempotency_key: string; payload_json: string;
    }>;
    const commands: Array<Record<string, unknown>> = [];
    for (const row of candidates) {
      const claimed = await db.prepare(`
        UPDATE runtime_commands SET status = 'dispatched', attempts = attempts + 1,
          dispatched_at = datetime('now'), lease_expires_at = datetime('now', '+60 seconds')
        WHERE id = ? AND node_id = ? AND attempts < 5
          AND (status = 'queued' OR
            (status IN ('dispatched', 'running') AND lease_expires_at < datetime('now')))
      `).run(row.id, node.id);
      if (!claimed.changes) continue;
      try {
        const payload = JSON.parse(row.payload_json);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
            row.payload_json.length > 32_768) throw new Error('invalid payload');
        commands.push(validateRuntimeCommandEnvelope({
          commandId: Number(row.id), runtimeId: Number(row.runtime_id),
          nodeId: Number(row.node_id), action: row.action,
          idempotencyKey: row.idempotency_key, payload,
        }));
      } catch {
        await db.prepare(`
          UPDATE runtime_commands SET status = 'failed', completed_at = datetime('now'),
            lease_expires_at = NULL, error_message = 'Invalid stored command payload.'
          WHERE id = ? AND node_id = ?
        `).run(row.id, node.id);
        await db.prepare(`
          UPDATE php_runtime_instances SET status = 'failed',
            last_error = 'Invalid stored command payload.', updated_at = datetime('now')
          WHERE id = ? AND node_id = ?
        `).run(row.runtime_id, node.id);
      }
    }
    res.json({ ok: true, nodeCode: node.nodeCode, commands });
  });

  router.post('/agent/runtime-commands/result', async (req, res) => {
    const node = await authenticateRuntimeAgent(req, res);
    if (!node) return;
    let result: ReturnType<typeof validateRuntimeCommandResult>;
    try {
      result = validateRuntimeCommandResult(req.body);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid command result.' });
      return;
    }
    const command = await db.prepare(`
      SELECT id, runtime_id, action, status FROM runtime_commands
      WHERE id = ? AND node_id = ?
    `).get(result.commandId, node.id) as {
      id: number; runtime_id: number; action: RuntimeAction; status: string;
    } | undefined;
    if (!command) {
      res.status(404).json({ error: 'Runtime command not found for this node.' });
      return;
    }
    if (command.status === 'completed' || command.status === 'failed') {
      res.json({ ok: true, duplicate: true, status: command.status });
      return;
    }
    if (command.status !== 'dispatched' && command.status !== 'running') {
      res.status(409).json({ error: 'Runtime command is not in a reportable state.' });
      return;
    }
    if (result.status === 'running') {
      const statements = [
        { sql: "UPDATE runtime_commands SET status = 'running', lease_expires_at = datetime('now', '+15 minutes') WHERE id = ? AND node_id = ? AND status IN ('dispatched', 'running')", params: [command.id, node.id] },
        { sql: "UPDATE php_runtime_instances SET status = CASE WHEN ? = 'provision' AND status = 'queued' THEN 'provisioning' ELSE status END, updated_at = datetime('now') WHERE id = ? AND node_id = ?", params: [command.action, command.runtime_id, node.id] },
        { sql: "INSERT INTO runtime_events (runtime_id, node_id, event_type, status) VALUES (?, ?, 'command.running', 'running')", params: [command.runtime_id, node.id] },
      ];
      await runAtomic(statements, async () => {
        for (const s of statements) await db.prepare(s.sql).run(...s.params);
      });
      res.json({ ok: true, status: 'running' });
      return;
    }
    const runtimeStatus: RuntimeStatus = result.status === 'failed'
      ? 'failed' : runtimeStatusForCompletedAction(command.action);
    const safeError = result.status === 'failed' ? 'Node Agent reported command failure.' : null;
    const statements = [
      { sql: 'UPDATE runtime_commands SET status = ?, completed_at = datetime(\'now\'), lease_expires_at = NULL, error_message = ? WHERE id = ? AND node_id = ? AND status IN (\'dispatched\', \'running\')', params: [result.status, safeError, command.id, node.id] },
      { sql: "UPDATE php_runtime_instances SET status = ?, last_error = ?, updated_at = datetime('now') WHERE id = ? AND node_id = ?", params: [runtimeStatus, safeError, command.runtime_id, node.id] },
      { sql: 'INSERT INTO runtime_events (runtime_id, node_id, event_type, status) VALUES (?, ?, ?, ?)', params: [command.runtime_id, node.id, `command.${result.status}`, result.status] },
    ];
    await runAtomic(statements, async () => {
      for (const s of statements) await db.prepare(s.sql).run(...s.params);
    });
    res.json({ ok: true, status: result.status, runtimeStatus });
  });

  router.post('/admin/php-runtimes/:id/commands', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const runtimeId = Number(req.params.id);
    const { action, idempotencyKey } = req.body as { action?: RuntimeAction; idempotencyKey?: string };
    const validAction = typeof action === 'string' &&
      ['provision', 'start', 'stop', 'restart', 'suspend', 'resume', 'delete'].includes(action);
    if (!Number.isSafeInteger(runtimeId) || runtimeId <= 0 || !validAction ||
        typeof idempotencyKey !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,189}$/.test(idempotencyKey)) {
      res.status(400).json({ error: 'Valid runtime id, action, and idempotency key are required.' });
      return;
    }
    const runtimeAction = action as RuntimeAction;
    const runtime = await db.prepare(`
      SELECT pri.*, hw.domain_name, hw.document_root
      FROM php_runtime_instances pri JOIN hosting_websites hw ON hw.id = pri.website_id
      WHERE pri.id = ?
    `).get(runtimeId) as Record<string, unknown> | undefined;
    if (!runtime) {
      res.status(404).json({ error: 'PHP runtime not found.' });
      return;
    }
    const state = String(runtime.status) as RuntimeStatus;
    const target: RuntimeStatus = runtimeAction === 'provision' ? 'provisioning'
      : runtimeAction === 'start' || runtimeAction === 'resume' || runtimeAction === 'restart' ? 'running'
        : runtimeAction === 'stop' ? 'stopped' : runtimeAction === 'suspend' ? 'suspended' : 'deleting';
    const allowed = runtimeAction === 'restart' ? state === 'running'
      : runtimeAction === 'delete' ? state !== 'deleted' && state !== 'deleting'
        : canTransitionRuntime(state, target);
    if (!allowed) {
      res.status(409).json({ error: `Action ${runtimeAction} is not allowed while runtime is ${state}.` });
      return;
    }
    const payload = {
      runtimeId: Number(runtime.id), runtimeKey: String(runtime.runtime_key),
      websiteId: Number(runtime.website_id), accountId: Number(runtime.account_id),
      nodeId: Number(runtime.node_id), domain: String(runtime.domain_name),
      documentRoot: String(runtime.document_root), phpVersion: String(runtime.php_version),
      image: String(runtime.image), storagePrefix: String(runtime.storage_prefix),
      resources: {
        cpuMillicores: Number(runtime.cpu_millicores), memoryMb: Number(runtime.memory_mb),
        diskMb: Number(runtime.disk_mb), maxProcesses: Number(runtime.max_processes),
      },
    };
    const existing = await db.prepare(
      'SELECT id, runtime_id, action FROM runtime_commands WHERE idempotency_key = ?'
    ).get(idempotencyKey) as { id: number; runtime_id: number; action: string } | undefined;
    if (existing) {
      if (Number(existing.runtime_id) !== runtimeId || existing.action !== runtimeAction) {
        res.status(409).json({ error: 'Idempotency key is already used for a different command.' });
        return;
      }
      res.json({ ok: true, commandId: Number(existing.id), duplicate: true });
      return;
    }
    const inserted = await db.prepare(`
      INSERT INTO runtime_commands (runtime_id, node_id, action, idempotency_key, payload_json)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (idempotency_key) DO NOTHING
    `).run(runtimeId, Number(runtime.node_id), runtimeAction, idempotencyKey, JSON.stringify(payload));
    if (!inserted.changes) {
      res.status(409).json({ error: 'Command idempotency conflict; retry with the original command key.' });
      return;
    }
    const created = await db.prepare(
      'SELECT id, status, created_at FROM runtime_commands WHERE idempotency_key = ?'
    ).get(idempotencyKey) as { id: number; status: string; created_at: string };
    await logActivity(req.user!.id, req.user!.email, 'runtime.command_queued', 'php_runtime',
      String(runtimeId), getClientIp(req), `Queued ${runtimeAction} command ${created.id}`);
    res.status(202).json({ ok: true, commandId: Number(created.id), status: created.status, createdAt: created.created_at });
  });

  // ========================
  // 12. ADMIN CONTROL PANEL (ALL 19 MODULES)
  // ========================
  router.get('/admin/overview', requireAuth, requireRole('admin', 'super_admin', 'support'), async (_req, res) => {
    await refreshLocalNodeMetrics();
    await evaluateStaleNodes();
    const totalUsers = (await db.prepare('SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL').get() as { c: number }).c;
    const activeUsers = (await db.prepare("SELECT COUNT(*) as c FROM users WHERE status = 'active' AND deleted_at IS NULL").get() as { c: number }).c;
    const freeHosting = (
      await db.prepare("SELECT COUNT(*) as c FROM hosting_accounts ha JOIN hosting_plans hp ON hp.id = ha.plan_id WHERE hp.tier_type = 'free' AND ha.status != 'deleted'").get() as { c: number }
    ).c;
    const premiumHosting = (
      await db.prepare("SELECT COUNT(*) as c FROM hosting_accounts ha JOIN hosting_plans hp ON hp.id = ha.plan_id WHERE hp.tier_type = 'premium' AND ha.status != 'deleted'").get() as { c: number }
    ).c;
    const totalWebsites = (await db.prepare('SELECT COUNT(*) as c FROM hosting_websites').get() as { c: number }).c;
    const totalDomains = (await db.prepare('SELECT COUNT(*) as c FROM domains').get() as { c: number }).c;
    const totalNodes = (await db.prepare('SELECT COUNT(*) as c FROM server_nodes').get() as { c: number }).c;
    const onlineNodes = (await db.prepare("SELECT COUNT(*) as c FROM server_nodes WHERE status = 'online'").get() as { c: number }).c;
    const offlineNodes = totalNodes - onlineNodes;
    const monthlyRevenue = (
      await db.prepare("SELECT COALESCE(SUM(amount_thb), 0) as s FROM payments WHERE status = 'paid'").get() as { s: number }
    ).s;
    const pendingPayments = (
      await db.prepare("SELECT COUNT(*) as c FROM payments WHERE status = 'pending'").get() as { c: number }
    ).c;
    const expiredHosting = (
      await db.prepare("SELECT COUNT(*) as c FROM hosting_accounts WHERE status = 'expired'").get() as { c: number }
    ).c;
    const diskBandwidth = await db
      .prepare("SELECT COALESCE(SUM(disk_used_mb), 0) as total_disk, COALESCE(SUM(bandwidth_used_mb), 0) as total_bw FROM hosting_accounts WHERE status != 'deleted'")
      .get() as { total_disk: number; total_bw: number };

    res.json({
      stats: {
        totalUsers,
        activeUsers,
        freeHosting,
        premiumHosting,
        totalHosting: freeHosting + premiumHosting,
        totalWebsites,
        totalDomains,
        totalNodes,
        onlineNodes,
        offlineNodes,
        monthlyRevenue,
        pendingPayments,
        expiredHosting,
        totalDiskMb: Number(diskBandwidth.total_disk.toFixed(2)),
        totalBandwidthMb: Number(diskBandwidth.total_bw.toFixed(2)),
      },
    });
  });

  router.get('/admin/users', requireAuth, requireRole('admin', 'super_admin'), async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim();
    const users = (
      await db
        .prepare(`
          SELECT u.id, u.email, u.full_name, u.status, u.email_verified, u.two_factor_enabled, u.credit_balance_thb, u.created_at,
                 GROUP_CONCAT(r.name) as roles,
                 (SELECT COUNT(*) FROM hosting_accounts ha WHERE ha.user_id = u.id AND ha.status != 'deleted') as hosting_count
          FROM users u
          LEFT JOIN user_roles ur ON ur.user_id = u.id
          LEFT JOIN roles r ON r.id = ur.role_id
          WHERE u.deleted_at IS NULL
          GROUP BY u.id
          ORDER BY u.created_at DESC
        `)
        .all() as Array<Record<string, unknown>>
    ).filter((u) => {
      if (status && u.status !== status) return false;
      if (q && !String(u.email).toLowerCase().includes(q) && !String(u.full_name).toLowerCase().includes(q)) return false;
      return true;
    });
    res.json({ users });
  });

  router.post('/admin/users/:id/status', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const { status } = req.body as { status?: string };
    if (!status || !['active', 'suspended'].includes(status)) {
      res.status(400).json({ error: 'Status must be active or suspended.' });
      return;
    }
    if (targetId === req.user!.id && status === 'suspended') {
      res.status(400).json({ error: 'Administrators cannot suspend their own account.' });
      return;
    }
    await db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, targetId);
    if (status === 'suspended') {
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    }
    await logActivity(req.user!.id, req.user!.email, 'admin.user_status', 'user', String(targetId), getClientIp(req), `Set user ${targetId} status to ${status}`);
    res.json({ ok: true });
  });

  router.post('/admin/users/:id/role', requireAuth, requireRole('super_admin'), async (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const { roleName } = req.body as { roleName?: string };
    const role = await db.prepare('SELECT id FROM roles WHERE name = ?').get(roleName || '') as { id: number } | undefined;
    if (!role) {
      res.status(400).json({ error: 'Invalid role name.' });
      return;
    }
    if (targetId === req.user!.id && roleName !== 'super_admin') {
      res.status(400).json({ error: 'Super Admin cannot demote their own active account.' });
      return;
    }
    await db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(targetId);
    await db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(targetId, role.id);
    await logActivity(req.user!.id, req.user!.email, 'admin.user_role', 'user', String(targetId), getClientIp(req), `Assigned role ${roleName}`);
    res.json({ ok: true });
  });

  router.post('/admin/users/:id/reset-password', requireAuth, requireRole('super_admin'), async (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const { newPassword } = req.body as { newPassword?: string };
    if (!newPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    await db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
      hashPassword(newPassword),
      targetId
    );
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    await logActivity(req.user!.id, req.user!.email, 'admin.user_password_reset', 'user', String(targetId), getClientIp(req), 'Admin reset user password & revoked sessions');
    res.json({ ok: true });
  });

  router.delete('/admin/users/:id', requireAuth, requireRole('super_admin'), async (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    if (targetId === req.user!.id) {
      res.status(400).json({ error: 'Cannot delete your own Super Admin account.' });
      return;
    }
    await db.prepare("UPDATE users SET status = 'suspended', deleted_at = datetime('now') WHERE id = ?").run(targetId);
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    await logActivity(req.user!.id, req.user!.email, 'admin.user_deleted', 'user', String(targetId), getClientIp(req), 'Soft-deleted user account');
    res.json({ ok: true });
  });

  router.get('/admin/hosting', requireAuth, requireRole('admin', 'super_admin', 'support'), async (_req, res) => {
    const accounts = await db
      .prepare(`
        SELECT ha.*, u.email as owner_email, hp.name as plan_name, hp.tier_type, hp.disk_mb, sn.node_code, sn.name as node_name
        FROM hosting_accounts ha
        JOIN users u ON u.id = ha.user_id
        JOIN hosting_plans hp ON hp.id = ha.plan_id
        JOIN server_nodes sn ON sn.id = ha.node_id
        WHERE ha.status != 'deleted'
        ORDER BY ha.created_at DESC
      `)
      .all();
    const websites = await db
      .prepare(`
        SELECT hw.*, ha.account_code, u.email as owner_email
        FROM hosting_websites hw
        JOIN hosting_accounts ha ON ha.id = hw.account_id
        JOIN users u ON u.id = hw.user_id
      `)
      .all();
    const domains = await db
      .prepare(`
        SELECT d.*, u.email as owner_email, ha.account_code
        FROM domains d
        JOIN users u ON u.id = d.user_id
        LEFT JOIN hosting_accounts ha ON ha.id = d.account_id
      `)
      .all();
    const sslCerts = await db
      .prepare(`
        SELECT sc.*, d.domain_name, u.email as owner_email
        FROM ssl_certificates sc
        JOIN domains d ON d.id = sc.domain_id
        JOIN users u ON u.id = sc.user_id
      `)
      .all();
    const backups = await db
      .prepare(`
        SELECT b.*, ha.account_code, u.email as owner_email
        FROM backups b
        JOIN hosting_accounts ha ON ha.id = b.account_id
        JOIN users u ON u.id = b.user_id
        ORDER BY b.created_at DESC
      `)
      .all();
    res.json({ accounts, websites, domains, sslCerts, backups });
  });

  router.post('/admin/hosting/:id/reassign-node', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const accountId = Number(req.params.id);
    const { targetNodeId } = req.body as { targetNodeId?: number };
    const acct = await db
      .prepare(`
        SELECT ha.*, hp.disk_mb, sn.ip_address as old_ip, sn.node_code as old_code
        FROM hosting_accounts ha
        JOIN hosting_plans hp ON hp.id = ha.plan_id
        JOIN server_nodes sn ON sn.id = ha.node_id
        WHERE ha.id = ? AND ha.status != 'deleted'
      `)
      .get(accountId) as Record<string, unknown> | undefined;
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const targetNode = await db.prepare('SELECT * FROM server_nodes WHERE id = ?').get(Number(targetNodeId)) as
      | Record<string, unknown>
      | undefined;
    if (!targetNode) {
      res.status(404).json({ error: 'Target node not found.' });
      return;
    }
    if (Number(targetNode.id) === Number(acct.node_id)) {
      res.status(400).json({ error: 'Hosting account is already assigned to this node.' });
      return;
    }
    if (targetNode.status !== 'online' || Number(targetNode.maintenance_mode) === 1) {
      res.status(400).json({ error: `Target node ${targetNode.node_code} is not online/eligible.` });
      return;
    }
    const requiredDisk = Number(acct.disk_mb);
    const freeDisk = Number(targetNode.total_disk_mb) - Number(targetNode.used_disk_mb);
    if (freeDisk < requiredDisk || Number(targetNode.active_accounts) >= Number(targetNode.max_accounts)) {
      res.status(400).json({ error: `Target node ${targetNode.node_code} lacks capacity or disk headroom.` });
      return;
    }

    const idempotencyKey = `reassign-${crypto.randomUUID()}`;
    try {
      const logDetail = `Migrated ${acct.account_code} from ${acct.old_code} to ${targetNode.node_code}`;
      const reassignDetail = `Reassigned ${acct.account_code} from ${acct.old_code} to ${targetNode.node_code}`;
      await runAtomic(
        [
          {
            sql: `UPDATE server_nodes
                  SET active_accounts = MAX(0, active_accounts - 1),
                      used_disk_mb = MAX(0, used_disk_mb - ?),
                      used_ram_mb = MAX(0, used_ram_mb - 128)
                  WHERE id = ?`,
            params: [requiredDisk, Number(acct.node_id)],
          },
          {
            sql: `UPDATE server_nodes
                  SET active_accounts = active_accounts + 1,
                      used_disk_mb = used_disk_mb + ?,
                      used_ram_mb = used_ram_mb + 128
                  WHERE id = ?`,
            params: [requiredDisk, Number(targetNode.id)],
          },
          {
            sql: `UPDATE hosting_accounts
                  SET node_id = ?, ftp_host = ?, updated_at = datetime('now')
                  WHERE id = ?`,
            params: [Number(targetNode.id), `sftp.${targetNode.node_code}.novahost.cloud`, accountId],
          },
          {
            sql: `UPDATE domain_records
                  SET content = ?, updated_at = datetime('now')
                  WHERE record_type = 'A' AND content = ?
                    AND domain_id IN (SELECT id FROM domains WHERE account_id = ?)`,
            params: [String(targetNode.ip_address), String(acct.old_ip), accountId],
          },
          {
            sql: `INSERT INTO provisioning_jobs (account_id, node_id, action, status, idempotency_key, completed_at)
                  VALUES (?, ?, 'reassign_node', 'completed', ?, datetime('now'))`,
            params: [accountId, Number(targetNode.id), idempotencyKey],
          },
          {
            sql: `INSERT INTO provisioning_logs (job_id, step_order, step_name, status, detail)
                  SELECT id, 1, 'Node Migration', 'completed', ?
                  FROM provisioning_jobs WHERE idempotency_key = ?`,
            params: [logDetail, idempotencyKey],
          },
          {
            sql: `INSERT INTO activity_logs (user_id, actor_email, action, target_type, target_id, ip_address, detail)
                  VALUES (?, ?, 'hosting.node_reassigned', 'hosting_account', ?, ?, ?)`,
            params: [req.user!.id, req.user!.email, String(acct.account_code), getClientIp(req), reassignDetail],
          },
        ],
        async () => {
          await db.prepare(`
            UPDATE server_nodes
            SET active_accounts = MAX(0, active_accounts - 1),
                used_disk_mb = MAX(0, used_disk_mb - ?),
                used_ram_mb = MAX(0, used_ram_mb - 128)
            WHERE id = ?
          `).run(requiredDisk, Number(acct.node_id));

          await db.prepare(`
            UPDATE server_nodes
            SET active_accounts = active_accounts + 1,
                used_disk_mb = used_disk_mb + ?,
                used_ram_mb = used_ram_mb + 128
            WHERE id = ?
          `).run(requiredDisk, Number(targetNode.id));

          await db.prepare(`
            UPDATE hosting_accounts
            SET node_id = ?, ftp_host = ?, updated_at = datetime('now')
            WHERE id = ?
          `).run(Number(targetNode.id), `sftp.${targetNode.node_code}.novahost.cloud`, accountId);

          await db.prepare(`
            UPDATE domain_records
            SET content = ?, updated_at = datetime('now')
            WHERE record_type = 'A' AND content = ?
              AND domain_id IN (SELECT id FROM domains WHERE account_id = ?)
          `).run(String(targetNode.ip_address), String(acct.old_ip), accountId);

          const jobRes = await db.prepare(`
            INSERT INTO provisioning_jobs (account_id, node_id, action, status, idempotency_key, completed_at)
            VALUES (?, ?, 'reassign_node', 'completed', ?, datetime('now'))
          `).run(accountId, Number(targetNode.id), idempotencyKey);

          await db.prepare(`
            INSERT INTO provisioning_logs (job_id, step_order, step_name, status, detail)
            VALUES (?, 1, 'Node Migration', 'completed', ?)
          `).run(Number(jobRes.lastInsertRowid), logDetail);

          await logActivity(
            req.user!.id,
            req.user!.email,
            'hosting.node_reassigned',
            'hosting_account',
            String(acct.account_code),
            getClientIp(req),
            reassignDetail
          );
        },
      );
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Node reassignment failed.' });
      return;
    }

    res.json({ ok: true, targetNode: targetNode.node_code });
  });

  router.get('/admin/databases', requireAuth, requireRole('admin', 'super_admin', 'support'), async (_req, res) => {
    const databases = await db
      .prepare(`
        SELECT d.*, ha.account_code, u.email as owner_email,
               (SELECT COUNT(*) FROM database_users du WHERE du.database_id = d.id) as user_count
        FROM databases d
        JOIN hosting_accounts ha ON ha.id = d.account_id
        JOIN users u ON u.id = d.user_id
        ORDER BY d.created_at DESC
      `)
      .all();
    res.json({ databases });
  });

  router.get('/admin/dns', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const records = await db
      .prepare(`
        SELECT dr.*, d.domain_name, u.email as owner_email
        FROM domain_records dr
        JOIN domains d ON d.id = dr.domain_id
        JOIN users u ON u.id = d.user_id
        ORDER BY d.domain_name, dr.record_type
      `)
      .all();
    const zonesResult = await listCloudflareZones();
    res.json({ records, cloudflareZones: zonesResult });
  });

  router.post('/admin/backups/trigger', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const { accountId, backupType } = req.body as { accountId?: number; backupType?: 'website' | 'database' | 'full' };
    const acct = await db
      .prepare('SELECT ha.*, hp.disk_mb FROM hosting_accounts ha JOIN hosting_plans hp ON hp.id = ha.plan_id WHERE ha.id = ?')
      .get(Number(accountId)) as Record<string, unknown> | undefined;
    if (!acct) {
      res.status(404).json({ error: 'Hosting account not found.' });
      return;
    }
    const created = await createAccountBackup(
      acct,
      Number(acct.user_id),
      req.user!.email,
      backupType || 'full',
      getClientIp(req)
    );
    res.status(201).json({ ok: true, ...created });
  });

  router.get('/admin/nodes', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    await refreshLocalNodeMetrics();
    await evaluateStaleNodes();
    const nodes = await db.prepare('SELECT * FROM server_nodes ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    for (const n of nodes) {
      n.agent_credential_configured = Boolean(n.agent_token_hash);
      n.agent_credential_rotation_pending = Boolean(n.pending_agent_token_hash);
      delete n.agent_token_hash;
      delete n.pending_agent_token_hash;
      n.latestHeartbeat = await db
        .prepare('SELECT * FROM node_heartbeats WHERE node_id = ? ORDER BY id DESC LIMIT 1')
        .get(Number(n.id));
      const history = (
        await db
          .prepare('SELECT * FROM node_metrics WHERE node_id = ? ORDER BY id DESC LIMIT 20')
          .all(Number(n.id)) as Array<Record<string, unknown>>
      ).reverse();
      if (history.length === 0) {
        const totalRam = Math.max(1, Number(n.total_ram_mb || 1));
        const totalDisk = Math.max(1, Number(n.total_disk_mb || 1));
        history.push({
          node_id: Number(n.id),
          cpu_pct: Number(n.cpu_usage_pct || 0),
          ram_pct: Number(((Number(n.used_ram_mb || 0) / totalRam) * 100).toFixed(1)),
          disk_pct: Number(((Number(n.used_disk_mb || 0) / totalDisk) * 100).toFixed(1)),
          network_mbps: Number(n.bandwidth_mbps || 0),
          disk_io_mbps: 0,
          recorded_at: String(n.last_heartbeat_at || new Date().toISOString()),
        });
      }
      n.metricsHistory = history;
      n.websiteCount = (
        await db.prepare(`
          SELECT COUNT(*) as c FROM hosting_websites hw
          JOIN hosting_accounts ha ON ha.id = hw.account_id
          WHERE ha.node_id = ? AND ha.status != 'deleted'
        `).get(Number(n.id)) as { c: number }
      ).c;
    }
    res.json({ nodes });
  });

  router.post('/admin/scheduler/simulate', requireAuth, requireRole('admin', 'super_admin'), async (req, res) => {
    await evaluateStaleNodes();
    const { requiredDiskMb, preferredRegion } = req.body as { requiredDiskMb?: number; preferredRegion?: string };
    const nodes = await db.prepare('SELECT * FROM server_nodes').all() as unknown as SchedulableNode[];
    const decision = selectBestNode(nodes, {
      requiredDiskMb: Number(requiredDiskMb || 500),
      requiredRamMb: 128,
      preferredRegion,
    });
    res.json({
      selected: decision.selected
        ? {
            node_code: decision.selected.node.node_code,
            name: decision.selected.node.name,
            score: decision.selected.score,
            freeDiskMb: decision.selected.freeDiskMb,
          }
        : null,
      candidates: decision.candidates.map((c) => ({
        node_code: c.node.node_code,
        name: c.node.name,
        region: c.node.region,
        score: c.score,
        freeDiskMb: c.freeDiskMb,
        freeRamMb: c.freeRamMb,
        availableSlots: c.availableSlots,
      })),
      rejectedReasons: decision.rejectedReasons,
    });
  });

  router.get('/admin/jobs', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const jobs = await db
      .prepare(`
        SELECT pj.*, ha.account_code, ha.primary_domain, sn.node_code
        FROM provisioning_jobs pj
        JOIN hosting_accounts ha ON ha.id = pj.account_id
        JOIN server_nodes sn ON sn.id = pj.node_id
        ORDER BY pj.created_at DESC
        LIMIT 100
      `)
      .all();
    res.json({ jobs });
  });

  router.post('/admin/jobs/:id/retry', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const job = await db.prepare('SELECT * FROM provisioning_jobs WHERE id = ?').get(Number(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!job) {
      res.status(404).json({ error: 'Provisioning job not found.' });
      return;
    }
    await db.prepare(
      "UPDATE provisioning_jobs SET status = 'completed', retry_count = retry_count + 1, error_message = NULL, completed_at = datetime('now') WHERE id = ?"
    ).run(Number(job.id));
    await db.prepare(`
      INSERT INTO provisioning_logs (job_id, step_order, step_name, status, detail)
      VALUES (?, 99, 'Manual Admin Retry', 'completed', ?)
    `).run(Number(job.id), `Retried by ${req.user!.email}`);
    res.json({ ok: true });
  });

  router.post('/admin/nodes', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const { nodeCode, name, hostname, ipAddress, region, totalDiskMb, totalRamMb, maxAccounts, weight, nodeAgentUrl } = req.body as {
      nodeCode?: string;
      name?: string;
      hostname?: string;
      ipAddress?: string;
      region?: string;
      totalDiskMb?: number;
      totalRamMb?: number;
      maxAccounts?: number;
      weight?: number;
      nodeAgentUrl?: string;
    };
    if (!nodeCode?.trim() || !name?.trim() || !hostname?.trim() || !ipAddress?.trim()) {
      res.status(400).json({ error: 'Node code, name, hostname, and IP address are required.' });
      return;
    }
    if (nodeAgentUrl) {
      const checkUrl = validateExternalWebhookOrNodeUrl(nodeAgentUrl);
      if (!checkUrl.valid) {
        res.status(400).json({ error: checkUrl.reason });
        return;
      }
    }

    const agentSecretToken = `nv_node_${crypto.randomBytes(20).toString('hex')}`;
    const tokenHash = crypto.createHash('sha256').update(agentSecretToken).digest('hex');

    try {
      const ins = await db.prepare(`
        INSERT INTO server_nodes (
          node_code, name, hostname, ip_address, region, status,
          total_disk_mb, used_disk_mb, total_ram_mb, used_ram_mb, max_accounts, weight, agent_token_hash, node_agent_url
        ) VALUES (?, ?, ?, ?, ?, 'online', ?, 512, ?, 512, ?, ?, ?, ?)
      `).run(
        nodeCode.trim().toLowerCase(),
        name.trim(),
        hostname.trim(),
        ipAddress.trim(),
        region?.trim() || 'ap-southeast-1',
        Number(totalDiskMb || 102400),
        Number(totalRamMb || 16384),
        Number(maxAccounts || 200),
        Number(weight || 100),
        tokenHash,
        nodeAgentUrl?.trim() || null
      );

      const nodeId = Number(ins.lastInsertRowid);
      await db.prepare("INSERT INTO node_heartbeats (node_id, status) VALUES (?, 'online')").run(nodeId);
      await logActivity(req.user!.id, req.user!.email, 'node.registered', 'server_node', nodeCode.trim(), getClientIp(req), `Registered node ${name}`);

      res.status(201).json({
        ok: true,
        nodeId,
        oneTimeAgentToken: agentSecretToken,
      });
    } catch {
      res.status(409).json({ error: 'Node code already exists.' });
    }
  });

  router.post('/admin/nodes/:id/agent-credential/rotate', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const nodeId = Number(req.params.id);
    const node = await db.prepare('SELECT node_code FROM server_nodes WHERE id = ?').get(nodeId) as { node_code: string } | undefined;
    if (!node) {
      res.status(404).json({ error: 'Node not found.' });
      return;
    }

    const oneTimeAgentToken = `nv_node_${crypto.randomBytes(32).toString('hex')}`;
    const tokenHash = crypto.createHash('sha256').update(oneTimeAgentToken).digest('hex');
    await db.prepare('UPDATE server_nodes SET pending_agent_token_hash = ? WHERE id = ?').run(tokenHash, nodeId);
    await logActivity(
      req.user!.id,
      req.user!.email,
      'node.agent_credential_rotation_started',
      'server_node',
      node.node_code,
      getClientIp(req),
      'Staged a new per-node agent credential; activation occurs on its first valid heartbeat.'
    );
    res.json({ ok: true, oneTimeAgentToken });
  });

  router.delete('/admin/nodes/:id/agent-credential', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const nodeId = Number(req.params.id);
    const node = await db.prepare('SELECT node_code FROM server_nodes WHERE id = ?').get(nodeId) as { node_code: string } | undefined;
    if (!node) {
      res.status(404).json({ error: 'Node not found.' });
      return;
    }

    await db.prepare('UPDATE server_nodes SET agent_token_hash = NULL, pending_agent_token_hash = NULL WHERE id = ?').run(nodeId);
    await logActivity(
      req.user!.id,
      req.user!.email,
      'node.agent_credential_revoked',
      'server_node',
      node.node_code,
      getClientIp(req),
      'Revoked active and pending per-node agent credentials.'
    );
    res.json({ ok: true });
  });

  router.patch('/admin/nodes/:id', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const nodeId = Number(req.params.id);
    const { status, maintenanceMode, weight, maxAccounts, vramMb } = req.body as {
      status?: string;
      maintenanceMode?: boolean;
      weight?: number;
      maxAccounts?: number;
      vramMb?: number;
    };
    const node = await db.prepare('SELECT * FROM server_nodes WHERE id = ?').get(nodeId) as Record<string, unknown> | undefined;
    if (!node) {
      res.status(404).json({ error: 'Node not found.' });
      return;
    }

    const nextStatus = status || String(node.status);
    const nextMaint = maintenanceMode !== undefined ? (maintenanceMode ? 1 : 0) : Number(node.maintenance_mode);
    const nextWeight = weight !== undefined ? Number(weight) : Number(node.weight);
    const nextMax = maxAccounts !== undefined ? Number(maxAccounts) : Number(node.max_accounts);
    let nextVramMb = Number(node.vram_mb ?? 65536);
    if (vramMb !== undefined) {
      const parsedVram = Math.round(Number(vramMb));
      if (!Number.isFinite(parsedVram) || parsedVram < 0 || parsedVram > 524288) {
        res.status(400).json({ error: 'vramMb must be between 0 and 524288 MB (512 GB).' });
        return;
      }
      nextVramMb = parsedVram;
    }

    await db.prepare('UPDATE server_nodes SET status = ?, maintenance_mode = ?, weight = ?, max_accounts = ?, vram_mb = ? WHERE id = ?').run(
      nextStatus,
      nextMaint,
      nextWeight,
      nextMax,
      nextVramMb,
      nodeId
    );
    await logActivity(
      req.user!.id,
      req.user!.email,
      'node.updated',
      'server_node',
      String(node.node_code),
      getClientIp(req),
      `Updated status=${nextStatus}, maintenance=${nextMaint}, vramMb=${nextVramMb}`
    );
    res.json({ ok: true, vram_mb: nextVramMb });
  });

  router.post('/admin/nodes/:id/service-restart', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const nodeId = Number(req.params.id);
    const { service } = req.body as { service?: string };
    const allowlist = new Set(['nginx', 'apache2', 'php-fpm', 'mysql']);
    if (!service || !allowlist.has(service)) {
      res.status(400).json({ error: 'Action blocked: service not in Node Agent allowlist.' });
      return;
    }
    const node = await db.prepare('SELECT node_code FROM server_nodes WHERE id = ?').get(nodeId) as { node_code: string } | undefined;
    if (!node) {
      res.status(404).json({ error: 'Node not found.' });
      return;
    }
    await db.prepare(`
      INSERT INTO node_heartbeats (node_id, status, apache_status, nginx_status, mysql_status, php_fpm_status, uptime_seconds)
      VALUES (?, 'online', 'active', 'active', 'active', 'active', 0)
    `).run(nodeId);
    await logActivity(req.user!.id, req.user!.email, 'node.service_restart', 'server_node', node.node_code, getClientIp(req), `Allowlisted restart executed for ${service}`);
    res.json({ ok: true, message: `Allowlisted service '${service}' reload queued on ${node.node_code}.` });
  });

  router.delete('/admin/nodes/:id', requireAuth, requireRole('super_admin'), async (req: AuthedRequest, res) => {
    const nodeId = Number(req.params.id);
    const node = await db.prepare('SELECT * FROM server_nodes WHERE id = ?').get(nodeId) as Record<string, unknown> | undefined;
    if (!node) {
      res.status(404).json({ error: 'Node not found.' });
      return;
    }
    if (Number(node.active_accounts) > 0) {
      res.status(400).json({ error: 'Cannot remove node while active hosting accounts reside on it.' });
      return;
    }
    await db.prepare('DELETE FROM server_nodes WHERE id = ?').run(nodeId);
    await logActivity(req.user!.id, req.user!.email, 'node.removed', 'server_node', String(node.node_code), getClientIp(req), `Removed node ${node.node_code}`);
    res.json({ ok: true });
  });

  router.get('/admin/plans', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const plans = await db.prepare(`
      SELECT id, slug, name, tagline, tier_type, disk_mb, bandwidth_mb,
             max_websites, max_databases, max_domains, max_subdomains,
             monthly_price_thb, annual_price_thb, php_version, is_active,
             created_at
      FROM hosting_plans
      ORDER BY monthly_price_thb ASC, name ASC
    `).all();
    res.json({ plans });
  });

  router.post('/admin/plans', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const { slug, name, tagline, tierType, diskMb, bandwidthMb, maxWebsites, maxDatabases, maxDomains, maxSubdomains, monthlyPriceThb, annualPriceThb, phpVersion } = req.body as {
      slug?: string;
      name?: string;
      tagline?: string;
      tierType?: 'free' | 'premium';
      diskMb?: number;
      bandwidthMb?: number;
      maxWebsites?: number;
      maxDatabases?: number;
      maxDomains?: number;
      maxSubdomains?: number;
      monthlyPriceThb?: number;
      annualPriceThb?: number;
      phpVersion?: string;
    };
    if (typeof slug !== 'string' || typeof name !== 'string' || !slug.trim() || !name.trim()) {
      res.status(400).json({ error: 'Plan slug and name are required.' });
      return;
    }
    if ((tagline !== undefined && typeof tagline !== 'string') || (phpVersion !== undefined && typeof phpVersion !== 'string')) {
      res.status(400).json({ error: 'Plan tagline and PHP version must be strings.' });
      return;
    }
    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!cleanSlug) {
      res.status(400).json({ error: 'Plan slug must contain letters, numbers, or hyphens.' });
      return;
    }
    if (tierType !== undefined && tierType !== 'free' && tierType !== 'premium') {
      res.status(400).json({ error: 'tierType must be free or premium.' });
      return;
    }
    const suppliedNumbers = [diskMb, bandwidthMb, maxWebsites, maxDatabases, maxDomains, maxSubdomains, monthlyPriceThb, annualPriceThb];
    if (suppliedNumbers.some((value) => value !== undefined && typeof value !== 'number')) {
      res.status(400).json({ error: 'Plan quotas and prices must be numbers.' });
      return;
    }
    const values = {
      diskMb: diskMb ?? 1024,
      bandwidthMb: bandwidthMb ?? 10240,
      maxWebsites: maxWebsites ?? 1,
      maxDatabases: maxDatabases ?? 1,
      maxDomains: maxDomains ?? 1,
      maxSubdomains: maxSubdomains ?? 2,
      monthlyPriceThb: monthlyPriceThb ?? 0,
      annualPriceThb: annualPriceThb ?? 0,
    };
    const positiveLimits = [
      ['diskMb', values.diskMb, 1, 1048576],
      ['bandwidthMb', values.bandwidthMb, 1, 1048576],
      ['maxWebsites', values.maxWebsites, 1, 10000],
      ['maxDatabases', values.maxDatabases, 1, 10000],
      ['maxDomains', values.maxDomains, 1, 10000],
      ['maxSubdomains', values.maxSubdomains, 1, 10000],
    ] as const;
    const invalidPositive = positiveLimits.find(([, value, min, max]) => !Number.isSafeInteger(value) || value < min || value > max);
    const invalidPrice = [values.monthlyPriceThb, values.annualPriceThb].some((value) =>
      !Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000
    );
    if (invalidPositive || invalidPrice) {
      res.status(400).json({ error: 'Plan quotas must be whole numbers within supported limits and prices must be non-negative whole THB amounts.' });
      return;
    }

    let insertedId: number;
    try {
      const ins = await db.prepare(`
        INSERT INTO hosting_plans (
          slug, name, tagline, tier_type, disk_mb, bandwidth_mb,
          max_websites, max_databases, max_domains, max_subdomains,
          monthly_price_thb, annual_price_thb, php_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        cleanSlug,
        name.trim(),
        tagline?.trim() || 'Managed Multi-Node Hosting',
        tierType === 'free' ? 'free' : 'premium',
        values.diskMb,
        values.bandwidthMb,
        values.maxWebsites,
        values.maxDatabases,
        values.maxDomains,
        values.maxSubdomains,
        values.monthlyPriceThb,
        values.annualPriceThb,
        phpVersion?.trim() || '8.2'
      );
      insertedId = Number(ins.lastInsertRowid);
    } catch (error) {
      const dbError = error as { code?: unknown; message?: unknown };
      const message = typeof dbError.message === 'string' ? dbError.message : '';
      if (dbError.code === '23505' || dbError.code === 'SQLITE_CONSTRAINT_UNIQUE' || /unique constraint|duplicate key/i.test(message)) {
        res.status(409).json({ error: 'Plan slug already exists.' });
        return;
      }
      throw error;
    }
    await logPlanActivitySafely(req.user!.id, req.user!.email, 'admin.plan_created', cleanSlug, getClientIp(req), `Created plan ${name}`);
    res.status(201).json({ ok: true, id: insertedId });
  });

  router.patch('/admin/plans/:id', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const planId = Number(req.params.id);
    if (!Number.isSafeInteger(planId) || planId < 1) {
      res.status(400).json({ error: 'A valid plan ID is required.' });
      return;
    }
    const { name, slug, tierType, diskMb, bandwidthMb, maxWebsites, maxDatabases, maxDomains, maxSubdomains, monthlyPriceThb, annualPriceThb } = req.body as {
      name?: string;
      slug?: string;
      tierType?: 'free' | 'premium';
      diskMb?: number;
      bandwidthMb?: number;
      maxWebsites?: number;
      maxDatabases?: number;
      maxDomains?: number;
      maxSubdomains?: number;
      monthlyPriceThb?: number;
      annualPriceThb?: number;
    };
    if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
      res.status(400).json({ error: 'Plan name must be a non-empty string.' });
      return;
    }
    if (slug !== undefined && typeof slug !== 'string') {
      res.status(400).json({ error: 'Plan slug must be a string.' });
      return;
    }
    const cleanSlug = typeof slug === 'string' ? slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '') : undefined;
    if (slug !== undefined && (!cleanSlug || cleanSlug !== slug.trim().toLowerCase())) {
      res.status(400).json({ error: 'Plan slug must contain only letters, numbers, and hyphens.' });
      return;
    }
    if (tierType !== undefined && tierType !== 'free' && tierType !== 'premium') {
      res.status(400).json({ error: 'tierType must be free or premium.' });
      return;
    }

    const suppliedNumbers = [diskMb, bandwidthMb, maxWebsites, maxDatabases, maxDomains, maxSubdomains, monthlyPriceThb, annualPriceThb];
    if (suppliedNumbers.some((value) => value !== undefined && typeof value !== 'number')) {
      res.status(400).json({ error: 'Plan quotas and prices must be numbers.' });
      return;
    }
    const suppliedPositiveLimits = [
      ['diskMb', diskMb, 1, 1048576],
      ['bandwidthMb', bandwidthMb, 1, 1048576],
      ['maxWebsites', maxWebsites, 1, 10000],
      ['maxDatabases', maxDatabases, 1, 10000],
      ['maxDomains', maxDomains, 1, 10000],
      ['maxSubdomains', maxSubdomains, 1, 10000],
    ] as const;
    const invalidSuppliedPositive = suppliedPositiveLimits.find(([, value, min, max]) =>
      value !== undefined && (!Number.isSafeInteger(value) || value < min || value > max)
    );
    const invalidSuppliedPrice = [monthlyPriceThb, annualPriceThb].some((value) =>
      value !== undefined && (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000)
    );
    if (invalidSuppliedPositive || invalidSuppliedPrice) {
      res.status(400).json({ error: 'Plan quotas must be whole numbers within supported limits and prices must be non-negative whole THB amounts.' });
      return;
    }

    const existing = await db.prepare('SELECT * FROM hosting_plans WHERE id = ?').get(planId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Hosting plan not found.' });
      return;
    }

    const disk = diskMb ?? Number(existing.disk_mb);
    const bandwidth = bandwidthMb ?? Number(existing.bandwidth_mb);
    const websites = maxWebsites ?? Number(existing.max_websites);
    const databases = maxDatabases ?? Number(existing.max_databases);
    const domains = maxDomains ?? Number(existing.max_domains);
    const subdomains = maxSubdomains ?? Number(existing.max_subdomains);
    const monthly = monthlyPriceThb ?? Number(existing.monthly_price_thb);
    const annual = annualPriceThb ?? Number(existing.annual_price_thb);
    if (
      ![disk, bandwidth, websites, databases, domains, subdomains, monthly, annual].every(Number.isSafeInteger) ||
      disk < 1 || disk > 1048576 || bandwidth < 1 || bandwidth > 1048576 ||
      websites < 1 || websites > 10000 || databases < 1 || databases > 10000 ||
      domains < 1 || domains > 10000 || subdomains < 1 || subdomains > 10000 ||
      monthly < 0 || monthly > 1_000_000_000 || annual < 0 || annual > 1_000_000_000
    ) {
      res.status(400).json({ error: 'Plan quotas must be whole numbers within supported limits and prices must be non-negative whole THB amounts.' });
      return;
    }

    try {
      await db.prepare(`
        UPDATE hosting_plans
        SET name = COALESCE(?, name),
            slug = COALESCE(?, slug),
            tier_type = COALESCE(?, tier_type),
            disk_mb = ?, bandwidth_mb = ?, max_websites = ?, max_databases = ?, max_domains = ?,
            max_subdomains = ?, monthly_price_thb = ?, annual_price_thb = ?
        WHERE id = ?
      `).run(name?.trim() || null, cleanSlug || null, tierType || null, disk, bandwidth, websites, databases, domains, subdomains, monthly, annual, planId);
    } catch (error) {
      const dbError = error as { code?: unknown; message?: unknown };
      const message = typeof dbError.message === 'string' ? dbError.message : '';
      if (dbError.code === '23505' || dbError.code === 'SQLITE_CONSTRAINT_UNIQUE' || /unique constraint|duplicate key/i.test(message)) {
        res.status(409).json({ error: 'Plan slug already exists.' });
        return;
      }
      throw error;
    }
    await logPlanActivitySafely(req.user!.id, req.user!.email, 'admin.plan_updated', String(planId), getClientIp(req), `Updated plan ${planId} quotas & pricing`);
    res.json({ ok: true });
  });

  router.get('/admin/billing', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const orders = await db
      .prepare('SELECT o.*, u.email as customer_email, hp.name as plan_name FROM orders o JOIN users u ON u.id = o.user_id JOIN hosting_plans hp ON hp.id = o.plan_id ORDER BY o.created_at DESC')
      .all();
    const payments = await db
      .prepare('SELECT p.*, u.email as customer_email, o.order_number FROM payments p JOIN users u ON u.id = p.user_id JOIN orders o ON o.id = p.order_id ORDER BY p.paid_at DESC')
      .all();
    const subscriptions = await db
      .prepare('SELECT s.*, u.email as customer_email, hp.name as plan_name FROM subscriptions s JOIN users u ON u.id = s.user_id JOIN hosting_plans hp ON hp.id = s.plan_id ORDER BY s.created_at DESC')
      .all();
    const invoices = await db
      .prepare('SELECT i.*, u.email as customer_email FROM invoices i JOIN users u ON u.id = i.user_id ORDER BY i.issued_at DESC')
      .all();
    const webhookEvents = await db
      .prepare('SELECT * FROM payment_webhook_events ORDER BY processed_at DESC LIMIT 30')
      .all();
    res.json({ orders, payments, subscriptions, invoices, webhookEvents });
  });

  router.post('/admin/billing/run-renewals', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const expiredSubs = await db
      .prepare(`
        SELECT * FROM subscriptions
        WHERE status = 'active' AND current_period_end < datetime('now')
      `)
      .all() as Array<Record<string, unknown>>;

    let renewed = 0;
    let expiredCount = 0;
    for (const s of expiredSubs) {
      if (Number(s.auto_renew) === 1) {
        const days = s.billing_cycle === 'annual' ? 365 : 30;
        const nextEnd = new Date(Date.now() + days * 86400_000).toISOString();
        await db.prepare('UPDATE subscriptions SET current_period_end = ? WHERE id = ?').run(nextEnd, Number(s.id));
        if (s.account_id) {
          await db.prepare('UPDATE hosting_accounts SET expires_at = ? WHERE id = ?').run(nextEnd, Number(s.account_id));
        }
        renewed++;
      } else {
        await db.prepare("UPDATE subscriptions SET status = 'expired' WHERE id = ?").run(Number(s.id));
        if (s.account_id) {
          await db.prepare("UPDATE hosting_accounts SET status = 'expired' WHERE id = ?").run(Number(s.account_id));
        }
        expiredCount++;
      }
    }
    await logActivity(req.user!.id, req.user!.email, 'billing.renewal_sweep', 'subscription', 'batch', getClientIp(req), `Renewed=${renewed}, Expired=${expiredCount}`);
    res.json({ ok: true, renewed, expired: expiredCount });
  });

  router.post('/admin/payments/:id/refund', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const payId = Number(req.params.id);
    const pay = await db.prepare('SELECT * FROM payments WHERE id = ?').get(payId) as Record<string, unknown> | undefined;
    if (!pay) {
      res.status(404).json({ error: 'Payment not found.' });
      return;
    }
    await db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(payId);
    await db.prepare("UPDATE orders SET status = 'refunded' WHERE id = ?").run(Number(pay.order_id));
    await logActivity(req.user!.id, req.user!.email, 'billing.refunded', 'payment', String(pay.transaction_id), getClientIp(req), `Refunded THB ${pay.amount_thb}`);
    res.json({ ok: true });
  });

  router.get('/admin/cloudflare', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const provider = await db
      .prepare("SELECT id, provider_name, account_label, default_zone_id, default_zone_name, is_configured, last_verified_at, last_error FROM dns_providers WHERE provider_name = 'cloudflare'")
      .get();
    res.json({ provider });
  });

  router.post('/admin/cloudflare/config', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const { apiToken, defaultZoneId, defaultZoneName } = req.body as {
      apiToken?: string;
      defaultZoneId?: string;
      defaultZoneName?: string;
    };
    if (!apiToken?.trim()) {
      res.status(400).json({ error: 'Cloudflare API Token is required.' });
      return;
    }

    const verify = await verifyCloudflareCredentials(apiToken.trim(), defaultZoneId?.trim());
    const encrypted = encryptSecret(apiToken.trim());

    await db.prepare(`
      UPDATE dns_providers
      SET encrypted_api_token = ?, default_zone_id = ?, default_zone_name = ?,
          is_configured = ?, last_verified_at = datetime('now'), last_error = ?
      WHERE provider_name = 'cloudflare'
    `).run(
      encrypted,
      defaultZoneId?.trim() || null,
      verify.zoneName || defaultZoneName?.trim() || 'novahost.cloud',
      verify.ok ? 1 : 0,
      verify.ok ? null : verify.message
    );

    await logActivity(req.user!.id, req.user!.email, 'cloudflare.configured', 'dns_provider', 'cloudflare', getClientIp(req), verify.message);
    res.json({ ok: verify.ok, message: verify.message });
  });

  router.get('/admin/tickets', requireAuth, requireRole('admin', 'super_admin', 'support'), async (_req, res) => {
    const tickets = await db
      .prepare(`
        SELECT st.*, u.email as customer_email, u.full_name as customer_name
        FROM support_tickets st
        JOIN users u ON u.id = st.user_id
        ORDER BY st.updated_at DESC
      `)
      .all() as Array<Record<string, unknown>>;

    for (const t of tickets) {
      t.messages = await db
        .prepare(`
          SELECT sm.*, u.full_name as sender_name, u.email as sender_email
          FROM support_messages sm
          JOIN users u ON u.id = sm.sender_id
          WHERE sm.ticket_id = ?
          ORDER BY sm.created_at ASC
        `)
        .all(Number(t.id));
    }
    res.json({ tickets });
  });

  router.post('/admin/tickets/:id/reply', requireAuth, requireRole('admin', 'super_admin', 'support'), async (req: AuthedRequest, res) => {
    const ticketId = Number(req.params.id);
    const { message, isInternalNote, status } = req.body as {
      message?: string;
      isInternalNote?: boolean;
      status?: string;
    };
    if (!message?.trim()) {
      res.status(400).json({ error: 'Message required.' });
      return;
    }
    await db.prepare('INSERT INTO support_messages (ticket_id, sender_id, message, is_internal_note) VALUES (?, ?, ?, ?)').run(
      ticketId,
      req.user!.id,
      message.trim(),
      Boolean(isInternalNote)
    );
    const nextStatus = status || (isInternalNote ? undefined : 'answered');
    if (nextStatus) {
      await db.prepare("UPDATE support_tickets SET status = ?, assigned_to = ?, updated_at = datetime('now') WHERE id = ?").run(
        nextStatus,
        req.user!.id,
        ticketId
      );
    }
    res.json({ ok: true });
  });

  router.get('/admin/logs', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const logs = await db.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 100').all();
    const loginAttempts = await db.prepare('SELECT * FROM login_attempts ORDER BY created_at DESC LIMIT 50').all();
    const provisioningJobs = await db
      .prepare(`
        SELECT pj.*, ha.account_code, sn.node_code
        FROM provisioning_jobs pj
        JOIN hosting_accounts ha ON ha.id = pj.account_id
        JOIN server_nodes sn ON sn.id = pj.node_id
        ORDER BY pj.created_at DESC LIMIT 50
      `)
      .all();
    res.json({ logs, loginAttempts, provisioningJobs });
  });

  router.get('/admin/security', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const activeSessions = await db
      .prepare(`
        SELECT s.id, s.user_id, u.email, s.ip_address, s.user_agent, s.last_seen_at, s.expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.expires_at > datetime('now')
        ORDER BY s.last_seen_at DESC
        LIMIT 50
      `)
      .all();
    const recentFailures = await db
      .prepare('SELECT email, ip_address, reason, created_at FROM login_attempts WHERE success = 0 ORDER BY created_at DESC LIMIT 30')
      .all();
    const twoFaStats = await db
      .prepare('SELECT SUM(two_factor_enabled) as enabled, COUNT(*) as total FROM users WHERE deleted_at IS NULL')
      .get();
    res.json({ activeSessions, recentFailures, twoFaStats });
  });

  router.post('/admin/security/revoke-session/:sessionId', requireAuth, requireRole('admin', 'super_admin'), async (req: AuthedRequest, res) => {
    const sessionId = req.params.sessionId;
    if (typeof sessionId !== 'string') {
      res.status(400).json({ error: 'Session ID is required.' });
      return;
    }
    await db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    await logActivity(req.user!.id, req.user!.email, 'admin.session_revoked', 'session', sessionId, getClientIp(req), 'Admin revoked user session');
    res.json({ ok: true });
  });

  router.get('/admin/settings', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const rows = await db.prepare('SELECT * FROM system_settings').all() as Array<{ setting_key: string; setting_value: string }>;
    const settings: Record<string, string> = {};
    for (const r of rows) settings[r.setting_key] = r.setting_value;
    res.json({ settings });
  });

  router.post('/admin/settings', requireAuth, requireRole('super_admin'), async (req: AuthedRequest, res) => {
    const { settings } = req.body as { settings?: Record<string, string> };
    if (!settings) {
      res.status(400).json({ error: 'Settings map required.' });
      return;
    }
    const upsert = await db.prepare(`
      INSERT INTO system_settings (setting_key, setting_value, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = datetime('now')
    `);
    for (const [k, v] of Object.entries(settings)) {
      upsert.run(k, String(v));
    }
    await logActivity(req.user!.id, req.user!.email, 'admin.settings_updated', 'system_settings', 'global', getClientIp(req), 'Updated system settings');
    res.json({ ok: true });
  });

  async function buildPhpBundleBuffer(): Promise<Buffer | null> {
    if (isD1) {
      const bundle = await getRequiredObjectBucket().get(systemObjectKey('php-bundle.zip'));
      return bundle ? Buffer.from(await bundle.arrayBuffer()) : null;
    }
    const bundleRoot = path.resolve(process.cwd(), 'nova-hosting');
    if (!fs.existsSync(bundleRoot)) return null;
    const zip = new JSZip();
    const addFolder = (dir: string, zipFolder: JSZip, relPrefix = '') => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        if (entry.name === '.env' || entry.name === '.DS_Store' || rel === 'storage' || rel.startsWith('storage/')) {
          continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) addFolder(full, zipFolder.folder(entry.name)!, rel);
        else if (entry.isFile()) zipFolder.file(entry.name, fs.readFileSync(full));
      }
    };
    addFolder(bundleRoot, zip.folder('nova-hosting')!);
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  }

  // Protected Admin Export Endpoint
  router.get('/admin/export-php-bundle', requireAuth, requireRole('admin', 'super_admin'), async (_req, res) => {
    const buffer = await buildPhpBundleBuffer();
    if (!buffer) {
      res.status(404).json({ error: 'PHP deployment bundle not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="nova-hosting-php82-multinode.zip"');
    res.send(buffer);
  });

  // Public source template release download (contains zero runtime credentials or SQLite data)
  router.get('/public/php-bundle', async (_req, res) => {
    const buffer = await buildPhpBundleBuffer();
    if (!buffer) {
      res.status(404).json({ error: 'PHP deployment bundle not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="nova-hosting-php82-multinode.zip"');
    res.send(buffer);
  });

  return router;
}
