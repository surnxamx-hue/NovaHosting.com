<?php
declare(strict_types=1);

namespace NovaHosting\Services;

use PDO;

final class BillingService
{
    private const PROMO_CODES = [
        'NOVA20' => 20,
        'LAUNCH50' => 50,
        'ANNUAL10' => 10,
    ];

    public static function calculateQuote(
        float $monthlyPriceThb,
        float $annualPriceThb,
        string $billingCycle = 'monthly',
        ?string $promoCode = null,
        float $creditBalanceThb = 0.0
    ): array {
        $base = $billingCycle === 'annual' ? $annualPriceThb : $monthlyPriceThb;
        $cleanPromo = strtoupper(trim((string) $promoCode));
        $promoPct = self::PROMO_CODES[$cleanPromo] ?? 0;
        $discount = round(($base * $promoPct) / 100, 2);
        $afterPromo = max(0.0, $base - $discount);
        $creditApplied = round(min($afterPromo, max(0.0, $creditBalanceThb)), 2);
        $netBeforeVat = max(0.0, $afterPromo - $creditApplied);
        $vat = round($netBeforeVat * 0.07, 2);
        $total = round($netBeforeVat + $vat, 2);

        return [
            'subtotal_thb' => round($base, 2),
            'discount_thb' => $discount,
            'credit_applied_thb' => $creditApplied,
            'tax_vat_thb' => $vat,
            'total_thb' => $total,
            'applied_promo' => $promoPct > 0 ? $cleanPromo : null,
        ];
    }

    public static function calculateProrationCredit(float $currentMonthlyPriceThb, int $daysRemaining, int $totalDays = 30): float
    {
        if ($currentMonthlyPriceThb <= 0 || $daysRemaining <= 0 || $totalDays <= 0) {
            return 0.0;
        }
        $ratio = min(1.0, $daysRemaining / $totalDays);
        return round($currentMonthlyPriceThb * $ratio, 2);
    }

    public static function processWebhook(
        PDO $pdo,
        string $webhookSecret,
        int $timestamp,
        string $rawBody,
        string $signature
    ): array {
        if (!SecurityService::verifyHmacSignature($webhookSecret, $timestamp, $rawBody, $signature)) {
            return ['status' => 401, 'body' => ['error' => 'Invalid or expired payment webhook signature.']];
        }

        $payload = json_decode($rawBody, true);
        if (!is_array($payload) || empty($payload['event_id']) || empty($payload['event_type'])) {
            return ['status' => 400, 'body' => ['error' => 'Malformed webhook payload.']];
        }

        $eventId = (string) $payload['event_id'];
        $eventType = (string) $payload['event_type'];
        $gateway = (string) ($payload['gateway'] ?? 'stripe');
        $orderNumber = (string) ($payload['order_number'] ?? '');

        $existing = $pdo->prepare('SELECT id FROM payment_webhook_events WHERE event_id = ?');
        $existing->execute([$eventId]);
        if ($existing->fetch()) {
            return ['status' => 200, 'body' => ['ok' => true, 'duplicate' => true]];
        }

        $pdo->beginTransaction();
        try {
            $pdo->prepare(
                'INSERT INTO payment_webhook_events (event_id, gateway, event_type, payload_hash, status) VALUES (?, ?, ?, ?, ?)'
            )->execute([$eventId, $gateway, $eventType, hash('sha256', $rawBody), 'processed']);

            if ($orderNumber !== '') {
                $stmt = $pdo->prepare('SELECT * FROM orders WHERE order_number = ?');
                $stmt->execute([$orderNumber]);
                $order = $stmt->fetch();

                if ($order) {
                    if ($eventType === 'payment.succeeded') {
                        $pdo->prepare("UPDATE orders SET status = 'paid' WHERE id = ?")->execute([$order['id']]);
                        $pdo->prepare("UPDATE payments SET status = 'paid', webhook_verified = 1 WHERE order_id = ?")->execute([$order['id']]);
                        $pdo->prepare("UPDATE invoices SET status = 'paid' WHERE order_id = ?")->execute([$order['id']]);
                    } elseif ($eventType === 'payment.failed') {
                        $pdo->prepare("UPDATE orders SET status = 'failed' WHERE id = ?")->execute([$order['id']]);
                        $pdo->prepare("UPDATE payments SET status = 'failed', webhook_verified = 1 WHERE order_id = ?")->execute([$order['id']]);
                    } elseif ($eventType === 'payment.refunded') {
                        $pdo->prepare("UPDATE orders SET status = 'refunded' WHERE id = ?")->execute([$order['id']]);
                        $pdo->prepare("UPDATE payments SET status = 'refunded', webhook_verified = 1 WHERE order_id = ?")->execute([$order['id']]);
                    }
                }
            }

            $pdo->commit();
            return ['status' => 200, 'body' => ['ok' => true, 'duplicate' => false, 'event_type' => $eventType]];
        } catch (\Throwable $e) {
            $pdo->rollBack();
            return ['status' => 500, 'body' => ['error' => 'Webhook persistence failure.']];
        }
    }
}
