<?php
declare(strict_types=1);

namespace NovaHosting\Services;

require_once __DIR__ . '/SecurityService.php';

final class NodeAgentService
{
    /**
     * Execute a signed HTTPS request from the Control Plane to a remote Node Agent.
     * Always enforces TLS certificate and hostname verification (VERIFYPEER=true, VERIFYHOST=2).
     *
     * @param array<string, mixed> $payload
     * @return array{ok: bool, status: int, data: array<string, mixed>, raw: string}
     */
    public static function call(
        string $agentUrl,
        string $sharedSecret,
        string $action,
        array $payload = [],
        ?string $caInfoPath = null,
        int $timeoutSec = 10,
        ?int $timestampOverride = null,
        ?string $nonceOverride = null,
        ?string $signatureOverride = null
    ): array {
        if (!function_exists('curl_init')) {
            throw new \RuntimeException('PHP cURL extension is required for Node Agent HTTPS communication.');
        }
        $parts = parse_url($agentUrl);
        if (!$parts || strtolower((string) ($parts['scheme'] ?? '')) !== 'https') {
            throw new \RuntimeException('Node Agent URL must use HTTPS.');
        }
        if ($sharedSecret === '') {
            throw new \RuntimeException('NODE_AGENT_SHARED_SECRET must be configured.');
        }

        $bodyArr = array_merge($payload, ['action' => $action]);
        $rawBody = json_encode($bodyArr, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($rawBody === false) {
            throw new \RuntimeException('Failed to encode Node Agent JSON payload.');
        }

        $timestamp = $timestampOverride ?? time();
        $nonce = $nonceOverride ?? bin2hex(random_bytes(16));
        $signature = $signatureOverride ?? SecurityService::signPayload($sharedSecret, $timestamp, $rawBody);

        $ch = curl_init($agentUrl);
        if ($ch === false) {
            throw new \RuntimeException('Unable to initialize cURL session.');
        }

        $curlOpts = [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $rawBody,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => max(2, $timeoutSec),
            CURLOPT_CONNECTTIMEOUT => min(5, max(2, $timeoutSec)),
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/json',
                'X-Nova-Timestamp: ' . $timestamp,
                'X-Nova-Nonce: ' . $nonce,
                'X-Nova-Signature: ' . $signature,
            ],
            // Strict TLS enforcement — never disable certificate or hostname verification
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS,
        ];

        if ($caInfoPath !== null && $caInfoPath !== '') {
            if (!is_file($caInfoPath)) {
                curl_close($ch);
                throw new \RuntimeException("Specified CA bundle does not exist: {$caInfoPath}");
            }
            $curlOpts[CURLOPT_CAINFO] = $caInfoPath;
        }

        curl_setopt_array($ch, $curlOpts);
        $rawResp = curl_exec($ch);
        $errno = curl_errno($ch);
        $error = curl_error($ch);
        $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($errno !== 0 || $rawResp === false) {
            throw new \RuntimeException("Node Agent HTTPS call failed (cURL #{$errno}): {$error}");
        }

        $decoded = json_decode((string) $rawResp, true);
        if (!is_array($decoded)) {
            $decoded = [];
        }

        return [
            'ok' => $httpCode >= 200 && $httpCode < 300,
            'status' => $httpCode,
            'data' => $decoded,
            'raw' => (string) $rawResp,
        ];
    }
}
