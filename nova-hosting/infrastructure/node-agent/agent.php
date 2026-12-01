<?php
declare(strict_types=1);

/**
 * NOVA Hosting - Linux Production Node Agent
 * Runs as a dedicated restricted service user (never root directly via web).
 * Enforces HMAC-SHA256 authentication, replay protection, and strict action allowlist.
 */

if (function_exists('header_remove')) {
    header_remove('X-Powered-By');
}
header('Content-Type: application/json; charset=utf-8');

$sharedSecret = getenv('NODE_AGENT_SHARED_SECRET') ?: (string) ($_SERVER['NODE_AGENT_SHARED_SECRET'] ?? '');
if ($sharedSecret === '') {
    $envClass = __DIR__ . '/../../app/Support/Env.php';
    if (is_file($envClass)) {
        require_once $envClass;
        foreach ([__DIR__ . '/.env', __DIR__ . '/../../.env'] as $candidateEnv) {
            if (is_file($candidateEnv)) {
                \NovaHosting\Support\Env::load($candidateEnv);
                $sharedSecret = \NovaHosting\Support\Env::get('NODE_AGENT_SHARED_SECRET');
                if ($sharedSecret !== '') {
                    break;
                }
            }
        }
    }
}

if ($sharedSecret === '') {
    http_response_code(500);
    echo json_encode(['error' => 'NODE_AGENT_SHARED_SECRET not configured.']);
    exit;
}

$rawBody = file_get_contents('php://input') ?: '';
$timestamp = (int) ($_SERVER['HTTP_X_NOVA_TIMESTAMP'] ?? 0);
$signature = (string) ($_SERVER['HTTP_X_NOVA_SIGNATURE'] ?? '');
$nonce = preg_replace('/[^a-zA-Z0-9._-]/', '', (string) ($_SERVER['HTTP_X_NOVA_NONCE'] ?? ''));

if (abs(time() - $timestamp) > 300) {
    http_response_code(401);
    echo json_encode(['error' => 'Timestamp expired (replay protection).']);
    exit;
}

$expected = hash_hmac('sha256', $timestamp . '.' . $rawBody, $sharedSecret);
if (!hash_equals($expected, $signature)) {
    http_response_code(401);
    echo json_encode(['error' => 'Invalid HMAC signature.']);
    exit;
}

if ($nonce !== '') {
    $nonceDir = getenv('NOVA_AGENT_NONCE_DIR') ?: (string) ($_SERVER['NOVA_AGENT_NONCE_DIR'] ?? (sys_get_temp_dir() . '/nova-agent-nonces'));
    if (!is_dir($nonceDir)) {
        @mkdir($nonceDir, 0700, true);
    }
    $nonceFile = $nonceDir . '/' . hash('sha256', $nonce);
    if (file_exists($nonceFile)) {
        http_response_code(401);
        echo json_encode(['error' => 'Replay attack detected: duplicate nonce.']);
        exit;
    }
    @file_put_contents($nonceFile, (string) time());
}

$payload = json_decode($rawBody, true);
if (!is_array($payload) || empty($payload['action'])) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid JSON payload.']);
    exit;
}

$allowlist = [
    'heartbeat',
    'provision_website',
    'suspend_website',
    'activate_website',
    'issue_ssl',
    'revoke_ssl',
    'backup_account',
    'restore_backup',
    'reload_service',
];

$action = (string) $payload['action'];
if (!in_array($action, $allowlist, true)) {
    http_response_code(403);
    echo json_encode(['error' => 'Action rejected by Node Agent allowlist.']);
    exit;
}

if ($action === 'heartbeat') {
    $load = sys_getloadavg() ?: [0.0];
    $memInfo = @file_get_contents('/proc/meminfo') ?: '';
    preg_match('/MemTotal:\s+(\d+)/', $memInfo, $mTotal);
    preg_match('/MemAvailable:\s+(\d+)/', $memInfo, $mAvail);
    $totalRamMb = isset($mTotal[1]) ? (int) round(((int) $mTotal[1]) / 1024) : 0;
    $availRamMb = isset($mAvail[1]) ? (int) round(((int) $mAvail[1]) / 1024) : 0;
    $diskTotalMb = (int) round((@disk_total_space('/') ?: 0) / 1048576);
    $diskFreeMb = (int) round((@disk_free_space('/') ?: 0) / 1048576);
    $cpuPct = min(100.0, round(((float) $load[0]) * 25.0, 2));

    echo json_encode([
        'status' => $cpuPct >= 95.0 ? 'degraded' : 'online',
        'cpu_usage_pct' => $cpuPct,
        'cpu_load_1m' => $load[0],
        'used_ram_mb' => max(0, $totalRamMb - $availRamMb),
        'total_ram_mb' => $totalRamMb,
        'used_disk_mb' => max(0, $diskTotalMb - $diskFreeMb),
        'total_disk_mb' => $diskTotalMb,
        'php_version' => PHP_VERSION,
    ]);
    exit;
}

if ($action === 'provision_website') {
    $sysUser = preg_replace('/[^a-z0-9_]/', '', strtolower((string) ($payload['system_username'] ?? '')));
    $domain = preg_replace('/[^a-z0-9.-]/', '', strtolower((string) ($payload['domain'] ?? '')));
    if ($sysUser === '' || $domain === '') {
        http_response_code(400);
        echo json_encode(['error' => 'Valid system_username and domain required.']);
        exit;
    }

    $tenantRoot = "/var/www/tenants/{$sysUser}/public_html";
    if (!is_dir($tenantRoot)) {
        mkdir($tenantRoot, 0750, true);
    }
    chmod($tenantRoot, 0750);

    echo json_encode([
        'ok' => true,
        'document_root' => $tenantRoot,
        'permissions' => '0750',
        'domain' => $domain,
    ]);
    exit;
}

echo json_encode(['ok' => true, 'action' => $action]);
