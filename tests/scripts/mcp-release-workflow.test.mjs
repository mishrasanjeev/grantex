import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { parse } from 'yaml';

const workflow = parse(readFileSync(new URL('../../.github/workflows/publish-primary-sdks.yml', import.meta.url), 'utf8'));
const authorization = workflow.jobs.authorize.steps.find(step => step.name === 'Validate confirmation');

function authorize(inputs, ref = 'refs/heads/main', confirmation = 'RELEASE_PRIMARY_SDKS') {
  const script = authorization.run.replace(/\$\{\{ inputs\.(\w+) \}\}/g, (_, name) => inputs[name] ? 'true' : 'false');
  return spawnSync('bash', ['-euo', 'pipefail', '-c', script], {
    encoding: 'utf8',
    env: { ...process.env, CONFIRMATION: confirmation, PUBLISH: 'true', GITHUB_REF: ref },
    timeout: 10_000,
  });
}

test('MCP publication is an explicit default-off main-only release', () => {
  assert.deepEqual({ type: workflow.on.workflow_dispatch.inputs.publish_mcp.type,
    default: workflow.on.workflow_dispatch.inputs.publish_mcp.default,
    required: workflow.on.workflow_dispatch.inputs.publish_mcp.required }, { type: 'boolean', default: false, required: true });
  assert.match(authorization.env.PUBLISH, /inputs\.publish_mcp \|\|/);
  assert.equal(authorize({ publish_mcp: true }).status, 0);
  assert.equal(authorize({ publish_mcp: true }, 'refs/heads/test-release').status, 1);
  assert.equal(authorize({ publish_mcp: true }, 'refs/heads/main', 'not-confirmed').status, 1);
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
});

test('the separately selected MCP package cannot also be batch-published', () => {
  assert.equal(authorize({ publish_mcp: true, publish_auxiliary_npm: true }).status, 1);
  assert.equal(authorize({ publish_mcp: true, publish_mcp_auth: true }).status, 0);
  assert.equal(authorize({ publish_integrations: true, publish_auxiliary_npm: true }).status, 1);
});

test('MCP-only publishing retains full primary verification and publishes only its artifact', () => {
  const verify = workflow.jobs.verify;
  assert.equal(verify.needs, 'authorize');
  assert.ok(verify.steps.find(step => step.name === 'Verify the TypeScript SDK'));
  assert.ok(verify.steps.find(step => step.name === 'Verify the Python SDK'));
  const check = verify.steps.find(step => step.name === 'Refuse versions that are already published');
  assert.match(check.run, /node scripts\/require-unpublished-npm\.mjs '@grantex\/mcp'/);
  const npm = workflow.jobs.npm;
  assert.equal(npm.needs, 'verify');
  assert.equal(npm.environment, 'sdk-release');
  const publish = npm.steps.find(step => step.name === 'Publish only MCP server');
  assert.equal(publish.if, '${{ inputs.publish_mcp }}');
  assert.equal(publish.run, 'npm publish release-artifacts/npm/grantex-mcp-[0-9]*.tgz --access public');
  assert.equal(npm.steps.find(step => step.name === 'Publish changed auxiliary npm packages').if,
    '${{ inputs.publish_auxiliary_npm }}');
});

test('registry publication is downstream of validated npm bytes and uses short-lived workflow identity', () => {
  const registry = workflow.jobs['mcp-registry'];
  assert.deepEqual(registry.needs, ['verify', 'npm']);
  assert.equal(registry.if, '${{ inputs.publish_mcp }}');
  assert.equal(registry.environment, 'sdk-release');
  assert.equal(registry.permissions['id-token'], 'write');
  const steps = registry.steps.filter(step => step.run).map(step => step.run);
  assert.match(steps[0], /verify-mcp-publication\.mjs.*before-registry/);
  assert.match(steps[1], /sha256sum --check/);
  assert.match(steps[2], /login github-oidc --registry=https:\/\/registry\.modelcontextprotocol\.io/);
  assert.match(steps[3], /verify-mcp-publication\.mjs.*after-registry/);
  assert.doesNotMatch(JSON.stringify(registry), /secrets\./);
});

test('async Python integration batch is default-off, main-only, non-overlapping, and uses PyPI OIDC', () => {
  assert.deepEqual(
    {
      type: workflow.on.workflow_dispatch.inputs.publish_async_py_integrations.type,
      default: workflow.on.workflow_dispatch.inputs.publish_async_py_integrations.default,
      required: workflow.on.workflow_dispatch.inputs.publish_async_py_integrations.required,
    },
    { type: 'boolean', default: false, required: true },
  );
  assert.match(authorization.env.PUBLISH, /inputs\.publish_async_py_integrations/);
  assert.equal(authorize({ publish_async_py_integrations: true }).status, 0);
  assert.equal(authorize({ publish_async_py_integrations: true }, 'refs/heads/test-release').status, 1);
  assert.equal(authorize({ publish_async_py_integrations: true, publish_auxiliary_pypi: true }).status, 1);
  assert.equal(authorize({ publish_async_py_integrations: true, publish_integrations: true }).status, 1);
  const job = workflow.jobs['pypi-async-integrations'];
  assert.ok(job, 'missing pypi-async-integrations publish job');
  assert.equal(job.environment, 'sdk-release');
  assert.equal(job.permissions['id-token'], 'write');
  assert.deepEqual(job.strategy.matrix.package, ['google-adk', 'crewai', 'openai-agents', 'strands-py']);
});
