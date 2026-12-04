import fs from 'node:fs';
import path from 'node:path';
import { parseJsonc } from '../src/lib/jsonc';
import { validateStagingConfig } from '../src/lib/staging-config';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function main(): void {
  const configPath = path.join(process.cwd(), 'wrangler.jsonc');

  let raw: string;
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (error) {
    fail(`Cannot read ${configPath}: ${(error as Error).message}`);
  }

  let config: unknown;
  try {
    config = parseJsonc(raw);
  } catch (error) {
    fail(`Invalid wrangler.jsonc: ${(error as Error).message}`);
  }

  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    fail('wrangler.jsonc must contain a JSON object.');
  }

  const appUrl = process.env.STAGING_APP_URL;
  const outcome = validateStagingConfig(config as Record<string, unknown>, appUrl);

  if (outcome.errors.length > 0 || !outcome.result) {
    console.error('Staging configuration validation failed:');
    for (const error of outcome.errors) {
      console.error(` - ${error}`);
    }
    process.exit(1);
  }

  const result = outcome.result;
  console.log('Staging configuration validation passed.');
  console.log(` worker: ${result.workerName}`);
  console.log(` app host: ${result.appHost}`);
  console.log(` database: ${result.databaseName} (${result.databaseId})`);
}

main();
