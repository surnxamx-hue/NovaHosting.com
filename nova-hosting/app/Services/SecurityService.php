<?php
declare(strict_types=1);

namespace NovaHosting\Services;

final class SecurityService
{
    private const ALLOWED_EXTENSIONS = [
        'html', 'htm', 'css', 'js', 'mjs', 'json', 'txt', 'md', 'xml', 'svg',
        'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'woff', 'woff2', 'php',
        'sql', 'htaccess', 'env', 'yml', 'yaml', 'csv', 'zip',
    ];

    private const BLOCKED_FILENAMES = [
        '.ssh', 'authorized_keys', 'id_rsa', 'id_ed25519', 'shadow', 'passwd',
    ];

    private const VALID_DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA'];

    public static function resolveSafeTenantPath(string $baseDir, string $relativePath): string
    {
        if (str_contains($relativePath, "\0")) {
            throw new \RuntimeException('Invalid null byte in path.');
        }

        $realBase = realpath($baseDir);
        if ($realBase === false) {
            throw new \RuntimeException('Tenant base directory does not exist.');
        }

        $cleaned = ltrim(str_replace('\\', '/', $relativePath), '/');
        if ($cleaned === '' || $cleaned === '.') {
            return $realBase;
        }

        $segments = array_values(array_filter(explode('/', $cleaned), static fn(string $s): bool => $s !== '' && $s !== '.'));
        foreach ($segments as $seg) {
            if ($seg === '..') {
                throw new \RuntimeException('Path traversal blocked.');
            }
            if (in_array(strtolower($seg), self::BLOCKED_FILENAMES, true)) {
                throw new \RuntimeException('Access to protected system filename is denied.');
            }
        }

        $probe = $realBase;
        $normalizedBase = rtrim($realBase, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;
        foreach ($segments as $seg) {
            $probe .= DIRECTORY_SEPARATOR . $seg;
            if (is_link($probe)) {
                throw new \RuntimeException('Symlink traversal denied inside tenant sandbox.');
            }
            if (file_exists($probe)) {
                $realProbe = realpath($probe);
                if ($realProbe === false || ($realProbe !== $realBase && !str_starts_with($realProbe, $normalizedBase))) {
                    throw new \RuntimeException('Target escapes tenant root boundary.');
                }
            }
        }

        if ($probe !== $realBase && !str_starts_with($probe, $normalizedBase)) {
            throw new \RuntimeException('Target escapes tenant root boundary.');
        }

        return $probe;
    }

    public static function validateUploadFile(string $filename, int $sizeBytes, int $maxBytes = 10485760): array
    {
        if (
            $filename === '' ||
            str_contains($filename, '..') ||
            str_contains($filename, '/') ||
            str_contains($filename, '\\') ||
            str_contains($filename, "\0")
        ) {
            return ['valid' => false, 'reason' => 'Invalid filename.'];
        }
        if (in_array(strtolower($filename), self::BLOCKED_FILENAMES, true)) {
            return ['valid' => false, 'reason' => 'Protected filename is prohibited.'];
        }
        if ($sizeBytes < 0 || $sizeBytes > $maxBytes) {
            return ['valid' => false, 'reason' => 'File size exceeds allowed limit.'];
        }
        $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
        if ($ext !== '' && !in_array($ext, self::ALLOWED_EXTENSIONS, true)) {
            return ['valid' => false, 'reason' => "File extension .{$ext} is not allowed."];
        }
        return ['valid' => true];
    }

    public static function validateZipEntries(
        array $entries,
        int $maxTotalBytes = 52428800,
        int $maxEntries = 500,
        bool $enforceAllowlist = false
    ): array {
        if (count($entries) > $maxEntries) {
            return ['valid' => false, 'reason' => 'ZIP archive exceeds maximum entry count.', 'totalBytes' => 0];
        }
        $total = 0;
        foreach ($entries as $entry) {
            $name = str_replace('\\', '/', (string) ($entry['name'] ?? ''));
            $size = (int) ($entry['uncompressedSize'] ?? 0);
            if (
                $name === '' ||
                str_contains($name, '..') ||
                str_contains($name, "\0") ||
                str_starts_with($name, '/') ||
                preg_match('/^[a-zA-Z]:/', $name) === 1
            ) {
                return ['valid' => false, 'reason' => "Unsafe path inside ZIP archive: {$name}", 'totalBytes' => $total];
            }
            if ($size < 0) {
                return ['valid' => false, 'reason' => 'Invalid negative entry size in ZIP archive.', 'totalBytes' => $total];
            }
            if ($enforceAllowlist) {
                $base = basename(rtrim($name, '/'));
                if ($base !== '') {
                    $fileCheck = self::validateUploadFile($base, $size, $maxTotalBytes);
                    if (!$fileCheck['valid']) {
                        return ['valid' => false, 'reason' => $fileCheck['reason'] ?? 'Disallowed file in ZIP.', 'totalBytes' => $total];
                    }
                }
            }
            $total += $size;
            if ($total > $maxTotalBytes) {
                return ['valid' => false, 'reason' => 'ZIP bomb protection triggered.', 'totalBytes' => $total];
            }
        }
        return ['valid' => true, 'totalBytes' => $total];
    }

    public static function validateDnsRecordInput(string $type, string $name, string $content, int $ttl, ?int $priority = null): array
    {
        $upper = strtoupper(trim($type));
        if (!in_array($upper, self::VALID_DNS_TYPES, true)) {
            return ['valid' => false, 'reason' => "Unsupported DNS record type: {$type}"];
        }
        if (trim($name) === '' || strlen($name) > 253) {
            return ['valid' => false, 'reason' => 'DNS record name is required.'];
        }
        if (trim($content) === '' || strlen($content) > 1024) {
            return ['valid' => false, 'reason' => 'DNS record content is required.'];
        }
        if ($ttl !== 1 && ($ttl < 60 || $ttl > 86400)) {
            return ['valid' => false, 'reason' => 'TTL must be 1 (Auto) or between 60 and 86400 seconds.'];
        }
        if ($upper === 'A') {
            if (!preg_match('/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/', trim($content), $m)) {
                return ['valid' => false, 'reason' => 'A record must contain a valid IPv4 address.'];
            }
            for ($i = 1; $i <= 4; $i++) {
                if ((int) $m[$i] > 255) {
                    return ['valid' => false, 'reason' => 'A record IPv4 octet out of range (0-255).'];
                }
            }
        }
        if ($upper === 'AAAA' && !str_contains($content, ':')) {
            return ['valid' => false, 'reason' => 'AAAA record must contain a valid IPv6 address.'];
        }
        if ($upper === 'MX' && ($priority === null || $priority < 0 || $priority > 65535)) {
            return ['valid' => false, 'reason' => 'MX record requires priority between 0 and 65535.'];
        }
        return ['valid' => true];
    }

    public static function signPayload(string $secret, int $timestamp, string $rawBody): string
    {
        return hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
    }

    public static function verifyHmacSignature(
        string $secret,
        int $timestamp,
        string $rawBody,
        string $providedSig,
        int $maxSkewSec = 300,
        ?int $nowSec = null
    ): bool {
        if ($secret === '') {
            return false;
        }
        $now = $nowSec ?? time();
        if (abs($now - $timestamp) > $maxSkewSec) {
            return false;
        }
        $expected = self::signPayload($secret, $timestamp, $rawBody);
        return hash_equals($expected, $providedSig);
    }

    public static function validateExternalUrl(string $url): bool
    {
        $parts = parse_url($url);
        if (!$parts || !in_array($parts['scheme'] ?? '', ['http', 'https'], true)) {
            return false;
        }
        $host = strtolower($parts['host'] ?? '');
        if ($host === '' || $host === 'localhost' || $host === '127.0.0.1' || $host === '::1' || $host === '169.254.169.254' || str_ends_with($host, '.local') || str_ends_with($host, '.internal')) {
            return false;
        }
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            return filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
        }
        return true;
    }

    public static function generateCsrfToken(): string
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            if (empty($_SESSION['nova_csrf'])) {
                $_SESSION['nova_csrf'] = bin2hex(random_bytes(32));
            }
            return (string) $_SESSION['nova_csrf'];
        }
        return bin2hex(random_bytes(32));
    }

    public static function verifyCsrfToken(string $token): bool
    {
        if (session_status() !== PHP_SESSION_ACTIVE || empty($_SESSION['nova_csrf'])) {
            return false;
        }
        return hash_equals((string) $_SESSION['nova_csrf'], $token);
    }

    public static function isLegacyScryptHash(string $storedHash): bool
    {
        return preg_match('/^[0-9a-f]{32}:[0-9a-f]{128}$/i', $storedHash) === 1;
    }

    public static function verifyPassword(string $password, string $storedHash): bool
    {
        if ($storedHash === '' || $password === '') {
            return false;
        }
        if (self::isLegacyScryptHash($storedHash)) {
            return self::verifyNodeScrypt($password, $storedHash);
        }
        return password_verify($password, $storedHash);
    }

    /**
     * Verify password and transparently upgrade legacy Node.js scrypt hashes (salt:hex)
     * to PHP Argon2id upon successful authentication without altering any user sessions.
     */
    public static function verifyAndUpgradePassword(\PDO $pdo, int $userId, string $password, string $storedHash): bool
    {
        if (!self::verifyPassword($password, $storedHash)) {
            return false;
        }

        $algo = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_DEFAULT;
        if (self::isLegacyScryptHash($storedHash) || password_needs_rehash($storedHash, $algo)) {
            $upgradedHash = password_hash($password, $algo);
            $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([$upgradedHash, $userId]);
        }

        return true;
    }

    public static function verifyNodeScrypt(string $password, string $storedHash): bool
    {
        if (!self::isLegacyScryptHash($storedHash)) {
            return false;
        }
        [$salt, $expectedHex] = explode(':', $storedHash, 2);

        // Prefer OpenSSL libcrypto EVP_PBE_scrypt via PHP FFI when permitted (~60ms)
        if (class_exists(\FFI::class)) {
            $ffiMode = strtolower((string) ini_get('ffi.enable'));
            $ffiAllowed = $ffiMode === '1' || $ffiMode === 'true' || ($ffiMode === 'preload' && PHP_SAPI === 'cli');
            if ($ffiAllowed) {
                foreach (['libcrypto.so.3', 'libcrypto.so.1.1', 'libcrypto-3-x64.dll'] as $lib) {
                    try {
                        $ffi = \FFI::cdef(
                            'int EVP_PBE_scrypt(const char *pass, size_t passlen, const char *salt, size_t saltlen, uint64_t N, uint64_t r, uint64_t p, uint64_t maxmem, unsigned char *key, size_t keylen);',
                            $lib
                        );
                        $out = \FFI::new('unsigned char[64]');
                        $rc = $ffi->EVP_PBE_scrypt($password, strlen($password), $salt, strlen($salt), 16384, 8, 1, 0, $out, 64);
                        if ($rc === 1) {
                            return hash_equals(strtolower($expectedHex), bin2hex(\FFI::string($out, 64)));
                        }
                    } catch (\Throwable) {
                        // Fall through to next lib or pure PHP implementation
                    }
                }
            }
        }

        // Pure-PHP scrypt (N=16384, r=8, p=1, dkLen=64) matching Node crypto.scryptSync
        $derived = self::pureScrypt($password, $salt, 16384, 8, 1, 64);
        return hash_equals(strtolower($expectedHex), bin2hex($derived));
    }

    private static function pureScrypt(string $password, string $salt, int $n, int $r, int $p, int $dkLen): string
    {
        $blockSize = 128 * $r;
        $b = hash_pbkdf2('sha256', $password, $salt, 1, $p * $blockSize, true);
        $out = '';
        for ($i = 0; $i < $p; $i++) {
            $block = substr($b, $i * $blockSize, $blockSize);
            $out .= self::scryptRoMix($block, $r, $n);
        }
        return hash_pbkdf2('sha256', $password, $out, 1, $dkLen, true);
    }

    private static function scryptRoMix(string $block, int $r, int $n): string
    {
        $wordsCount = 32 * $r;
        $x = array_values(unpack('V' . $wordsCount, $block));
        // Store each 1KB state vector as a packed binary string (~16MB total instead of >130MB of PHP arrays)
        $v = [];
        for ($i = 0; $i < $n; $i++) {
            $v[$i] = pack('V*', ...$x);
            $x = self::scryptBlockMix($x, $r);
        }
        $mask = $n - 1;
        $idxOffset = (2 * $r - 1) * 16;
        for ($i = 0; $i < $n; $i++) {
            $j = $x[$idxOffset] & $mask;
            $vj = array_values(unpack('V' . $wordsCount, $v[$j]));
            for ($k = 0; $k < $wordsCount; $k++) {
                $x[$k] ^= $vj[$k];
            }
            $x = self::scryptBlockMix($x, $r);
        }
        return pack('V*', ...$x);
    }

    private static function scryptBlockMix(array $b, int $r): array
    {
        $chunks = 2 * $r;
        $x = array_slice($b, ($chunks - 1) * 16, 16);
        $out = array_fill(0, $chunks * 16, 0);
        for ($i = 0; $i < $chunks; $i++) {
            $offset = $i * 16;
            for ($k = 0; $k < 16; $k++) {
                $x[$k] ^= $b[$offset + $k];
            }
            $x = self::salsa208($x);
            $destBase = (($i & 1) === 0) ? (($i >> 1) * 16) : (($r + ($i >> 1)) * 16);
            for ($k = 0; $k < 16; $k++) {
                $out[$destBase + $k] = $x[$k];
            }
        }
        return $out;
    }

    private static function salsa208(array $in): array
    {
        $x = $in;
        for ($i = 0; $i < 8; $i += 2) {
            $t = ($x[0] + $x[12]) & 0xffffffff;  $x[4]  ^= (($t << 7)  | ($t >> 25)) & 0xffffffff;
            $t = ($x[4] + $x[0])  & 0xffffffff;  $x[8]  ^= (($t << 9)  | ($t >> 23)) & 0xffffffff;
            $t = ($x[8] + $x[4])  & 0xffffffff;  $x[12] ^= (($t << 13) | ($t >> 19)) & 0xffffffff;
            $t = ($x[12]+ $x[8])  & 0xffffffff;  $x[0]  ^= (($t << 18) | ($t >> 14)) & 0xffffffff;

            $t = ($x[5] + $x[1])  & 0xffffffff;  $x[9]  ^= (($t << 7)  | ($t >> 25)) & 0xffffffff;
            $t = ($x[9] + $x[5])  & 0xffffffff;  $x[13] ^= (($t << 9)  | ($t >> 23)) & 0xffffffff;
            $t = ($x[13]+ $x[9])  & 0xffffffff;  $x[1]  ^= (($t << 13) | ($t >> 19)) & 0xffffffff;
            $t = ($x[1] + $x[13]) & 0xffffffff;  $x[5]  ^= (($t << 18) | ($t >> 14)) & 0xffffffff;

            $t = ($x[10]+ $x[6])  & 0xffffffff;  $x[14] ^= (($t << 7)  | ($t >> 25)) & 0xffffffff;
            $t = ($x[14]+ $x[10]) & 0xffffffff;  $x[2]  ^= (($t << 9)  | ($t >> 23)) & 0xffffffff;
            $t = ($x[2] + $x[14]) & 0xffffffff;  $x[6]  ^= (($t << 13) | ($t >> 19)) & 0xffffffff;
            $t = ($x[6] + $x[2])  & 0xffffffff;  $x[10] ^= (($t << 18) | ($t >> 14)) & 0xffffffff;

            $t = ($x[15]+ $x[11]) & 0xffffffff;  $x[3]  ^= (($t << 7)  | ($t >> 25)) & 0xffffffff;
            $t = ($x[3] + $x[15]) & 0xffffffff;  $x[7]  ^= (($t << 9)  | ($t >> 23)) & 0xffffffff;
            $t = ($x[7] + $x[3])  & 0xffffffff;  $x[11] ^= (($t << 13) | ($t >> 19)) & 0xffffffff;
            $t = ($x[11]+ $x[7])  & 0xffffffff;  $x[15] ^= (($t << 18) | ($t >> 14)) & 0xffffffff;

            $t = ($x[0] + $x[3])  & 0xffffffff;  $x[1]  ^= (($t << 7)  | ($t >> 25)) & 0xffffffff;
            $t = ($x[1] + $x[0])  & 0xffffffff;  $x[2]  ^= (($t << 9)  | ($t >> 23)) & 0xffffffff;
            $t = ($x[2] + $x[1])  & 0xffffffff;  $x[3]  ^= (($t << 13) | ($t >> 19)) & 0xffffffff;
            $t = ($x[3] + $x[2])  & 0xffffffff;  $x[0]  ^= (($t << 18) | ($t >> 14)) & 0xffffffff;

            $t = ($x[5] + $x[4])  & 0xffffffff;  $x[6]  ^= (($t << 7)  | ($t >> 25)) & 0xffffffff;
            $t = ($x[6] + $x[5])  & 0xffffffff;  $x[7]  ^= (($t << 9)  | ($t >> 23)) & 0xffffffff;
            $t = ($x[7] + $x[6])  & 0xffffffff;  $x[4]  ^= (($t << 13) | ($t >> 19)) & 0xffffffff;
            $t = ($x[4] + $x[7])  & 0xffffffff;  $x[5]  ^= (($t << 18) | ($t >> 14)) & 0xffffffff;

            $t = ($x[10]+ $x[9])  & 0xffffffff;  $x[11] ^= (($t << 7)  | ($t >> 25)) & 0xffffffff;
            $t = ($x[11]+ $x[10]) & 0xffffffff;  $x[8]  ^= (($t << 9)  | ($t >> 23)) & 0xffffffff;
            $t = ($x[8] + $x[11]) & 0xffffffff;  $x[9]  ^= (($t << 13) | ($t >> 19)) & 0xffffffff;
            $t = ($x[9] + $x[8])  & 0xffffffff;  $x[10] ^= (($t << 18) | ($t >> 14)) & 0xffffffff;

            $t = ($x[15]+ $x[14]) & 0xffffffff;  $x[12] ^= (($t << 7)  | ($t >> 25)) & 0xffffffff;
            $t = ($x[12]+ $x[15]) & 0xffffffff;  $x[13] ^= (($t << 9)  | ($t >> 23)) & 0xffffffff;
            $t = ($x[13]+ $x[12]) & 0xffffffff;  $x[14] ^= (($t << 13) | ($t >> 19)) & 0xffffffff;
            $t = ($x[14]+ $x[13]) & 0xffffffff;  $x[15] ^= (($t << 18) | ($t >> 14)) & 0xffffffff;
        }
        for ($i = 0; $i < 16; $i++) {
            $x[$i] = ($x[$i] + $in[$i]) & 0xffffffff;
        }
        return $x;
    }

    public static function isHttpsRequest(string $appUrl = ''): bool
    {
        if (!empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off') {
            return true;
        }
        if (strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https') {
            return true;
        }
        return str_starts_with(strtolower($appUrl), 'https://');
    }

    public static function sanitizeIdentifier(string $value): string
    {
        if (preg_match('/^[a-zA-Z0-9_]{1,64}$/', $value) !== 1) {
            throw new \RuntimeException('Invalid SQL identifier.');
        }
        return $value;
    }

    public static function validateOriginMatchesHost(): bool
    {
        $origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
        if ($origin === '') {
            return true;
        }
        $host = strtolower((string) ($_SERVER['HTTP_X_FORWARDED_HOST'] ?? ($_SERVER['HTTP_HOST'] ?? '')));
        $originHost = strtolower((string) (parse_url($origin, PHP_URL_HOST) ?? ''));
        $originPort = parse_url($origin, PHP_URL_PORT);
        $originAuthority = $originPort ? "{$originHost}:{$originPort}" : $originHost;
        return $host !== '' && ($originHost === $host || $originAuthority === $host);
    }
}
