<?php
declare(strict_types=1);

namespace NovaHosting\Services;

final class CloudflareService
{
    public function request(string $method, string $endpoint, string $bearerToken, ?array $payload = null): array
    {
        $url = 'https://api.cloudflare.com/client/v4' . $endpoint;
        $attempts = 0;
        $lastError = 'Unknown Cloudflare error';

        while ($attempts < 2) {
            $attempts++;
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_CUSTOMREQUEST => strtoupper($method),
                CURLOPT_TIMEOUT => 10,
                CURLOPT_HTTPHEADER => [
                    'Authorization: Bearer ' . $bearerToken,
                    'Content-Type: application/json',
                ],
            ]);
            if ($payload !== null) {
                curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload, JSON_THROW_ON_ERROR));
            }
            $raw = curl_exec($ch);
            $httpCode = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $curlErr = curl_error($ch);
            curl_close($ch);

            if ($raw === false) {
                $lastError = $curlErr ?: 'cURL error';
                continue;
            }
            $decoded = json_decode($raw, true);
            if (is_array($decoded) && !empty($decoded['success'])) {
                return $decoded;
            }
            $lastError = $decoded['errors'][0]['message'] ?? ("HTTP {$httpCode}");
            if ($httpCode >= 400 && $httpCode < 500) {
                break;
            }
        }

        return ['success' => false, 'error' => $lastError];
    }
}
