import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const workflowPath = path.join(repoRoot, '.github', 'workflows', 'deploy-staging.yml');

function loadWorkflow(): any {
  const raw = fs.readFileSync(workflowPath, 'utf8');
  return parse(raw);
}

function getSteps(doc: any): any[] {
  const jobs = doc?.jobs ?? {};
  return Object.values(jobs).flatMap((job: any) => (Array.isArray(job?.steps) ? job.steps : []));
}

function getTriggers(doc: any): any {
  const key = Object.keys(doc ?? {}).find((entry) => entry === 'on' || entry === 'true');
  return key ? doc[key] : undefined;
}

test('deploy-staging.yml is syntactically valid YAML with a deploy job', () => {
  const doc = loadWorkflow();
  assert.ok(doc && typeof doc === 'object');
  assert.ok(Array.isArray(getSteps(doc)) && getSteps(doc).length > 0);
});

test('deploy-staging.yml triggers only on manual dispatch with expected inputs', () => {
  const triggers = getTriggers(loadWorkflow());
  assert.ok(triggers, 'workflow must define an on: trigger');
  assert.deepEqual(Object.keys(triggers), ['workflow_dispatch']);
  assert.equal(triggers.workflow_dispatch.inputs.confirm_staging.type, 'string');
  assert.equal(triggers.workflow_dispatch.inputs.run_staging_migrations.type, 'boolean');
  assert.equal(triggers.workflow_dispatch.inputs.run_staging_migrations.default, false);
});

test('P2: shell run steps never interpolate GitHub expressions', () => {
  const runScripts = getSteps(loadWorkflow())
    .map((step: any) => (typeof step.run === 'string' ? step.run : ''))
    .filter(Boolean);

  assert.ok(runScripts.length > 0);
  for (const script of runScripts) {
    assert.ok(!script.includes('${{'), `run step must not interpolate expressions:\n${script}`);
    assert.ok(!/github\.event\.inputs/.test(script), `run step must not use event inputs:\n${script}`);
  }
});

test('P2: confirm input is passed through env and compared as a quoted variable', () => {
  const steps = getSteps(loadWorkflow());
  const confirmStep = steps.find((step: any) => step?.env && step.env.CONFIRM_STAGING !== undefined);

  assert.ok(confirmStep, 'expected a step that passes the confirm input through env');
  assert.equal(confirmStep.env.CONFIRM_STAGING, '${{ github.event.inputs.confirm_staging }}');
  assert.match(String(confirmStep.run), /"\$CONFIRM_STAGING"/);
  assert.match(String(confirmStep.run), /!=\s*"staging"/);
});

test('P0: deploy step targets staging and injects APP_URL from the environment', () => {
  const steps = getSteps(loadWorkflow());
  const deployIndex = steps.findIndex(
    (step: any) => typeof step.run === 'string' && /wrangler deploy/.test(step.run),
  );

  assert.ok(deployIndex >= 0, 'expected a wrangler deploy step');
  const deployRun = String(steps[deployIndex].run);
  assert.match(deployRun, /--env staging/);
  assert.match(deployRun, /APP_URL:\$\{STAGING_APP_URL\}/);
  assert.ok(!/--env production/.test(deployRun), 'staging deploy must never target production');
  assert.equal(steps[deployIndex].env.STAGING_APP_URL, '${{ vars.STAGING_APP_URL }}');
});

test('P3: staging migrations are opt-in, staging-only, and run before deploy', () => {
  const steps = getSteps(loadWorkflow());
  const deployIndex = steps.findIndex(
    (step: any) => typeof step.run === 'string' && /wrangler deploy/.test(step.run),
  );
  const migrationIndex = steps.findIndex(
    (step: any) => typeof step.run === 'string' && /d1 migrations apply/.test(step.run),
  );

  assert.ok(migrationIndex >= 0, 'expected an explicit D1 migration step');
  assert.ok(migrationIndex < deployIndex, 'migrations must run before deploy');

  const migrationStep = steps[migrationIndex];
  const migrationRun = String(migrationStep.run);
  assert.match(migrationRun, /--env staging/);
  assert.match(migrationRun, /--remote/);
  assert.ok(!/--env production/.test(migrationRun), 'migrations must never target production');
  assert.match(String(migrationStep.if), /run_staging_migrations == 'true'/);
});
