<?php
declare(strict_types=1);

require_once __DIR__ . '/../app/Services/SecurityService.php';
require_once __DIR__ . '/../app/Support/Env.php';

use NovaHosting\Services\SecurityService;
use NovaHosting\Support\Env;

if (session_status() === PHP_SESSION_NONE) {
    ini_set('session.use_strict_mode', '1');
    session_set_cookie_params([
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => SecurityService::isHttpsRequest(),
    ]);
    session_start();
}

$lang = 'th';
$requestedLang = strtolower(trim((string) ($_GET['lang'] ?? '')));
if (in_array($requestedLang, ['th', 'en'], true)) {
    $lang = $requestedLang;
    $_SESSION['nova_lang'] = $lang;
} elseif (!empty($_SESSION['nova_lang']) && in_array($_SESSION['nova_lang'], ['th', 'en'], true)) {
    $lang = (string) $_SESSION['nova_lang'];
} elseif (!empty($_COOKIE['nova_lang']) && in_array($_COOKIE['nova_lang'], ['th', 'en'], true)) {
    $lang = (string) $_COOKIE['nova_lang'];
}

/** @var array<string, string> $messages */
$messages = require __DIR__ . '/../lang/' . $lang . '.php';
$itr = static function (string $key) use ($messages): string {
    return $messages[$key] ?? $key;
};

$storageBase = rtrim(Env::get('NOVA_STORAGE_PATH', __DIR__ . '/../storage'), DIRECTORY_SEPARATOR);
$lockFile = $storageBase . DIRECTORY_SEPARATOR . 'installation.lock';
if (file_exists($lockFile)) {
    http_response_code(403);
    exit($itr('install.already_installed'));
}

$checks = [
    'php_version' => version_compare(PHP_VERSION, '8.2.0', '>='),
    'pdo_mysql' => extension_loaded('pdo_mysql'),
    'openssl' => extension_loaded('openssl'),
    'curl' => extension_loaded('curl'),
    'zip' => extension_loaded('zip'),
    'mbstring' => extension_loaded('mbstring'),
    'storage_writable' => is_writable($storageBase) || @mkdir($storageBase, 0750, true),
];

$allPassed = !in_array(false, $checks, true);
$message = '';
$error = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST' && $allPassed) {
    if (!SecurityService::verifyCsrfToken((string) ($_POST['csrf'] ?? ''))) {
        http_response_code(403);
        $error = $itr('install.csrf_invalid');
    } else {
        $dbHost = trim((string) ($_POST['db_host'] ?? '127.0.0.1'));
        $dbNameRaw = trim((string) ($_POST['db_name'] ?? 'nova_hosting'));
        $dbUser = trim((string) ($_POST['db_user'] ?? 'nova_app'));
        $dbPass = (string) ($_POST['db_pass'] ?? '');
        $adminEmail = filter_var(trim((string) ($_POST['admin_email'] ?? '')), FILTER_VALIDATE_EMAIL);
        $adminPass = (string) ($_POST['admin_password'] ?? '');
        $adminName = trim((string) ($_POST['admin_name'] ?? 'NOVA Super Admin'));

        if (strtolower($dbUser) === 'root' || $dbUser === '') {
            http_response_code(400);
            $error = $itr('install.reject_root_user');
        } elseif (!$adminEmail || strlen($adminPass) < 8) {
            http_response_code(400);
            $error = $itr('install.invalid_admin');
        } else {
            try {
                $dbName = SecurityService::sanitizeIdentifier($dbNameRaw);
                $pdo = new PDO("mysql:host={$dbHost};dbname={$dbName};charset=utf8mb4", $dbUser, $dbPass, [
                    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                ]);

                $schemaSql = file_get_contents(__DIR__ . '/../database/schema.sql');
                if ($schemaSql === false) {
                    throw new RuntimeException('Cannot load database schema.');
                }
                $pdo->exec($schemaSql);

                $algo = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT;
                $hash = password_hash($adminPass, $algo);
                unset($adminPass, $dbPass);

                $stmt = $pdo->prepare("INSERT INTO users (email, password_hash, full_name, status, email_verified) VALUES (?, ?, ?, 'active', 1)");
                $stmt->execute([$adminEmail, $hash, $adminName]);
                $uid = (int) $pdo->lastInsertId();

                $roleId = (int) $pdo->query("SELECT id FROM roles WHERE name = 'super_admin'")->fetchColumn();
                $pdo->prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)')->execute([$uid, $roleId]);

                if (!is_dir($storageBase)) {
                    @mkdir($storageBase, 0750, true);
                }
                file_put_contents($lockFile, json_encode([
                    'installed_at' => date(DATE_ATOM),
                    'php_version' => PHP_VERSION,
                    'admin_email' => $adminEmail,
                    'db_user' => $dbUser,
                ], JSON_PRETTY_PRINT));
                @chmod($lockFile, 0640);

                $message = $itr('install.completed');
            } catch (Throwable $e) {
                unset($adminPass, $dbPass);
                http_response_code(500);
                // Avoid echoing any raw connection string or credentials in UI errors
                $error = 'Installer database step failed (' . htmlspecialchars($e->getCode() ? (string) $e->getCode() : 'ERR', ENT_QUOTES, 'UTF-8') . '). Check DB permissions and server logs.';
            }
        }
    }
}
$csrf = SecurityService::generateCsrfToken();
?>
<!doctype html>
<html lang="<?= htmlspecialchars($lang, ENT_QUOTES, 'UTF-8') ?>">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NOVA Hosting — Web Installer</title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" />
</head>
<body class="bg-dark text-light py-5">
  <div class="container">
    <div class="row justify-content-center"><div class="col-lg-8">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h1 class="h3 fw-bold mb-1">NOVA Public Web Hosting Installer</h1>
          <p class="text-secondary mb-0">PHP 8.2+ / MySQL / Multi-Node Control Plane Setup</p>
        </div>
        <div class="btn-group btn-group-sm">
          <a class="btn <?= $lang === 'th' ? 'btn-info text-dark fw-semibold' : 'btn-outline-secondary text-light' ?>" href="?lang=th">ไทย</a>
          <a class="btn <?= $lang === 'en' ? 'btn-info text-dark fw-semibold' : 'btn-outline-secondary text-light' ?>" href="?lang=en">EN</a>
        </div>
      </div>

      <div class="card bg-black border-secondary mb-4">
        <div class="card-body">
          <h2 class="h6 text-uppercase text-secondary mb-3">1. System Requirements</h2>
          <ul class="list-group list-group-flush">
            <?php foreach ($checks as $name => $ok): ?>
              <li class="list-group-item bg-black text-light border-secondary d-flex justify-content-between">
                <span><?= htmlspecialchars($name, ENT_QUOTES, 'UTF-8') ?></span>
                <span class="<?= $ok ? 'text-success' : 'text-danger' ?>"><?= $ok ? 'PASS' : 'FAIL' ?></span>
              </li>
            <?php endforeach; ?>
          </ul>
        </div>
      </div>

      <?php if ($message): ?>
        <div class="alert alert-success"><?= htmlspecialchars($message, ENT_QUOTES, 'UTF-8') ?></div>
      <?php elseif ($error): ?>
        <div class="alert alert-danger"><?= htmlspecialchars($error, ENT_QUOTES, 'UTF-8') ?></div>
      <?php endif; ?>

      <form method="post" class="card bg-black border-secondary p-4">
        <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf, ENT_QUOTES, 'UTF-8') ?>" />
        <h2 class="h6 text-uppercase text-secondary mb-3">2. Existing Database &amp; Super Admin Configuration</h2>
        <p class="text-secondary small">Create the database and user in your hosting control panel first. The installer only creates tables in that database.</p>
        <div class="row g-3">
          <div class="col-md-6"><label class="form-label">MySQL Host</label><input class="form-control" name="db_host" value="127.0.0.1" required /></div>
          <div class="col-md-6"><label class="form-label">Database Name</label><input class="form-control" name="db_name" value="nova_hosting" required /></div>
          <div class="col-md-6"><label class="form-label">DB Username (non-root)</label><input class="form-control" name="db_user" value="nova_app" required /></div>
          <div class="col-md-6"><label class="form-label">DB Password</label><input type="password" class="form-control" name="db_pass" required /></div>
          <div class="col-md-6"><label class="form-label">Super Admin Name</label><input class="form-control" name="admin_name" value="Platform Owner" required /></div>
          <div class="col-md-6"><label class="form-label">Super Admin Email</label><input type="email" class="form-control" name="admin_email" required /></div>
          <div class="col-12"><label class="form-label">Super Admin Password (min 8 chars)</label><input type="password" class="form-control" name="admin_password" minlength="8" required /></div>
        </div>
        <button type="submit" class="btn btn-primary mt-4" <?= $allPassed ? '' : 'disabled' ?>>Install Schema &amp; Lock Installer</button>
      </form>
    </div></div>
  </div>
</body>
</html>
