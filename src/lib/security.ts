import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ALLOWED_EXTENSIONS = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.json', '.txt', '.md', '.xml', '.svg',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff', '.woff2', '.php',
  '.sql', '.htaccess', '.env', '.yml', '.yaml', '.csv', '.zip',
]);

const BLOCKED_FILENAMES = new Set(['.ssh', 'authorized_keys', 'id_rsa', 'id_ed25519', 'shadow', 'passwd']);

export function resolveSafeTenantPath(baseDir: string, requestedRelPath: string): string {
  if (typeof requestedRelPath !== 'string') {
    throw new Error('Invalid path type.');
  }
  if (requestedRelPath.includes('\0')) {
    throw new Error('Invalid null byte in path.');
  }
  // Reject Windows drive-letter and UNC forms before resolve.
  const slashNormalized = requestedRelPath.replaceAll('\\', '/');
  if (/^[a-zA-Z]:/.test(slashNormalized) || slashNormalized.startsWith('//')) {
    throw new Error('Absolute paths are not allowed inside tenant sandbox.');
  }
  const resolvedBase = path.resolve(baseDir);
  const cleaned = slashNormalized.replace(/^\/+/, '');
  // Reject encoded parent-directory sequences that might appear in poorly decoded clients.
  if (/(^|\/)\.\.(%2f|%5c|\/|$)/i.test(cleaned) || /(%2e){2}/i.test(cleaned)) {
    throw new Error('Path traversal denied: encoded parent segment.');
  }
  const candidate = path.resolve(resolvedBase, cleaned || '.');

  if (candidate !== resolvedBase && !candidate.startsWith(resolvedBase + path.sep)) {
    throw new Error('Path traversal denied: target escapes tenant boundary.');
  }
  const baseName = path.basename(candidate).toLowerCase();
  if (BLOCKED_FILENAMES.has(baseName)) {
    throw new Error('Access to protected system filename is denied.');
  }

  // Symlink escape defense when tenant directory exists on disk
  if (fs.existsSync(resolvedBase)) {
    const realBase = fs.realpathSync(resolvedBase);
    const relFromBase = path.relative(resolvedBase, candidate);
    const segments = relFromBase ? relFromBase.split(path.sep).filter(Boolean) : [];

    let probe = resolvedBase;
    for (const seg of segments) {
      probe = path.join(probe, seg);
      if (fs.existsSync(probe)) {
        const lst = fs.lstatSync(probe);
        if (lst.isSymbolicLink()) {
          throw new Error('Symlink traversal denied inside tenant sandbox.');
        }
        const realProbe = fs.realpathSync(probe);
        if (realProbe !== realBase && !realProbe.startsWith(realBase + path.sep)) {
          throw new Error('Path traversal denied: resolved target escapes tenant boundary.');
        }
      }
    }
  }

  return candidate;
}

export function validateUploadFile(filename: string, sizeBytes: number, maxBytes = 10 * 1024 * 1024): {
  valid: boolean;
  reason?: string;
} {
  if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\') || filename.includes('\0')) {
    return { valid: false, reason: 'Invalid filename.' };
  }
  if (BLOCKED_FILENAMES.has(filename.toLowerCase())) {
    return { valid: false, reason: 'Protected filename is prohibited.' };
  }
  if (sizeBytes < 0 || sizeBytes > maxBytes) {
    return { valid: false, reason: `File size exceeds limit (${Math.round(maxBytes / 1024 / 1024)} MB).` };
  }
  const ext = path.extname(filename).toLowerCase();
  if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
    return { valid: false, reason: `File extension ${ext} is not allowed.` };
  }
  return { valid: true };
}

export function validateZipExpansion(
  entries: Array<{ name: string; uncompressedSize: number }>,
  maxTotalBytes = 50 * 1024 * 1024,
  maxEntries = 500,
  enforceAllowlist = false
): { valid: boolean; reason?: string; totalBytes: number } {
  if (entries.length > maxEntries) {
    return { valid: false, reason: `ZIP archive exceeds maximum entry count (${maxEntries}).`, totalBytes: 0 };
  }
  let total = 0;
  for (const entry of entries) {
    const norm = entry.name.replaceAll('\\', '/');
    if (!norm || norm.includes('..') || norm.includes('\0') || path.isAbsolute(norm) || /^[a-zA-Z]:/.test(norm)) {
      return { valid: false, reason: `Unsafe path inside ZIP archive: ${entry.name}`, totalBytes: total };
    }
    if (entry.uncompressedSize < 0) {
      return { valid: false, reason: 'Invalid negative size in ZIP archive.', totalBytes: total };
    }
    if (enforceAllowlist) {
      const base = path.posix.basename(norm);
      if (base) {
        const fileCheck = validateUploadFile(base, entry.uncompressedSize, maxTotalBytes);
        if (!fileCheck.valid) {
          return { valid: false, reason: `ZIP entry rejected (${entry.name}): ${fileCheck.reason}`, totalBytes: total };
        }
      }
    }
    total += entry.uncompressedSize;
    if (total > maxTotalBytes) {
      return { valid: false, reason: 'ZIP bomb protection triggered: uncompressed payload too large.', totalBytes: total };
    }
  }
  return { valid: true, totalBytes: total };
}

export function validateExternalWebhookOrNodeUrl(rawUrl: string): { valid: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'Malformed URL.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only http and https schemes are permitted.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { valid: false, reason: 'Loopback and metadata addresses are blocked (SSRF protection).' };
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [, aStr, bStr] = ipv4;
    const a = Number(aStr);
    const b = Number(bStr);
    if (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      a === 127 ||
      a === 0
    ) {
      return { valid: false, reason: 'Private IPv4 ranges are blocked (SSRF protection).' };
    }
  }
  return { valid: true };
}

export function validateDomainName(domain: string): boolean {
  const normalized = domain.trim().toLowerCase();
  if (normalized.length < 3 || normalized.length > 253) return false;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(normalized);
}

const VALID_DNS_TYPES = new Set(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA']);

export function validateDnsRecordInput(input: {
  type: string;
  name: string;
  content: string;
  ttl: number;
  priority?: number;
}): { valid: boolean; reason?: string } {
  const type = input.type.toUpperCase();
  if (!VALID_DNS_TYPES.has(type)) {
    return { valid: false, reason: `Unsupported DNS record type: ${input.type}` };
  }
  if (!input.name.trim() || input.name.length > 253) {
    return { valid: false, reason: 'DNS record name is required.' };
  }
  if (!input.content.trim() || input.content.length > 1024) {
    return { valid: false, reason: 'DNS record content is required.' };
  }
  if (!Number.isInteger(input.ttl) || (input.ttl !== 1 && (input.ttl < 60 || input.ttl > 86400))) {
    return { valid: false, reason: 'TTL must be 1 (Auto) or between 60 and 86400 seconds.' };
  }
  if (type === 'A') {
    const octets = input.content.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!octets || octets.slice(1).some((o) => Number(o) > 255)) {
      return { valid: false, reason: 'A record must contain a valid IPv4 address.' };
    }
  }
  if (type === 'AAAA' && !input.content.includes(':')) {
    return { valid: false, reason: 'AAAA record must contain a valid IPv6 address.' };
  }
  if (type === 'MX' && (input.priority === undefined || input.priority < 0 || input.priority > 65535)) {
    return { valid: false, reason: 'MX record requires priority between 0 and 65535.' };
  }
  return { valid: true };
}

export function signNodeAgentPayload(
  secret: string,
  timestamp: number,
  nonce: string,
  bodyJson: string,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(JSON.stringify([timestamp, nonce, bodyJson]))
    .digest('hex');
}

export function verifyNodeAgentSignature(
  secret: string,
  timestamp: number,
  nonce: string,
  bodyJson: string,
  providedSignature: string,
  nowMs = Date.now(),
  maxSkewMs = 300_000
): boolean {
  if (!nonce || nonce.length > 200 || !Number.isFinite(timestamp) || Math.abs(nowMs - timestamp) > maxSkewMs) {
    return false;
  }
  const expected = signNodeAgentPayload(secret, timestamp, nonce, bodyJson);
  return hasValidHmacSignature(expected, providedSignature);
}

export function verifyLegacyNodeAgentSignature(
  secret: string,
  timestamp: number,
  bodyJson: string,
  providedSignature: string,
  nowMs = Date.now(),
  maxSkewMs = 300_000,
): boolean {
  if (!Number.isFinite(timestamp) || Math.abs(nowMs - timestamp) > maxSkewMs) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${bodyJson}`)
    .digest('hex');
  return hasValidHmacSignature(expected, providedSignature);
}

function hasValidHmacSignature(expected: string, providedSignature: string): boolean {
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(providedSignature || '', 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function signBillingWebhook(secret: string, timestamp: number, payloadJson: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${payloadJson}`)
    .digest('hex');
}

export function verifyBillingWebhookSignature(
  secret: string,
  timestamp: number,
  payloadJson: string,
  providedSignature: string,
  nowMs = Date.now(),
  maxSkewMs = 300_000
): boolean {
  if (!secret || !Number.isFinite(timestamp) || Math.abs(nowMs - timestamp) > maxSkewMs) {
    return false;
  }
  const expected = signBillingWebhook(secret, timestamp, payloadJson);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(providedSignature || '', 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function checkQuotaEligibility(currentCount: number, maxAllowed: number, label: string): {
  allowed: boolean;
  reason?: string;
} {
  if (currentCount >= maxAllowed) {
    return {
      allowed: false,
      reason: `${label} quota reached (${currentCount}/${maxAllowed}). Upgrade your hosting plan to add more.`,
    };
  }
  return { allowed: true };
}
