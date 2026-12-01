<?php
declare(strict_types=1);

use NovaHosting\Config\Database;
use NovaHosting\Http\Router;
use NovaHosting\Services\BillingService;
use NovaHosting\Services\FileManagerService;
use NovaHosting\Services\NodeAgentService;
use NovaHosting\Services\NodeSchedulerService;
use NovaHosting\Services\SecurityService;
use NovaHosting\Support\Env;

require_once __DIR__ . '/../app/Support/Env.php';
require_once __DIR__ . '/../config/database.php';
require_once __DIR__ . '/../app/Http/Router.php';
require_once __DIR__ . '/../app/Services/SecurityService.php';
require_once __DIR__ . '/../app/Services/NodeSchedulerService.php';
require_once __DIR__ . '/../app/Services/NodeAgentService.php';
require_once __DIR__ . '/../app/Services/CloudflareService.php';
require_once __DIR__ . '/../app/Services/BillingService.php';
require_once __DIR__ . '/../app/Services/FileManagerService.php';

Env::load(__DIR__ . '/../.env');
@ini_set('display_errors', '0');

if (function_exists('header_remove')) {
    header_remove('X-Powered-By');
}
if (!str_contains(strtolower((string) ($_SERVER['SERVER_SOFTWARE'] ?? '')), 'nginx')) {
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
}

$storageBase = Env::get('NOVA_STORAGE_PATH', __DIR__ . '/../storage');
$lockFile = rtrim($storageBase, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'installation.lock';
if (!file_exists($lockFile)) {
    $uri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    if (str_starts_with($uri, '/api/') || !is_file(__DIR__ . '/../install/index.php')) {
        Router::json(['error' => 'Control plane not installed yet. Run bootstrap-env.sh or installer first.'], 503);
        exit;
    }
    header('Location: ../install/index.php');
    exit;
}

$isHttps = SecurityService::isHttpsRequest(Env::get('APP_URL'));
if (session_status() === PHP_SESSION_NONE) {
    ini_set('session.use_strict_mode', '1');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => $isHttps,
    ]);
    session_start();
}

$lang = 'th';
$requestedLang = strtolower(trim((string) ($_GET['lang'] ?? $_SERVER['HTTP_X_NOVA_LANG'] ?? '')));
if (in_array($requestedLang, ['th', 'en'], true)) {
    $lang = $requestedLang;
    $_SESSION['nova_lang'] = $lang;
    setcookie('nova_lang', $lang, [
        'expires' => time() + 86400 * 30,
        'path' => '/',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => $isHttps,
    ]);
} elseif (!empty($_SESSION['nova_lang']) && in_array($_SESSION['nova_lang'], ['th', 'en'], true)) {
    $lang = (string) $_SESSION['nova_lang'];
} elseif (!empty($_COOKIE['nova_lang']) && in_array($_COOKIE['nova_lang'], ['th', 'en'], true)) {
    $lang = (string) $_COOKIE['nova_lang'];
}

/** @var array<string, string> $messages */
$messages = require __DIR__ . '/../lang/' . $lang . '.php';

function tr(string $key): string
{
    global $messages;
    return $messages[$key] ?? $key;
}

$pdo = Database::connect([
    'host' => Env::get('DB_HOST', '127.0.0.1'),
    'port' => (int) Env::get('DB_PORT', '3306'),
    'name' => Env::get('DB_NAME', 'nova_hosting'),
    'user' => Env::get('DB_USER', 'root'),
    'pass' => Env::get('DB_PASS', ''),
]);

$tenantsRoot = rtrim($storageBase, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'tenants';
if (!is_dir($tenantsRoot)) {
    @mkdir($tenantsRoot, 0750, true);
}

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$rawPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$scriptDir = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '')), '/');
if ($scriptDir !== '' && str_starts_with($rawPath, $scriptDir)) {
    $rawPath = substr($rawPath, strlen($scriptDir)) ?: '/';
}
$route = (string) ($_GET['route'] ?? $rawPath);
if (!str_starts_with($route, '/')) {
    $route = '/' . $route;
}

// Enforce Origin matching Host on state-changing browser API calls (exempt signed machine webhooks/agent heartbeats)
if (
    in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)
    && str_starts_with($route, '/api/')
    && !in_array($route, ['/api/billing/webhook', '/api/agent/heartbeat'], true)
    && !SecurityService::validateOriginMatchesHost()
) {
    Router::json(['error' => 'Cross-origin state-changing request rejected.'], 403);
    exit;
}

function getClientIp(): string
{
    return substr((string) ($_SERVER['REMOTE_ADDR'] ?? '127.0.0.1'), 0, 45);
}

function isLoginRateLimited(PDO $pdo, string $email, string $ip): bool
{
    $stmt = $pdo->prepare(
        'SELECT COUNT(*) FROM login_attempts
         WHERE (email = ? OR ip_address = ?) AND success = 0
           AND created_at > DATE_SUB(NOW(), INTERVAL 15 MINUTE)'
    );
    $stmt->execute([$email, $ip]);
    return (int) $stmt->fetchColumn() >= 5;
}

function recordLoginAttempt(PDO $pdo, string $email, string $ip, bool $success, string $reason): void
{
    $pdo->prepare('INSERT INTO login_attempts (email, ip_address, success, reason) VALUES (?, ?, ?, ?)')
        ->execute([$email, $ip, $success ? 1 : 0, $reason]);
}

function logActivity(PDO $pdo, ?int $userId, string $actorEmail, string $action, string $targetType, string $targetId, string $detail): void
{
    $pdo->prepare(
        'INSERT INTO activity_logs (user_id, actor_email, action, target_type, target_id, ip_address, detail) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )->execute([$userId, $actorEmail, $action, $targetType, $targetId, getClientIp(), $detail]);
}

function currentUser(PDO $pdo): ?array
{
    $token = '';
    $authHeader = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if (str_starts_with($authHeader, 'Bearer ')) {
        $token = trim(substr($authHeader, 7));
    } elseif (!empty($_SESSION['nova_token'])) {
        $token = (string) $_SESSION['nova_token'];
    }
    if ($token === '') {
        return null;
    }

    $tokenHash = hash('sha256', $token);
    $stmt = $pdo->prepare(
        'SELECT u.id, u.email, u.full_name, u.status, u.email_verified, s.id AS session_id, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND u.deleted_at IS NULL
         LIMIT 1'
    );
    $stmt->execute([$tokenHash]);
    $row = $stmt->fetch();
    if (!$row || strtotime((string) $row['expires_at']) < time() || $row['status'] !== 'active') {
        return null;
    }

    $roleStmt = $pdo->prepare(
        'SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?'
    );
    $roleStmt->execute([$row['id']]);
    $roles = $roleStmt->fetchAll(PDO::FETCH_COLUMN);
    $row['roles'] = $roles ?: ['customer'];
    return $row;
}

function issueSession(PDO $pdo, int $userId, bool $rememberMe = false): string
{
    if (session_status() === PHP_SESSION_ACTIVE) {
        @session_regenerate_id(true);
    }
    $raw = bin2hex(random_bytes(32));
    $hash = hash('sha256', $raw);
    $sid = sprintf(
        '%04x%04x-%04x-%04x-%04x-%04x%04x%04x',
        random_int(0, 0xffff),
        random_int(0, 0xffff),
        random_int(0, 0xffff),
        random_int(0, 0x0fff) | 0x4000,
        random_int(0, 0x3fff) | 0x8000,
        random_int(0, 0xffff),
        random_int(0, 0xffff),
        random_int(0, 0xffff)
    );
    $ttlDays = $rememberMe ? 30 : 2;
    $expiresAt = date('Y-m-d H:i:s', time() + $ttlDays * 86400);
    $ip = getClientIp();
    $ua = substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? 'PHP'), 0, 200);

    $pdo->prepare(
        'INSERT INTO sessions (id, user_id, token_hash, ip_address, user_agent, remember_me, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )->execute([$sid, $userId, $hash, $ip, $ua, $rememberMe ? 1 : 0, $expiresAt]);

    $_SESSION['nova_token'] = $raw;
    return $raw;
}

function requireJsonAuth(PDO $pdo, array $allowedRoles = []): array
{
    $user = currentUser($pdo);
    if (!$user) {
        Router::json(['error' => tr('api.auth_required')], 401);
        exit;
    }
    if ($allowedRoles !== [] && array_intersect($allowedRoles, $user['roles']) === []) {
        Router::json(['error' => tr('api.forbidden')], 403);
        exit;
    }
    return $user;
}

function authenticateUserWithPassword(PDO $pdo, string $email, string $password): array
{
    $ip = getClientIp();
    if (isLoginRateLimited($pdo, $email, $ip)) {
        return ['ok' => false, 'status' => 429, 'error' => tr('auth.rate_limited')];
    }

    $stmt = $pdo->prepare('SELECT * FROM users WHERE email = ? AND deleted_at IS NULL LIMIT 1');
    $stmt->execute([$email]);
    $user = $stmt->fetch();

    if (!$user || !SecurityService::verifyAndUpgradePassword($pdo, (int) $user['id'], $password, (string) $user['password_hash'])) {
        recordLoginAttempt($pdo, $email, $ip, false, 'Invalid credentials');
        return ['ok' => false, 'status' => 401, 'error' => tr('auth.invalid_credentials')];
    }
    if ($user['status'] !== 'active') {
        recordLoginAttempt($pdo, $email, $ip, false, 'Account suspended');
        return ['ok' => false, 'status' => 403, 'error' => tr('auth.account_suspended')];
    }

    recordLoginAttempt($pdo, $email, $ip, true, 'Authenticated');
    return ['ok' => true, 'user' => $user];
}

function renderLayout(string $title, string $content, ?array $user = null): void
{
    global $lang, $route;
    $csrf = SecurityService::generateCsrfToken();
    $thActive = $lang === 'th' ? 'btn-info text-dark fw-semibold' : 'btn-outline-secondary text-light';
    $enActive = $lang === 'en' ? 'btn-info text-dark fw-semibold' : 'btn-outline-secondary text-light';
    $langSwitcher = '<div class="btn-group btn-group-sm me-3" role="group" aria-label="Language">'
        . '<a class="btn ' . $thActive . '" href="?route=' . urlencode($route) . '&lang=th">' . Router::escape(tr('nav.lang_th')) . '</a>'
        . '<a class="btn ' . $enActive . '" href="?route=' . urlencode($route) . '&lang=en">' . Router::escape(tr('nav.lang_en')) . '</a>'
        . '</div>';

    $navUser = $user
        ? '<span class="badge bg-info text-dark me-2">' . Router::escape((string) $user['email']) . '</span>'
            . '<a class="btn btn-outline-light btn-sm me-2" href="?route=/portal">' . Router::escape(tr('nav.portal')) . '</a>'
            . (array_intersect(['admin', 'super_admin'], $user['roles']) !== [] ? '<a class="btn btn-warning btn-sm me-2" href="?route=/admin">' . Router::escape(tr('nav.admin')) . '</a>' : '')
            . '<form method="post" action="?route=/logout" class="d-inline"><input type="hidden" name="csrf" value="' . Router::escape($csrf) . '"/><button class="btn btn-outline-danger btn-sm">' . Router::escape(tr('nav.sign_out')) . '</button></form>'
        : '<a class="btn btn-outline-light btn-sm me-2" href="?route=/login">' . Router::escape(tr('nav.sign_in')) . '</a><a class="btn btn-primary btn-sm" href="?route=/register">' . Router::escape(tr('nav.get_started')) . '</a>';

    echo '<!doctype html><html lang="' . Router::escape($lang) . '"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>'
        . '<title>' . Router::escape($title) . ' — ' . Router::escape(tr('app.name')) . '</title>'
        . '<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet"/>'
        . '</head><body class="bg-dark text-light">'
        . '<nav class="navbar navbar-expand-lg navbar-dark bg-black border-bottom border-secondary mb-4"><div class="container">'
        . '<a class="navbar-brand fw-bold" href="?route=/">NOVA <span class="text-info">Hosting</span></a>'
        . '<div class="ms-auto d-flex align-items-center">' . $langSwitcher . $navUser . '</div>'
        . '</div></nav><main class="container pb-5">' . $content . '</main></body></html>';
}

$router = new Router();

// --- JSON API ROUTES ---
$router->add('GET', '/api/health', function () use ($pdo, $lang): void {
    $nodeCount = (int) $pdo->query("SELECT COUNT(*) FROM server_nodes WHERE status = 'online'")->fetchColumn();
    Router::json([
        'ok' => true,
        'platform' => 'NOVA Public Web Hosting (PHP 8.2+)',
        'php_version' => PHP_VERSION,
        'lang' => $lang,
        'online_nodes' => $nodeCount,
    ]);
});

$router->add('GET', '/api/lang', function () use ($lang): void {
    Router::json([
        'lang' => $lang,
        'app_name' => tr('app.name'),
        'hero_title' => tr('home.hero_title'),
        'portal_title' => tr('portal.title'),
    ]);
});

$router->add('GET', '/api/plans', function () use ($pdo): void {
    $plans = $pdo->query('SELECT * FROM hosting_plans WHERE is_active = 1 ORDER BY monthly_price_thb ASC')->fetchAll();
    Router::json(['plans' => $plans]);
});

$router->add('GET', '/api/auth/status', function () use ($pdo): void {
    $adminRow = $pdo->query("
        SELECT u.id
        FROM users u
        JOIN user_roles ur ON ur.user_id = u.id
        JOIN roles r ON r.id = ur.role_id
        WHERE r.name IN ('admin', 'super_admin') AND u.deleted_at IS NULL
        LIMIT 1
    ")->fetch();
    Router::json([
        'adminClaimed' => (bool) $adminRow,
        'envPasscodeConfigured' => Env::get('ADMIN_PASSCODE', '') !== '',
    ]);
});

$router->add('POST', '/api/auth/register', function () use ($pdo): void {
    $body = Router::jsonBody();
    $email = strtolower(trim((string) ($body['email'] ?? '')));
    $pass = (string) ($body['password'] ?? '');
    $name = trim((string) ($body['fullName'] ?? $body['full_name'] ?? ''));
    $company = trim((string) ($body['company'] ?? ''));

    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($pass) < 8 || $name === '') {
        Router::json(['error' => tr('auth.invalid_input')], 400);
        return;
    }

    $exists = $pdo->prepare('SELECT id FROM users WHERE email = ?');
    $exists->execute([$email]);
    if ($exists->fetch()) {
        Router::json(['error' => tr('auth.email_exists')], 409);
        return;
    }

    $algo = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT;
    $hash = password_hash($pass, $algo);

    $pdo->beginTransaction();
    try {
        $pdo->prepare("INSERT INTO users (email, password_hash, full_name, status) VALUES (?, ?, ?, 'active')")->execute([$email, $hash, $name]);
        $uid = (int) $pdo->lastInsertId();
        $roleId = (int) $pdo->query("SELECT id FROM roles WHERE name = 'customer'")->fetchColumn();
        $pdo->prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)')->execute([$uid, $roleId]);
        $pdo->prepare('INSERT INTO user_profiles (user_id, company) VALUES (?, ?)')->execute([$uid, $company]);
        $pdo->commit();
    } catch (\Throwable $e) {
        $pdo->rollBack();
        Router::json(['error' => 'Registration failed.'], 500);
        return;
    }

    $token = issueSession($pdo, $uid, false);
    logActivity($pdo, $uid, $email, 'auth.register', 'user', (string) $uid, 'Registered customer account via PHP API');
    Router::json([
        'token' => $token,
        'user' => ['id' => $uid, 'email' => $email, 'full_name' => $name, 'roles' => ['customer']],
    ], 201);
});

$router->add('POST', '/api/auth/login', function () use ($pdo): void {
    $body = Router::jsonBody();
    $email = strtolower(trim((string) ($body['email'] ?? '')));
    $pass = (string) ($body['password'] ?? '');

    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $pass === '') {
        Router::json(['error' => tr('auth.invalid_credentials')], 400);
        return;
    }

    $auth = authenticateUserWithPassword($pdo, $email, $pass);
    if (!$auth['ok']) {
        Router::json(['error' => $auth['error']], $auth['status']);
        return;
    }

    $user = $auth['user'];
    $token = issueSession($pdo, (int) $user['id'], !empty($body['remember_me']));
    $roleStmt = $pdo->prepare('SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?');
    $roleStmt->execute([$user['id']]);
    $roles = $roleStmt->fetchAll(PDO::FETCH_COLUMN) ?: ['customer'];
    logActivity($pdo, (int) $user['id'], (string) $user['email'], 'auth.login', 'session', (string) $user['email'], 'User signed in via PHP API');

    Router::json([
        'token' => $token,
        'user' => [
            'id' => (int) $user['id'],
            'email' => $user['email'],
            'full_name' => $user['full_name'],
            'roles' => $roles,
        ],
    ]);
});

$router->add('POST', '/api/auth/logout', function () use ($pdo): void {
    $user = currentUser($pdo);
    $token = '';
    $authHeader = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if (str_starts_with($authHeader, 'Bearer ')) {
        $token = trim(substr($authHeader, 7));
    } elseif (!empty($_SESSION['nova_token'])) {
        $token = (string) $_SESSION['nova_token'];
    }
    if ($token !== '') {
        $pdo->prepare('DELETE FROM sessions WHERE token_hash = ?')->execute([hash('sha256', $token)]);
    }
    if ($user) {
        logActivity($pdo, (int) $user['id'], (string) $user['email'], 'auth.logout', 'session', (string) $user['email'], 'User signed out');
    }
    unset($_SESSION['nova_token']);
    Router::json(['ok' => true, 'message' => tr('api.logged_out')]);
});

$router->add('GET', '/api/portal/overview', function () use ($pdo): void {
    $user = requireJsonAuth($pdo);
    $accounts = $pdo->prepare(
        "SELECT ha.*, hp.name AS plan_name, sn.node_code
         FROM hosting_accounts ha
         JOIN hosting_plans hp ON hp.id = ha.plan_id
         JOIN server_nodes sn ON sn.id = ha.node_id
         WHERE ha.user_id = ? AND ha.status != 'deleted'"
    );
    $accounts->execute([$user['id']]);
    Router::json(['user' => $user, 'accounts' => $accounts->fetchAll()]);
});

$router->add('POST', '/api/portal/hosting', function () use ($pdo, $tenantsRoot): void {
    $user = requireJsonAuth($pdo);
    $body = Router::jsonBody();
    $planSlug = strtolower(trim((string) ($body['plan_slug'] ?? 'free')));
    $domain = strtolower(trim((string) ($body['primary_domain'] ?? '')));
    $region = !empty($body['preferred_region']) ? trim((string) $body['preferred_region']) : null;

    if (!preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $domain)) {
        Router::json(['error' => 'Valid primary_domain is required.'], 400);
        return;
    }

    $planStmt = $pdo->prepare('SELECT * FROM hosting_plans WHERE slug = ? AND is_active = 1 LIMIT 1');
    $planStmt->execute([$planSlug]);
    $plan = $planStmt->fetch();
    if (!$plan) {
        Router::json(['error' => 'Hosting plan not found.'], 404);
        return;
    }

    $domExists = $pdo->prepare('SELECT id FROM domains WHERE domain_name = ?');
    $domExists->execute([$domain]);
    if ($domExists->fetch()) {
        Router::json(['error' => 'Domain already exists.'], 409);
        return;
    }

    $nodes = $pdo->query('SELECT * FROM server_nodes')->fetchAll();
    $scheduler = new NodeSchedulerService();
    $decision = $scheduler->selectBestNode($nodes, (int) $plan['disk_mb'], 128, $region);
    if (empty($decision['selected'])) {
        Router::json(['error' => 'No eligible hosting node available.', 'rejected' => $decision['rejected']], 503);
        return;
    }
    $node = $decision['selected']['node'];
    $code = 'NV-' . random_int(2000, 9999);
    $sysUser = 'nv_' . random_int(10000, 99999);
    $expiresAt = date('Y-m-d H:i:s', time() + 30 * 86400);

    $pdo->beginTransaction();
    try {
        $pdo->prepare(
            "INSERT INTO hosting_accounts (account_code, user_id, plan_id, node_id, system_username, primary_domain, status, ftp_host, ftp_username, expires_at)
             VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)"
        )->execute([
            $code, $user['id'], $plan['id'], $node['id'], $sysUser, $domain,
            'sftp.' . $node['hostname'], $sysUser, $expiresAt,
        ]);
        $accountId = (int) $pdo->lastInsertId();

        $pdo->prepare(
            "INSERT INTO hosting_websites (account_id, user_id, domain_name, document_root, php_version, ssl_enabled, force_https)
             VALUES (?, ?, ?, ?, ?, 1, 1)"
        )->execute([$accountId, $user['id'], $domain, "/home/{$sysUser}/public_html", $plan['php_version']]);

        $pdo->prepare(
            "INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status, expires_at)
             VALUES (?, ?, ?, 'external', 'primary', 'pending', ?)"
        )->execute([$user['id'], $accountId, $domain, date('Y-m-d H:i:s', time() + 365 * 86400)]);

        $pdo->prepare('UPDATE server_nodes SET active_accounts = active_accounts + 1, used_disk_mb = used_disk_mb + ? WHERE id = ?')
            ->execute([(int) $plan['disk_mb'], $node['id']]);

        $pdo->commit();
    } catch (\Throwable $e) {
        $pdo->rollBack();
        Router::json(['error' => 'Failed to provision hosting account.'], 500);
        return;
    }

    $base = $tenantsRoot . DIRECTORY_SEPARATOR . $code;
    if (!is_dir($base . DIRECTORY_SEPARATOR . 'public_html')) {
        mkdir($base . DIRECTORY_SEPARATOR . 'public_html', 0750, true);
    }
    FileManagerService::writeFileContent($base, 'public_html/index.html', "<!doctype html><html lang=\"th\"><meta charset=\"utf-8\"><h1>{$domain} — NOVA</h1></html>", (int) $plan['disk_mb']);
    logActivity($pdo, (int) $user['id'], (string) $user['email'], 'hosting.provisioned', 'hosting_account', $code, "Provisioned {$domain} on {$node['node_code']}");

    Router::json([
        'ok' => true,
        'message' => tr('api.hosting_created'),
        'account' => ['id' => $accountId, 'account_code' => $code, 'node_code' => $node['node_code'], 'primary_domain' => $domain],
    ], 201);
});

$router->add('POST', '/api/portal/domains', function () use ($pdo): void {
    $user = requireJsonAuth($pdo);
    $body = Router::jsonBody();
    $domain = strtolower(trim((string) ($body['domain_name'] ?? '')));
    $accountId = !empty($body['account_id']) ? (int) $body['account_id'] : null;

    if (!preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $domain)) {
        Router::json(['error' => 'Valid domain_name is required.'], 400);
        return;
    }

    if ($accountId !== null) {
        $chk = $pdo->prepare("SELECT id FROM hosting_accounts WHERE id = ? AND user_id = ? AND status != 'deleted'");
        $chk->execute([$accountId, $user['id']]);
        if (!$chk->fetch()) {
            Router::json(['error' => 'Hosting account not found.'], 404);
            return;
        }
    }

    $exists = $pdo->prepare('SELECT id FROM domains WHERE domain_name = ?');
    $exists->execute([$domain]);
    if ($exists->fetch()) {
        Router::json(['error' => 'Domain already registered in platform.'], 409);
        return;
    }

    $verifyToken = 'nova-site-verification=' . bin2hex(random_bytes(8));
    $pdo->beginTransaction();
    try {
        $pdo->prepare(
            "INSERT INTO domains (user_id, account_id, domain_name, domain_type, role, status) VALUES (?, ?, ?, 'external', 'addon', 'pending')"
        )->execute([$user['id'], $accountId, $domain]);
        $domId = (int) $pdo->lastInsertId();

        $pdo->prepare(
            "INSERT INTO domain_verifications (domain_id, method, txt_host, txt_value, verified) VALUES (?, 'TXT', ?, ?, 0)"
        )->execute([$domId, '_nova-verify.' . $domain, $verifyToken]);

        $pdo->commit();
    } catch (\Throwable $e) {
        $pdo->rollBack();
        Router::json(['error' => 'Failed to add domain.'], 500);
        return;
    }

    logActivity($pdo, (int) $user['id'], (string) $user['email'], 'domain.added', 'domain', $domain, 'Added external domain');
    Router::json([
        'ok' => true,
        'message' => tr('api.domain_added'),
        'domain' => ['id' => $domId, 'domain_name' => $domain, 'txt_host' => '_nova-verify.' . $domain, 'txt_value' => $verifyToken],
    ], 201);
});

$router->add('POST', '/api/portal/tickets', function () use ($pdo): void {
    $user = requireJsonAuth($pdo);
    $body = Router::jsonBody();
    $subject = trim((string) ($body['subject'] ?? ''));
    $message = trim((string) ($body['message'] ?? ''));
    $category = trim((string) ($body['category'] ?? 'Technical'));

    if ($subject === '' || $message === '') {
        Router::json(['error' => 'Subject and message are required.'], 400);
        return;
    }

    $ticketNo = 'TKT-' . random_int(5000, 9999);
    $pdo->beginTransaction();
    try {
        $pdo->prepare(
            "INSERT INTO support_tickets (ticket_number, user_id, subject, category, priority, status) VALUES (?, ?, ?, ?, 'normal', 'open')"
        )->execute([$ticketNo, $user['id'], $subject, $category]);
        $ticketId = (int) $pdo->lastInsertId();

        $pdo->prepare('INSERT INTO support_messages (ticket_id, sender_id, message) VALUES (?, ?, ?)')
            ->execute([$ticketId, $user['id'], $message]);

        $pdo->commit();
    } catch (\Throwable $e) {
        $pdo->rollBack();
        Router::json(['error' => 'Failed to create ticket.'], 500);
        return;
    }

    logActivity($pdo, (int) $user['id'], (string) $user['email'], 'ticket.created', 'support_ticket', $ticketNo, $subject);
    Router::json([
        'ok' => true,
        'message' => tr('api.ticket_created'),
        'ticket' => ['id' => $ticketId, 'ticket_number' => $ticketNo, 'subject' => $subject, 'message_text' => $message],
    ], 201);
});

$router->add('GET', '/api/portal/files', function () use ($pdo, $tenantsRoot): void {
    $user = requireJsonAuth($pdo);
    $accountId = (int) ($_GET['account_id'] ?? 0);
    $dir = (string) ($_GET['dir'] ?? 'public_html');

    $acctStmt = $pdo->prepare("SELECT * FROM hosting_accounts WHERE id = ? AND user_id = ? AND status != 'deleted'");
    $acctStmt->execute([$accountId, $user['id']]);
    $acct = $acctStmt->fetch();
    if (!$acct) {
        Router::json(['error' => tr('api.not_found')], 404);
        return;
    }

    $base = $tenantsRoot . DIRECTORY_SEPARATOR . $acct['account_code'];
    if (!is_dir($base . DIRECTORY_SEPARATOR . 'public_html')) {
        @mkdir($base . DIRECTORY_SEPARATOR . 'public_html', 0750, true);
    }

    try {
        Router::json(['items' => FileManagerService::listDirectory($base, $dir)]);
    } catch (\Throwable $e) {
        Router::json(['error' => $e->getMessage()], 400);
    }
});

$router->add('POST', '/api/portal/files/upload', function () use ($pdo, $tenantsRoot): void {
    $user = requireJsonAuth($pdo);
    $isMultipart = !empty($_FILES['file']);
    $body = $isMultipart ? $_POST : Router::jsonBody();
    $accountId = (int) ($body['account_id'] ?? 0);
    $dir = trim((string) ($body['dir'] ?? 'public_html'), '/');

    $acctStmt = $pdo->prepare(
        "SELECT ha.*, hp.disk_mb FROM hosting_accounts ha JOIN hosting_plans hp ON hp.id = ha.plan_id WHERE ha.id = ? AND ha.user_id = ? AND ha.status != 'deleted'"
    );
    $acctStmt->execute([$accountId, $user['id']]);
    $acct = $acctStmt->fetch();
    if (!$acct) {
        Router::json(['error' => tr('api.not_found')], 404);
        return;
    }

    if ($isMultipart) {
        $file = $_FILES['file'];
        if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Router::json(['error' => 'Upload error.'], 400);
            return;
        }
        $filename = basename((string) ($file['name'] ?? ''));
        $content = file_get_contents((string) $file['tmp_name']);
        if ($content === false) {
            Router::json(['error' => 'Unable to read uploaded temp file.'], 400);
            return;
        }
    } else {
        $filename = basename((string) ($body['filename'] ?? ''));
        $content = (string) ($body['content'] ?? '');
    }

    $check = SecurityService::validateUploadFile($filename, strlen($content));
    if (!$check['valid']) {
        Router::json(['error' => $check['reason'] ?? 'Invalid file upload.'], 400);
        return;
    }

    $base = $tenantsRoot . DIRECTORY_SEPARATOR . $acct['account_code'];
    if (!is_dir($base . DIRECTORY_SEPARATOR . 'public_html')) {
        @mkdir($base . DIRECTORY_SEPARATOR . 'public_html', 0750, true);
    }
    $relPath = ($dir !== '' ? $dir . '/' : 'public_html/') . $filename;

    try {
        FileManagerService::writeFileContent($base, $relPath, $content, (int) $acct['disk_mb']);
        logActivity($pdo, (int) $user['id'], (string) $user['email'], 'files.uploaded', 'hosting_account', (string) $acct['account_code'], "Uploaded {$relPath}");
        Router::json(['ok' => true, 'message' => tr('api.file_uploaded'), 'path' => $relPath, 'size_bytes' => strlen($content)], 201);
    } catch (\Throwable $e) {
        Router::json(['error' => $e->getMessage()], 400);
    }
});

$router->add('POST', '/api/billing/webhook', function () use ($pdo): void {
    $secret = Env::get('PAYMENT_WEBHOOK_SECRET');
    $ts = (int) ($_SERVER['HTTP_X_NOVA_WEBHOOK_TIMESTAMP'] ?? 0);
    $sig = (string) ($_SERVER['HTTP_X_NOVA_WEBHOOK_SIGNATURE'] ?? '');
    $raw = file_get_contents('php://input') ?: '';
    $res = BillingService::processWebhook($pdo, $secret, $ts, $raw, $sig);
    Router::json($res['body'], $res['status']);
});

$router->add('POST', '/api/agent/heartbeat', function () use ($pdo): void {
    $secret = Env::get('NODE_AGENT_SHARED_SECRET');
    $ts = (int) ($_SERVER['HTTP_X_NOVA_TIMESTAMP'] ?? 0);
    $sig = (string) ($_SERVER['HTTP_X_NOVA_SIGNATURE'] ?? '');
    $nonce = preg_replace('/[^a-zA-Z0-9._-]/', '', (string) ($_SERVER['HTTP_X_NOVA_NONCE'] ?? ''));
    $raw = file_get_contents('php://input') ?: '';

    if (!SecurityService::verifyHmacSignature($secret, $ts, $raw, $sig)) {
        Router::json(['error' => 'Invalid or expired Node Agent HMAC signature.'], 401);
        return;
    }

    $body = json_decode($raw, true);
    if (!is_array($body) || empty($body['node_code'])) {
        Router::json(['error' => 'node_code required.'], 400);
        return;
    }
    $nodeCode = (string) $body['node_code'];

    if ($nonce !== '') {
        try {
            $pdo->prepare('INSERT INTO agent_nonces (node_code, nonce, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))')
                ->execute([$nodeCode, $nonce]);
        } catch (\Throwable $e) {
            Router::json(['error' => 'Replay attack detected: duplicate nonce.'], 401);
            return;
        }
    }

    $cpu = (float) ($body['cpu_usage_pct'] ?? 0.0);
    $status = $cpu >= 95.0 ? 'degraded' : 'online';
    $pdo->prepare(
        'UPDATE server_nodes SET status = ?, cpu_usage_pct = ?, used_ram_mb = ?, used_disk_mb = ?, last_heartbeat_at = NOW() WHERE node_code = ?'
    )->execute([$status, $cpu, (int) ($body['used_ram_mb'] ?? 0), (int) ($body['used_disk_mb'] ?? 0), $nodeCode]);

    Router::json(['ok' => true, 'status' => $status, 'overloaded' => $cpu >= 95.0]);
});

$router->add('POST', '/api/admin/nodes/heartbeat-pull', function () use ($pdo): void {
    requireJsonAuth($pdo, ['admin', 'super_admin']);
    $body = Router::jsonBody();
    $nodeCode = trim((string) ($body['node_code'] ?? ''));
    if ($nodeCode === '') {
        Router::json(['error' => 'node_code required.'], 400);
        return;
    }

    $stmt = $pdo->prepare('SELECT * FROM server_nodes WHERE node_code = ? LIMIT 1');
    $stmt->execute([$nodeCode]);
    $node = $stmt->fetch();
    if (!$node || empty($node['node_agent_url'])) {
        Router::json(['error' => 'Node or node_agent_url not found.'], 404);
        return;
    }

    $secret = Env::get('NODE_AGENT_SHARED_SECRET');
    $caInfo = Env::get('NODE_AGENT_CA_FILE');
    try {
        $resp = NodeAgentService::call(
            (string) $node['node_agent_url'],
            $secret,
            'heartbeat',
            ['node_code' => $nodeCode],
            $caInfo !== '' ? $caInfo : null
        );
    } catch (\Throwable $e) {
        Router::json(['error' => $e->getMessage()], 502);
        return;
    }

    if (!$resp['ok']) {
        Router::json(['error' => $resp['data']['error'] ?? 'Node Agent rejected request.', 'agent_status' => $resp['status']], 502);
        return;
    }

    $cpu = (float) ($resp['data']['cpu_usage_pct'] ?? 0.0);
    $status = $cpu >= 95.0 ? 'degraded' : 'online';
    $pdo->prepare(
        'UPDATE server_nodes SET status = ?, cpu_usage_pct = ?, used_ram_mb = ?, used_disk_mb = ?, last_heartbeat_at = NOW() WHERE id = ?'
    )->execute([$status, $cpu, (int) ($resp['data']['used_ram_mb'] ?? 0), (int) ($resp['data']['used_disk_mb'] ?? 0), $node['id']]);

    Router::json(['ok' => true, 'node_code' => $nodeCode, 'agent' => $resp['data']]);
});

$router->add('POST', '/api/admin/nodes/simulate', function () use ($pdo): void {
    requireJsonAuth($pdo, ['admin', 'super_admin']);
    $body = Router::jsonBody();
    $nodes = $pdo->query('SELECT * FROM server_nodes')->fetchAll();
    $scheduler = new NodeSchedulerService();
    $decision = $scheduler->selectBestNode(
        $nodes,
        max(100, (int) ($body['required_disk_mb'] ?? 500)),
        max(64, (int) ($body['required_ram_mb'] ?? 128)),
        !empty($body['preferred_region']) ? (string) $body['preferred_region'] : null
    );
    Router::json($decision);
});

// --- BOOTSTRAP 5 SSR WEB PAGES ---
$router->add('GET', '/', function () use ($pdo): void {
    $user = currentUser($pdo);
    $plans = $pdo->query('SELECT * FROM hosting_plans WHERE is_active = 1 ORDER BY monthly_price_thb ASC')->fetchAll();
    $cards = '';
    foreach ($plans as $plan) {
        $cards .= '<div class="col-md-3"><div class="card bg-black border-secondary h-100"><div class="card-body">'
            . '<h5 class="card-title text-info">' . Router::escape((string) $plan['name']) . '</h5>'
            . '<p class="text-secondary small">' . Router::escape((string) $plan['tagline']) . '</p>'
            . '<p class="display-6 fw-bold">฿' . Router::escape((string) $plan['monthly_price_thb']) . '<span class="fs-6 text-secondary">' . Router::escape(tr('home.per_month')) . '</span></p>'
            . '<ul class="list-unstyled small text-light">'
            . '<li>' . Router::escape(tr('home.disk')) . ': ' . (int) $plan['disk_mb'] . ' MB</li>'
            . '<li>' . Router::escape(tr('home.websites')) . ': ' . (int) $plan['max_websites'] . '</li>'
            . '<li>' . Router::escape(tr('home.databases')) . ': ' . (int) $plan['max_databases'] . '</li>'
            . '</ul></div></div></div>';
    }
    $html = '<div class="p-5 mb-4 bg-black border border-secondary rounded-3">'
        . '<h1 class="display-5 fw-bold">' . Router::escape(tr('home.hero_title')) . '</h1>'
        . '<p class="col-md-8 fs-5 text-secondary">' . Router::escape(tr('home.hero_subtitle')) . '</p>'
        . '<a class="btn btn-primary btn-lg me-2" href="?route=/register">' . Router::escape(tr('home.deploy_free')) . '</a>'
        . '<a class="btn btn-outline-info btn-lg" href="?route=/login">' . Router::escape(tr('home.login_btn')) . '</a>'
        . '</div><h2 class="h4 mb-3">' . Router::escape(tr('home.plans_heading')) . '</h2><div class="row g-3">' . $cards . '</div>';
    renderLayout(tr('home.page_title'), $html, $user);
});

$router->add('GET', '/login', function () use ($pdo): void {
    $csrf = SecurityService::generateCsrfToken();
    $html = '<div class="row justify-content-center"><div class="col-md-5"><div class="card bg-black border-secondary p-4">'
        . '<h2 class="h4 mb-3">' . Router::escape(tr('auth.sign_in_title')) . '</h2>'
        . '<form method="post" action="?route=/login">'
        . '<input type="hidden" name="csrf" value="' . Router::escape($csrf) . '"/>'
        . '<div class="mb-3"><label class="form-label">' . Router::escape(tr('auth.email')) . '</label><input type="email" name="email" class="form-control" required/></div>'
        . '<div class="mb-3"><label class="form-label">' . Router::escape(tr('auth.password')) . '</label><input type="password" name="password" class="form-control" required/></div>'
        . '<button class="btn btn-primary w-100">' . Router::escape(tr('auth.sign_in_btn')) . '</button></form></div></div></div>';
    renderLayout(tr('nav.sign_in'), $html, currentUser($pdo));
});

$router->add('POST', '/login', function () use ($pdo): void {
    if (!SecurityService::verifyCsrfToken((string) ($_POST['csrf'] ?? ''))) {
        http_response_code(403);
        renderLayout(tr('nav.sign_in'), '<div class="alert alert-danger">' . Router::escape(tr('auth.csrf_invalid')) . '</div>');
        return;
    }
    $email = strtolower(trim((string) ($_POST['email'] ?? '')));
    $pass = (string) ($_POST['password'] ?? '');
    $auth = authenticateUserWithPassword($pdo, $email, $pass);
    if (!$auth['ok']) {
        http_response_code($auth['status']);
        renderLayout(tr('nav.sign_in'), '<div class="alert alert-danger">' . Router::escape($auth['error']) . ' <a href="?route=/login">' . Router::escape(tr('auth.try_again')) . '</a></div>');
        return;
    }
    issueSession($pdo, (int) $auth['user']['id'], true);
    header('Location: ?route=/portal');
});

$router->add('GET', '/register', function () use ($pdo): void {
    $csrf = SecurityService::generateCsrfToken();
    $html = '<div class="row justify-content-center"><div class="col-md-5"><div class="card bg-black border-secondary p-4">'
        . '<h2 class="h4 mb-3">' . Router::escape(tr('auth.register_title')) . '</h2>'
        . '<form method="post" action="?route=/register">'
        . '<input type="hidden" name="csrf" value="' . Router::escape($csrf) . '"/>'
        . '<div class="mb-3"><label class="form-label">' . Router::escape(tr('auth.full_name')) . '</label><input type="text" name="full_name" class="form-control" required/></div>'
        . '<div class="mb-3"><label class="form-label">' . Router::escape(tr('auth.email')) . '</label><input type="email" name="email" class="form-control" required/></div>'
        . '<div class="mb-3"><label class="form-label">' . Router::escape(tr('auth.password_min')) . '</label><input type="password" name="password" minlength="8" class="form-control" required/></div>'
        . '<button class="btn btn-primary w-100">' . Router::escape(tr('auth.create_account_btn')) . '</button></form></div></div></div>';
    renderLayout(tr('nav.get_started'), $html, currentUser($pdo));
});

$router->add('POST', '/register', function () use ($pdo): void {
    if (!SecurityService::verifyCsrfToken((string) ($_POST['csrf'] ?? ''))) {
        http_response_code(403);
        renderLayout(tr('nav.get_started'), '<div class="alert alert-danger">' . Router::escape(tr('auth.csrf_invalid')) . '</div>');
        return;
    }
    $email = strtolower(trim((string) ($_POST['email'] ?? '')));
    $pass = (string) ($_POST['password'] ?? '');
    $name = trim((string) ($_POST['full_name'] ?? ''));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($pass) < 8 || $name === '') {
        http_response_code(400);
        renderLayout(tr('nav.get_started'), '<div class="alert alert-danger">' . Router::escape(tr('auth.invalid_input')) . '</div>');
        return;
    }
    $exists = $pdo->prepare('SELECT id FROM users WHERE email = ?');
    $exists->execute([$email]);
    if ($exists->fetch()) {
        http_response_code(409);
        renderLayout(tr('nav.get_started'), '<div class="alert alert-danger">' . Router::escape(tr('auth.email_exists')) . '</div>');
        return;
    }
    $algo = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT;
    $hash = password_hash($pass, $algo);
    $pdo->prepare("INSERT INTO users (email, password_hash, full_name, status) VALUES (?, ?, ?, 'active')")->execute([$email, $hash, $name]);
    $uid = (int) $pdo->lastInsertId();
    $roleId = (int) $pdo->query("SELECT id FROM roles WHERE name = 'customer'")->fetchColumn();
    $pdo->prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)')->execute([$uid, $roleId]);
    $pdo->prepare('INSERT INTO user_profiles (user_id) VALUES (?)')->execute([$uid]);
    issueSession($pdo, $uid, false);
    header('Location: ?route=/portal');
});

$router->add('POST', '/logout', function () use ($pdo): void {
    if (!SecurityService::verifyCsrfToken((string) ($_POST['csrf'] ?? ''))) {
        http_response_code(403);
        exit('Invalid CSRF token.');
    }
    if (!empty($_SESSION['nova_token'])) {
        $pdo->prepare('DELETE FROM sessions WHERE token_hash = ?')->execute([hash('sha256', (string) $_SESSION['nova_token'])]);
    }
    unset($_SESSION['nova_token']);
    if (session_status() === PHP_SESSION_ACTIVE) {
        @session_regenerate_id(true);
    }
    header('Location: ?route=/');
});

$router->add('GET', '/portal', function () use ($pdo): void {
    $user = currentUser($pdo);
    if (!$user) {
        header('Location: ?route=/login');
        return;
    }
    $stmt = $pdo->prepare(
        "SELECT ha.account_code, ha.primary_domain, ha.status, hp.name AS plan_name, sn.node_code
         FROM hosting_accounts ha
         JOIN hosting_plans hp ON hp.id = ha.plan_id
         JOIN server_nodes sn ON sn.id = ha.node_id
         WHERE ha.user_id = ? AND ha.status != 'deleted'"
    );
    $stmt->execute([$user['id']]);
    $rows = $stmt->fetchAll();
    $list = '';
    foreach ($rows as $r) {
        $list .= '<tr><td>' . Router::escape((string) $r['account_code']) . '</td><td>' . Router::escape((string) $r['primary_domain']) . '</td><td>' . Router::escape((string) $r['plan_name']) . '</td><td>' . Router::escape((string) $r['node_code']) . '</td><td><span class="badge bg-success">' . Router::escape((string) $r['status']) . '</span></td></tr>';
    }
    if ($list === '') {
        $list = '<tr><td colspan="5" class="text-secondary">' . Router::escape(tr('portal.empty')) . '</td></tr>';
    }
    $html = '<h1 class="h3 mb-3">' . Router::escape(tr('portal.title')) . '</h1>'
        . '<div class="card bg-black border-secondary"><div class="card-body">'
        . '<h2 class="h6 text-uppercase text-secondary mb-3">' . Router::escape(tr('portal.accounts')) . '</h2>'
        . '<table class="table table-dark table-striped"><thead><tr>'
        . '<th>' . Router::escape(tr('portal.code')) . '</th>'
        . '<th>' . Router::escape(tr('portal.domain')) . '</th>'
        . '<th>' . Router::escape(tr('portal.plan')) . '</th>'
        . '<th>' . Router::escape(tr('portal.node')) . '</th>'
        . '<th>' . Router::escape(tr('portal.status')) . '</th>'
        . '</tr></thead><tbody>' . $list . '</tbody></table>'
        . '</div></div>';
    renderLayout(tr('portal.title'), $html, $user);
});

$router->add('GET', '/admin', function () use ($pdo): void {
    $user = currentUser($pdo);
    if (!$user || array_intersect(['admin', 'super_admin'], $user['roles']) === []) {
        http_response_code(403);
        renderLayout(tr('nav.admin'), '<div class="alert alert-danger">' . Router::escape(tr('admin.access_denied')) . '</div>', $user);
        return;
    }
    $nodes = $pdo->query('SELECT node_code, name, region, status, cpu_usage_pct, active_accounts, max_accounts FROM server_nodes')->fetchAll();
    $rows = '';
    foreach ($nodes as $n) {
        $rows .= '<tr><td>' . Router::escape((string) $n['node_code']) . '</td><td>' . Router::escape((string) $n['name']) . '</td><td>' . Router::escape((string) $n['region']) . '</td><td>' . Router::escape((string) $n['status']) . '</td><td>' . Router::escape((string) $n['cpu_usage_pct']) . '%</td><td>' . (int) $n['active_accounts'] . '/' . (int) $n['max_accounts'] . '</td></tr>';
    }
    $html = '<h1 class="h3 mb-3">' . Router::escape(tr('admin.title')) . '</h1>'
        . '<div class="card bg-black border-secondary"><div class="card-body">'
        . '<table class="table table-dark table-striped"><thead><tr>'
        . '<th>' . Router::escape(tr('admin.code')) . '</th>'
        . '<th>' . Router::escape(tr('admin.name')) . '</th>'
        . '<th>' . Router::escape(tr('admin.region')) . '</th>'
        . '<th>' . Router::escape(tr('admin.status')) . '</th>'
        . '<th>' . Router::escape(tr('admin.cpu')) . '</th>'
        . '<th>' . Router::escape(tr('admin.slots')) . '</th>'
        . '</tr></thead><tbody>' . $rows . '</tbody></table>'
        . '</div></div>';
    renderLayout(tr('nav.admin'), $html, $user);
});

$router->dispatch($method, $route);
