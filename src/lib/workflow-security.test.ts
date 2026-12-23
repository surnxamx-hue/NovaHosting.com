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

test('deploy-staging.yml is syntactically valid YAML and defines workflow steps', () => {
  const doc = loadWorkflow();
  assert.ok(doc && typeof doc === 'object');
  assert.ok(Array.isArray(getSteps(doc)) && getSteps(doc).length > 0);
});

test('deploy-staging.yml triggers only on workflow_dispatch with staging confirmation', () => {
  const triggers = getTriggers(loadWorkflow());
  assert.ok(triggers, 'workflow must define an on: trigger');
  assert.deepEqual(Object.keys(triggers), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(triggers.workflow_dispatch.inputs), ['confirm_staging', 'mode', 'version_id', 'rollback_version_id', 'confirm_activate']);
  assert.equal(triggers.workflow_dispatch.inputs.mode.type, 'choice');
  assert.deepEqual(triggers.workflow_dispatch.inputs.mode.options, ['upload', 'activate']);
  assert.equal(triggers.workflow_dispatch.inputs.version_id.required, false);
  assert.equal(triggers.workflow_dispatch.inputs.rollback_version_id.required, false);
  assert.equal(triggers.workflow_dispatch.inputs.confirm_staging.type, 'choice');
  assert.equal(triggers.workflow_dispatch.inputs.confirm_staging.required, true);
  assert.deepEqual(triggers.workflow_dispatch.inputs.confirm_staging.options, ['no', 'staging']);
  assert.notEqual(
    triggers.workflow_dispatch.inputs.confirm_staging.default,
    'staging',
    'Staging confirmation must never be the default selection',
  );
  assert.equal(triggers.workflow_dispatch.inputs.confirm_activate.type, 'string');
  assert.equal(triggers.workflow_dispatch.inputs.confirm_activate.required, false);
  assert.equal(triggers.workflow_dispatch.inputs.confirm_activate.default, '');
});

test('P2: shell run steps never interpolate GitHub expressions directly', () => {
  const runScripts = getSteps(loadWorkflow())
    .map((step: any) => (typeof step.run === 'string' ? step.run : ''))
    .filter(Boolean);

  assert.ok(runScripts.length > 0);
  for (const script of runScripts) {
    assert.ok(!script.includes('${{'), `run step must not interpolate expressions:\n${script}`);
    assert.ok(!/github\.event\.inputs/.test(script), `run step must not use event inputs:\n${script}`);
  }
});

test('P2: confirmation input is passed through env and compared exactly', () => {
  const steps = getSteps(loadWorkflow());
  const confirmStep = steps.find((step: any) => step?.env && step.env.CONFIRM_STAGING !== undefined);

  assert.ok(confirmStep, 'expected a step that passes the confirm input through env');
  assert.equal(confirmStep.env.CONFIRM_STAGING, '${{ github.event.inputs.confirm_staging }}');
  assert.equal(confirmStep.env.CURRENT_REF, '${{ github.ref }}');
  assert.match(String(confirmStep.run), /"\$CONFIRM_STAGING"\s*=\s*"staging"/);
  assert.match(String(confirmStep.run), /"\$CURRENT_REF"\s*=\s*"refs\/heads\/staging"/);
});

test('P0: workflow supports isolated Upload and existing-Version Activate modes without migrations', () => {
  const doc = loadWorkflow();
  const uploadSteps = doc.jobs?.['upload-staging']?.steps ?? [];
  const activateSteps = doc.jobs?.['activate-staging-version']?.steps ?? [];
  const uploadText = uploadSteps.map((step: any) => [step.name, step.run].filter(Boolean).join('\\n')).join('\\n');
  const activateText = activateSteps.map((step: any) => [step.name, step.run].filter(Boolean).join('\\n')).join('\\n');
  assert.ok(uploadSteps.some((step: any) => typeof step.run === 'string' && /wrangler versions upload/.test(step.run)), 'expected a Wrangler versions upload step');
  assert.equal(doc.jobs?.['upload-staging']?.if, "${{ inputs.mode != 'activate' }}");
  assert.equal(doc.jobs?.['activate-staging-version']?.if, "${{ inputs.mode == 'activate' }}");
  assert.doesNotMatch(uploadText + '\\n' + activateText, /wrangler versions deploy|wrangler deploy(?!\\s+--dry-run)|d1 migrations apply/i);
  assert.match(activateText, /ROLLBACK_VERSION_ID/);
  assert.ok(activateText.includes('result?.deployments'));
  assert.ok(activateText.includes('Array.isArray(result?.deployments)'));
  assert.ok(activateText.includes('deploy(rollback)'));
  const trimCommand = "sed 's/^[[:space:]]*//; s/[[:space:]]*$//'";
  assert.ok(activateText.includes(`VERSION_ID="$(printf '%s' "${'${VERSION_ID:-}'}" | ${trimCommand})"`));
  assert.ok(activateText.includes(`ROLLBACK_VERSION_ID="$(printf '%s' "${'${ROLLBACK_VERSION_ID:-}'}" | ${trimCommand})"`));
  assert.match(activateText, /echo "VERSION_ID=\$VERSION_ID"[^]*echo "ROLLBACK_VERSION_ID=\$ROLLBACK_VERSION_ID"/);
  assert.ok(activateText.includes('/api/health'));
  assert.ok(activateText.includes('/api/plans'));
  assert.match(activateText, /no upload performed/);
});
test('P0: uploaded Version ID is passed through env to the Version D1 verifier', () => {
  const steps = getSteps(loadWorkflow());
  const uploadIndex = steps.findIndex(
    (step: any) => typeof step.run === 'string' && /wrangler versions upload/.test(step.run),
  );
  const verifyIndex = steps.findIndex((step: any) => step.name === 'Verify uploaded Version uses only the approved Staging D1 binding');

  assert.ok(uploadIndex >= 0, 'expected a Wrangler versions upload step');
  assert.ok(verifyIndex > uploadIndex, 'uploaded version must be checked after upload');
  assert.equal(steps[verifyIndex].env.VERSION_ID, '${{ steps.upload.outputs.version_id }}');
  assert.match(String(steps[verifyIndex].run), /verify-staging-worker-binding\.ts "\$VERSION_ID"/);
  assert.ok(!String(steps[verifyIndex].run).includes('${{'));
  assert.equal(steps[verifyIndex].env.CLOUDFLARE_API_TOKEN, '${{ secrets.CLOUDFLARE_API_TOKEN_STAGING }}');
  assert.equal(steps[verifyIndex].env.CLOUDFLARE_ACCOUNT_ID, '${{ vars.CLOUDFLARE_ACCOUNT_ID_STAGING }}');

  const uploadRun = String(steps[uploadIndex].run);
  assert.match(uploadRun, /--env staging/);
  assert.match(uploadRun, /--secrets-file/);
  assert.equal(steps[uploadIndex].env.STAGING_APP_URL, '${{ vars.STAGING_APP_URL }}');
  assert.equal(steps[uploadIndex].env.STAGING_MAIL_PROVIDER, undefined);
  assert.equal(steps[uploadIndex].env.STAGING_MAIL_FROM, undefined);
  assert.match(uploadRun, /--var "MAIL_PROVIDER:log"/);
  assert.doesNotMatch(uploadRun, /MAIL_FROM/);
  assert.match(uploadRun, /--secrets-file/);

  const mailConfigStep = steps.find((step: any) => step.name === 'Validate Staging-only credentials and prepare runtime secrets');
  assert.ok(mailConfigStep, 'expected Staging-only mail configuration validation');
  assert.equal(mailConfigStep.env.MAIL_API_KEY_STAGING, undefined);
  assert.equal(mailConfigStep.env.STAGING_MAIL_PROVIDER, undefined);
  assert.equal(mailConfigStep.env.STAGING_MAIL_FROM, undefined);
  assert.match(String(mailConfigStep.run), /Free Edition Staging mail provider: log/);
  assert.doesNotMatch(String(mailConfigStep.run), /MAIL_API_KEY_STAGING|STAGING_MAIL_PROVIDER|STAGING_MAIL_FROM/);
  assert.doesNotMatch(String(mailConfigStep.run), /MAIL_API_KEY:\\$mail/);
});

test('P0: Staging runtime verifier uses GET-only Cloudflare subdomain, schedule, zone, and route endpoints', () => {
  const scriptPath = path.join(repoRoot, 'scripts', 'verify-staging-worker-runtime.ts');
  const script = fs.readFileSync(scriptPath, 'utf8');
  assert.match(script, /method: 'GET'/);
  assert.match(script, /workers\/scripts/);
  assert.match(script, /\/subdomain/);
  assert.match(script, /\/schedules/);
  assert.match(script, /\/zones/);
  assert.match(script, /workers\/routes/);
  assert.ok(script.includes('/workers/domains?per_page=50&page='));
  assert.match(script, /validateStagingWorkerDomainsResponse/);
  assert.match(script, /validateStagingWorkerDomainsHttpStatus/);
  assert.doesNotMatch(script, /method: 'POST'|method: 'PUT'|method: 'PATCH'|method: 'DELETE'/);
  assert.match(script, /refusing to continue/);
});
test('P0: uploaded-version verifier checks the exact Version API response and approved Staging D1', () => {
  const scriptPath = path.join(repoRoot, 'scripts', 'verify-staging-worker-binding.ts');
  const script = fs.readFileSync(scriptPath, 'utf8');
  assert.match(script, /buildWorkerVersionUrl\(accountId, workerName, versionId\)/);
  assert.match(script, /validateStagingWorkerVersionPayload\(payload, expectedAppUrl\)/);
  assert.match(script, /STAGING_APP_URL/);
  assert.match(script, /secret binding names/);
  assert.doesNotMatch(script, /routes|schedules|workers_dev/);
  assert.match(script, /if \(!versionId\?\.trim\(\)\)/);
});

test('P1: temporary secret, Wrangler output, and verified-version files are removed by an always-run cleanup step', () => {
  const steps = getSteps(loadWorkflow());
  const cleanup = steps.find((step: any) => step.name === 'Cleanup temporary Staging files');

  assert.ok(cleanup, 'expected a final cleanup step');
  assert.equal(cleanup.if, 'always()');
  assert.match(String(cleanup.run), /staging-runtime-secrets\.json/);
  assert.match(String(cleanup.run), /wrangler-version-upload\.jsonl/);
  assert.match(String(cleanup.run), /verified-staging-version\.txt/);
  assert.match(String(cleanup.run), /rm -f/);
  const uploadJobSteps = loadWorkflow().jobs?.['upload-staging']?.steps ?? [];
  assert.deepEqual(uploadJobSteps.at(-1), cleanup, 'cleanup must be the final step in the upload job');
});

test('P1: external actions are pinned to full commit SHAs with version comments', () => {
  const steps = getSteps(loadWorkflow());
  const actionSteps = steps.filter((step: any) => typeof step.uses === 'string');
  assert.ok(actionSteps.length > 0);
  for (const step of actionSteps) {
    assert.match(step.uses, /^[^@]+@[a-f0-9]{40}$/);
    assert.match(String(step.name ?? ''), /v\d+\.\d+\.\d+/);
  }
});

test('P1: workflow uses npm ci with the committed lockfile', () => {
  const steps = getSteps(loadWorkflow());
  assert.ok(steps.some((step: any) => step.run === 'npm ci'));
  assert.ok(!steps.some((step: any) => typeof step.run === 'string' && /npm install/.test(step.run)));
});

test('P1: legacy upload-mode optional activation remains explicitly gated and report step avoids shell backtick substitution', () => {
  const steps = getSteps(loadWorkflow());
  const activate = steps.find((step: any) => step.name === 'Optional activate verified version');
  assert.ok(activate, 'expected the optional activation step');
  assert.equal(activate.if, "${{ github.event.inputs.confirm_activate == 'activate' }}");
  assert.match(String(activate.run), /activate-staging-worker-version\.ts "\$VERSION_ID"/);

  const report = steps.find((step: any) => step.name === 'Report uploaded Version');
  assert.ok(report, 'expected a report step');
  assert.doesNotMatch(String(report.run), /`/);
  assert.match(String(report.run), /\$VERSION_ID/);
  assert.match(String(report.run), /GITHUB_STEP_SUMMARY/);
});

const previewWorkflowPath = path.join(repoRoot, '.github', 'workflows', 'staging-worker-preview.yml');

function loadPreviewWorkflow(): any {
  const raw = fs.readFileSync(previewWorkflowPath, 'utf8');
  return parse(raw);
}

test('staging-worker-preview.yml is manual-only and has no hidden automatic triggers', () => {
  const doc = loadPreviewWorkflow();
  const triggers = getTriggers(doc);
  assert.ok(triggers, 'workflow must define an on: trigger');
  assert.deepEqual(Object.keys(triggers), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(triggers.workflow_dispatch.inputs), ['confirm_staging']);
  assert.equal(triggers.workflow_dispatch.inputs.confirm_staging.type, 'string');
  assert.equal(triggers.workflow_dispatch.inputs.confirm_staging.required, true);
});

test('staging-worker-preview.yml validates Staging confirmation as the first step before checkout', () => {
  const doc = loadPreviewWorkflow();
  const jobs = Object.values(doc?.jobs ?? {}) as any[];
  assert.ok(jobs.length > 0, 'workflow must define a job');
  const steps = jobs.flatMap((job: any) => Array.isArray(job?.steps) ? job.steps : []);
  const confirmationIndex = steps.findIndex((step: any) => step?.name === 'Confirm Staging branch and target');
  assert.ok(confirmationIndex >= 0, 'Staging confirmation step must exist');
  assert.equal(confirmationIndex, 0, 'Staging confirmation must remain the first step');
  const confirmation = steps[confirmationIndex];
  assert.equal(confirmation.env.CONFIRM_STAGING, '${{ github.event.inputs.confirm_staging }}');
  assert.equal(confirmation.env.CURRENT_REF, '${{ github.ref }}');
  assert.match(String(confirmation.run), /"\$CONFIRM_STAGING"\s*=\s*"staging"/);
  assert.match(String(confirmation.run), /"\$CURRENT_REF"\s*=\s*"refs\/heads\/staging"/);

  const checkoutIndex = steps.findIndex((step: any) =>
    typeof step?.uses === 'string' && step.uses.startsWith('actions/checkout@'),
  );
  assert.ok(checkoutIndex >= 0, 'actions/checkout step must exist');
  assert.ok(checkoutIndex > confirmationIndex, 'checkout must occur after confirmation');
});

test('staging-worker-preview.yml pins every external action to a full commit SHA with a version comment', () => {
  const doc = loadPreviewWorkflow();
  const steps = (Object.values(doc?.jobs ?? {}) as any[])
    .flatMap((job: any) => Array.isArray(job?.steps) ? job.steps : []);
  const actionSteps = steps.filter((step: any) => typeof step.uses === 'string');

  assert.ok(actionSteps.length > 0, 'expected external action steps');
  for (const step of actionSteps) {
    assert.match(step.uses, /^[^@]+@[a-f0-9]{40}$/,
      `action must use an immutable 40-character commit SHA, not a floating tag: ${step.uses}`);
    assert.match(String(step.name ?? ''), /v\d+\.\d+\.\d+/,
      `action step name must document its release version: ${step.name}`);
  }

  assert.equal(
    actionSteps.find((step: any) => String(step.uses).startsWith('actions/checkout@'))?.uses,
    'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683',
  );
  assert.equal(
    actionSteps.find((step: any) => String(step.uses).startsWith('actions/setup-node@'))?.uses,
    'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
  );
});

test('staging-worker-preview.yml passes the approved Staging S3 secret names into the uploaded Worker Version', () => {
  const doc = loadPreviewWorkflow();
  const steps = (Object.values(doc?.jobs ?? {}) as any[])
    .flatMap((job: any) => Array.isArray(job?.steps) ? job.steps : []);
  const upload = steps.find((step: any) => step?.id === 'worker-preview');
  assert.ok(upload, 'expected the Worker Version upload step');
  assert.equal(upload.env.SUPABASE_S3_ACCESS_KEY_ID_STAGING, '${{ secrets.SUPABASE_S3_ACCESS_KEY_ID_STAGING }}');
  assert.equal(upload.env.SUPABASE_S3_SECRET_ACCESS_KEY_STAGING, '${{ secrets.SUPABASE_S3_SECRET_ACCESS_KEY_STAGING }}');
  assert.match(String(upload.run), /SUPABASE_S3_ACCESS_KEY_ID: \$s3_access/);
  assert.match(String(upload.run), /SUPABASE_S3_SECRET_ACCESS_KEY: \$s3_secret/);
  assert.match(String(upload.run), /Both Staging Supabase S3 secret names must be configured/);
});

test('staging-worker-preview.yml uploads versions with log-only mail and no mail secrets or sender', () => {
  const doc = loadPreviewWorkflow();
  const steps = (Object.values(doc?.jobs ?? {}) as any[])
    .flatMap((job: any) => Array.isArray(job?.steps) ? job.steps : []);
  const upload = steps.find((step: any) => step?.id === 'worker-preview');
  assert.ok(upload);
  assert.equal(upload.env.MAIL_API_KEY_STAGING, undefined);
  assert.equal(upload.env.STAGING_MAIL_PROVIDER, undefined);
  assert.equal(upload.env.STAGING_MAIL_FROM, undefined);
  assert.doesNotMatch(String(upload.run), /MAIL_API_KEY|MAIL_FROM|novahost\.xyz/);
  assert.match(String(upload.run), /--var "MAIL_PROVIDER:log"/);
});

test('auth token pages use no-referrer headers and never persist one-time tokens', () => {
  const worker = fs.readFileSync(path.join(repoRoot, 'src', 'worker.ts'), 'utf8');
  const server = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
  const wrangler = fs.readFileSync(path.join(repoRoot, 'wrangler.jsonc'), 'utf8');
  const tokenPage = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'AuthTokenPage.tsx'), 'utf8');
  assert.match(worker, /env\.ASSETS\.fetch\(request\)/);
  assert.match(worker, /headers\.set\('Referrer-Policy', 'no-referrer'\)/);
  assert.match(server, /Referrer-Policy', 'no-referrer'/);
  assert.equal((wrangler.match(/"run_worker_first": \["\/api\/\*", "\/verify-email", "\/reset-password"\]/g) || []).length, 2);
  assert.match(tokenPage, /window\.history\.replaceState/);
  assert.doesNotMatch(tokenPage, /localStorage|sessionStorage/);
});

test('Staging static guard allowlists only the intended Resend plain-text bindings', () => {
  const guard = fs.readFileSync(path.join(repoRoot, 'scripts', 'guard-staging-upload.mjs'), 'utf8');
  assert.match(guard, /'MAIL_PROVIDER', 'MAIL_FROM'/);
});

test('staging-worker-preview.yml has no workflow/job-level secret environment and no activation/deploy/migration commands', () => {
  const doc = loadPreviewWorkflow();
  assert.equal(doc.env, undefined, 'workflow-level env must not be present');
  for (const [jobName, job] of Object.entries(doc.jobs ?? {}) as [string, any][]) {
    assert.equal(job.env, undefined, `job-level env must not be present: ${jobName}`);
  }
  const steps = (Object.values(doc.jobs ?? {}) as any[])
    .flatMap((job: any) => Array.isArray(job?.steps) ? job.steps : []);
  const scripts = steps.map((step: any) => typeof step.run === 'string' ? step.run : '').join('\n');
  assert.doesNotMatch(scripts, /^\s*(?:npx\s+)?wrangler\s+(?:versions\s+deploy|deploy|rollback|d1\s+migrations\s+apply)\b/im);
});


const productionWorkerWorkflowPath = path.join(repoRoot, '.github', 'workflows', 'deploy-worker.yml');

function loadProductionWorkerWorkflow(): any {
  return parse(fs.readFileSync(productionWorkerWorkflowPath, 'utf8'));
}

test('deploy-worker.yml preserves the existing push and workflow_dispatch triggers', () => {
  const triggers = getTriggers(loadProductionWorkerWorkflow());
  assert.ok(triggers, 'workflow must define triggers');
  assert.deepEqual(Object.keys(triggers), ['push', 'workflow_dispatch']);
  assert.deepEqual(triggers.push.branches, ['main', 'master']);
});

test('deploy-worker.yml permits the deploy job only on main or master refs, including workflow_dispatch', () => {
  const doc = loadProductionWorkerWorkflow();
  assert.equal(
    doc.jobs?.deploy?.if,
    "${{ github.ref == 'refs/heads/main' || github.ref == 'refs/heads/master' }}",
  );
  assert.match(doc.jobs.deploy.if, /refs\/heads\/main/);
  assert.match(doc.jobs.deploy.if, /refs\/heads\/master/);
  assert.equal(doc.jobs.deploy.environment, 'production');
});

test('deploy-worker.yml pins every external action to its verified release commit', () => {
  const steps = getSteps(loadProductionWorkerWorkflow());
  const actionSteps = steps.filter((step: any) => typeof step.uses === 'string');

  assert.equal(actionSteps.length, 3, 'expected exactly three external actions');
  for (const step of actionSteps) {
    assert.match(step.uses, /^[^@]+@[a-f0-9]{40}$/,
      `action must use a full immutable commit SHA: ${step.uses}`);
  }

  assert.equal(
    actionSteps.find((step: any) => String(step.uses).startsWith('actions/checkout@'))?.uses,
    'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683',
  );
  assert.equal(
    actionSteps.find((step: any) => String(step.uses).startsWith('actions/setup-node@'))?.uses,
    'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
  );
  assert.equal(
    actionSteps.find((step: any) => String(step.uses).startsWith('cloudflare/wrangler-action@'))?.uses,
    'cloudflare/wrangler-action@da0e0dfe58b7a431659754fdf3f186c529afbe65',
  );
});

test('deploy-worker.yml retains the existing Cloudflare Worker deploy action and command', () => {
  const steps = getSteps(loadProductionWorkerWorkflow());
  const deploy = steps.find((step: any) =>
    typeof step.uses === 'string' && step.uses.startsWith('cloudflare/wrangler-action@'),
  );
  assert.ok(deploy, 'expected the Cloudflare Wrangler action');
  assert.equal(deploy.with?.command, 'deploy');
  assert.equal(deploy.with?.apiToken, '${{ secrets.CLOUDFLARE_API_TOKEN }}');
  assert.equal(deploy.with?.accountId, '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}');
});

test('Staging upload workflows validate APP_URL and run the static guard before any upload', () => {
  const deploySteps = getSteps(loadWorkflow());
  const deployValidator = deploySteps.findIndex((step: any) => step.name === 'Validate Staging configuration');
  const deployGuard = deploySteps.findIndex((step: any) => step.name === 'Static Staging upload guard (pre-upload only)');
  const deployUpload = deploySteps.findIndex((step: any) => typeof step.run === 'string' && /wrangler versions upload/.test(step.run));
  assert.ok(deployValidator >= 0 && deployValidator < deployGuard && deployGuard < deployUpload);
  assert.equal(deploySteps[deployValidator].env.STAGING_APP_URL, '${{ vars.STAGING_APP_URL }}');
  assert.match(String(deploySteps[deployGuard].run), /APP_URL:\$STAGING_APP_URL/);

  const previewSteps = (Object.values(loadPreviewWorkflow().jobs ?? {}) as any[])
    .flatMap((job: any) => Array.isArray(job?.steps) ? job.steps : []);
  const previewValidator = previewSteps.findIndex((step: any) => step.name === 'Validate Staging configuration');
  const previewGuard = previewSteps.findIndex((step: any) => step.name === 'Static Staging upload guard (pre-upload only)');
  const previewUpload = previewSteps.findIndex((step: any) => step.id === 'worker-preview');
  assert.ok(previewValidator >= 0 && previewValidator < previewGuard && previewGuard < previewUpload);
  assert.equal(previewSteps[previewValidator].env.STAGING_APP_URL, '${{ vars.STAGING_APP_URL }}');
  assert.match(String(previewGuard >= 0 ? previewSteps[previewGuard].run : ''), /APP_URL:\$STAGING_APP_URL/);
  assert.match(String(previewGuard >= 0 ? previewSteps[previewGuard].run : ''), /MAIL_PROVIDER:log/);
});

test('Staging upload workflows run the GET-only runtime verifier after upload and before live smoke tests', () => {
  const deploySteps = getSteps(loadWorkflow());
  const deployUpload = deploySteps.findIndex((step: any) => typeof step.run === 'string' && /wrangler versions upload/.test(step.run));
  const deployRuntime = deploySteps.findIndex((step: any) => step.name === 'Verify Cloudflare Staging runtime routing with GET-only API calls');
  const deployVersion = deploySteps.findIndex((step: any) => step.name === 'Verify uploaded Version uses only the approved Staging D1 binding');
  assert.ok(deployUpload >= 0 && deployRuntime > deployUpload && deployVersion > deployRuntime);
  assert.equal(deploySteps[deployRuntime].env.CLOUDFLARE_API_TOKEN, '${{ secrets.CLOUDFLARE_API_TOKEN_STAGING }}');
  assert.equal(deploySteps[deployRuntime].env.CLOUDFLARE_ACCOUNT_ID, '${{ vars.CLOUDFLARE_ACCOUNT_ID_STAGING }}');

  const previewSteps = (Object.values(loadPreviewWorkflow().jobs ?? {}) as any[])
    .flatMap((job: any) => Array.isArray(job?.steps) ? job.steps : []);
  const previewUpload = previewSteps.findIndex((step: any) => step.id === 'worker-preview');
  const previewRuntime = previewSteps.findIndex((step: any) => step.name === 'Verify Cloudflare Staging runtime routing with GET-only API calls');
  const previewSmoke = previewSteps.findIndex((step: any) => step.name === 'Live Cloudflare Access-protected Worker Preview smoke tests (GET only)');
  assert.ok(previewUpload >= 0 && previewRuntime > previewUpload && previewSmoke > previewRuntime);
});


const activateStagingWorkflowPath = path.join(repoRoot, '.github', 'workflows', 'activate-staging-worker.yml');

test('three-input Staging activation workflow is manual-only and retains the exact UI fields', () => {
  const doc = parse(fs.readFileSync(activateStagingWorkflowPath, 'utf8'));
  const triggers = getTriggers(doc);
  assert.ok(triggers, 'activation workflow must define a trigger');
  assert.deepEqual(Object.keys(triggers), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(triggers.workflow_dispatch.inputs), [
    'confirm_staging',
    'version_id',
    'confirm_activate',
  ]);
  for (const key of ['confirm_staging', 'version_id', 'confirm_activate']) {
    assert.equal(triggers.workflow_dispatch.inputs[key].required, true);
    assert.equal(triggers.workflow_dispatch.inputs[key].default, '');
  }
});

test('three-input Staging activation trims and validates the Version ID before any Cloudflare mutation', () => {
  const doc = parse(fs.readFileSync(activateStagingWorkflowPath, 'utf8'));
  const steps = getSteps(doc);
  const gate = steps.find((step: any) => step.name === 'Confirm Staging-only activation inputs');
  const activate = steps.find((step: any) => step.name === 'Activate, health-check, and automatically rollback on failure');
  assert.ok(gate && activate, 'expected activation gate and guarded activation step');
  assert.match(String(gate.run), /sed 's\/\^\[\[:space:\]\]\*\/\; s\/\[\[:space:\]\]\*\$\/\/' );
  assert.match(String(gate.run), /VERSION_ID=\$VERSION_ID/);
  assert.match(String(gate.run), /refs\/heads\/staging/);
  assert.equal(activate.env.CLOUDFLARE_API_TOKEN, '${{ secrets.CLOUDFLARE_API_TOKEN_STAGING }}');
  assert.equal(activate.env.CLOUDFLARE_ACCOUNT_ID, '${{ vars.CLOUDFLARE_ACCOUNT_ID_STAGING }}');
  assert.match(String(activate.run), /const worker = 'nstg'/);
  assert.match(String(activate.run), /nstg\.novahost-6b5\.workers\.dev/);
  assert.match(String(activate.run), /rollbackVersion = await activeVersion\(\)/);
  assert.match(String(activate.run), /await deploy\(rollbackVersion\)/);
  assert.match(String(activate.run), /ROLLBACK PASS/);
  assert.match(String(activate.run), /\/api\/health/);
  assert.match(String(activate.run), /\/api\/plans/);
  assert.match(String(activate.run), /method, headers/);
  assert.match(String(activate.run), /strategy: 'percentage'/);
  assert.doesNotMatch(String(activate.run), /d1 migrations apply|wrangler deploy|workers\/scripts\/nova-hosting\//i);
});

test('three-input Staging activation has no Production credentials or automatic deployment triggers', () => {
  const doc = parse(fs.readFileSync(activateStagingWorkflowPath, 'utf8'));
  assert.equal(doc.jobs['activate-staging'].environment, 'staging');
  const steps = getSteps(doc);
  const scripts = steps.map((step: any) => typeof step.run === 'string' ? step.run : '').join('\n');
  assert.doesNotMatch(scripts, /CLOUDFLARE_API_TOKEN_PRODUCTION|nova-hosting\.novahost-6b5\.workers\.dev/);
  assert.doesNotMatch(scripts, /d1 migrations apply|wrangler deploy/i);
  assert.ok(steps.some((step: any) => step.name === 'Activation summary' && step.if === 'always()'));
});
