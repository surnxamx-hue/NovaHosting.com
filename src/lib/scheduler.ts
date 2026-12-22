export type NodeStatus = 'online' | 'offline' | 'degraded' | 'overloaded' | 'maintenance' | 'pending';

export interface SchedulableNode {
  id: number;
  node_code: string;
  name: string;
  region: string;
  status: NodeStatus;
  maintenance_mode: number | boolean;
  total_disk_mb: number;
  used_disk_mb: number;
  total_ram_mb: number;
  used_ram_mb: number;
  vram_mb?: number;
  used_vram_mb?: number;
  max_accounts: number;
  active_accounts: number;
  cpu_usage_pct: number;
  weight: number;
  total_cpu_millicores?: number;
  used_cpu_millicores?: number;
  runtime_capacity?: number;
  active_runtimes?: number;
  supported_php_versions?: string[];
}

export interface ScheduleRequirements {
  requiredDiskMb: number;
  requiredRamMb?: number;
  preferredRegion?: string;
  requiredCpuMillicores?: number;
  requiredRuntimeSlots?: number;
  requiredPhpVersion?: string;
}

export interface NodeScoreResult {
  node: SchedulableNode;
  score: number;
  freeDiskMb: number;
  freeRamMb: number;
  availableSlots: number;
  freeCpuMillicores?: number;
  availableRuntimeSlots?: number;
}

export interface ScheduleDecision {
  selected: NodeScoreResult | null;
  candidates: NodeScoreResult[];
  rejectedReasons: Array<{ node_code: string; reason: string }>;
}

/**
 * Multi-Node Scheduler:
 * Evaluates nodes strictly on:
 * 1. Node Availability (must be 'online')
 * 2. Maintenance Status (must not be in maintenance_mode)
 * 3. CPU Saturation guard (cpu_usage_pct < 95)
 * 4. Available Disk (prevents over-allocation)
 * 5. Available RAM (prevents over-allocation)
 * 6. Account Capacity (active_accounts < max_accounts)
 * 7. Region preference boost
 * 8. Resource Load (CPU, RAM, Disk utilization)
 * 9. Node Weight
 */
export function selectBestNode(
  nodes: SchedulableNode[],
  req: ScheduleRequirements
): ScheduleDecision {
  const requiredRamMb = req.requiredRamMb ?? 128;
  const candidates: NodeScoreResult[] = [];
  const rejectedReasons: Array<{ node_code: string; reason: string }> = [];

  for (const node of nodes) {
    if (node.status !== 'online') {
      rejectedReasons.push({ node_code: node.node_code, reason: `Status is ${node.status}` });
      continue;
    }
    if (Boolean(node.maintenance_mode)) {
      rejectedReasons.push({ node_code: node.node_code, reason: 'Maintenance mode enabled' });
      continue;
    }
    if (node.cpu_usage_pct >= 95) {
      rejectedReasons.push({ node_code: node.node_code, reason: `CPU overloaded (${node.cpu_usage_pct}%)` });
      continue;
    }

    const freeDiskMb = node.total_disk_mb - node.used_disk_mb;
    const effectiveTotalRamMb = node.total_ram_mb + Math.max(0, Number(node.vram_mb ?? 0));
    const effectiveUsedRamMb = node.used_ram_mb + Math.max(0, Number(node.used_vram_mb ?? 0));
    const freeRamMb = effectiveTotalRamMb - effectiveUsedRamMb;
    const availableSlots = node.max_accounts - node.active_accounts;
    const requiredCpuMillicores = req.requiredCpuMillicores ?? 0;
    const freeCpuMillicores = node.total_cpu_millicores === undefined
      ? undefined
      : Math.max(0, node.total_cpu_millicores - (node.used_cpu_millicores ?? 0));
    const availableRuntimeSlots = node.runtime_capacity === undefined
      ? undefined
      : Math.max(0, node.runtime_capacity - (node.active_runtimes ?? 0));

    if (req.requiredPhpVersion && !(node.supported_php_versions ?? []).includes(req.requiredPhpVersion)) {
      rejectedReasons.push({ node_code: node.node_code, reason: `PHP ${req.requiredPhpVersion} is not reported as supported` });
      continue;
    }
    if (req.requiredRuntimeSlots && (availableRuntimeSlots === undefined || availableRuntimeSlots < req.requiredRuntimeSlots)) {
      rejectedReasons.push({ node_code: node.node_code, reason: 'Insufficient or unreported runtime capacity' });
      continue;
    }
    if (requiredCpuMillicores > 0 && (freeCpuMillicores === undefined || freeCpuMillicores < requiredCpuMillicores)) {
      rejectedReasons.push({ node_code: node.node_code, reason: 'Insufficient or unreported CPU capacity' });
      continue;
    }
    if (availableSlots <= 0) {
      rejectedReasons.push({ node_code: node.node_code, reason: 'Account capacity reached' });
      continue;
    }
    if (freeDiskMb < req.requiredDiskMb) {
      rejectedReasons.push({
        node_code: node.node_code,
        reason: `Insufficient disk (${freeDiskMb} MB free < ${req.requiredDiskMb} MB required)`,
      });
      continue;
    }
    if (freeRamMb < requiredRamMb) {
      rejectedReasons.push({
        node_code: node.node_code,
        reason: `Insufficient RAM (${freeRamMb} MB free < ${requiredRamMb} MB required)`,
      });
      continue;
    }

    const diskFreeRatio = node.total_disk_mb > 0 ? freeDiskMb / node.total_disk_mb : 0;
    const ramFreeRatio = effectiveTotalRamMb > 0 ? freeRamMb / effectiveTotalRamMb : 0;
    const slotFreeRatio = node.max_accounts > 0 ? availableSlots / node.max_accounts : 0;
    const cpuHeadroom = Math.max(0, (100 - Math.min(100, node.cpu_usage_pct)) / 100);
    const regionBonus =
      req.preferredRegion && node.region.toLowerCase() === req.preferredRegion.toLowerCase()
        ? 25
        : 0;
    const weightFactor = Math.max(0.1, Math.min(5, node.weight / 100));

    const baseScore =
      diskFreeRatio * 30 +
      ramFreeRatio * 25 +
      slotFreeRatio * 20 +
      cpuHeadroom * 25 +
      regionBonus;

    const score = Number((baseScore * weightFactor).toFixed(2));

    candidates.push({
      node,
      score,
      freeDiskMb,
      freeRamMb,
      availableSlots,
      freeCpuMillicores,
      availableRuntimeSlots,
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  return {
    selected: candidates[0] ?? null,
    candidates,
    rejectedReasons,
  };
}
