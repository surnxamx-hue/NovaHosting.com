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
