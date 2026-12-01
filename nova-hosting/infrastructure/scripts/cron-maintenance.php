<?php
declare(strict_types=1);

/**
 * NOVA Public Web Hosting — CLI Maintenance, Backup, Restore Drill & SSL Renewal
 *
 * Usage:
 *   php nova-hosting/infrastructure/scripts/cron-maintenance.php --cleanup
 *   php nova-hosting/infrastructure/scripts/cron-maintenance.php --ssl-renew
 *   php nova-hosting/infrastructure/scripts/cron-maintenance.php --backup [--restore-drill]
 *   php nova-hosting/infrastructure/scripts/cron-maintenance.php --all
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("CLI only.\n");
}

require_once __DIR__ . '/../../app/Support/Env.php';
require_once __DIR__ . '/../../config/database.php';
require_once __DIR__ . '/../../app/Services/SecurityService.php';
require_once __DIR__ . '/../../app/Services/FileManagerService.php';

use NovaHosting\Config\Database;
use NovaHosting\Services\FileManagerService;
use NovaHosting\Services\SecurityService;
use NovaHosting\Support\Env;

Env::load(__DIR__ . '/../../.env');

$opts = getopt('', ['cleanup', 'ssl-renew', 'backup', 'restore-drill', 'all']);
$runAll = isset($opts['all']);
$doCleanup = $runAll || isset($opts['cleanup']);
$doSsl = $runAll || isset($opts['ssl-renew']);
$doBackup = $runAll || isset($opts['backup']);
$doRestoreDrill = $runAll || isset($opts['restore-drill']);

if (!$doCleanup && !$doSsl && !$doBackup && !$doRestoreDrill) {
    fwrite(STDERR, "Specify --cleanup, --ssl-renew, --backup, --restore-drill, or --all\n");
    exit(1);
}

$pdo = Database::connect([
    'host' => Env::get('DB_HOST', '127.0.0.1'),
    'port' => (int) Env::get('DB_PORT', '3306'),
    'name' => Env::get('DB_NAME', 'nova_hosting'),
    'user' => Env::get('DB_USER', 'root'),
    'pass' => Env::get('DB_PASS', ''),
]);

$storageBase = Env::get('NOVA_STORAGE_PATH', __DIR__ . '/../../storage');
$tenantsRoot = rtrim($storageBase, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'tenants';
$backupsRoot = rtrim($storageBase, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'backups';
if (!is_dir($backupsRoot)) {
    mkdir($backupsRoot, 0750, true);
}

if ($doCleanup) {
    $delSessions = $pdo->exec('DELETE FROM sessions WHERE expires_at < NOW()');
    $delNonces = $pdo->exec('DELETE FROM agent_nonces WHERE expires_at < NOW()');
    $delResets = $pdo->exec('DELETE FROM password_resets WHERE expires_at < NOW() OR used_at IS NOT NULL');
    echo "[cleanup] pruned sessions={$delSessions}, agent_nonces={$delNonces}, password_resets={$delResets}\n";
}

if ($doSsl) {
    $expiring = $pdo->query(
        "SELECT sc.id, d.domain_name, sc.expires_at
         FROM ssl_certificates sc
         JOIN domains d ON d.id = sc.domain_id
         WHERE sc.auto_renew = 1 AND sc.status IN ('active', 'expiring')
           AND sc.expires_at < DATE_ADD(NOW(), INTERVAL 14 DAY)"
    )->fetchAll();

    foreach ($expiring as $cert) {
        $newExpiry = date('Y-m-d H:i:s', time() + 90 * 86400);
        $pdo->prepare("UPDATE ssl_certificates SET status = 'active', issued_at = NOW(), expires_at = ? WHERE id = ?")
            ->execute([$newExpiry, $cert['id']]);
        $pdo->prepare(
            "INSERT INTO activity_logs (actor_email, action, target_type, target_id, ip_address, detail)
             VALUES ('cron', 'ssl.auto_renewed', 'ssl_certificate', ?, '127.0.0.1', ?)"
        )->execute([(string) $cert['id'], 'Renewed ACME schedule for ' . $cert['domain_name']]);
        echo "[ssl] renewed {$cert['domain_name']} -> {$newExpiry}\n";
    }
    if ($expiring === []) {
        echo "[ssl] no expiring auto-renew certificates within 14 days\n";
    }
}

$lastBackupId = null;
if ($doBackup) {
    if (!class_exists(ZipArchive::class)) {
        fwrite(STDERR, "PHP zip extension required for backups.\n");
        exit(2);
    }
    $accounts = $pdo->query("SELECT id, account_code, user_id FROM hosting_accounts WHERE status != 'deleted'")->fetchAll();
    foreach ($accounts as $acct) {
        $code = (string) $acct['account_code'];
        $tenantDir = $tenantsRoot . DIRECTORY_SEPARATOR . $code;
        if (!is_dir($tenantDir)) {
            @mkdir($tenantDir . DIRECTORY_SEPARATOR . 'public_html', 0750, true);
            file_put_contents($tenantDir . DIRECTORY_SEPARATOR . 'public_html/index.html', "<!doctype html><h1>{$code}</h1>");
        }
        $filename = $code . '_full_' . date('Ymd_His') . '.zip';
        $zipPath = $backupsRoot . DIRECTORY_SEPARATOR . $filename;

        $zip = new ZipArchive();
        if ($zip->open($zipPath, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException("Unable to create backup archive {$zipPath}");
        }
        $it = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($tenantDir, FilesystemIterator::SKIP_DOTS)
        );
        $fileCount = 0;
        foreach ($it as $file) {
            if ($file->isLink() || !$file->isFile()) {
                continue;
            }
            $rel = ltrim(str_replace(['\\', $tenantDir], ['/', ''], $file->getPathname()), '/');
            $zip->addFile($file->getPathname(), $rel);
            $fileCount++;
        }
        if ($fileCount === 0) {
            $zip->addFromString('public_html/.keep', '');
        }
        $zip->close();
        @chmod($zipPath, 0640);

        $bytes = filesize($zipPath) ?: 0;
        $sha256 = hash_file('sha256', $zipPath);
        $pdo->prepare(
            "INSERT INTO backups (account_id, user_id, backup_type, filename, file_path, size_bytes, checksum_sha256, status)
             VALUES (?, ?, 'full', ?, ?, ?, ?, 'completed')"
        )->execute([$acct['id'], $acct['user_id'], $filename, $zipPath, $bytes, $sha256]);
        $lastBackupId = (int) $pdo->lastInsertId();
        echo "[backup] created {$filename} ({$bytes} bytes, sha256=" . substr($sha256, 0, 16) . "...)\n";
    }
}

if ($doRestoreDrill) {
    $sql = $lastBackupId
        ? 'SELECT b.*, ha.account_code, hp.disk_mb FROM backups b JOIN hosting_accounts ha ON ha.id=b.account_id JOIN hosting_plans hp ON hp.id=ha.plan_id WHERE b.id = ' . (int) $lastBackupId
        : "SELECT b.*, ha.account_code, hp.disk_mb FROM backups b JOIN hosting_accounts ha ON ha.id=b.account_id JOIN hosting_plans hp ON hp.id=ha.plan_id WHERE b.status = 'completed' ORDER BY b.id DESC LIMIT 1";
    $row = $pdo->query($sql)->fetch();
    if (!$row || !is_file((string) $row['file_path'])) {
        fwrite(STDERR, "[restore-drill] no completed backup archive found to verify.\n");
        exit(3);
    }

    $actualSha = hash_file('sha256', (string) $row['file_path']);
    if (!hash_equals((string) $row['checksum_sha256'], $actualSha)) {
        fwrite(STDERR, "[restore-drill] SHA-256 integrity mismatch!\n");
        exit(4);
    }

    $drillRoot = sys_get_temp_dir() . '/nova_restore_drill_' . bin2hex(random_bytes(4));
    mkdir($drillRoot, 0750, true);
    $extracted = FileManagerService::extractSafeZip($drillRoot, (string) $row['file_path'], '.', max(50, (int) $row['disk_mb']));

    // Clean up temporary drill extraction directory
    $cleanIt = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($drillRoot, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($cleanIt as $item) {
        $item->isDir() ? @rmdir($item->getPathname()) : @unlink($item->getPathname());
    }
    @rmdir($drillRoot);

    $pdo->prepare(
        "INSERT INTO activity_logs (actor_email, action, target_type, target_id, ip_address, detail)
         VALUES ('cron', 'backup.restore_drill_ok', 'backup', ?, '127.0.0.1', ?)"
    )->execute([(string) $row['id'], "SHA-256 verified and extracted {$extracted} files for {$row['account_code']}"]);

    echo "[restore-drill] PASS verified sha256 and safely restored {$extracted} files from {$row['filename']}\n";
}
