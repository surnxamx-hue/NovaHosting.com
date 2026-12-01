<?php
declare(strict_types=1);

namespace NovaHosting\Services;

final class NodeSchedulerService
{
    public function selectBestNode(array $nodes, int $requiredDiskMb, int $requiredRamMb = 128, ?string $preferredRegion = null): array
    {
        $candidates = [];
        $rejected = [];

        foreach ($nodes as $node) {
            $nodeCode = (string) ($node['node_code'] ?? 'unknown');
            if (($node['status'] ?? '') !== 'online') {
                $rejected[] = ['node_code' => $nodeCode, 'reason' => 'Status is ' . ($node['status'] ?? 'unknown')];
                continue;
            }
            if (!empty($node['maintenance_mode'])) {
                $rejected[] = ['node_code' => $nodeCode, 'reason' => 'Maintenance mode enabled'];
                continue;
            }
            $cpuPct = (float) ($node['cpu_usage_pct'] ?? 0.0);
            if ($cpuPct >= 95.0) {
                $rejected[] = ['node_code' => $nodeCode, 'reason' => "CPU overloaded ({$cpuPct}%)"];
                continue;
            }

            $freeDisk = (int) $node['total_disk_mb'] - (int) $node['used_disk_mb'];
            $freeRam = (int) $node['total_ram_mb'] - (int) $node['used_ram_mb'];
            $freeSlots = (int) $node['max_accounts'] - (int) $node['active_accounts'];

            if ($freeSlots <= 0) {
                $rejected[] = ['node_code' => $nodeCode, 'reason' => 'Account capacity reached'];
                continue;
            }
            if ($freeDisk < $requiredDiskMb) {
                $rejected[] = ['node_code' => $nodeCode, 'reason' => "Insufficient disk ({$freeDisk} MB < {$requiredDiskMb} MB)"];
                continue;
            }
            if ($freeRam < $requiredRamMb) {
                $rejected[] = ['node_code' => $nodeCode, 'reason' => "Insufficient RAM ({$freeRam} MB < {$requiredRamMb} MB)"];
                continue;
            }

            $diskRatio = $freeDisk / max(1, (int) $node['total_disk_mb']);
            $ramRatio = $freeRam / max(1, (int) $node['total_ram_mb']);
            $slotRatio = $freeSlots / max(1, (int) $node['max_accounts']);
            $cpuHeadroom = max(0.0, (100.0 - min(100.0, $cpuPct)) / 100.0);
            $regionBonus = ($preferredRegion && strcasecmp((string) $node['region'], $preferredRegion) === 0) ? 25.0 : 0.0;
            $weightFactor = max(0.1, min(5.0, ((int) ($node['weight'] ?? 100)) / 100.0));

            $score = round(($diskRatio * 30 + $ramRatio * 25 + $slotRatio * 20 + $cpuHeadroom * 25 + $regionBonus) * $weightFactor, 2);

            $candidates[] = [
                'node' => $node,
                'score' => $score,
                'free_disk_mb' => $freeDisk,
                'free_ram_mb' => $freeRam,
                'available_slots' => $freeSlots,
            ];
        }

        usort($candidates, static fn(array $a, array $b): int => $b['score'] <=> $a['score']);

        return [
            'selected' => $candidates[0] ?? null,
            'candidates' => $candidates,
            'rejected' => $rejected,
        ];
    }
}
