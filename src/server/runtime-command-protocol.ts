import type { RuntimeAction, RuntimeStatus } from '../lib/php-runtime';

export type RuntimeCommandDeliveryStatus = 'queued' | 'dispatched' | 'running' | 'completed' | 'failed';
export type RuntimeCommandResultStatus = 'running' | 'completed' | 'failed';

export interface RuntimeCommandEnvelope {
  commandId: number;
  runtimeId: number;
  nodeId: number;
  action: RuntimeAction;
  idempotencyKey: string;
  payload: Record<string, unknown>;
}

export interface RuntimeCommandResult {
  commandId: number;
  status: RuntimeCommandResultStatus;
  detail?: string;
}

const ACTIONS = new Set<RuntimeAction>([
  'provision', 'start', 'stop', 'restart', 'suspend', 'resume', 'delete',
]);

export function validateRuntimeCommandEnvelope(value: unknown): RuntimeCommandEnvelope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Runtime command must be an object.');
  }
  const command = value as Record<string, unknown>;
  if (!Number.isSafeInteger(command.commandId) || Number(command.commandId) <= 0 ||
      !Number.isSafeInteger(command.runtimeId) || Number(command.runtimeId) <= 0 ||
      !Number.isSafeInteger(command.nodeId) || Number(command.nodeId) <= 0) {
    throw new Error('Runtime command identifiers must be positive safe integers.');
  }
  if (typeof command.action !== 'string' || !ACTIONS.has(command.action as RuntimeAction)) {
    throw new Error('Unsupported runtime command action.');
  }
  if (typeof command.idempotencyKey !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,189}$/.test(command.idempotencyKey)) {
    throw new Error('Invalid runtime command idempotency key.');
  }
  if (!command.payload || typeof command.payload !== 'object' || Array.isArray(command.payload)) {
    throw new Error('Runtime command payload must be an object.');
  }
  const payloadJson = JSON.stringify(command.payload);
  if (payloadJson.length > 32_768) throw new Error('Runtime command payload exceeds 32 KB.');
  return {
    commandId: Number(command.commandId),
    runtimeId: Number(command.runtimeId),
    nodeId: Number(command.nodeId),
    action: command.action as RuntimeAction,
    idempotencyKey: command.idempotencyKey,
    payload: command.payload as Record<string, unknown>,
  };
}

export function validateRuntimeCommandResult(value: unknown): RuntimeCommandResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Runtime command result must be an object.');
  }
  const result = value as Record<string, unknown>;
  if (!Number.isSafeInteger(result.commandId) || Number(result.commandId) <= 0) {
    throw new Error('Runtime command result requires a positive command id.');
  }
  if (result.status !== 'running' && result.status !== 'completed' && result.status !== 'failed') {
    throw new Error('Unsupported runtime command result status.');
  }
  if (result.detail !== undefined &&
      (typeof result.detail !== 'string' || result.detail.length > 1000)) {
    throw new Error('Runtime command result detail must be a string up to 1000 characters.');
  }
  return {
    commandId: Number(result.commandId),
    status: result.status,
    ...(typeof result.detail === 'string' ? { detail: result.detail } : {}),
  };
}

export function runtimeStatusForCompletedAction(action: RuntimeAction): RuntimeStatus {
  switch (action) {
    case 'provision':
    case 'start':
    case 'restart':
    case 'resume':
      return 'running';
    case 'stop':
      return 'stopped';
    case 'suspend':
      return 'suspended';
    case 'delete':
      return 'deleted';
  }
}

export function safeRuntimeCommandError(detail: string | undefined): string | null {
  if (!detail) return null;
  // Do not persist stack traces, command output, environment values, or credentials.
  return detail.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 500) || null;
}
