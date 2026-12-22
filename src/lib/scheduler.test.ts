import test from 'node:test';
import assert from 'node:assert/strict';
import { selectBestNode, type SchedulableNode } from './scheduler';

const baseNodes: SchedulableNode[] = [
  {
    id: 1,
    node_code: 'node-01',
    name: 'Singapore Core 01',
    region: 'ap-southeast-1',
    status: 'online',
    maintenance_mode: 0,
    total_disk_mb: 100000,
    used_disk_mb: 80000,
    total_ram_mb: 16384,
    used_ram_mb: 8192,
    max_accounts: 100,
    active_accounts: 70,
    cpu_usage_pct: 45,
    weight: 100,
  },
  {
    id: 2,
    node_code: 'node-02',
    name: 'Frankfurt Edge 02',
    region: 'eu-central-1',
    status: 'online',
    maintenance_mode: 0,
    total_disk_mb: 200000,
    used_disk_mb: 20000,
    total_ram_mb: 32768,
    used_ram_mb: 4096,
    max_accounts: 200,
    active_accounts: 12,
    cpu_usage_pct: 12,
    weight: 100,
  },
  {
    id: 3,
    node_code: 'node-03',
    name: 'Tokyo Vault 03',
    region: 'ap-northeast-1',
    status: 'maintenance',
    maintenance_mode: 1,
    total_disk_mb: 200000,
    used_disk_mb: 0,
    total_ram_mb: 32768,
    used_ram_mb: 0,
    max_accounts: 200,
    active_accounts: 0,
    cpu_usage_pct: 2,
    weight: 120,
  },
];

test('selectBestNode skips maintenance nodes and selects least-loaded online node', () => {
  const result = selectBestNode(baseNodes, { requiredDiskMb: 500 });
  assert.equal(result.selected?.node.node_code, 'node-02');
  assert.equal(result.rejectedReasons.some((r) => r.node_code === 'node-03'), true);
});

test('selectBestNode respects preferred region when resources are sufficient', () => {
  const result = selectBestNode(baseNodes, {
    requiredDiskMb: 500,
    preferredRegion: 'ap-southeast-1',
  });
  const equalNodes: SchedulableNode[] = [
    { ...baseNodes[1], node_code: 'eu-node', region: 'eu-central-1' },
    { ...baseNodes[1], id: 4, node_code: 'sg-node', region: 'ap-southeast-1' },
  ];
  const regional = selectBestNode(equalNodes, {
    requiredDiskMb: 500,
    preferredRegion: 'ap-southeast-1',
  });
  assert.equal(regional.selected?.node.node_code, 'sg-node');
  assert.ok(result.candidates.length === 2);
});

test('selectBestNode prevents disk over-allocation and rejects CPU >= 95% overloaded nodes', () => {
  const result = selectBestNode(baseNodes, { requiredDiskMb: 190000 });
  assert.equal(result.selected, null);
  assert.equal(result.rejectedReasons.length, 3);

  const overloadedNodes: SchedulableNode[] = [
    {
      ...baseNodes[1],
      id: 99,
      node_code: 'node-saturated',
      cpu_usage_pct: 96.4,
      weight: 300,
    },
    baseNodes[0],
  ];
  const decision = selectBestNode(overloadedNodes, { requiredDiskMb: 500 });
  assert.equal(decision.selected?.node.node_code, 'node-01');
  assert.equal(
    decision.rejectedReasons.some((r) => r.node_code === 'node-saturated' && r.reason.includes('CPU overloaded')),
    true
  );
});

test('selectBestNode enforces reported PHP version, CPU and runtime capacity for PHP hosting', () => {
  const phpNodes: SchedulableNode[] = [
    {
      ...baseNodes[1],
      id: 10,
      node_code: 'php-node-low-cpu',
      total_cpu_millicores: 2000,
      used_cpu_millicores: 1800,
      runtime_capacity: 20,
      active_runtimes: 4,
      supported_php_versions: ['8.2', '8.3'],
    },
    {
      ...baseNodes[1],
      id: 11,
      node_code: 'php-node-ready',
      total_cpu_millicores: 8000,
      used_cpu_millicores: 1000,
      runtime_capacity: 20,
      active_runtimes: 4,
      supported_php_versions: ['8.2', '8.3'],
    },
  ];
  const result = selectBestNode(phpNodes, {
    requiredDiskMb: 500,
    requiredRamMb: 512,
    requiredCpuMillicores: 1000,
    requiredRuntimeSlots: 1,
    requiredPhpVersion: '8.3',
  });
  assert.equal(result.selected?.node.node_code, 'php-node-ready');
  assert.equal(result.rejectedReasons.some((reason) => reason.node_code === 'php-node-low-cpu'), true);
});

test('selectBestNode fails closed when PHP runtime capacity is not reported', () => {
  const result = selectBestNode([baseNodes[1]], {
    requiredDiskMb: 500,
    requiredRuntimeSlots: 1,
    requiredPhpVersion: '8.3',
  });
  assert.equal(result.selected, null);
  assert.match(result.rejectedReasons[0]?.reason ?? '', /not reported as supported/);
});
