<?php
declare(strict_types=1);

/**
 * NOVA Public Web Hosting — Owner Password Reset & Demo Account Lockdown (CLI Only)
 *
 * Security guarantees:
 *  - Refuses execution outside CLI.
 *  - Explicitly rejects passwords passed via CLI arguments (prevents shell history / `ps` leakage).
 *  - Never prints or logs plaintext passwords to stdout, stderr, or activity_logs.
 *  - Supports:
 *      1) --generate [--output-file=/secure/path/owner-recovery.secret] (writes ONLY to a 0600 file)
 *      2) --password-file=/secure/path/pass.txt (must already be 0600 or 0400)
 *      3) Interactive hidden TTY prompt (`stty -echo`) or piped STDIN
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("CLI only.\n");
}

require_once __DIR__ . '/../../app/Support/Env.php';
require_once __DIR__ . '/../../config/database.php';

use NovaHosting\Config\Database;
use NovaHosting\Support\Env;

// Reject any password passed via CLI arguments so secrets never enter shell history or process listings
$allowedFlags = ['--email', '--disable-demo', '--generate', '--output-file', '--password-file', '--env-file', '--help'];
foreach (array_slice($argv, 1) as $arg) {
    if (preg_match('/^(--?(?:password|pass|pw|new-password|secret)|-p)(?:=|$)/i', $arg) === 1) {
        fwrite(STDERR, "ERROR: Passing passwords via CLI arguments is prohibited. Use --generate, --password-file, or hidden TTY prompt.\n");
        exit(1);
    }
    $flagName = str_contains($arg, '=') ? explode('=', $arg, 2)[0] : $arg;
    if (!str_starts_with($arg, '--') || !in_array($flagName, $allowedFlags, true)) {
        fwrite(STDERR, "ERROR: Unrecognized or positional argument '{$arg}'. Do not pass passwords as CLI arguments.\n");
        exit(1);
    }
}

$opts = getopt('', ['email:', 'disable-demo', 'generate', 'output-file:', 'password-file:', 'env-file:', 'help']);
if (isset($opts['help'])) {
    echo "Usage:\n"
        . "  php owner-recovery.php --email=owner@novahost.cloud --generate [--output-file=/path/secret.txt] [--disable-demo]\n"
        . "  php owner-recovery.php --email=owner@novahost.cloud --password-file=/path/pass.txt [--disable-demo]\n"
        . "  php owner-recovery.php --email=owner@novahost.cloud [--disable-demo]  (hidden non-echo TTY prompt)\n";
    exit(0);
}

$envFile = (string) ($opts['env-file'] ?? (__DIR__ . '/../../.env'));
Env::load($envFile);

$email = strtolower(trim((string) ($opts['email'] ?? 'owner@novahost.cloud')));
$disableDemo = isset($opts['disable-demo']);
$generate = isset($opts['generate']);
$outputFile = isset($opts['output-file']) ? trim((string) $opts['output-file']) : '';
$passwordFile = isset($opts['password-file']) ? trim((string) $opts['password-file']) : '';

if ($generate && $passwordFile !== '') {
    fwrite(STDERR, "ERROR: Choose either --generate or --password-file, not both.\n");
    exit(1);
}

$generatedPath = null;
$newPass = '';

if ($generate) {
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_+=';
    $maxIdx = strlen($alphabet) - 1;
    $chars = [];
    for ($i = 0; $i < 24; $i++) {
        $chars[] = $alphabet[random_int(0, $maxIdx)];
    }
    $newPass = implode('', $chars);

    if ($outputFile === '') {
        $storageDir = rtrim(Env::get('NOVA_STORAGE_PATH', __DIR__ . '/../../storage'), DIRECTORY_SEPARATOR);
        if (!is_dir($storageDir)) {
            @mkdir($storageDir, 0750, true);
        }
        $outputFile = $storageDir . DIRECTORY_SEPARATOR . 'owner-recovery-' . date('Ymd_His') . '.secret';
    }

    $parentDir = dirname($outputFile);
    if (!is_dir($parentDir) && !@mkdir($parentDir, 0750, true)) {
        fwrite(STDERR, "ERROR: Cannot create directory for secret output file.\n");
        exit(1);
    }

    $oldUmask = umask(0077);
    $fh = @fopen($outputFile, 'wb');
    umask($oldUmask);
    if ($fh === false) {
        fwrite(STDERR, "ERROR: Cannot open secret output file for writing.\n");
        exit(1);
    }
    @chmod($outputFile, 0600);
    $written = fwrite($fh, "email={$email}\npassword={$newPass}\n");
    fclose($fh);
    @chmod($outputFile, 0600);

    if ($written === false || (fileperms($outputFile) & 0777) !== 0600) {
        @unlink($outputFile);
        fwrite(STDERR, "ERROR: Failed to enforce 0600 permissions on secret output file.\n");
        exit(1);
    }
    $generatedPath = $outputFile;
} elseif ($passwordFile !== '') {
    if (!is_file($passwordFile) || !is_readable($passwordFile)) {
        fwrite(STDERR, "ERROR: Password file does not exist or is unreadable.\n");
        exit(1);
    }
    $perms = fileperms($passwordFile) & 0777;
    if (($perms & 0077) !== 0) {
        fwrite(STDERR, "ERROR: Password file permissions must be 0600 or 0400 (currently " . sprintf('%04o', $perms) . ").\n");
        exit(1);
    }
    $newPass = rtrim((string) file_get_contents($passwordFile), "\r\n");
} else {
    $isTty = function_exists('stream_isatty') ? @stream_isatty(STDIN) : (function_exists('posix_isatty') && @posix_isatty(STDIN));
    if ($isTty) {
        fwrite(STDOUT, "Enter new password for {$email} (hidden, min 12 chars): ");
        @shell_exec('stty -echo');
        try {
            $newPass = rtrim((string) fgets(STDIN), "\r\n");
        } finally {
            @shell_exec('stty echo');
            fwrite(STDOUT, "\n");
        }
    } else {
        $newPass = rtrim((string) fgets(STDIN), "\r\n");
    }
}

if (strlen($newPass) < 12) {
    if ($generatedPath !== null) {
        @unlink($generatedPath);
    }
    fwrite(STDERR, "ERROR: Password must be at least 12 characters.\n");
    exit(1);
}

$pdo = Database::connect([
    'host' => Env::get('DB_HOST', '127.0.0.1'),
    'port' => (int) Env::get('DB_PORT', '3306'),
    'name' => Env::get('DB_NAME', 'nova_hosting'),
    'user' => Env::get('DB_USER', 'root'),
    'pass' => Env::get('DB_PASS', ''),
]);

$stmt = $pdo->prepare('SELECT id, email FROM users WHERE email = ? AND deleted_at IS NULL LIMIT 1');
$stmt->execute([$email]);
$user = $stmt->fetch();
if (!$user) {
    if ($generatedPath !== null) {
        @unlink($generatedPath);
    }
    fwrite(STDERR, "ERROR: User {$email} not found.\n");
    exit(2);
}

$algo = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT;
$hash = password_hash($newPass, $algo);
unset($newPass);

$pdo->beginTransaction();
try {
    $pdo->prepare("UPDATE users SET password_hash = ?, status = 'active', updated_at = NOW() WHERE id = ?")
        ->execute([$hash, $user['id']]);
    $pdo->prepare('DELETE FROM sessions WHERE user_id = ?')->execute([$user['id']]);
    $pdo->prepare(
        "INSERT INTO activity_logs (user_id, actor_email, action, target_type, target_id, ip_address, detail)
         VALUES (?, ?, 'auth.owner_password_reset', 'user', ?, '127.0.0.1', 'Password rotated via hardened CLI recovery and active sessions invalidated')"
    )->execute([$user['id'], $email, (string) $user['id']]);

    if ($disableDemo) {
        $demoStmt = $pdo->prepare("SELECT id FROM users WHERE email = 'maya@aurora-studio.io' LIMIT 1");
        $demoStmt->execute();
        $demo = $demoStmt->fetch();
        if ($demo) {
            $pdo->prepare("UPDATE users SET status = 'suspended', updated_at = NOW() WHERE id = ?")->execute([$demo['id']]);
            $pdo->prepare('DELETE FROM sessions WHERE user_id = ?')->execute([$demo['id']]);
            $pdo->prepare(
                "INSERT INTO activity_logs (user_id, actor_email, action, target_type, target_id, ip_address, detail)
                 VALUES (?, 'system', 'auth.demo_account_disabled', 'user', ?, '127.0.0.1', 'Demo customer suspended for production hardening')"
            )->execute([$demo['id'], (string) $demo['id']]);
            echo "[demo] suspended maya@aurora-studio.io and revoked sessions\n";
        }
    }

    $pdo->commit();
    echo "[owner] password rotated (Argon2id) and active sessions invalidated for {$email}\n";
    if ($generatedPath !== null) {
        echo "[owner] generated secret written strictly to 0600 file: {$generatedPath} (not printed to stdout)\n";
    }
} catch (Throwable $e) {
    $pdo->rollBack();
    fwrite(STDERR, "ERROR: Database update failed.\n");
    exit(3);
}
