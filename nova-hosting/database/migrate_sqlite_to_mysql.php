<?php
declare(strict_types=1);

/**
 * NOVA Public Web Hosting — SQLite Control Plane -> MySQL/MariaDB Migration Script
 *
 * Usage:
 *   php nova-hosting/database/migrate_sqlite_to_mysql.php --sqlite=/path/to/backup_copy.db
 *
 * Safety: Refuses to open the live control plane DB directly; always pass a backup/copy file.
 */

require_once __DIR__ . '/../app/Support/Env.php';
require_once __DIR__ . '/../config/database.php';

use NovaHosting\Config\Database;
use NovaHosting\Support\Env;

Env::load(__DIR__ . '/../.env');

$options = getopt('', ['sqlite:', 'verify']);
$sqlitePath = (string) ($options['sqlite'] ?? '');
if ($sqlitePath === '' || !is_file($sqlitePath)) {
    fwrite(STDERR, "Usage: php migrate_sqlite_to_mysql.php --sqlite=/path/to/copy.db [--verify]\n");
    exit(1);
}

$liveControlPlane = realpath(__DIR__ . '/../../storage/nova_control_plane.db');
$realSource = realpath($sqlitePath);
if ($liveControlPlane !== false && $realSource === $liveControlPlane) {
    fwrite(STDERR, "ERROR: Refusing to run against live storage/nova_control_plane.db. Pass a backup copy.\n");
    exit(2);
}

$sqlite = new PDO('sqlite:' . $realSource, null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);

$mysql = Database::connect([
    'host' => Env::get('DB_HOST', '127.0.0.1'),
    'port' => (int) Env::get('DB_PORT', '3306'),
    'name' => Env::get('DB_NAME', 'nova_hosting'),
    'user' => Env::get('DB_USER', 'root'),
    'pass' => Env::get('DB_PASS', ''),
]);

function normalizeDt(?string $val): ?string
{
    if ($val === null || trim($val) === '') {
        return null;
    }
    $ts = strtotime($val);
    if ($ts === false) {
        return $val;
    }
    return date('Y-m-d H:i:s', $ts);
}

$tablesOrder = [
    'roles' => ['cols' => ['id', 'name', 'description'], 'dt' => []],
    'permissions' => ['cols' => ['id', 'code', 'description'], 'dt' => []],
    'users' => ['cols' => ['id', 'email', 'password_hash', 'full_name', 'status', 'email_verified', 'two_factor_enabled', 'two_factor_secret', 'credit_balance_thb', 'created_at', 'updated_at', 'deleted_at'], 'dt' => ['created_at', 'updated_at', 'deleted_at']],
    'user_roles' => ['cols' => ['user_id', 'role_id'], 'dt' => []],
    'user_profiles' => ['cols' => ['user_id', 'company', 'phone', 'country', 'timezone'], 'dt' => []],
    'sessions' => ['cols' => ['id', 'user_id', 'token_hash', 'ip_address', 'user_agent', 'remember_me', 'expires_at', 'created_at', 'last_seen_at'], 'dt' => ['expires_at', 'created_at', 'last_seen_at']],
    'password_resets' => ['cols' => ['id', 'user_id', 'token_hash', 'expires_at', 'used_at', 'created_at'], 'dt' => ['expires_at', 'used_at', 'created_at']],
    'email_verifications' => ['cols' => ['id', 'user_id', 'token_hash', 'pending_email', 'expires_at', 'verified_at', 'created_at'], 'dt' => ['expires_at', 'verified_at', 'created_at']],
    'two_factor_recovery_codes' => ['cols' => ['id', 'user_id', 'code_hash', 'used_at', 'created_at'], 'dt' => ['used_at', 'created_at']],
    'login_attempts' => ['cols' => ['id', 'email', 'ip_address', 'success', 'reason', 'created_at'], 'dt' => ['created_at']],
    'hosting_plans' => ['cols' => ['id', 'slug', 'name', 'tagline', 'tier_type', 'disk_mb', 'bandwidth_mb', 'max_websites', 'max_databases', 'max_domains', 'max_subdomains', 'monthly_price_thb', 'annual_price_thb', 'php_version', 'is_active', 'created_at'], 'dt' => ['created_at']],
    'server_nodes' => ['cols' => ['id', 'node_code', 'name', 'hostname', 'ip_address', 'region', 'os_name', 'web_server', 'status', 'maintenance_mode', 'total_disk_mb', 'used_disk_mb', 'total_ram_mb', 'used_ram_mb', 'max_accounts', 'active_accounts', 'cpu_usage_pct', 'bandwidth_mbps', 'uptime_seconds', 'weight', 'is_local_host', 'node_agent_url', 'agent_token_hash', 'last_heartbeat_at', 'created_at'], 'dt' => ['last_heartbeat_at', 'created_at']],
    'agent_nonces' => ['cols' => ['node_code', 'nonce', 'expires_at', 'created_at'], 'dt' => ['expires_at', 'created_at']],
    'node_heartbeats' => ['cols' => ['id', 'node_id', 'status', 'apache_status', 'nginx_status', 'mysql_status', 'php_fpm_status', 'uptime_seconds', 'created_at'], 'dt' => ['created_at']],
    'node_metrics' => ['cols' => ['id', 'node_id', 'cpu_pct', 'ram_pct', 'disk_pct', 'network_mbps', 'disk_io_mbps', 'recorded_at'], 'dt' => ['recorded_at']],
    'hosting_accounts' => ['cols' => ['id', 'account_code', 'user_id', 'plan_id', 'node_id', 'system_username', 'primary_domain', 'status', 'disk_used_mb', 'bandwidth_used_mb', 'ftp_host', 'ftp_username', 'ftp_port', 'expires_at', 'created_at', 'updated_at'], 'dt' => ['expires_at', 'created_at', 'updated_at']],
    'hosting_websites' => ['cols' => ['id', 'account_id', 'user_id', 'domain_name', 'document_root', 'php_version', 'ssl_enabled', 'force_https', 'status', 'created_at'], 'dt' => ['created_at']],
    'domains' => ['cols' => ['id', 'user_id', 'account_id', 'domain_name', 'domain_type', 'role', 'status', 'redirect_url', 'cloudflare_zone_id', 'expires_at', 'created_at'], 'dt' => ['expires_at', 'created_at']],
    'domain_verifications' => ['cols' => ['id', 'domain_id', 'method', 'txt_host', 'txt_value', 'verified', 'checked_at'], 'dt' => ['checked_at']],
    'dns_providers' => ['cols' => ['id', 'provider_name', 'account_label', 'encrypted_api_token', 'default_zone_id', 'default_zone_name', 'is_configured', 'last_verified_at', 'last_error'], 'dt' => ['last_verified_at']],
    'domain_records' => ['cols' => ['id', 'domain_id', 'cloudflare_record_id', 'record_type', 'name', 'content', 'ttl', 'priority', 'proxied', 'sync_status', 'updated_at'], 'dt' => ['updated_at']],
    'ssl_certificates' => ['cols' => ['id', 'domain_id', 'user_id', 'provider', 'challenge_type', 'status', 'force_https', 'auto_renew', 'cert_path', 'revoked_at', 'issued_at', 'expires_at'], 'dt' => ['revoked_at', 'issued_at', 'expires_at']],
    'databases' => ['cols' => ['id', 'account_id', 'user_id', 'db_name', 'charset', 'size_mb', 'created_at'], 'dt' => ['created_at']],
    'database_users' => ['cols' => ['id', 'database_id', 'user_id', 'db_username', 'password_hash', 'privileges', 'created_at'], 'dt' => ['created_at']],
    'orders' => ['cols' => ['id', 'order_number', 'user_id', 'plan_id', 'billing_cycle', 'subtotal_thb', 'discount_thb', 'tax_vat_thb', 'total_thb', 'promo_code', 'status', 'created_at'], 'dt' => ['created_at']],
    'order_items' => ['cols' => ['id', 'order_id', 'description', 'quantity', 'unit_price_thb'], 'dt' => []],
    'payments' => ['cols' => ['id', 'order_id', 'user_id', 'gateway', 'transaction_id', 'idempotency_key', 'amount_thb', 'status', 'webhook_verified', 'paid_at'], 'dt' => ['paid_at']],
    'subscriptions' => ['cols' => ['id', 'user_id', 'account_id', 'plan_id', 'billing_cycle', 'auto_renew', 'status', 'current_period_end', 'created_at'], 'dt' => ['current_period_end', 'created_at']],
    'invoices' => ['cols' => ['id', 'invoice_number', 'order_id', 'user_id', 'amount_thb', 'status', 'issued_at'], 'dt' => ['issued_at']],
    'payment_webhook_events' => ['cols' => ['id', 'event_id', 'event_type', 'order_number', 'transaction_id', 'status', 'payload_json', 'processed_at'], 'dt' => ['processed_at']],
    'backups' => ['cols' => ['id', 'account_id', 'user_id', 'backup_type', 'filename', 'file_path', 'size_bytes', 'checksum_sha256', 'status', 'retention_days', 'error_log', 'created_at'], 'dt' => ['created_at']],
    'hosting_usage' => ['cols' => ['id', 'account_id', 'disk_mb', 'bandwidth_mb', 'requests_count', 'recorded_date'], 'dt' => []],
    'provisioning_jobs' => ['cols' => ['id', 'account_id', 'node_id', 'action', 'status', 'idempotency_key', 'error_message', 'retry_count', 'created_at', 'completed_at'], 'dt' => ['created_at', 'completed_at']],
    'provisioning_logs' => ['cols' => ['id', 'job_id', 'step_order', 'step_name', 'status', 'detail', 'created_at'], 'dt' => ['created_at']],
    'support_tickets' => ['cols' => ['id', 'ticket_number', 'user_id', 'assigned_to', 'subject', 'category', 'priority', 'status', 'created_at', 'updated_at'], 'dt' => ['created_at', 'updated_at']],
    'support_messages' => ['cols' => ['id', 'ticket_id', 'sender_id', 'message', 'attachment_name', 'is_internal_note', 'created_at'], 'dt' => ['created_at']],
    'notifications' => ['cols' => ['id', 'user_id', 'title', 'body', 'is_read', 'created_at'], 'dt' => ['created_at']],
    'activity_logs' => ['cols' => ['id', 'user_id', 'actor_email', 'action', 'target_type', 'target_id', 'ip_address', 'detail', 'created_at'], 'dt' => ['created_at']],
    'system_settings' => ['cols' => ['setting_key', 'setting_value', 'updated_at'], 'dt' => ['updated_at']],
];

$mysql->exec('SET FOREIGN_KEY_CHECKS = 0');

// Clear target tables in reverse order for clean idempotent re-run
foreach (array_reverse(array_keys($tablesOrder)) as $tbl) {
    $mysql->exec("DELETE FROM `{$tbl}`");
}
$mysql->exec('DELETE FROM `backup_schedules`');

foreach ($tablesOrder as $tbl => $meta) {
    $cols = $meta['cols'];
    $dtCols = array_flip($meta['dt']);
    $selectSql = 'SELECT ' . implode(', ', array_map(static fn(string $c): string => "\"{$c}\"", $cols)) . " FROM \"{$tbl}\"";
    $rows = $sqlite->query($selectSql)->fetchAll();

    if ($rows !== []) {
        $colList = implode(', ', array_map(static fn(string $c): string => "`{$c}`", $cols));
        $placeholders = implode(', ', array_fill(0, count($cols), '?'));
        $insert = $mysql->prepare("INSERT INTO `{$tbl}` ({$colList}) VALUES ({$placeholders})");
        foreach ($rows as $row) {
            $vals = [];
            foreach ($cols as $col) {
                $val = $row[$col] ?? null;
                if (isset($dtCols[$col])) {
                    $val = normalizeDt($val === null ? null : (string) $val);
                }
                $vals[] = $val;
            }
            $insert->execute($vals);
        }
    }
}

// Migrate backup_schedules (joins hosting_accounts for user_id)
$bsRows = $sqlite->query(
    'SELECT bs.account_id, ha.user_id, bs.frequency, bs.retention_days, bs.enabled, bs.next_run_at
     FROM backup_schedules bs JOIN hosting_accounts ha ON ha.id = bs.account_id'
)->fetchAll();
$bsIns = $mysql->prepare(
    'INSERT INTO `backup_schedules` (`account_id`, `user_id`, `frequency`, `retention_days`, `enabled`, `next_run_at`) VALUES (?, ?, ?, ?, ?, ?)'
);
foreach ($bsRows as $r) {
    $bsIns->execute([$r['account_id'], $r['user_id'], $r['frequency'], $r['retention_days'], $r['enabled'], normalizeDt((string) $r['next_run_at'])]);
}

$mysql->exec('SET FOREIGN_KEY_CHECKS = 1');

$allTables = array_merge(array_keys($tablesOrder), ['backup_schedules']);
$mismatches = 0;
foreach ($allTables as $tbl) {
    $sCnt = (int) $sqlite->query("SELECT COUNT(*) FROM \"{$tbl}\"")->fetchColumn();
    $mCnt = (int) $mysql->query("SELECT COUNT(*) FROM `{$tbl}`")->fetchColumn();
    $status = $sCnt === $mCnt ? 'OK' : 'MISMATCH';
    if ($sCnt !== $mCnt) {
        $mismatches++;
    }
    echo sprintf("%-30s SQLite=%-5d MySQL=%-5d [%s]\n", $tbl, $sCnt, $mCnt, $status);
}

if ($mismatches > 0) {
    fwrite(STDERR, "Migration finished with {$mismatches} table row count mismatches.\n");
    exit(3);
}

echo "SQLite -> MySQL migration verified cleanly (0 mismatches).\n";
