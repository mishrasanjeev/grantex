// SPDX-License-Identifier: LicenseRef-Orchestrum-Personal-Use-1.0
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

const workflow = parse(readFileSync(new URL('../../.github/workflows/deploy.yml', import.meta.url), 'utf8'));

test('Cloud Run deploy enables safe production feature flags and keeps unsafe flags off', () => {
  const deployStep = workflow.jobs.deploy.steps.find(
    (step) => step.name === 'Deploy to Cloud Run (immutable digest)',
  );
  assert.ok(deployStep, 'missing Cloud Run deploy step');
  const flags = String(deployStep.with.flags);

  for (const required of [
    'SSO_HUMAN_ENFORCEMENT_ENABLED=true',
    'EVENT_STREAM_READY_ENABLED=true',
    'ED25519_STABLE_KID=true',
    'GRANTEX_WORKER_MODE=all',
    'BUDGET_DEBIT_IDEMPOTENCY_ENABLED=true',
    'FASTIFY_RATE_LIMIT_REDIS_ENABLED=true',
    'POLICY_DENY_BEFORE_ALLOW=true',
    'GRANTEX_V1_REFRESH_REUSE_REVOKES_GRANT=true',
    'SCIM_DEPROVISION_REVOKES_GRANTS=true',
    'DELEGATE_ENFORCE_GRANT_QUOTA=true',
    'PASSPORT_BOUND_GRANTS_ENABLED=true',
    'DATA_REGION_ISSUANCE_ENABLED=true',
    'AGENT_LIFECYCLE_STATES_ENABLED=true',
    'VAULT_CREDENTIAL_REFERENCES_ENABLED=true',
    'AGENT_KEY_HISTORY_MIRROR_ENABLED=true',
    'REGISTRY_ATTESTATION_EDDSA_ENABLED=true',
    'REGISTRY_SCHEME_AGENT_IDS_ENABLED=true',
    'DPDP_WITHDRAWAL_REVOKES_GRANT=true',
    'DPDP_ENFORCE_GRANT_PRINCIPAL=true',
    'DPDP_REVOCATION_CASCADE=true',
    'DPDP_CONSENT_EXPIRY_ENABLED=true',
    'DPDP_CONSENT_EXPIRY_REVOKES_GRANT=true',
    'DPDP_BREACH_DEADLINE_ALERTS_ENABLED=true',
    'COMMERCE_ENFORCE_INVENTORY_AND_STALENESS=true',
    'ACP_ALLOWANCE_BIND_REQUESTED_AMOUNT=true',
  ]) {
    assert.ok(flags.includes(required), `missing required Cloud Run flag ${required}`);
  }

  // Unsafe / live-money / auto-tenant flags must never be enabled in the default deploy workflow.
  for (const forbidden of [
    'COMMERCE_ALLOW_AUTO_TENANT=true',
    'PLURAL_LIVE_ENABLED=true',
    'COMMERCE_LIVE_MODE_ENABLED=true',
    'SEED_API_KEY=',
    'SEED_SANDBOX_KEY=',
  ]) {
    assert.ok(!flags.includes(forbidden), `forbidden Cloud Run flag present: ${forbidden}`);
  }

  assert.match(flags, /--remove-env-vars=SEED_API_KEY,SEED_SANDBOX_KEY/);
});
