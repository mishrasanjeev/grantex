import 'dotenv/config';
import { isIP } from 'node:net';
import { evidenceConfigErrors } from './lib/evidence-service/settings.js';
import { migrationLockTimeoutError } from './db/migrate.js';
import { registryOperatorKeysConfigError } from './lib/registry/operator-auth.js';
import { devIssuerOriginMapConfigError } from './lib/registry/issuer-fetcher.js';
import { statusPollMinIntervalConfigError, statusReconciliationPoolConfigError } from './lib/registry/status-poll-config.js';
import {
  parseSigningAlgorithm,
  parseSigningKeyStore,
} from './lib/signing-algorithms.js';
import {
  commercePublicDiscoveryMerchantAllowlist,
  isCommercePublicDiscoveryEnabled,
} from './lib/commerce/public-discovery.js';

function required(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

function optional(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

export type TrustProxySetting = false | number | string[];

export function parseTrustProxySetting(value: string | undefined): TrustProxySetting {
  if (!value || value.trim() === '' || value.trim() === 'false') return false;

  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (Number.isSafeInteger(hops) && hops >= 1 && hops <= 8) {
      return hops;
    }
    throw new Error('TRUST_PROXY hop count must be an integer between 1 and 8');
  }
  const proxies = trimmed.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (proxies.length === 0 || proxies.some((entry) => !isProxyIpOrCidr(entry))) {
    throw new Error('TRUST_PROXY must list trusted proxy IPs/CIDRs or a hop count between 1 and 8');
  }
  return proxies;
}

function isProxyIpOrCidr(value: string): boolean {
  const slash = value.lastIndexOf('/');
  if (slash === -1) return isIP(value) !== 0;
  if (value.indexOf('/') !== slash) return false;

  const address = value.slice(0, slash);
  const prefix = value.slice(slash + 1);
  const version = isIP(address);
  if (version === 0 || !/^\d+$/.test(prefix)) return false;

  const bits = version === 4 ? 32 : 128;
  const prefixLength = Number(prefix);
  return prefixLength >= 1 && prefixLength <= bits;
}

export function parseIntegerSetting(
  name: string,
  value: string,
  min: number,
  max: number,
): number {
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

export function parseBooleanSetting(name: string, value: string): boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

function integerSetting(name: string, fallback: string, min: number, max: number): number {
  return parseIntegerSetting(name, optional(name, fallback), min, max);
}

const POLICY_BACKENDS = ['builtin', 'opa', 'cedar'] as const;
type PolicyBackendName = (typeof POLICY_BACKENDS)[number];

export function parsePolicyBackend(value: string): PolicyBackendName {
  if (!(POLICY_BACKENDS as readonly string[]).includes(value)) {
    throw new Error(`POLICY_BACKEND must be one of: ${POLICY_BACKENDS.join(', ')}`);
  }
  return value as PolicyBackendName;
}

const WORKER_MODES = ['api', 'worker', 'all'] as const;
export type WorkerMode = (typeof WORKER_MODES)[number];

export function parseWorkerMode(value: string): WorkerMode {
  if (!(WORKER_MODES as readonly string[]).includes(value)) {
    throw new Error(`GRANTEX_WORKER_MODE must be one of: ${WORKER_MODES.join(', ')}`);
  }
  return value as WorkerMode;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.hostname.length > 0
      && !parsed.username
      && !parsed.password;
  } catch {
    return false;
  }
}

function isValidVaultEncryptionKey(value: string): boolean {
  if (/^[0-9a-fA-F]{64}$/.test(value)) return true;
  if (!/^[A-Za-z0-9+/]{43}={0,2}$/.test(value)) return false;
  return Buffer.from(value, 'base64').length === 32;
}

export const config = {
  port: integerSetting('PORT', '3001', 1, 65_535),
  host: optional('HOST', '0.0.0.0'),
  workerMode: parseWorkerMode(optional('GRANTEX_WORKER_MODE', 'all')),
  trustProxy: parseTrustProxySetting(process.env['TRUST_PROXY']),
  databaseUrl: required('DATABASE_URL'),
  databasePoolMax: integerSetting('DATABASE_POOL_MAX', '3', 1, 50),
  databaseStatementTimeoutMs: integerSetting('DATABASE_STATEMENT_TIMEOUT_MS', '15000', 0, 300_000),
  databaseLockTimeoutMs: integerSetting('DATABASE_LOCK_TIMEOUT_MS', '5000', 0, 120_000),
  databaseIdleInTransactionTimeoutMs: integerSetting('DATABASE_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS', '30000', 0, 600_000),
  fastifyRequestTimeoutMs: integerSetting('FASTIFY_REQUEST_TIMEOUT_MS', '30000', 0, 300_000),
  fastifyConnectionTimeoutMs: integerSetting('FASTIFY_CONNECTION_TIMEOUT_MS', '10000', 0, 120_000),
  redisUrl: required('REDIS_URL'),
  rsaPrivateKey: process.env['RSA_PRIVATE_KEY'] ?? null,
  // EC P-256 private key (PKCS#8 PEM) for ES256 signing.
  ecPrivateKey: process.env['EC_PRIVATE_KEY'] ?? null,
  autoGenerateKeys: process.env['AUTO_GENERATE_KEYS'] === 'true',
  // Algorithm of the platform signing key (lib/signing-keys.ts). RS256 stays
  // the default for 0.6.
  jwtSigningAlg: parseSigningAlgorithm('JWT_SIGNING_ALG', optional('JWT_SIGNING_ALG', 'RS256')),
  // Public JWK Set of keys published for verification only: keys being
  // rotated in, and keys that no longer sign.
  jwtVerificationPublicKeys: process.env['JWT_VERIFICATION_PUBLIC_KEYS'] ?? null,
  // kid (thumbprint) of the RSA key that signed pre-0.6 tokens whose kid is
  // grantex-YYYY-MM. Default: the RSA key configured in RSA_PRIVATE_KEY.
  jwtLegacyKidKey: process.env['JWT_LEGACY_KID_KEY'] ?? null,
  // Months of grantex-YYYY-MM kid aliases published for the legacy key
  // (current month and the months before it). 0 publishes none.
  jwtLegacyKidMonths: integerSetting('JWT_LEGACY_KID_MONTHS', '13', 0, 120),
  // 'env' (keys from the settings above) or 'postgres' (stored encrypted in
  // platform_signing_keys, rotated publish-then-sign with the rotate CLI).
  signingKeyStore: parseSigningKeyStore('SIGNING_KEY_STORE', optional('SIGNING_KEY_STORE', 'env')),
  // How long a retired stored key stays in the JWK Set. Must exceed the
  // longest token lifetime. Default 30 days.
  // Legacy grant token claim aliases (agt, dev, grnt, scp, parentAgt,
  // parentGrnt, delegationDepth, bdg) next to the standard claims. On by
  // default for 0.6; the default flips to false in 0.7.
  grantTokenLegacyClaims: parseBooleanSetting('GRANT_TOKEN_LEGACY_CLAIMS', optional('GRANT_TOKEN_LEGACY_CLAIMS', 'true')),
  signingKeyRetiredGraceSeconds: integerSetting('SIGNING_KEY_RETIRED_GRACE_SECONDS', '2592000', 3_600, 31_622_400),
  // How long a new signing key is published before it signs: postgres-store
  // rotations, and the legacy-kid transition after start. At least one key
  // reload interval (60 s) plus the unknown-kid reload cooldown (30 s).
  signingKeyActivationDelaySeconds: integerSetting('SIGNING_KEY_ACTIVATION_DELAY_SECONDS', '900', 90, 86_400),
  // Longest grant lifetime accepted by POST /v1/authorize and delegation.
  // Unset: no limit. With SIGNING_KEY_STORE=postgres the retired-key grace
  // must be at least this long.
  maxGrantLifetimeSeconds: process.env['MAX_GRANT_LIFETIME_SECONDS'] === undefined
    ? null
    : parseIntegerSetting('MAX_GRANT_LIFETIME_SECONDS', process.env['MAX_GRANT_LIFETIME_SECONDS'], 60, 315_576_000),
  jwtIssuer: optional('JWT_ISSUER', 'https://grantex.dev'),
  // Base URL for client-facing pages and endpoints embedded in responses
  // (consent page, VC status lists, offline-sync endpoint, email links).
  // Defaults to JWT_ISSUER for back-compat, but is conceptually distinct:
  // jwtIssuer is the JWT `iss` claim string, publicBaseUrl is the
  // browser-reachable base URL. They differ when the issuer URL is fronted
  // by a static host (Firebase) that proxies only some paths to the API.
  publicBaseUrl: optional('PUBLIC_BASE_URL', process.env['JWT_ISSUER'] ?? 'https://grantex.dev'),
  seedApiKey: process.env['SEED_API_KEY'] ?? null,
  seedSandboxKey: process.env['SEED_SANDBOX_KEY'] ?? null,
  // Stripe billing (optional — billing endpoints return 503 when not configured)
  stripeSecretKey: process.env['STRIPE_SECRET_KEY'] ?? null,
  stripeWebhookSecret: process.env['STRIPE_WEBHOOK_SECRET'] ?? null,
  stripePricePro: process.env['STRIPE_PRICE_PRO'] ?? null,
  stripePriceEnterprise: process.env['STRIPE_PRICE_ENTERPRISE'] ?? null,
  vaultEncryptionKey: process.env['VAULT_ENCRYPTION_KEY'] ?? null,
  adminApiKey: optional('ADMIN_API_KEY', ''),
  metricsEnabled: process.env['METRICS_ENABLED'] !== 'false',
  metricsApiKey: process.env['METRICS_API_KEY'] ?? null,
  metricsRequireAuth: process.env['METRICS_REQUIRE_AUTH'] === 'true'
    || process.env['NODE_ENV'] === 'production',
  otelEndpoint: process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] ?? null,
  allowInsecureSsoUrls: process.env['SSO_ALLOW_INSECURE_URLS'] === 'true'
    || process.env['NODE_ENV'] !== 'production',
  allowPrivateSsoHosts: process.env['SSO_ALLOW_PRIVATE_HOSTS'] === 'true',
  allowInsecureWebhookUrls: process.env['WEBHOOK_ALLOW_INSECURE_URLS'] === 'true'
    || process.env['NODE_ENV'] !== 'production',
  allowPrivateWebhookHosts: process.env['WEBHOOK_ALLOW_PRIVATE_HOSTS'] === 'true'
    || process.env['NODE_ENV'] !== 'production',
  ldapTlsRejectUnauthorized: process.env['LDAP_TLS_REJECT_UNAUTHORIZED'] !== 'false',
  // Policy backend ('builtin' | 'opa' | 'cedar')
  policyBackend: parsePolicyBackend(optional('POLICY_BACKEND', 'builtin')),
  /**
   * When enabled, the built-in policy backend evaluates all matching `deny`
   * policies (highest priority first) before evaluating any `allow` policy.
   * Defaults to `false` (strict priority-first order) for backwards
   * compatibility with existing priority tables.
   */
  get policyDenyBeforeAllow() { return process.env['POLICY_DENY_BEFORE_ALLOW'] === 'true'; },
  opaUrl: process.env['OPA_URL'] ?? null,
  opaFallbackToBuiltin: process.env['OPA_FALLBACK_TO_BUILTIN'] === 'true',
  cedarUrl: process.env['CEDAR_URL'] ?? null,
  cedarFallbackToBuiltin: process.env['CEDAR_FALLBACK_TO_BUILTIN'] === 'true',
  // Usage metering
  usageMeteringEnabled: process.env['USAGE_METERING_ENABLED'] === 'true',
  // Email (Resend)
  emailApiKey: process.env['RESEND_API_KEY'] ?? null,
  emailFrom: optional('EMAIL_FROM', 'Grantex <sanjeev@orchestrum.in>'),
  // Ed25519 key for VC Data Integrity proofs (optional)
  ed25519PrivateKey: process.env['ED25519_PRIVATE_KEY'] ?? null,
  // `true` (exactly): a configured ED25519_PRIVATE_KEY gets a key id derived
  // from the key itself (RFC 7638 thumbprint), stable across restarts and
  // months, and is also published under its grantex-ed25519-YYYY-MM ids for
  // the last JWT_LEGACY_KID_MONTHS months. Off, the key id is the month the
  // process started in.
  ed25519StableKid: process.env['ED25519_STABLE_KID'] === 'true',
  // DID Web domain
  didWebDomain: optional('DID_WEB_DOMAIN', 'grantex.dev'),
  // FIDO/WebAuthn
  fidoRpId: optional('FIDO_RP_ID', 'grantex.dev'),
  fidoRpName: optional('FIDO_RP_NAME', 'Grantex'),
  fidoOrigin: optional('FIDO_ORIGIN', 'https://grantex.dev'),
  get passkeyEnrollmentEnabled() { return process.env['PASSKEY_ENROLLMENT_ENABLED'] === 'true'; },
  // Require /v1/webauthn/assert/options callers to bind assertions to an
  // explicit action ('approve' or 'deny') and enforce the single-use consent
  // proof token. Off by default so legacy custom consent UIs can migrate; the
  // hosted /consent page always supplies action and proof regardless.
  get webauthnRequireActionBinding() { return process.env['WEBAUTHN_REQUIRE_ACTION_BINDING'] === 'true'; },
  get ssoHumanEnforcementEnabled() { return process.env['SSO_HUMAN_ENFORCEMENT_ENABLED'] === 'true'; },
  get portableWebAuthnEvidenceEnabled() { return process.env['PORTABLE_WEBAUTHN_EVIDENCE_ENABLED'] === 'true'; },
  get portableWebAuthnEvidenceStatusCheckEnabled() { return process.env['PORTABLE_WEBAUTHN_EVIDENCE_STATUS_CHECK_ENABLED'] === 'true'; },
  get irregularityResponsePolicyEnabled() { return process.env['IRREGULARITY_RESPONSE_POLICY_ENABLED'] === 'true'; },
  get irregularityCascadeRevocationEnabled() { return process.env['IRREGULARITY_CASCADE_REVOCATION_ENABLED'] === 'true'; },
  // Default on (migration 139 is live; all Grantex SDKs send Idempotency-Key
  // and retry on network timeout). Explicit opt-out: BUDGET_DEBIT_IDEMPOTENCY_ENABLED=false.
  get budgetDebitIdempotencyEnabled() { return process.env['BUDGET_DEBIT_IDEMPOTENCY_ENABLED'] !== 'false'; },
  // Require subscription status in ('active', 'trialing') before granting paid
  // plan entitlements; off by default so existing deployments can audit
  // subscription statuses before enabling.
  get billingEnforceActiveStatus() { return process.env['BILLING_ENFORCE_ACTIVE_STATUS'] === 'true'; },
  // Accept EdDSA (Ed25519) signatures on registry attestations, their
  // withdrawal and refresh requests and the issuers' status lists. Off by
  // default: ES256 is the profile's required algorithm.
  get registryAttestationEddsaEnabled() { return process.env['REGISTRY_ATTESTATION_EDDSA_ENABLED'] === 'true'; },
  // Passport binding at grant issuance (spec/passport-binding.md): POST
  // /v1/authorize takes an Agent Passport and the grant is bound to it. Off by
  // default; off, the passport member is ignored as any unknown member is.
  get passportBoundGrantsEnabled() { return process.env['PASSPORT_BOUND_GRANTS_ENABLED'] === 'true'; },
  /** Read `dataRegion` on POST /v1/authorize and bind it into the token's tools entries. Off, the member is ignored. */
  get dataRegionIssuanceEnabled() { return process.env['DATA_REGION_ISSUANCE_ENABLED'] === 'true'; },
  /**
   * Agent lifecycle states (draft, active, suspended, retired) with the transition
   * table on PATCH /v1/agents/{id} and `status: draft` at registration. Off, the
   * routes behave as before: active or suspended only, `status` at registration
   * and `statusReason` ignored like any unknown member. On, suspending or
   * retiring revokes live grants, and online token checks require an active agent.
   */
  get agentLifecycleStatesEnabled() { return process.env['AGENT_LIFECYCLE_STATES_ENABLED'] === 'true'; },
  /**
   * When enabled, invalid reuse of an already-rotated `/v1/token/refresh` token
   * cascades revocation across the underlying grant tree (default false).
   */
  get v1RefreshReuseRevokesGrant() { return process.env['GRANTEX_V1_REFRESH_REUSE_REVOKES_GRANT'] === 'true'; },
  /**
   * When enabled, SCIM user deactivation (`active: false`) or deletion also
   * cascade-revokes that principal's active and suspended grants (default false;
   * active SSO sessions are always revoked unconditionally).
   */
  get scimDeprovisionRevokesGrants() { return process.env['SCIM_DEPROVISION_REVOKES_GRANTS'] === 'true'; },
  /**
   * When enabled, VC-JWT verification fails closed if credentialStatus is
   * omitted or the referenced status list row is missing (malformed indexes,
   * out-of-range indexes, and set revocation bits always fail closed).
   */
  get vcStrictRevocationCheck() { return process.env['VC_STRICT_REVOCATION_CHECK'] === 'true'; },
  /**
   * When enabled, POST /v1/consent-bundles requires an existing active grantId
   * instead of minting a fresh grant directly with only a developer API key.
   */
  get consentBundlesRequireExistingGrant() { return process.env['CONSENT_BUNDLES_REQUIRE_EXISTING_GRANT'] === 'true'; },
  /**
   * When enabled, POST /v1/grants/delegate enforces the tenant plan's active
   * grant limit before creating a delegated child grant.
   */
  get delegateEnforceGrantQuota() { return process.env['DELEGATE_ENFORCE_GRANT_QUOTA'] === 'true'; },
  /**
   * When enabled, commerce cart and payment intent creation enforce policy
   * `stale_price_max_age_seconds`, `allow_unknown_inventory_checkout`, and
   * `out_of_stock` rejection (default false for rollout compatibility).
   */
  get commerceEnforceInventoryAndStaleness() { return process.env['COMMERCE_ENFORCE_INVENTORY_AND_STALENESS'] === 'true'; },
  /**
   * When enabled, ACP delegate-payment allowances cap `allowance.max_amount`
   * to the caller's requested `amount` when smaller than the passport cap
   * (default false; cumulative per-passport cap enforcement always applies).
   */
  get acpAllowanceBindRequestedAmount() { return process.env['ACP_ALLOWANCE_BIND_REQUESTED_AMOUNT'] === 'true'; },
  get agentConsentRetentionGuardEnabled() { return process.env['AGENT_CONSENT_RETENTION_GUARD_ENABLED'] === 'true'; },
  /**
   * Read `delivery: 'reference'` on POST /v1/vault/credentials/exchange and hand out a
   * short-lived credential reference instead of the raw credential; the relying party
   * redeems it with POST /v1/vault/credentials/resolve. Off, that delivery is refused.
   */
  get vaultCredentialReferencesEnabled() { return process.env['VAULT_CREDENTIAL_REFERENCES_ENABLED'] === 'true'; },
  /** How long a credential reference can be resolved, in seconds (30 to 3600; 300 by default). */
  get vaultCredentialReferenceTtlSeconds() {
    const raw = Number(process.env['VAULT_CREDENTIAL_REFERENCE_TTL_SECONDS'] ?? '300');
    return Number.isFinite(raw) ? Math.min(3600, Math.max(30, Math.floor(raw))) : 300;
  },
  // The registry's unauthenticated reads (GET /v1/registry/issuers). Off by
  // default: new endpoints ship enabled only behind authentication, so these
  // are registered only for exactly 'true', read when the app is built.
  // Mirror the key POST and PATCH /v1/agents write into the agent key history
  // (agent_keys), with its refusals: a key held in another agent's history, a
  // key reported compromised, a non-P-256 key under a payments rail. Off by
  // default, and only exactly 'true' turns it on: with it off those routes
  // behave as they did before the history existed. Read at request time.
  get agentKeyHistoryMirrorEnabled() { return process.env['AGENT_KEY_HISTORY_MIRROR_ENABLED'] === 'true'; },
  // Default overlap of an agent key rotation: how long the replaced key stays
  // usable (seconds, default 7 days, at most 30). Read at request time;
  // validateConfig reports a bad value at boot.
  get agentKeyRotationOverlapSeconds() {
    return parseIntegerSetting(
      'AGENT_KEY_ROTATION_OVERLAP_SECONDS',
      optional('AGENT_KEY_ROTATION_OVERLAP_SECONDS', '604800'),
      0,
      2_592_000,
    );
  },
  // Unauthenticated registry reads: the attestation-acceptance status lists,
  // the minimised agent lookup without an API key and
  // /.well-known/agent-registry.json. Read when routes are registered at
  // boot, so it decides which routes exist; off unless exactly 'true'.
  get registryPublicEndpointsEnabled() { return process.env['REGISTRY_PUBLIC_ENDPOINTS_ENABLED'] === 'true'; },
  // Unauthenticated OACP Token Status Lists (GET /status/oacp/:list,
  // routes/oacp-status.ts). Read when routes are registered at boot; off
  // unless exactly 'true'. Off, relying parties cannot read OACP artifact
  // status and must refuse (revocation_status_unavailable).
  get oacpStatusListPublicEnabled() { return process.env['OACP_STATUS_LIST_PUBLIC_ENABLED'] === 'true'; },
  // The registry's HTTP Message Signatures key directory,
  // GET /.well-known/http-message-signatures-directory (Web Bot Auth,
  // lib/registry/signature-directory.ts): the usable keys of agents whose
  // developers opted in. Public and unauthenticated; read when routes are
  // registered at boot; off unless exactly 'true'.
  get httpSignatureDirectoryEnabled() { return process.env['HTTP_SIGNATURE_DIRECTORY_ENABLED'] === 'true'; },
  // Scheme agent ids on agent attestations (G51): an accredited issuer's
  // agent attestation may carry scheme_agent_ids (opaque, scheme-scoped
  // agent identifiers), the lookup answers by them, and the registry
  // manifest names the schemes and the lookup template. Off unless exactly
  // 'true'; off, scheme_agent_ids is an unknown member as before.
  get registrySchemeAgentIdsEnabled() { return process.env['REGISTRY_SCHEME_AGENT_IDS_ENABLED'] === 'true'; },
  // KYA tier on the Agent Passport (G54, lib/registry/kya-tier.ts): the tier
  // the agent's counted trust marks map to in AGENT_PASSPORT_KYA_TIER_MAP
  // (operator-configured, empty by default, pending the scheme
  // specifications). Off unless exactly 'true'.
  get agentPassportKyaTierEnabled() { return process.env['AGENT_PASSPORT_KYA_TIER_ENABLED'] === 'true'; },
  get agentPassportKyaTierMap() { return process.env['AGENT_PASSPORT_KYA_TIER_MAP']; },
  /** Lets C6Z issuance enable public discovery for opted-in, allow-listed, attested merchants (default off). */
  get oacpPublicDiscoveryIssuanceEnabled() { return process.env['OACP_PUBLIC_DISCOVERY_ISSUANCE_ENABLED'] === 'true'; },
  // Status-list reconciliation with cascade (lib/registry/status-reconciliation.ts):
  // one instance polls issuers' status lists at their ttl, keeps the
  // registry's acceptance entries in line, and revokes, suspends or resumes
  // the grants bound to a passport; an operator's PATCH of an issuer
  // cascades at once. Off by default; off, the per-attestation recheck
  // worker runs as before and nothing is cascaded.
  get registryStatusReconciliationEnabled() { return process.env['REGISTRY_STATUS_RECONCILIATION_ENABLED'] === 'true'; },
  // DPDP consent routes (routes/dpdp.ts). Each is off unless exactly 'true',
  // and read at request time.
  // A withdrawal without `revokeGrant` revokes the record's grant (and its
  // delegated grants) as if `revokeGrant: true` had been sent: after a
  // withdrawal the fiduciary must cease processing (DPDP Act s.6(6)). An
  // explicit `revokeGrant: false` still leaves the grant alone.
  get dpdpWithdrawalRevokesGrant() { return process.env['DPDP_WITHDRAWAL_REVOKES_GRANT'] === 'true'; },
  // A consent record's dataPrincipalId must equal its grant's principal_id,
  // or the record is refused with 400 PRINCIPAL_MISMATCH.
  get dpdpEnforceGrantPrincipal() { return process.env['DPDP_ENFORCE_GRANT_PRINCIPAL'] === 'true'; },
  // The consent expiry worker (workers/dpdpConsentExpiry.ts) marks active
  // records past processing_expires_at 'expired'. Read at boot.
  get dpdpConsentExpiryEnabled() { return process.env['DPDP_CONSENT_EXPIRY_ENABLED'] === 'true'; },
  // With the worker on, an expired record's grant is revoked too.
  get dpdpConsentExpiryRevokesGrant() { return process.env['DPDP_CONSENT_EXPIRY_REVOKES_GRANT'] === 'true'; },
  // Refuse a consent notice missing a DPDP Rules 2025 r.3 element, or in a
  // language other than English or an Eighth Schedule language
  // (lib/dpdp-notice.ts). Off, the response only reports what is missing.
  get dpdpNoticeRequireRule3() { return process.env['DPDP_NOTICE_REQUIRE_RULE3'] === 'true'; },
  // Refuse a consent record without consentNoticeLanguage when the notice
  // version it binds exists in several languages (400
  // NOTICE_LANGUAGE_REQUIRED). Off, the newest notice row of that version is
  // bound, as before notices had several languages, and its language recorded.
  get dpdpRequireNoticeLanguage() { return process.env['DPDP_REQUIRE_NOTICE_LANGUAGE'] === 'true'; },
  // Refuse a gdpr-article-15 export without dataPrincipalId (400). Off, such
  // an export is produced as before, without the per-person article15 block.
  get dpdpExportGdprRequiresPrincipal() { return process.env['DPDP_EXPORT_GDPR_REQUIRES_PRINCIPAL'] === 'true'; },
  // The breach deadline worker (workers/dpdpBreachDeadlines.ts) emits
  // dpdp.breach.board_report_due before and after the 72-hour Board deadline
  // of DPDP Rules 2025 r.7(2)(b). Off unless exactly 'true'.
  get dpdpBreachDeadlineAlertsEnabled() { return process.env['DPDP_BREACH_DEADLINE_ALERTS_ENABLED'] === 'true'; },
  // How long before the deadline the first alert goes out, in minutes
  // (1 to 4320; default 720, twelve hours).
  get dpdpBreachAlertLeadMinutes() {
    return parseIntegerSetting('DPDP_BREACH_ALERT_LEAD_MINUTES', optional('DPDP_BREACH_ALERT_LEAD_MINUTES', '720'), 1, 4_320);
  },
  // Refuse to create a consent record (503 CONSENT_PROOF_KEY_NOT_PERSISTENT,
  // nothing stored) while the Ed25519 key is ephemeral, i.e. generated in
  // process because ED25519_PRIVATE_KEY is unset: its proof would not verify
  // on another instance or after a restart.
  get dpdpRequirePersistentProofKey() { return process.env['DPDP_REQUIRE_PERSISTENT_PROOF_KEY'] === 'true'; },
  // A DPDP-triggered revocation (withdrawal with revokeGrant, erasure, and the
  // expiry worker's DPDP_CONSENT_EXPIRY_REVOKES_GRANT) revokes the grant's
  // delegated grants, wallet reservations and credentials too
  // (lib/revoke.ts revokeGrantInTx). Off, only the record's own grant is
  // revoked, as these routes always did.
  get dpdpRevocationCascade() { return process.env['DPDP_REVOCATION_CASCADE'] === 'true'; },
  // Erasure also replaces the principal's grievance description and evidence
  // with a marker and deletes stored exports about the principal. Off, both
  // are kept and the erasure's `retained` list says so.
  get dpdpErasureExpanded() { return process.env['DPDP_ERASURE_EXPANDED'] === 'true'; },
  // SSO state HMAC key (optional — derived from RSA_PRIVATE_KEY if not set)
  ssoStateSecret: process.env['SSO_STATE_SECRET'] ?? null,
  // CORS: comma-separated list of browser origins allowed to call the API
  // (developer dashboard, docs, etc.). Empty string disables CORS.
  // Never include http://localhost:5173 in production defaults.
  corsAllowedOrigins: optional(
    'CORS_ALLOWED_ORIGINS',
    process.env['NODE_ENV'] === 'production'
      ? 'https://grantex.dev,https://portal.grantex.dev'
      : 'https://grantex.dev,https://portal.grantex.dev,http://localhost:5173',
  )
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0),
  /**
   * When enabled, @fastify/rate-limit shares pre-auth IP rate-limit counters
   * in Redis across instances instead of using an in-memory LocalStore
   * (default false for staged rollout).
   */
  get fastifyRateLimitRedisEnabled() { return process.env['FASTIFY_RATE_LIMIT_REDIS_ENABLED'] === 'true'; },
  // ---------------------------------------------------------------------
  // Grantex Commerce V1 feature flags. M1 reads them at request time
  // (process.env directly) so test toggling via vi.stubEnv works.
  // Flag-flip events that affect payment or agentic commerce must be
  // audited as merchant.feature_flag.updated (M2+).
  // commerceAllowAutoTenant: gates the test/local-sandbox auto-provision
  // path in lib/commerce/tenant.ts. MUST stay false in staging/production;
  // unmapped developers there receive 422 tenant_not_provisioned and must
  // be provisioned via the explicit endpoints planned for M2.
  // ---------------------------------------------------------------------
  commerceV1Enabled: process.env['COMMERCE_V1_ENABLED'] === 'true',
  commercePublicDiscoveryEnabled: isCommercePublicDiscoveryEnabled(),
  commercePublicDiscoveryMerchantAllowlist: commercePublicDiscoveryMerchantAllowlist(),
  commerceSandboxEnabled: process.env['COMMERCE_SANDBOX_ENABLED'] !== 'false',
  commerceAllowAutoTenant: process.env['COMMERCE_ALLOW_AUTO_TENANT'] === 'true',
  pluralSandboxEnabled: process.env['PLURAL_SANDBOX_ENABLED'] === 'true',
  pluralLiveEnabled: process.env['PLURAL_LIVE_ENABLED'] === 'true',
  commerceLiveModeEnabled: process.env['COMMERCE_LIVE_MODE_ENABLED'] === 'true',
  commerceReconciliationWorkerEnabled: process.env['COMMERCE_RECONCILIATION_WORKER_ENABLED'] === 'true',
  commerceReconciliationIntervalMs: integerSetting(
    'COMMERCE_RECONCILIATION_INTERVAL_MS',
    '300000',
    1,
    2_147_483_647,
  ),
  commerceReconciliationLimit: integerSetting('COMMERCE_RECONCILIATION_LIMIT', '50', 1, 1_000),
  // SPEC §9: implementations MUST enforce a developer-configurable delegation
  // depth limit; the RECOMMENDED default is 3 and the hard cap is 10. The `max`
  // argument is what enforces the hard cap — a larger value is rejected at boot
  // rather than silently honoured.
  maxDelegationDepth: integerSetting('MAX_DELEGATION_DEPTH', '3', 1, 10),
  // Lifetime of a pending authorization request and its authorization code
  // (SPEC §5.2 example: 15 minutes). This is deliberately decoupled from the
  // grant lifetime (`expiresIn`, default 24h) — an authorization code is a
  // short-lived, single-use credential (OAuth 2.1 §4.1.2 recommends <= 10 min).
  authRequestLifetimeSeconds: integerSetting('AUTH_REQUEST_LIFETIME_SECONDS', '600', 30, 3_600),
} as const;

/** The private-key setting the env store signs with, for the configured algorithm. */
export function signingKeySettingName(alg: string = config.jwtSigningAlg): 'RSA_PRIVATE_KEY' | 'EC_PRIVATE_KEY' {
  return alg === 'ES256' ? 'EC_PRIVATE_KEY' : 'RSA_PRIVATE_KEY';
}

function hasEnvSigningKey(): boolean {
  return (config.jwtSigningAlg === 'ES256' ? config.ecPrivateKey : config.rsaPrivateKey) !== null;
}

if (config.signingKeyStore === 'env' && !hasEnvSigningKey() && !config.autoGenerateKeys) {
  throw new Error(
    config.jwtSigningAlg === 'ES256'
      ? 'Either EC_PRIVATE_KEY or AUTO_GENERATE_KEYS=true must be set when JWT_SIGNING_ALG=ES256'
      : 'Either RSA_PRIVATE_KEY or AUTO_GENERATE_KEYS=true must be set',
  );
}

type SigningKeySettings = Pick<typeof config,
  'signingKeyStore' | 'vaultEncryptionKey' | 'signingKeyRetiredGraceSeconds' | 'maxGrantLifetimeSeconds'
  | 'ssoStateSecret' | 'rsaPrivateKey' | 'ecPrivateKey'>;

/** Configuration errors for signing keys and the secrets derived from them. */
export function signingKeyConfigErrors(settings: SigningKeySettings, nodeEnv: string | undefined): string[] {
  const errors: string[] = [];
  if (settings.signingKeyStore === 'postgres' && !settings.vaultEncryptionKey) {
    errors.push('VAULT_ENCRYPTION_KEY is required when SIGNING_KEY_STORE=postgres');
  }
  if (settings.signingKeyStore === 'postgres' && settings.maxGrantLifetimeSeconds !== null
      && settings.signingKeyRetiredGraceSeconds < settings.maxGrantLifetimeSeconds) {
    errors.push(
      `SIGNING_KEY_RETIRED_GRACE_SECONDS (${settings.signingKeyRetiredGraceSeconds}) must be at least `
      + `MAX_GRANT_LIFETIME_SECONDS (${settings.maxGrantLifetimeSeconds}), or tokens outlive the key that verifies them`,
    );
  }
  // SSO state is HMAC-signed; every instance needs the same persistent key.
  if (nodeEnv === 'production' && !settings.ssoStateSecret && !settings.rsaPrivateKey
      && !settings.ecPrivateKey && !settings.vaultEncryptionKey) {
    errors.push('SSO_STATE_SECRET is required in production when no RSA_PRIVATE_KEY, EC_PRIVATE_KEY or VAULT_ENCRYPTION_KEY is configured');
  }
  return errors;
}

/**
 * Startup warnings for the Ed25519 key (ED25519_PRIVATE_KEY).
 *
 * Without it, each process generates its own Ed25519 key at boot. DPDP
 * consent proofs and Ed25519 credentials signed by one instance then cannot be
 * verified against the JWKS another instance, or the same one after a
 * restart, publishes: the proof outlives the key that verifies it. A warning,
 * not an error, so a deployment that has never set it still starts.
 */
export function ed25519ConfigWarnings(
  settings: Pick<typeof config, 'ed25519PrivateKey'>,
  nodeEnv: string | undefined,
): string[] {
  if (nodeEnv === 'production' && !settings.ed25519PrivateKey) {
    return [
      'ED25519_PRIVATE_KEY is not set: an Ed25519 key is generated per process, so DPDP consent proofs and '
      + 'Ed25519 credentials signed before a restart, or by another instance, cannot be verified against the published JWKS',
    ];
  }
  return [];
}

/** Startup warnings for signing-key settings that are valid but risky. */
export function signingKeyConfigWarnings(settings: SigningKeySettings): string[] {
  const warnings: string[] = [];
  if (settings.signingKeyStore === 'postgres' && settings.maxGrantLifetimeSeconds === null) {
    warnings.push(
      'MAX_GRANT_LIFETIME_SECONDS is not set: grant tokens that outlive SIGNING_KEY_RETIRED_GRACE_SECONDS '
      + `(${settings.signingKeyRetiredGraceSeconds}s) stop verifying once their key is retired`,
    );
  }
  return warnings;
}

/**
 * Validate that all critical configuration values are present.
 * Call before the server starts listening. Exits the process if
 * any required value is missing.
 */
export function validateConfig(): void {
  const errors: string[] = [];

  if (!config.databaseUrl) errors.push('DATABASE_URL is required');
  if (!config.redisUrl) errors.push('REDIS_URL is required');
  if (config.signingKeyStore === 'env' && !hasEnvSigningKey() && !config.autoGenerateKeys) {
    errors.push(`${signingKeySettingName()} is required (or AUTO_GENERATE_KEYS=true outside production)`);
  }
  if (!config.jwtIssuer) errors.push('JWT_ISSUER is required');
  try {
    void config.agentKeyRotationOverlapSeconds;
  } catch (err) {
    errors.push((err as Error).message);
  }
  if (config.metricsEnabled && config.metricsRequireAuth && !config.metricsApiKey) {
    errors.push('METRICS_API_KEY is required');
  }
  if (process.env['NODE_ENV'] === 'production' && !config.adminApiKey) {
    errors.push('ADMIN_API_KEY is required');
  }
  if (process.env['NODE_ENV'] === 'production' && !config.vaultEncryptionKey) {
    errors.push('VAULT_ENCRYPTION_KEY is required');
  }
  if (process.env['NODE_ENV'] === 'production' && config.signingKeyStore === 'env' && !hasEnvSigningKey()) {
    errors.push(`${signingKeySettingName()} is required in production; AUTO_GENERATE_KEYS is development-only`);
  }
  const lockTimeoutProblem = migrationLockTimeoutError(process.env['MIGRATION_LOCK_TIMEOUT']);
  // Checked here rather than in the migration runner, which only reads it when
  // something is pending — a typo would otherwise sit unnoticed until the
  // first deploy that carries a migration.
  if (lockTimeoutProblem !== null) errors.push(lockTimeoutProblem);
  errors.push(...signingKeyConfigErrors(config, process.env['NODE_ENV']));
  errors.push(...evidenceConfigErrors(process.env));
  if (process.env['NODE_ENV'] === 'production' && (config.seedApiKey || config.seedSandboxKey)) {
    errors.push('SEED_API_KEY and SEED_SANDBOX_KEY must not be configured in production');
  }
  if (config.vaultEncryptionKey && !isValidVaultEncryptionKey(config.vaultEncryptionKey)) {
    errors.push('VAULT_ENCRYPTION_KEY must be 32-byte hex or base64');
  }
  if (config.policyBackend === 'opa' && (!config.opaUrl || !isHttpUrl(config.opaUrl))) {
    errors.push('OPA_URL must be a valid HTTP or HTTPS URL when POLICY_BACKEND=opa');
  }
  if (config.policyBackend === 'cedar' && (!config.cedarUrl || !isHttpUrl(config.cedarUrl))) {
    errors.push('CEDAR_URL must be a valid HTTP or HTTPS URL when POLICY_BACKEND=cedar');
  }
  if (config.passkeyEnrollmentEnabled || config.portableWebAuthnEvidenceEnabled) {
    const problem = passkeyOriginConfigError(config.fidoOrigin, config.fidoRpId, process.env['NODE_ENV'] === 'production');
    if (problem) errors.push(problem);
  }
  const cascadeProblem = portableEvidenceCascadeConfigError(
    config.portableWebAuthnEvidenceEnabled, config.irregularityCascadeRevocationEnabled,
    config.portableWebAuthnEvidenceStatusCheckEnabled,
  );
  if (cascadeProblem) errors.push(cascadeProblem);
  const registryOperatorProblem = registryOperatorKeysConfigError(process.env['REGISTRY_OPERATOR_API_KEYS']);
  if (registryOperatorProblem) errors.push(registryOperatorProblem);
  // Development and tests only: refused whenever NODE_ENV is production (or
  // anything but development or test), so production never rewrites an
  // issuer origin to a local server.
  const devIssuerMapProblem = devIssuerOriginMapConfigError(process.env);
  if (devIssuerMapProblem) errors.push(devIssuerMapProblem);
  // Owner decision 5: below 30 s only in development and tests (the mock
  // issuer and CI), never below 1 s.
  const statusPollProblem = statusPollMinIntervalConfigError(process.env);
  if (statusPollProblem) errors.push(statusPollProblem);
  // A reconciliation run reserves a connection for its advisory lock and
  // works through the pool: with a pool of one it would deadlock on itself.
  const reconciliationPoolProblem = statusReconciliationPoolConfigError(process.env);
  if (reconciliationPoolProblem) errors.push(reconciliationPoolProblem);
  const corsProblem = corsAllowedOriginsConfigError(config.corsAllowedOrigins, process.env['NODE_ENV']);
  if (corsProblem) errors.push(corsProblem);

  if (errors.length > 0) {
    console.error(
      `[config] Fatal: invalid configuration: ${errors.join(', ')}`,
    );
    process.exit(1);
  }
}

export function corsAllowedOriginsConfigError(
  origins: readonly string[],
  nodeEnv: string | undefined,
): string | null {
  if (nodeEnv !== 'production') return null;
  for (const origin of origins) {
    if (origin === '*') {
      return 'CORS_ALLOWED_ORIGINS must not contain wildcard "*" when credentials are enabled in production';
    }
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return `CORS_ALLOWED_ORIGINS contains invalid origin "${origin}"`;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
      return `CORS_ALLOWED_ORIGINS must not include loopback origin "${origin}" in production`;
    }
  }
  return null;
}

export function portableEvidenceCascadeConfigError(portable: boolean, cascade: boolean, statusCheck: boolean): string | null {
  if (portable && !cascade) return 'IRREGULARITY_CASCADE_REVOCATION_ENABLED=true is required for portable WebAuthn evidence';
  if (portable && !statusCheck) return 'PORTABLE_WEBAUTHN_EVIDENCE_STATUS_CHECK_ENABLED=true is required for portable WebAuthn evidence';
  return null;
}

export function passkeyOriginConfigError(origin: string, rpId: string, production: boolean): string | null {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return 'FIDO_ORIGIN must be a canonical HTTP(S) origin';
  }
  if (origin !== url.origin || url.username || url.password ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost' && !production))) {
    return 'FIDO_ORIGIN must be a canonical HTTPS origin (HTTP localhost is development-only)';
  }
  if (!rpId || (url.hostname !== rpId && !url.hostname.endsWith(`.${rpId}`))) {
    return 'FIDO_RP_ID must equal FIDO_ORIGIN host or be its parent DNS suffix';
  }
  return null;
}
