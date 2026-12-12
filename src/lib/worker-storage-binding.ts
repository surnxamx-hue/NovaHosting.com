export interface WorkerStorageBindingExpectation {
  endpoint: string;
  region: string;
  bucket: string;
}

interface VersionBinding {
  name?: unknown;
  type?: unknown;
  text?: unknown;
}

function getPlainTextBinding(
  bindings: unknown,
  name: string,
): string | undefined {
  if (!Array.isArray(bindings)) return undefined;
  const named = bindings.filter((entry) =>
    entry && typeof entry === 'object' && (entry as VersionBinding).name === name,
  ) as VersionBinding[];
  if (named.length !== 1) return undefined;
  const binding = named[0];
  if (binding.type !== 'plain_text' || typeof binding.text !== 'string') return undefined;
  return binding.text;
}

/** Validate the non-secret Storage settings attached to an uploaded Worker Version. */
export function validateWorkerStorageBindings(
  bindings: unknown,
  expected: WorkerStorageBindingExpectation,
): string[] {
  const errors: string[] = [];
  const checks: Array<[string, string]> = [
    ['SUPABASE_S3_ENDPOINT', expected.endpoint],
    ['SUPABASE_S3_REGION', expected.region],
    ['SUPABASE_S3_BUCKET', expected.bucket],
  ];

  for (const [name, expectedValue] of checks) {
    const actual = getPlainTextBinding(bindings, name);
    if (actual === undefined) {
      errors.push(`Worker Version is missing exactly one valid plain-text binding named ${name}.`);
    } else if (actual !== expectedValue) {
      errors.push(`Worker Version binding ${name} does not match the approved Staging value.`);
    }
  }
  return errors;
}


/** Validate safety feature flags returned by the uploaded Worker's Version API. */
export function validateWorkerSafetyFlags(bindings: unknown): string[] {
  const errors: string[] = [];
  for (const name of ['PAYMENTS_ENABLED', 'DNS_PROVISIONING_ENABLED', 'HOSTING_PROVISIONING_ENABLED', 'NODE_AGENT_ENABLED']) {
    const actual = getPlainTextBinding(bindings, name);
    if (actual === undefined) {
      errors.push(`Worker Version is missing exactly one valid plain-text safety flag named ${name}.`);
    } else if (actual !== 'false') {
      errors.push(`Worker Version safety flag ${name} must be exactly the string false.`);
    }
  }
  return errors;
}
