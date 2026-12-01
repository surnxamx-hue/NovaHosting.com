<?php
declare(strict_types=1);

namespace NovaHosting\Services;

use ZipArchive;

final class FileManagerService
{
    private const MAX_PREVIEW_BYTES = 1048576; // 1 MB
    private const BINARY_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'woff', 'woff2', 'zip', 'pdf'];

    public static function listDirectory(string $tenantRoot, string $relativeDir = 'public_html'): array
    {
        $target = SecurityService::resolveSafeTenantPath($tenantRoot, $relativeDir);
        if (!is_dir($target)) {
            return [];
        }

        $items = [];
        $entries = scandir($target) ?: [];
        foreach ($entries as $name) {
            if ($name === '.' || $name === '..') {
                continue;
            }
            $full = $target . DIRECTORY_SEPARATOR . $name;
            if (is_link($full)) {
                continue;
            }
            $isDir = is_dir($full);
            $items[] = [
                'name' => $name,
                'path' => ltrim(str_replace('\\', '/', trim($relativeDir, '/') . '/' . $name), '/'),
                'type' => $isDir ? 'dir' : 'file',
                'size_bytes' => $isDir ? 0 : (int) (@filesize($full) ?: 0),
                'modified_at' => date(DATE_ATOM, (int) (@filemtime($full) ?: time())),
            ];
        }

        usort($items, static function (array $a, array $b): int {
            if ($a['type'] !== $b['type']) {
                return $a['type'] === 'dir' ? -1 : 1;
            }
            return strcasecmp($a['name'], $b['name']);
        });

        return $items;
    }

    public static function readFileContent(string $tenantRoot, string $relativePath): array
    {
        $target = SecurityService::resolveSafeTenantPath($tenantRoot, $relativePath);
        if (!is_file($target)) {
            throw new \RuntimeException('File not found.');
        }

        $size = (int) (@filesize($target) ?: 0);
        $ext = strtolower(pathinfo($target, PATHINFO_EXTENSION));
        if (in_array($ext, self::BINARY_EXTENSIONS, true)) {
            return [
                'path' => $relativePath,
                'size_bytes' => $size,
                'is_binary' => true,
                'preview_blocked_reason' => 'Binary asset preview is disabled. Download the file instead.',
                'content' => null,
            ];
        }
        if ($size > self::MAX_PREVIEW_BYTES) {
            return [
                'path' => $relativePath,
                'size_bytes' => $size,
                'is_binary' => false,
                'preview_blocked_reason' => 'File exceeds 1 MB browser editor limit.',
                'content' => null,
            ];
        }

        $raw = file_get_contents($target);
        if ($raw === false) {
            throw new \RuntimeException('Unable to read file.');
        }
        if (str_contains($raw, "\0")) {
            return [
                'path' => $relativePath,
                'size_bytes' => $size,
                'is_binary' => true,
                'preview_blocked_reason' => 'Binary byte sequence detected. Download the file instead.',
                'content' => null,
            ];
        }

        return [
            'path' => $relativePath,
            'size_bytes' => $size,
            'is_binary' => false,
            'preview_blocked_reason' => null,
            'content' => $raw,
        ];
    }

    public static function writeFileContent(string $tenantRoot, string $relativePath, string $content, int $quotaMb): void
    {
        $filename = basename($relativePath);
        $check = SecurityService::validateUploadFile($filename, strlen($content));
        if (!$check['valid']) {
            throw new \RuntimeException($check['reason'] ?? 'Upload rejected.');
        }

        $target = SecurityService::resolveSafeTenantPath($tenantRoot, $relativePath);
        $dir = dirname($target);
        if (!is_dir($dir)) {
            mkdir($dir, 0750, true);
        }

        $existingBytes = is_file($target) ? (int) (@filesize($target) ?: 0) : 0;
        $delta = max(0, strlen($content) - $existingBytes);
        if (self::directorySizeBytes($tenantRoot) + $delta > $quotaMb * 1048576) {
            throw new \RuntimeException('Storage quota exceeded.');
        }

        if (file_put_contents($target, $content) === false) {
            throw new \RuntimeException('Failed to write file.');
        }
        @chmod($target, 0640);
    }

    public static function extractSafeZip(string $tenantRoot, string $zipFilePath, string $destRelativeDir, int $quotaMb): int
    {
        $destDir = SecurityService::resolveSafeTenantPath($tenantRoot, $destRelativeDir);
        if (!class_exists(ZipArchive::class)) {
            throw new \RuntimeException('PHP zip extension is required.');
        }

        $zip = new ZipArchive();
        if ($zip->open($zipFilePath) !== true) {
            throw new \RuntimeException('Unable to open ZIP archive.');
        }

        $entries = [];
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $stat = $zip->statIndex($i);
            if ($stat === false) {
                continue;
            }
            $entries[] = [
                'name' => $stat['name'],
                'uncompressedSize' => (int) $stat['size'],
            ];
        }

        $validation = SecurityService::validateZipEntries($entries, 52428800, 500, true);
        if (!$validation['valid']) {
            $zip->close();
            throw new \RuntimeException($validation['reason'] ?? 'ZIP archive failed security validation.');
        }

        if (self::directorySizeBytes($tenantRoot) + (int) $validation['totalBytes'] > $quotaMb * 1048576) {
            $zip->close();
            throw new \RuntimeException('ZIP extraction would exceed account storage quota.');
        }

        $extracted = 0;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = str_replace('\\', '/', (string) $zip->getNameIndex($i));
            if ($name === '' || str_ends_with($name, '/')) {
                $targetDir = SecurityService::resolveSafeTenantPath($destDir, rtrim($name, '/'));
                if (!is_dir($targetDir)) {
                    mkdir($targetDir, 0750, true);
                }
                continue;
            }
            $targetFile = SecurityService::resolveSafeTenantPath($destDir, $name);
            $parent = dirname($targetFile);
            if (!is_dir($parent)) {
                mkdir($parent, 0750, true);
            }
            $stream = $zip->getStream($name);
            if ($stream === false) {
                continue;
            }
            $data = stream_get_contents($stream);
            fclose($stream);
            if ($data !== false) {
                file_put_contents($targetFile, $data);
                @chmod($targetFile, 0640);
                $extracted++;
            }
        }
        $zip->close();

        return $extracted;
    }

    public static function directorySizeBytes(string $dir): int
    {
        if (!is_dir($dir)) {
            return 0;
        }
        $total = 0;
        $entries = scandir($dir) ?: [];
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }
            $full = $dir . DIRECTORY_SEPARATOR . $entry;
            if (is_link($full)) {
                continue;
            }
            if (is_dir($full)) {
                $total += self::directorySizeBytes($full);
            } elseif (is_file($full)) {
                $total += (int) (@filesize($full) ?: 0);
            }
        }
        return $total;
    }
}
