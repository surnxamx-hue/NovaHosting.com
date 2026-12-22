import { DockerEngineAdapter, DockerEngineClient } from './docker-engine';
import { NodeAgentWorker } from './worker';

const required = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const config = {
  controlPlaneUrl: required('NOVA_CONTROL_PLANE_URL'),
  nodeCode: required('NOVA_NODE_CODE'),
  nodeId: Number(required('NOVA_NODE_ID')),
  nodeToken: required('NOVA_NODE_TOKEN'),
  dataDir: process.env.NOVA_NODE_AGENT_DATA_DIR || '/var/lib/nova-node-agent',
  runtimeRoot: required('NOVA_RUNTIME_ROOT'),
  pollIntervalMs: Number(process.env.NOVA_NODE_AGENT_POLL_MS || 10_000),
};
if (process.env.NOVA_NODE_AGENT_ENABLE_DOCKER !== 'true') {
  throw new Error('Docker execution is disabled. Set NOVA_NODE_AGENT_ENABLE_DOCKER=true only after node hardening and review.');
}
const worker = new NodeAgentWorker(config, {
  docker: new DockerEngineAdapter(new DockerEngineClient(process.env.DOCKER_SOCKET || '/var/run/docker.sock'), config.runtimeRoot),
  onError: (message) => process.stderr.write(`[nova-node-agent] ${message.replace(/[\r\n]/g, ' ').slice(0, 300)}\n`),
});
process.on('SIGINT', () => worker.stop());
process.on('SIGTERM', () => worker.stop());
await worker.run();
