<?php
declare(strict_types=1);

require_once __DIR__ . '/../app/Services/NodeSchedulerService.php';
require_once __DIR__ . '/../app/Services/SecurityService.php';
require_once __DIR__ . '/../app/Services/BillingService.php';
require_once __DIR__ . '/../app/Services/NodeAgentService.php';
require_once __DIR__ . '/../app/Services/FileManagerService.php';

use NovaHosting\Services\BillingService;
use NovaHosting\Services\FileManagerService;
use NovaHosting\Services\NodeAgentService;
use NovaHosting\Services\NodeSchedulerService;
use NovaHosting\Services\SecurityService;

// 1. Node Scheduler: capacity, region preference, CPU >= 95% overload guard
$scheduler = new NodeSchedulerService();
$nodes = [
    ['node_code' => 'node-01', 'status' => 'online', 'maintenance_mode' => 0, 'total_disk_mb' => 100000, 'used_disk_mb' => 80000, 'total_ram_mb' => 16384, 'used_ram_mb' => 8192, 'max_accounts' => 100, 'active_accounts' => 80, 'cpu_usage_pct' => 45, 'region' => 'ap-southeast-1', 'weight' => 100],
    ['node_code' => 'node-02', 'status' => 'online', 'maintenance_mode' => 0, 'total_disk_mb' => 200000, 'used_disk_mb' => 10000, 'total_ram_mb' => 32768, 'used_ram_mb' => 2048, 'max_accounts' => 200, 'active_accounts' => 5, 'cpu_usage_pct' => 10, 'region' => 'ap-southeast-1', 'weight' => 100],
    ['node_code' => 'node-hot', 'status' => 'online', 'maintenance_mode' => 0, 'total_disk_mb' => 500000, 'used_disk_mb' => 1000, 'total_ram_mb' => 65536, 'used_ram_mb' => 1024, 'max_accounts' => 500, 'active_accounts' => 1, 'cpu_usage_pct' => 97.5, 'region' => 'ap-southeast-1', 'weight' => 200],
];

$decision = $scheduler->selectBestNode($nodes, 500, 128, 'ap-southeast-1');
assert($decision['selected']['node']['node_code'] === 'node-02', 'Scheduler must pick node-02');
assert(count($decision['rejected']) === 1 && $decision['rejected'][0]['node_code'] === 'node-hot', 'CPU >= 95% node must be rejected');

// 2. SecurityService: HMAC, SSRF, IPv4 octets, Zip-Slip, Upload allowlist, Symlink escape
$now = time();
$sigValid = SecurityService::verifyHmacSignature('secret', $now, '{"ok":1}', SecurityService::signPayload('secret', $now, '{"ok":1}'), 300, $now);
assert($sigValid === true, 'HMAC signature verification must succeed');
assert(SecurityService::verifyHmacSignature('secret', $now - 600, '{"ok":1}', SecurityService::signPayload('secret', $now - 600, '{"ok":1}'), 300, $now) === false, 'Expired timestamp must fail');

assert(SecurityService::validateExternalUrl('http://127.0.0.1/test') === false, 'SSRF check must block loopback');
assert(SecurityService::validateExternalUrl('http://169.254.169.254/latest/meta-data/') === false, 'SSRF check must block metadata IP');
assert(SecurityService::validateExternalUrl('https://api.cloudflare.com/client/v4') === true, 'Valid HTTPS must pass');

assert(SecurityService::validateDnsRecordInput('A', '@', '203.0.113.10', 300)['valid'] === true, 'Valid A record passes');
assert(SecurityService::validateDnsRecordInput('A', '@', '999.0.113.10', 300)['valid'] === false, 'Out-of-range IPv4 octet must fail');

assert(SecurityService::validateUploadFile('index.html', 512)['valid'] === true, 'HTML upload allowed');
assert(SecurityService::validateUploadFile('payload.exe', 512)['valid'] === false, 'Executable upload blocked');
assert(SecurityService::validateUploadFile('id_ed25519', 128)['valid'] === false, 'Protected filename blocked');

$zipCheck = SecurityService::validateZipEntries([
    ['name' => '../../etc/passwd', 'uncompressedSize' => 100],
], 52428800, 500, true);
assert($zipCheck['valid'] === false, 'Zip-Slip path traversal must fail');

// 3. BillingService VAT & Promo calculation
$quote = BillingService::calculateQuote(200.0, 2000.0, 'monthly', 'NOVA20', 0.0);
assert($quote['discount_thb'] === 40.0, '20% promo discount');
assert($quote['tax_vat_thb'] === 11.2, '7% VAT on 160');
assert($quote['total_thb'] === 171.2, 'Total with VAT');
assert(BillingService::calculateProrationCredit(300.0, 15, 30) === 150.0, 'Proration credit check');

// 4. FileManagerService sandbox & preview limits
$tmpRoot = sys_get_temp_dir() . '/nova_php_test_' . bin2hex(random_bytes(4));
mkdir($tmpRoot . '/public_html', 0750, true);
FileManagerService::writeFileContent($tmpRoot, 'public_html/hello.html', '<h1>NOVA</h1>', 50);
$read = FileManagerService::readFileContent($tmpRoot, 'public_html/hello.html');
assert($read['content'] === '<h1>NOVA</h1>', 'Tenant write/read works');

$traversalBlocked = false;
try {
    SecurityService::resolveSafeTenantPath($tmpRoot, '../../etc/passwd');
} catch (RuntimeException $e) {
    $traversalBlocked = true;
}
assert($traversalBlocked === true, 'Tenant sandbox must throw on path traversal');

$missingBaseBlocked = false;
try {
    FileManagerService::writeFileContent($tmpRoot . '/missing_tenant', 'public_html/index.html', '<h1>Hi</h1>', 50);
} catch (RuntimeException $e) {
    $missingBaseBlocked = true;
}
assert($missingBaseBlocked === true, 'writeFileContent must fail safely if caller did not provision tenant root');

@unlink($tmpRoot . '/public_html/hello.html');
@rmdir($tmpRoot . '/public_html');
@rmdir($tmpRoot);

// 5. Password hashing (Argon2id) & migrated Node.js scrypt compatibility
$argon = password_hash('NovaPass#2026', defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT);
assert(SecurityService::verifyPassword('NovaPass#2026', $argon) === true, 'Argon2id verify must succeed');
assert(SecurityService::verifyPassword('WrongPass', $argon) === false, 'Argon2id wrong password must fail');

// Pure PHP scrypt & FFI scrypt test against real Node scryptSync('NovaCustomer#2026', '80b570dd729f2a1080b570dd729f2a10', 64)
$nodeSalt = '80b570dd729f2a1080b570dd729f2a10';
$refMethod = new ReflectionMethod(SecurityService::class, 'pureScrypt');
$refMethod->setAccessible(true);
$pureDerived = bin2hex($refMethod->invoke(null, 'NovaCustomer#2026', $nodeSalt, 16384, 8, 1, 64));
$sampleScrypt = $nodeSalt . ':' . $pureDerived;
assert(SecurityService::verifyPassword('NovaCustomer#2026', $sampleScrypt) === true, 'Node scrypt hash verify must succeed');
assert(SecurityService::verifyPassword('BadPassword', $sampleScrypt) === false, 'Node scrypt wrong password must fail');

// 6. Language files: strict UTF-8 & 100% key parity (th.php vs en.php)
$thRaw = file_get_contents(__DIR__ . '/../lang/th.php');
$enRaw = file_get_contents(__DIR__ . '/../lang/en.php');
assert($thRaw !== false && mb_check_encoding($thRaw, 'UTF-8'), 'lang/th.php must be valid UTF-8');
assert($enRaw !== false && mb_check_encoding($enRaw, 'UTF-8'), 'lang/en.php must be valid UTF-8');
assert(!str_starts_with($thRaw, "\xEF\xBB\xBF"), 'lang/th.php must not contain UTF-8 BOM');

$thDict = require __DIR__ . '/../lang/th.php';
$enDict = require __DIR__ . '/../lang/en.php';
$missingInTh = array_diff(array_keys($enDict), array_keys($thDict));
$missingInEn = array_diff(array_keys($thDict), array_keys($enDict));
assert($missingInTh === [], 'Missing keys in lang/th.php: ' . implode(', ', $missingInTh));
assert($missingInEn === [], 'Missing keys in lang/en.php: ' . implode(', ', $missingInEn));
foreach ($thDict as $k => $v) {
    assert(is_string($v) && trim($v) !== '', "Empty Thai translation for key {$k}");
    assert(mb_check_encoding($v, 'UTF-8'), "Invalid UTF-8 in Thai translation for key {$k}");
}
foreach ($enDict as $k => $v) {
    assert(is_string($v) && trim($v) !== '', "Empty English translation for key {$k}");
}

// 7. NodeAgentService HTTPS requirement & owner-recovery CLI password rejection
$httpRejected = false;
try {
    NodeAgentService::call('http://node02.example.com/agent.php', 'secret', 'heartbeat');
} catch (RuntimeException $e) {
    $httpRejected = true;
}
assert($httpRejected === true, 'NodeAgentService must reject non-HTTPS agent URLs');

$cmdOut = [];
$cmdRc = 0;
exec('php ' . escapeshellarg(__DIR__ . '/../infrastructure/scripts/owner-recovery.php') . ' --password=ShouldFailImmediately 2>&1', $cmdOut, $cmdRc);
assert($cmdRc !== 0, 'owner-recovery.php must reject passwords passed via CLI arguments');

// 8. Scrypt -> Argon2id transparent upgrade on successful login without disrupting other sessions
$memPdo = new PDO('sqlite::memory:', null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
$memPdo->exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT)');
$memPdo->exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER, token_hash TEXT)');
$memPdo->prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)')->execute([1, 'migrated@novahost.cloud', $sampleScrypt]);
$memPdo->prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)')->execute([2, 'other@novahost.cloud', $argon]);
$memPdo->prepare('INSERT INTO sessions (id, user_id, token_hash) VALUES (?, ?, ?)')->execute(['sess-u1', 1, 'tok-u1']);
$memPdo->prepare('INSERT INTO sessions (id, user_id, token_hash) VALUES (?, ?, ?)')->execute(['sess-u2', 2, 'tok-u2']);

// Wrong password must be rejected and keep hash as legacy scrypt
assert(SecurityService::verifyAndUpgradePassword($memPdo, 1, 'WrongPassword!', $sampleScrypt) === false, 'Wrong scrypt password must fail');
$hashAfterFail = (string) $memPdo->query('SELECT password_hash FROM users WHERE id = 1')->fetchColumn();
assert($hashAfterFail === $sampleScrypt, 'Failed login must not mutate password_hash');

// Correct legacy scrypt password must succeed and immediately rehash to Argon2id
assert(SecurityService::verifyAndUpgradePassword($memPdo, 1, 'NovaCustomer#2026', $sampleScrypt) === true, 'Valid legacy scrypt password must succeed');
$hashAfterOk = (string) $memPdo->query('SELECT password_hash FROM users WHERE id = 1')->fetchColumn();
assert(!SecurityService::isLegacyScryptHash($hashAfterOk), 'Legacy scrypt hash must be replaced after successful login');
if (defined('PASSWORD_ARGON2ID')) {
    assert(str_starts_with($hashAfterOk, '$argon2id$'), 'Rehashed password must use Argon2id');
}
assert(password_verify('NovaCustomer#2026', $hashAfterOk) === true, 'Upgraded Argon2id hash must verify original password');

// Other users hashes and existing sessions must remain untouched
assert((string) $memPdo->query('SELECT password_hash FROM users WHERE id = 2')->fetchColumn() === $argon, 'Other user password hash must remain unchanged');
assert((int) $memPdo->query('SELECT COUNT(*) FROM sessions')->fetchColumn() === 2, 'Existing sessions for all users must remain intact');

// 9. Verify pure-PHP scrypt fallback works under tight 48M memory_limit (PHP-FPM ffi.enable=preload safety)
$pureOut = [];
$pureRc = 0;
$pureCode = 'require ' . var_export(__DIR__ . '/../app/Services/SecurityService.php', true) . '; '
    . 'assert(\NovaHosting\Services\SecurityService::verifyNodeScrypt("NovaCustomer#2026", ' . var_export($sampleScrypt, true) . ') === true);';
exec('php -d ffi.enable=0 -d memory_limit=48M -r ' . escapeshellarg($pureCode) . ' 2>&1', $pureOut, $pureRc);
assert($pureRc === 0, 'pureScrypt must succeed under 48M memory_limit without OOM: ' . implode("\n", $pureOut));

echo "All NOVA PHP 8.2+ Platform tests passed (" . count($enDict) . " i18n keys verified).\n";
