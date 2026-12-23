import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  resolveSafeTenantPath,
  validateUploadFile,
  validateZipExpansion,
  validateExternalWebhookOrNodeUrl,
  validateDnsRecordInput,
  signNodeAgentPayload,
  verifyNodeAgentSignature,
  verifyLegacyNodeAgentSignature,
  signBillingWebhook,
  verifyBillingWebhookSignature,
  checkQuotaEligibility,
} from './security';

test('resolveSafeTenantPath confines paths and blocks traversal + symlinks', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-sec-'));
  try {
    fs.mkdirSync(path.join(base, 'public_html'), { recursive: true });
    const ok = resolveSafeTenantPath(base, 'public_html/index.html');
    assert.equal(ok, path.join(fs.realpathSync(base), 'public_html', 'index.html'));

    assert.throws(() => resolveSafeTenantPath(base, '../../etc/passwd'));
    assert.throws(() => resolveSafeTenantPath(base, '../acct-2/secret.txt'));
    assert.throws(() => resolveSafeTenantPath(base, 'public_html/\0evil.txt'));
    assert.throws(() => resolveSafeTenantPath(base, 'public_html/id_ed25519'));
    assert.throws(() => resolveSafeTenantPath(base, 'C:\\Windows\\system32\\drivers'));
    assert.throws(() => resolveSafeTenantPath(base, 'public_html\\..\\..\\outside.txt'));
    assert.throws(() => resolveSafeTenantPath(base, 'public_html/%2e%2e/secret.txt'));
    assert.throws(() => resolveSafeTenantPath(base, 'public_html/%2e%2e%2fsecret.txt'));

    const outsideTarget = path.join(os.tmpdir(), 'nova-outside-target.txt');
    fs.writeFileSync(outsideTarget, 'secret', 'utf8');
    const linkPath = path.join(base, 'public_html', 'escape-link.txt');
    fs.symlinkSync(outsideTarget, linkPath);
    assert.throws(() => resolveSafeTenantPath(base, 'public_html/escape-link.txt'));
    fs.unlinkSync(outsideTarget);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('validateUploadFile enforces extension allowlist, protected filenames, and size limit', () => {
  assert.equal(validateUploadFile('index.html', 1024).valid, true);
  assert.equal(validateUploadFile('malware.exe', 1024).valid, false);
  assert.equal(validateUploadFile('id_ed25519', 128).valid, false);
  assert.equal(validateUploadFile('huge.zip', 20 * 1024 * 1024, 10 * 1024 * 1024).valid, false);
});

test('validateZipExpansion blocks zip bombs, Windows drive letters, traversal, and disallowed files', () => {
  assert.equal(
    validateZipExpansion([{ name: '../../evil.php', uncompressedSize: 100 }]).valid,
    false
  );
  assert.equal(
    validateZipExpansion([{ name: 'C:\\Windows\\system32\\cmd.exe', uncompressedSize: 100 }]).valid,
    false
  );
  assert.equal(
    validateZipExpansion([{ name: 'bomb.txt', uncompressedSize: 90 * 1024 * 1024 }]).valid,
    false
  );
  assert.equal(
    validateZipExpansion([{ name: 'payload.exe', uncompressedSize: 512 }], 50 * 1024 * 1024, 500, true).valid,
    false
  );
  const ok = validateZipExpansion([{ name: 'site/index.html', uncompressedSize: 2048 }], 50 * 1024 * 1024, 500, true);
  assert.equal(ok.valid, true);
  assert.equal(ok.totalBytes, 2048);
});

test('validateExternalWebhookOrNodeUrl blocks loopback and private IPs (SSRF)', () => {
  assert.equal(validateExternalWebhookOrNodeUrl('http://127.0.0.1:8080/hook').valid, false);
  assert.equal(validateExternalWebhookOrNodeUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateExternalWebhookOrNodeUrl('https://10.0.0.5/agent').valid, false);
  assert.equal(validateExternalWebhookOrNodeUrl('https://node02.novahost.example/agent').valid, true);
});

test('validateDnsRecordInput validates A octets 0-255, MX, and TTL bounds', () => {
  assert.equal(
    validateDnsRecordInput({ type: 'A', name: '@', content: '203.0.113.10', ttl: 300 }).valid,
    true
  );
  assert.equal(
    validateDnsRecordInput({ type: 'A', name: '@', content: '256.0.113.10', ttl: 300 }).valid,
    false
  );
  assert.equal(
    validateDnsRecordInput({ type: 'A', name: '@', content: 'not-an-ip', ttl: 300 }).valid,
    false
  );
  assert.equal(
    validateDnsRecordInput({ type: 'MX', name: '@', content: 'mail.example.com', ttl: 300, priority: 10 }).valid,
    true
  );
});

test('Node Agent & Billing Webhook HMAC signature verification reject replay, skew, and tampering', () => {
  const secret = 'test-agent-secret';
  const now = 1_700_000_000_000;
  const nonce = 'test-nonce-1';
  const body = JSON.stringify({ node: 'node-02', cpu: 22 });
  const sig = signNodeAgentPayload(secret, now, nonce, body);

  assert.equal(verifyNodeAgentSignature(secret, now, nonce, body, sig, now + 1000), true);
  assert.equal(verifyNodeAgentSignature(secret, now, 'test-nonce-2', body, sig, now + 1000), false);
  assert.equal(verifyNodeAgentSignature(secret, now, nonce, body, sig, now + 400_000), false);
  assert.equal(verifyNodeAgentSignature(secret, now, nonce, '{"cpu":99}', sig, now + 1000), false);
  const legacySig = crypto.createHmac('sha256', secret).update(`${now}.${body}`).digest('hex');
  assert.equal(verifyLegacyNodeAgentSignature(secret, now, body, legacySig, now + 1000), true);

  const paySecret = 'test-pay-secret';
  const payBody = JSON.stringify({ eventId: 'evt-1', eventType: 'payment.succeeded' });
  const paySig = signBillingWebhook(paySecret, now, payBody);
  assert.equal(verifyBillingWebhookSignature(paySecret, now, payBody, paySig, now + 5000), true);
  assert.equal(verifyBillingWebhookSignature(paySecret, now, payBody, paySig, now + 350_000), false);
  assert.equal(verifyBillingWebhookSignature('', now, payBody, paySig, now + 1000), false);
});

test('checkQuotaEligibility enforces plan limits', () => {
  assert.equal(checkQuotaEligibility(0, 1, 'Website').allowed, true);
  assert.equal(checkQuotaEligibility(1, 1, 'Website').allowed, false);
});
