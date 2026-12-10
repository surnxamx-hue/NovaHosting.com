export interface WorkerBinding {
  name?: unknown;
  type?: unknown;
  database_id?: unknown;
}

export function getD1BindingDatabaseId(
  bindings: unknown,
  bindingName = 'DB',
): string | undefined {
  if (!Array.isArray(bindings)) return undefined;
  const d1Bindings = bindings.filter((entry) =>
    entry && typeof entry === 'object' && (entry as WorkerBinding).type === 'd1',
  ) as WorkerBinding[];
  if (d1Bindings.length !== 1) return undefined;
  const binding = d1Bindings[0];
  if (binding.name !== bindingName || typeof binding.database_id !== 'string') {
    return undefined;
  }
  return binding.database_id;
}

export function validateWorkerD1Binding(
  bindings: unknown,
  expectedDatabaseId: string,
  bindingName = 'DB',
): string[] {
  const actual = getD1BindingDatabaseId(bindings, bindingName);
  if (!actual) return [`Worker is missing a valid D1 binding named ${bindingName}.`];
  if (actual !== expectedDatabaseId) {
    return [`Worker D1 binding ${bindingName} does not match the approved Staging database.`];
  }
  return [];
}
