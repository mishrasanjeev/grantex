# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

### Base USDC Reload Quote Coverage Check & CI Security Scanning
- **TypeScript SDK (`packages/sdk-ts`) & Base USDC Custody Guide (`docs/guides/base-usdc-custody.mdx`):** Add pure, credential-free `evaluateBaseUsdcReloadQuote` and `parseBaseUsdcAmountToBaseUnits` helpers (`BASE_USDC_NETWORK`, `BASE_USDC_ASSET`, `BASE_USDC_DECIMALS`) plus operator documentation showing how to verify cross-chain bridge quotes cover an approved reload before signing any treasury transfer, while keeping custody, signing, and finalized Base receipt verification strictly inside Grantex.

### SDK Security Patch Releases & Dependency Hygiene (`grantex` `0.10.2`, `grantex-go` `v0.7.1`, `@grantex/mcp-auth` `4.2.2`, `@grantex/cli` `0.5.1`, `@grantex/mpp` `0.1.5`)
- **Go SDK (`github.com/mishrasanjeev/grantex-go` `v0.7.1`) & `examples/quickstart-go`:** Upgrade `golang.org/x/crypto` from `v0.55.0` to `v0.62.0` to resolve `GO-2026-5932`, `GO-2026-6354`, and `GO-2026-6355`.
- **Python SDK (`grantex` `0.10.2`):** Release the `_verify.py` single-flight JWKS cancellation-safety fix (narrow `BaseException` catch to `Exception`).
- **MCP Auth (`@grantex/mcp-auth` `4.2.2`), CLI (`@grantex/cli` `0.5.1`), and MPP (`@grantex/mpp` `0.1.5`):** Release the CodeQL security hardening landed in `#2451` (`/token` typed dispatch in `mcp-auth`, `http:`/`https:` base URL protocol validation in `cli`, and `parseMiddlewareHeader` refactor in `mpp`), and add selective `publish_cli` and `publish_mpp` workflow inputs to `.github/workflows/publish-primary-sdks.yml`.
- **Auth Service (`apps/auth-service`):** Upgrade `ws` override from `^8.23.1` to `^8.23.4` to resolve `GHSA-25qv-j4h4-x525`, `GHSA-8862-65x6-997w`, `GHSA-rx28-c24h-x234`, and `GHSA-w7p6-25gg-jppr`.

### Python SDK `0.10.1` (`grantex`)
- Fix `AgentsClient.update` to send `PATCH /v1/agents/{id}` (matching `apps/auth-service` and `@grantex/sdk`) instead of `POST`.
- Add native async `register_agent`, `get_agent`, `update_agent`, `delegate_grant`, and `create_principal_session` methods to `AsyncGrantex`.

### SDK & Python Integration Releases (Wave 1-3 Resilience)
- Bump release manifests for all SDK and Python integration packages updated across Waves 1-3: `@grantex/sdk` `0.11.0`, `grantex` `0.10.0`, `github.com/mishrasanjeev/grantex-go` `v0.7.0`, `grantex-crewai` `0.2.0`, `grantex-adk` `0.2.0`, `grantex-openai-agents` `0.2.0`, and `grantex-strands` `0.3.0`.
- Add `publish_async_py_integrations` opt-in batch to `.github/workflows/publish-primary-sdks.yml` so changed async Python tool integrations publish independently via PyPI trusted publishing without bumping unchanged auxiliary packages.

### Native Async Python SDK, Go Revocation Feed & Worker Mode Isolation (Wave 3)
- **Auth Service Worker Isolation (`apps/auth-service`):**
  - Add `GRANTEX_WORKER_MODE=all|api|worker` (default `all`) so autoscaled API replicas (`api`) can run without background workers while a dedicated worker service (`worker`) runs all periodic pollers alongside lightweight `/livez` and `/health` probes.
  - Document Cloud Run API/worker pool and concurrency sizing in `docs/guides/operations.mdx`.
- **Native Async Python SDK (`grantex`):**
  - Add `AsyncGrantex`, `AsyncHttpClient` (`httpx.AsyncClient`), and bounded `AsyncAuditBuffer` so asyncio agent loops perform non-blocking HTTP I/O, offloaded token/manifest enforcement (`asyncio.to_thread`), async `wrap_tool`, and bounded fire-and-forget audit buffering without blocking or retrying non-idempotent POST routes.
- **Async Python Integration Tool Wrappers (`grantex-openai-agents`, `grantex-adk`, `grantex-strands`, `grantex-crewai`):**
  - Add native `async def` tool support and `_arun` execution offloading grant verification to `asyncio.to_thread` so async agents never block their event loop.
- **Go SDK Local Revocation Feed (`grantex-go`):**
  - Add fail-closed `RevocationFeed` (`NewRevocationFeed`, `Start`, `Stop`, `Ready`, `IsFresh`, `State`, `Match`) following `GET /v1/revocations` with snapshot pagination, incremental long-polling, exponential backoff, and expiry pruning for O(1) hot-path revocation checks.

### Prepaid Wallet Async Saga & Single-Flight SWR Caches (Wave 2)
- **Prepaid Wallet 3-Phase Saga (`apps/auth-service`):**
  - Add forward-only migration `147_prepaid_wallet_async_saga.sql` extending reservation/reload status constraints with `'signing_pending'` and `'verifying_funding'` and partial sweeper indexes (preserving migration `091` `REVOKE DELETE` discipline with UPDATE-only compensation).
  - Split `reserveWalletPayment`, `createPrincipalReload`, and `fundApprovedReload` for external Base USDC custody wallets into 3 phases so external RPC signing and on-chain funding verification never hold PostgreSQL row locks or transactions open; parallelize independent Base RPC reads with `Promise.all` and cache verified `eth_chainId` per RPC URL.
- **OIDC, JWKS & Verifier Single-Flight + SWR Caches (`apps/auth-service`, `grantex`, `grantex-go`, `grantex-verifier`):**
  - Add single-flight coalescing, 10s request timeouts, and 80%-TTL proactive background stale-while-revalidate refresh to `sso.ts`, `decisions/approver-oidc.ts`, Python `sdk-py` JWKS cache, and Go `NewOacpJWKSFetcher`, plus single-flight coalescing on Go `OacpStatusListFetcher` and `verifier-py` registry keys, manifest, and status-list fetches.

### Timeout, Idempotency & Async Resilience (Wave 1)
- **Breaking default flip (`auth-service`):** `BUDGET_DEBIT_IDEMPOTENCY_ENABLED` now defaults to `true` (migration `139_budget_debit_idempotency.sql` is live; callers without `Idempotency-Key` keep legacy behavior while SDK retries with `Idempotency-Key` deduplicate safely). Explicit opt-out: `BUDGET_DEBIT_IDEMPOTENCY_ENABLED=false`.
- **Auth Service Runtime & Event-Loop Hardening (`apps/auth-service`):**
  - Add configurable PostgreSQL session timeouts (`DATABASE_STATEMENT_TIMEOUT_MS=15000`, `DATABASE_LOCK_TIMEOUT_MS=5000`, `DATABASE_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS=30000`), Fastify `requestTimeout` (`FASTIFY_REQUEST_TIMEOUT_MS=30000`) & `connectionTimeout` (`FASTIFY_CONNECTION_TIMEOUT_MS=10000`), and raise `DATABASE_POOL_MAX` ceiling to `50`.
  - Add SSE `writableLength` backpressure eviction (`256 KiB`) to `GET /v1/events/stream`.
  - Add async non-blocking libuv zlib status-list codecs (`encodeTokenStatusListAsync`, `decodeTokenStatusListAsync`, `encodeBitstringStatusListAsync`, `decodeBitstringStatusListAsync`) with single-flight signing coalescing on registry and OACP status lists.
  - Replace single-slot Plural OAuth token cache with a bounded per-key cache + single-flight coalescing + 401 eviction retry.
  - Bound `safeFetch` DNS resolution against caller `AbortSignal` and a 5s DNS timeout while preserving DNS pinning (`agent: false`).
- **SDK Retry & Timeout Hardening (`@grantex/sdk`, `grantex`, `grantex-go`):**
  - Disable unsafe automatic retries on non-idempotent POST routes lacking idempotency keys (`/v1/authorize`, `/v1/decisions/requests`, `/v1/decisions/requests/:id/grants`, `/v1/decisions/requests/:id/cancel`, `/v1/commerce/passports/exchange`, `/v1/commerce/webhook-sources/:key/rotate-secret`).
  - Offload synchronous `enforce()` inside Python `wrap_tool` `wrapped_arun` via `asyncio.to_thread` so async agent loops are not blocked.
  - Add bounded request timeouts (`30s` default) and redirect rejection to `OAuthAgentClient`, `PrincipalPrepaidWalletClient`, `DeveloperPrepaidWalletPolicyClient`, and Go `jwk.Cache`, plus TTL/size pruning for `OAuthAgentClient` state maps.

### SDK Parity, CLI Fixes, DPDP Breach Register & Package Hygiene
- **TypeScript SDK (`@grantex/sdk` `0.10.0`) & Python SDK (`grantex` `0.9.0`):**
  - Add `RegistryClient` (`lookupOrg`, `listTrustRecords`, `listOrgs`, `getOrg`, `registerOrg`, `verifyDns`, `verifyOrgDns`), `ConsentBundlesClient` (`create`, `list`, `get`, `getAudit`, `getRevocationStatus`, `refresh`, `revoke`, `offlineAuditSync`), and `EmergencyStopClient` (`stop`, `unfreeze`, `list`).
  - Add `sso.getEnforcement()` / `sso.logoutCurrentSession()`, `dpdp` breach register operations (`recordBreach`, `listBreaches`, `getBreach`, `updateBreach`, `recordBreachIntimations`), `budgets.allocations()`, `me()`, `livez()`, `health()`, and wire `walletSpendPolicies` onto the `Grantex` TypeScript client.
  - Fix `UpdatePolicyParams` in Python with a typed `_UNSET` sentinel so callers can distinguish omitted fields from explicit JSON `null` resets; make `SsoEnforcementResponse.developer_id` optional for `GET /v1/sso/enforce`.
- **Go SDK (`grantex-go` `v0.6.0`):**
  - Add fail-closed `ToolManifest`, `Permission`, `Client.LoadManifest`, and `Client.Enforce` with local JWKS JWT verification, audience checking, online revocation checks, scope hierarchy, and amount cap enforcement.
  - Add `Registry`, `ConsentBundles`, `EmergencyStop`, `Revocations`, and `Decisions` services; add `AuthorizeParams.Purpose`, `UpdatePolicyParams.ClearFields` (explicit JSON `null` serialization), `Me`, `UpdateSettings`, `Livez`, `Health`, `SSO.GetEnforcement` / `LogoutCurrentSession`, and `DPDP` breach register methods.
- **CLI (`@grantex/cli` `0.5.0`):**
  - Fix `grantex registry lookup` and `grantex registry verify-dns` to call the typed `client.registry.*` API instead of a non-existent `client.request()` helper; add `grantex registry orgs`, `grantex sso enforce --status`, `grantex sso logout`, and `grantex dpdp breaches` (`record`, `list`, `get`, `update`, `intimate`).
- **DPDP Package (`@grantex/dpdp` `0.3.0`):**
  - Add personal data breach register helpers (`recordBreach`, `listBreaches`, `getBreach`, `updateBreach`, `recordBreachIntimations`) and `BreachError`.
- **Packaging, Hygiene & Release Automation:**
  - Modernize `engines.node` to `>=22.12.0` across published npm packages, add `<1` upper bounds on `@grantex/sdk` in `@grantex/mcp`, `@grantex/mpp`, and `@grantex/dpdp`, align lockstep version constants and all 21 affected `package-lock.json` files, prune 16 expired entries from `.trivyignore.yaml`, and add non-overlapping `publish_auxiliary_extras` support to `.github/workflows/publish-primary-sdks.yml`.

### Documentation & Published Web Pages
- **Published Site (`web/`, `firebase.json`):** Add `https://app.agenticorg.ai`
  to the site-wide Firebase Hosting `connect-src` CSP so the homepage contact
  form works in production; refresh `web/index.html`, `web/ld.json`,
  `web/commerce.html`, `web/registry.html`, `web/dpdp.html`, `web/anomaly.html`,
  `web/playground.html`, `web/x402/`, `web/x402-playground/`, `web/mpp-demo/`,
  `web/gemma.html`, `web/report/state-of-agent-security-2026.html`,
  `web/for/**`, `web/vs/**`, `web/llms.txt`, `web/llms-full.txt`, and
  `web/sitemap.xml` to align versions, deployed OACP/registry/DPDP/hardening
  capabilities, synthetic examples, and house terminology.
- **Documentation & OpenAPI (`docs/`, `DEPLOYMENT.md`, `SECURITY.md`,
  `ROADMAP.md`, `COMPATIBILITY.md`, `apps/auth-service/.env.example`):** Add
  `GET /livez` and `DELETE /v1/sso/sessions/current` to `docs/openapi.yaml` and
  Mintlify (`docs/api-reference/system/livez.mdx`), fix `GET /health` response
  schemas and `GET /metrics` bearer authentication docs, register operator
  runbooks (`docs/runbooks/gcp-iam-split-and-scaling.md` and
  `docs/runbooks/status-list-incident.md`) in `docs/docs.json`, reconcile
  `docs/protocol/specification.mdx` with `SPEC.md`, and update operations,
  self-hosting, security hardening, rate limits, supply-chain security, DID,
  WebAuthn, VC, DPDP, MPP, delegation, consent bundles, gateway, event
  streaming, and trust registry guides to match current source and published
  releases.

### Core SDKs, Middleware Parity, Policy Engine & SPEC Reconciliation
- **Policy Engine (`apps/auth-service`):** Add opt-in default-off feature flag
  `POLICY_DENY_BEFORE_ALLOW=true` (`config.ts`, `lib/policy.ts`,
  `lib/backends/builtin.ts`) so matching `deny` policies supersede `allow`
  policies regardless of priority while preserving default priority-first
  semantics when unset.
- **`SPEC.md` Reconciliation:** Align §8.2 (canonical JSON audit hash chain,
  monotonic multi-instance writers, immutability), §9.1 (full server-side
  signature, expiry, and revocation verification on `POST /v1/tokens/verify`),
  §9.2 (delegation cascade revocation through suspended/revoked nodes),
  §11.2–§11.5 (policy `allow`/`deny`, `priority`, `timeOfDayStart`/`End`,
  `POLICY_DENY_BEFORE_ALLOW`), §12.1–§12.2 (SCIM deactivation/session
  revocation, OIDC issuer/JWKS/active checks), §13.5, and §14 (minimum 2048-bit
  RSA keys, append-only audit storage, deny-before-allow).
- **TypeScript, Python, and Go Core SDKs (`@grantex/sdk`, `grantex`,
  `grantex-go`):** Enforce minimum 2048-bit RSA verification keys, cross-token
  `typ` rejection, `delegation_depth <= 10` cap, non-null legacy claim aliases,
  and array `authorization_details` validation across all three SDKs; disable
  automatic retries on non-idempotent POST mutations (`rotateKey`,
  `grants.delegate`, `webhooks.create`, `audit.log`, `audit.checkpoint`,
  `budgets.allocate`); reject negative `amount` values in `enforce()`; harden
  HTTP clients (full body-read timeout coverage in TS, thread-safe local
  `Retry-After` handling + HTTP-date parsing + `follow_redirects=False` in
  Python, `sync.RWMutex` + 10 MiB response cap + redirect refusal + bounded
  64-entry JWKS cache + unique `kid` lookup + `did:web` parity in Go); validate
  decision grant `nbf` against `now + clockTolerance` (replacing `Date(0)` in TS
  and checking `use: "sig"` + `alg` + 2048-bit RSA in Python); harden OACP
  status-list fetchers (reject encoded traversal/separators, enforce prefix
  boundaries, cap caches at 256 entries, add `invalidate()`, refresh JWKS once
  on verification error) and reject Python `bool` amounts in
  `check_oacp_mandate_chain()`; forward repeated `Grantex-Decision-Grant`
  headers in `grantex._fastapi` and catch unexpected `CapsMeter` errors as
  `METER_UNAVAILABLE`.
- **Framework Middleware Parity (`@grantex/express`, `grantex-fastapi`):**
  Expose and forward `issuer`, `issuerDid`/`issuer_did`,
  `boundedJwksFetch`/`bounded_jwks_fetch`, `legacyClaims`/`legacy_claims`,
  `algorithms`, `proofJkt`/`proof_jkt`, and
  `requireProofOfPossession`/`require_proof_of_possession` to core token
  verification.

### Protocol Packages, CLI, MCP Auth, Gateways & Framework Adapters - Security and 0.7 parity
- **`@grantex/x402`:** Add `trustedIssuers` allowlist and fail-closed
  `X402_REQUIRE_TRUSTED_ISSUERS=true` enforcement (with explicit
  `allowUntrustedDidKey` escape hatch), `aud` and `typ` checks, delegation-chain
  issuer linkage, and stateful `InMemorySpendLedger` / `SpendLedger` cumulative
  cap tracking (`verify.ts`, `gdt.ts`, `middleware.ts`); bind
  `GrantexPrepaidScheme` to `requestedUrl` and caller-owned `policyContext` /
  `allowedScopes` (`agent.ts`).
- **`@grantex/mpp`:** Reject `|` delimiter collisions in `realm`/`intent`, bind
  `requirePayment()` credentials to route `offers`, enforce `requireDigest` when
  `bindBody: true`, add single-use challenge replay protection (`consumeChallenge`),
  delegate `createMppPassport()` to `client.passports.issue()`, bind `vc.type`
  and `currency` in `verifyPassport()` with `RS256`/`EdDSA` allowlist, namespace
  and bound Trust Registry cache by endpoint, and add timeout + `redirect: 'error'`
  on outbound fetches (`payment-auth.ts`, `verifier.ts`, `passport.ts`,
  `trust-registry.ts`).
- **`@grantex/cli`:** Fix forged expired tokens misreported as `expired`, fail
  closed on `--check-revocation` errors (`revocation_check_failed`), support
  `ES256`, `--audience`, required `exp`, `typ` validation, and Grantex 0.7
  `scope` + `urn:grantex:grant` tokens (`verify.ts`); validate `--connector`
  before dynamic manifest import (`enforce.ts`); add `--key-env` and
  `--key-stdin` secret inputs (`config.ts`).
- **`@grantex/mcp-auth`:** Update `/introspect` to use `readGrantTokenClaims()`
  for Grantex 0.7 `scope` + `urn:grantex:grant` tokens, bind issued access-token
  `jti`s to their issuing client across `InMemoryStorage`/`PostgresStorage`/
  `RedisStorage` so `/revoke` succeeds under `resolvePrincipal`, and enforce
  `requiredClaims: ['exp', 'iat', 'sub', ...]` in `guard.ts`.
- **Adapters, A2A, Gateway, Verifiers, DPDP & Terraform:** Defer
  `grantex-strands` (`strands-py`) online `client.enforce()` from construction
  to invocation time; update `a2a`, `a2a-py`, and all 7 framework adapters
  (`vercel-ai`, `anthropic`, `strands`, `openai-agents`, `google-adk`, `crewai`,
  `strands-py`) for 0.7 `scope` tokens, case-insensitive `Authorization` headers,
  and non-blocking `create_async_a2a_auth_middleware`; harden `@grantex/gateway`
  (explicit missing-scope classification, `redirect: 'error'`, 10 MiB response
  cap, multi-pass path normalization, optional `issuer`), `grantex-verifier`
  (reject `use: 'enc'` JWKs, encoded-slash `_under_base()`, bounded caches,
  chunked WSGI bodies, `RS256` status lists), `agent-passport*` (`use: 'sig'`
  filter, strict HTTPS URL parsing), `agent-httpsig*` (exact directory
  component parameters, guarded `jwkThumbprint()`, bounded `InMemoryNonceStore`),
  `@grantex/dpdp` (`redirect: 'error'` + 30s timeout), and
  `terraform-provider-grantex` (HTTPS enforcement outside loopback, redirect
  refusal, trailing-slash trimming, bounded reads, context-aware requests,
  sanitized error messages).

### Portal, Hosting & Auth Contracts - CSP/HSTS/rewrites, XSS validation, SSO logout, and UX integrity
- Validate `org.website` (`http:` / `https:` only) on the backend
  (`apps/auth-service/src/routes/trust-registry.ts`) and in
  `apps/portal/src/pages/registry/RegistryOrgDetail.tsx`, add
  `DELETE /v1/sso/sessions/current` (`apps/auth-service/src/routes/sso.ts`) so
  portal `logout()` revokes active `gx_sso_` sessions server-side and wipes all
  portal `sessionStorage` credentials (`grantex_api_key`, `gx_admin_key`,
  `grantex_principal_sso_token`), and add global `401` session invalidation plus
  Commerce V1 `{ error: { code, message } }` unwrapping in
  `apps/portal/src/api/client.ts`.
- Harden `firebase.json` with HSTS, `Permissions-Policy`, site-wide CSP, strict
  `/dashboard` SPA CSP (no `unsafe-inline` scripts), `Cache-Control: no-cache,
  no-store, must-revalidate` on `/dashboard` and `/dashboard/index.html`, 8
  missing Cloud Run rewrites (`/.well-known/agent-registry.json`,
  `/v1/registry/**`, `/status/attestations/**`,
  `/.well-known/http-message-signatures-directory`, `/decisions/**`,
  `/v1/event-bridge/**`, `/v1/vault/credentials/exchange`,
  `/v1/prepaid-wallet-spend-policies/**`), and fixed `/contexts/**` headers;
  remove the stale committed React 18 bundle under `web/dashboard/` and harden
  `.github/workflows/deploy-portal.yml` with least-privilege permissions,
  `concurrency:`, `rm -rf web/dashboard`, and live rewrite/header smoke tests.
- Fix portal UX and contract bugs across `apps/portal`: mount
  `<ToastContainer />` above `<Shell />` so Login/Signup errors render, gate the
  Admin sidebar link on `gx_admin_key`, confirm API key rotation without
  clobbering `gx_sso_` human sessions, omit blank `fidoRpName`, fix SAML
  `spEntityId`/`spAcsUrl` + `groupMappings`, preserve `archived_at` status on
  Commerce Catalog edits (additive `archived_at`/`status` on
  `CatalogProductSummary`), replace fake hardcoded `EnforceLog` data with live
  `/v1/audit/entries` queries, implement full `CredentialList` and `DomainList`
  live views, pass `revokeGrant: true` on Consent Bundle revocation, track
  per-item results in bulk grant revoke, allow nullable clears in Policy/Agent
  edit forms, fix `RuleBuilder` keying/validation, add explicit error/retry
  states instead of infinite spinners, and preserve safe `/dashboard/...`
  deep-links across SSO callbacks.

### Infrastructure & Security - GCP IAM split, Cloud Run deploys, CI supply-chain, Helm, Nginx, and Grafana
- Harden `.github/workflows/deploy.yml` with `concurrency:`,
  `persist-credentials: false`, immutable OCI image digest deployment,
  `--memory=512Mi`, `TRUST_PROXY=1`, `ED25519_STABLE_KID=true`, explicit
  `CORS_ALLOWED_ORIGINS=https://grantex.dev,https://portal.grantex.dev`, and
  post-deploy `/livez` + `/health` smoke verification.
- Scan both `amd64` and `arm64` OCI archives from shared BuildKit caches prior to
  multi-arch manifest publishing (`scripts/scan-container.sh`,
  `.github/workflows/publish-auth-service-image.yml`), run scheduled OWASP ZAP
  Full Scan against an ephemeral local `auth-service` instead of live production
  (`.github/workflows/security-scan.yml`), and add least-privilege top-level
  `permissions: { contents: read }` to `.github/workflows/ci.yml` and
  `security-scan.yml`.
- Split GCP runtime (`grantex-auth-sa`) and CI deployer
  (`grantex-ci-deployer-sa`) service accounts, pin WIF to `refs/heads/main`,
  enforce Cloud SQL `ENCRYPTED_ONLY` and Memorystore AUTH/TLS, configure
  `--memory=512Mi --min-instances=1 --no-cpu-throttling --vpc-egress=private-ranges-only`,
  and wire persistent `ED25519_PRIVATE_KEY` + `ED25519_STABLE_KID=true` and
  `MCP_PUBLIC_BASE_URL=https://api.grantex.dev` (`deploy/gcp/setup.sh`,
  `deploy/gcp/setup-wif.sh`, `docs/runbooks/gcp-iam-split-and-scaling.md`).
- Fix Helm chart HPA (`averageUtilization`), ServiceMonitor Bearer auth,
  `startupProbe` / `/livez` liveness / `preStop`, conditional `replicas`, and
  missing `otel-configmap.yaml` + `dashboards/` (`deploy/helm/grantex/`).
- Harden `deploy/nginx/nginx.conf` (exact `= /v1/token` / `= /v1/authorize`
  rate limits, SSE/WS proxying, `403` on `/metrics`, `$server_name` HTTPS
  redirect, modern TLS 1.2/1.3 ciphers), fix PromQL aggregations and label
  names in `deploy/grafana/` dashboards, and bind `docker-compose.yml` DB/Redis
  ports to `127.0.0.1` with `COMMERCE_LOCAL_LOAD_TEST: "false"`.

### Security & Reliability - Runtime scaling, rate-limiting, graceful shutdown, SSE multiplexing, and cache bounds
- Replace boolean `TRUST_PROXY` parsing with hop-count support (`1..8`, translated
  into Fastify v5 `(_address, hop) => hop < maxHops`) so Cloud Run / reverse-proxy
  client IPs cannot be spoofed via attacker-prepended `X-Forwarded-For` headers
  (`src/config.ts`, `src/server.ts`).
- Remove `http://localhost:5173` from the production `CORS_ALLOWED_ORIGINS`
  default, reject wildcard `*` with credentials or localhost origins in production
  via `validateConfig()`, add explicit `maxPayload: 65_536` on
  `@fastify/websocket`, and map HTTP `429` errors to `RATE_LIMIT_EXCEEDED`
  (`src/config.ts`, `src/server.ts`, `src/plugins/errors.ts`).
- Add opt-in `FASTIFY_RATE_LIMIT_REDIS_ENABLED` (default `false`) to back
  `@fastify/rate-limit` with Redis across instances, bound ioredis
  `connectTimeout`/`commandTimeout`/`maxRetriesPerRequest`, wrap dynamic rate-limit
  buckets in a bounded timeout, and add explicit route rate limits on
  `verify-email`, `billing`, `scim`, `principal`, and `consent` endpoints.
- Serve `GET /.well-known/did.json` from published signing JWKS without DB I/O,
  add a zero-I/O `GET /livez` liveness probe, coalesce concurrent `GET /health`
  checks in flight, and exclude `/metrics` from HTTP request metric recording.
- Multiplex SSE and WebSocket developer event streams over a single shared Redis
  pub/sub subscriber (`EventSubscriberHub`), copy CORS headers before
  `writeHead(200, ...)`, enforce socket backpressure limits, drain hijacked SSE/WS
  sockets in Fastify `preClose`, clean up `waitForEntries` listeners on disconnect,
  coordinate graceful shutdown with `stopKeyReload()` / `shutdownTracing()` and a
  25-second force-exit guard, add an ESM OpenTelemetry `--import` preload
  (`src/lib/tracing-preload.ts`), bound OIDC/JWKS/event-bridge in-memory caches to
  500 entries, and bound `db/migrate.ts` advisory lock acquisition with
  `MIGRATION_LOCK_WAIT_MS`.

### Security & Reliability - JSONB integrity, coordinated workers, registry, DPDP, SSO, and secret storage
- Add migration `146_jsonb_enterprise_integrity.sql` repairing legacy
  double-encoded JSONB string payloads across 13 tables, adding partial unique
  indexes for active policy bundles (`uq_policy_bundles_active_per_dev_format`)
  and verified/per-tenant custom domains (`uq_custom_domains_verified_domain`,
  `uq_custom_domains_dev_domain`), and adding a conditional unique index on
  SCIM `external_id` per developer (`uq_scim_users_developer_external_id`).
- Replace remaining double-encoded `${JSON.stringify(...)}::jsonb` writes with
  canonical `sql.json(...)` across SCIM, vault, irregularities, commerce
  tenants/policy/ops/connectors, and Base USDC reconciliation.
- Coordinate all five previously uncoordinated background workers
  (`anomalyDetection`, `usageRollup`, `eventBridgeReceiptPrune`,
  `registryIssuerStatusRecheck`, `commercePaymentReconciliation`) via
  transactional PostgreSQL advisory locks (`lib/worker-lock.ts`), preserve
  resolved irregularity alerts (`AND resolved_at IS NULL` +
  `acknowledged_at = COALESCE(acknowledged_at, NOW())`), and prevent billing
  counter regressions in `usageRollup` via `GREATEST(...)`.
- Enforce Token Status List revocation finality in `writeIssuerStatus` and
  `recheckIssuerStatus`, re-verify accredited issuer status and signing key
  state inside the ingestion/refresh transaction (`lib/registry/attestations.ts`),
  and paginate `cascadeBoundGrants` past 500 bound grants
  (`lib/registry/status-reconciliation.ts`).
- Enforce DPDP Rules 2025 r.7(2)(b) checks whenever `status === 'reported'` or
  `boardDetailedReportSentAt` is set (`routes/dpdp-breaches.ts`), check for new
  unredacted grievances/exports on re-erasure and redact `resolution`
  (`routes/dpdp.ts`).
- Enforce tenant ownership on `POST /v1/trust-registry/verify-dns`, persist
  `developer_id` on verified entries, escape `ILIKE` wildcards, return
  `409 AGENT_IN_USE` on FK violations during `DELETE /v1/agents/:id`, add
  `validateOutboundUrl` SSRF checks and secret redaction to irregularity
  notification channels, encrypt webhook secrets and vault credentials with
  context-bound AAD (dual-reading legacy values), hash verification email
  tokens with SHA-256 (dual-reading legacy tokens), validate OIDC
  `discovery.issuer === issuerUrl` with cooldown-guarded JWKS refresh on
  unknown `kid`, omit `ldapUrl` from public `GET /sso/login`, and bound
  unbounded listing queries and null request bodies across audit, compliance,
  usage, policies, policy sync, vault, SCIM, and admin endpoints.

### Security - OACP mandates, ACP allowances, arbiter isolation, UCP suspension, and prepaid wallets
- Add migration `145_oacp_mandate_arbiter_integrity.sql` switching
  `commerce_arbiter_decisions` primary key to `(tenant_id, decision_id)`,
  adding partial unique index `uq_oacp_mandates_active_payment_per_cart`, and
  creating `commerce_acp_allowances` to track cumulative issued ACP allowance
  spend per passport.
- Enforce canonical base64url encoding and non-malleable
  `sha256(credential_id, sha256(authData), sha256(clientDataJSON))` replay
  hashing on buyer WebAuthn assertions, lock and re-verify parent mandate
  status (`FOR UPDATE`) inside `signAndPersist`, enforce cumulative Cart sum
  against the Intent cap, and permit only one active PaymentMandate per
  CartMandate (`lib/commerce/mandates.ts`).
- Track cumulative ACP delegate-payment allowances in
  `commerce_acp_allowances` under row lock so a single passport cannot bypass
  its spend cap across repeated calls, and add
  `ACP_ALLOWANCE_BIND_REQUESTED_AMOUNT` (default `false`) to optionally bind
  `allowance.max_amount` to a smaller requested amount.
- Exclude suspended OACP artifacts (`suspended_at IS NULL`) from UCP profile
  rendering and settlement evidence binding, include
  `public_discovery_state.expires_at` in profile `valid_until`, scope arbiter
  decision reads and upserts to `(tenant_id, decision_id)`, and normalize
  service-tenant UUIDs case-insensitively with best-effort Redis cache
  invalidation.
- Canonicalize mixed-case EVM addresses across all `eip155:*` networks in
  prepaid wallet spend policies and SQL lookups, isolate principal-owned spend
  policy usage queries by `principal_id`, expire stale approvals before insert
  and throw post-commit in `decideWalletPaymentApproval`, and enforce a
  consistent `prepaid_wallets` → `agent_wallet_assignments` lock ordering with
  post-release balance refresh.

### Security - Commerce idempotency, cart concurrency, webhook deduplication, and temporal bounds
- Add migration `144_commerce_integrity_indexes.sql` introducing partial unique
  indexes for active cart payment intents (`uq_commerce_payment_intents_active_cart`)
  and valid-only provider and merchant webhook event deduplication so
  unauthenticated forged webhooks cannot poison settlement or catalog updates.
- Make commerce idempotency atomic via `INSERT ... ON CONFLICT DO NOTHING`
  in-flight reservation (`lib/commerce/idempotency.ts`), scope checkout-link
  idempotency keys to the target `paymentIntent.id`, refresh `request_body_hash`
  and `expires_at` on reuse after expiry, and write canonical JSONB payloads
  without double-encoding.
- Enforce atomic active-cart transitions and cart/payment-intent expiry checks
  in `routes/commerce-cart-payment.ts`, lock `expected_merchant_id` to the
  authenticated merchant in `routes/commerce-passport.ts`, check merchant and
  tenant active status on checkout-link and merchant webhook ingestion, and
  enforce `stale_price_max_age_seconds`, `allow_unknown_inventory_checkout`, and
  `out_of_stock` rules behind `COMMERCE_ENFORCE_INVENTORY_AND_STALENESS`
  (default `false`).
- Verify settled amount and currency on provider webhooks and reconciliation,
  map `AUTHORIZED` non-terminally and handle `'cancelled'` transitions cleanly,
  enforce upper `iat`/`exp` bounds and dynamic `jti` TTL in
  `lib/commerce/agent-auth.ts`, restrict unauthenticated
  `/.well-known/grantex-commerce?merchant_id=` discovery to enabled public
  merchants, propagate caller IPs across Commerce MCP `app.inject` calls, and
  reject mixed-currency or unsafe-integer line totals in
  `lib/commerce/order-foundation.ts`.

### Security - VC/SD-JWT revocation, consent bundles, delegation, passports, decisions, and DPoP
- Enforce `typ`, `iss`, and `vc.type` checks plus fail-closed StatusList2021
  revocation lookup in `verifyVC()` and `verifySDJWT()`, fix the `ERR_JWT_EXPIRED`
  classification bug, persist issued SD-JWT credentials with StatusList2021
  entries under issuance-freeze protection, synchronize `mpp_passports`
  revocation inside `revokeVCsByGrantIds()`, and add `VC_STRICT_REVOCATION_CHECK`
  (default `false`).
- Harden offline consent bundles (`routes/consent-bundles.ts`) with policy
  backend evaluation, `cnf.jkt` and `aud` binding, `maxGrantLifetimeSeconds` and
  plan grant quota enforcement, optional `grantId` binding plus
  `CONSENT_BUNDLES_REQUIRE_EXISTING_GRANT` (default `false`), `suspended` status
  reporting on `offline-sync` and `revocation-status`, active-agent/TTL checks
  on `/refresh`, and atomic `revokeGrantInTx` with post-commit revocation
  publishing on `/revoke`.
- Harden `POST /v1/grants/delegate` with policy backend evaluation
  (`403 POLICY_DENIED`), sub-agent `resource_servers` audience validation
  (`400 INVALID_AUDIENCE`), optional `DELEGATE_ENFORCE_GRANT_QUOTA`
  (default `false`), and transactional parent `grant_tokens`, parent agent
  active status, and sub-agent `key_thumbprint` verification.
- Harden MPP passport issuance and revocation (`routes/passport.ts`) with
  null-body validation, active-agent checks, budget currency matching
  (`400 CURRENCY_MISMATCH`), `JsonWebSignature2020` proof metadata with signing
  `kid` `verificationMethod`, and atomic tenant-scoped transactions.
- Enforce issuance-freeze checks (`assertIssuanceOpen`) on decision-grant
  request and approval flows, auto-supersede expired open
  `(developer_id, action_hash, case_version)` decision requests before insert,
  merge per-IdP `acr_values` into `StepUpPolicy`, and extend DPoP replay cache
  TTL to `DPOP_MAX_AGE_SECONDS + DPOP_CLOCK_SKEW_SECONDS + 5`.

### Security - WebAuthn action binding, consent verification, principal UI, and JWT typ enforcement
- Bind WebAuthn consent assertions to the requested action (`approve` or `deny`)
  and a single-use browser-held `consentProof` token (`X-Grantex-Consent-Proof`),
  never setting `fido_verified = TRUE` on a `deny` assertion, and add migration
  `143_webauthn_action_binding.sql` plus `WEBAUTHN_REQUIRE_ACTION_BINDING`
  (default `false`) to optionally require action-bound proof headers on all
  passkey-gated consents.
- Defer late-bound `auth_requests.principal_id` writes until cryptographic
  WebAuthn verification succeeds in `/v1/webauthn/assert/verify`, re-evaluate
  tenant policies against the verified principal (`403 POLICY_DENIED`), enforce
  expiration and non-empty `principal_id` on `/consent/:reqId/deny`, scope
  WebAuthn `userID` to `(developerId, principalId)`, align registration and
  assertion `userVerification`, return `400` on malformed WebAuthn payloads, and
  rate-limit public `/v1/webauthn/assert/*` endpoints (`30/min`).
- Remove `?session=` query-string token acceptance from principal pages, strip
  `#session=` from the browser URL via `history.replaceState`, and replace
  inline `onclick` string-interpolated handlers across `/principal` and
  `/dashboard` with HTML-escaped `data-*` attributes and delegated click
  listeners.
- Tag principal session JWTs with `typ: 'grantex-principal-session+jwt'` and
  `jti`, reject mismatched `typ` headers in `verifyPrincipalSessionToken()`, and
  enforce allowed grant token `typ` values (`at+jwt`, `JWT`, `application/at+jwt`,
  or omitted) in `verifyGrantToken()`.

### Security - SCIM SSO revocation and audit hash-chain integrity
- Atomically delete active `sso_sessions` on SCIM user deactivation (`PUT`/`PATCH`
  `active: false`) and deletion (`DELETE /scim/v2/Users/:id`), add optional
  `SCIM_DEPROVISION_REVOKES_GRANTS` (default `false`) to also cascade-revoke
  principal grants, join `scim_users.active IS TRUE` in `findSsoSession()`, and
  reject deactivated users in `jitProvision()` (`403 USER_DEACTIVATED`) across
  OIDC, SAML, and LDAP callbacks.
- Route `POST /v1/audit/log` and `lib/decisions/store.ts` audit writes through
  `nextStamp()` under advisory lock `0` so multi-instance clock skew cannot fork
  the `(timestamp, id)` hash chain, enforce genesis `prevHash === null` detection
  in `verifyChain()` (`requireGenesis`), and add migration
  `142_audit_entries_immutability.sql` installing `BEFORE UPDATE OR DELETE` and
  `BEFORE TRUNCATE` immutability triggers on `audit_entries`.

### Security - Revocation cascade, OAuth refresh replay, feed snapshot and triggers
- Require active grant, active agent, and unexpired grant status unconditionally
  during the OAuth refresh-token replay window (removing the
  `AGENT_LIFECYCLE_STATES_ENABLED` gate) and route OAuth refresh-token reuse
  detection and `POST /oauth/revoke` through atomic `revokeGrantInTx` +
  `grant_tokens` revocation + post-commit `publishGrantRevocation`.
- Add `GRANTEX_V1_REFRESH_REUSE_REVOKES_GRANT` (default `false`) to optionally
  cascade-revoke grants when a consumed `/v1/token/refresh` token is reused
  outside its valid recovery window.
- Allow revoking `suspended` grants (cleaning `grant_suspensions`) and traverse
  past non-active intermediate grants during recursive cascade revocations and
  suspensions (`lib/revoke.ts`, `lib/revocation/cascade.ts`,
  `DELETE /v1/principal/grants/:id`), deduplicating covered roots across
  multi-batch cascades.
- Include unexpired hard-deleted grant/token events (`cause = 'deleted'`) in
  cold-start `GET /v1/revocations` snapshots, pin page-1's cursor inside
  `nextPageToken` across multi-page snapshots, and enforce `limit` during
  long-polling (`waitForEntries`).
- Add migration `141_ensure_required_triggers.sql` to idempotently create the
  audit-counter and revocation-feed triggers without swallowing
  `lock_not_available`, verify those triggers in `checkAtHead()`, standardize
  per-developer advisory lock acquisition order to `3 -> 4 -> 5 -> 0` across
  `/v1/token` and `/oauth/token`, and select `parent_grant_id` and
  `delegation_depth` on `GET /v1/grants` and `GET /v1/grants/:id`.

### Fixed - Budget validation, JSONB metadata and Stripe billing webhooks
- Enforce finite, positive, 4-decimal-scale numeric amounts and 3-letter ISO
  4217 currency validation in `/v1/budget/allocate` and `/v1/budget/debit`
  (rejecting `"NaN"`, `"Infinity"`, sub-unit rounding-to-zero amounts, and null
  bodies), paired with forward-only `CHECK` constraints in migration `140`.
- Store `budget_transactions.metadata` as native JSONB via `tx.json(...)` with
  backward-compatible decoding on read, and emit `budget.threshold` events only
  when a debit crosses the 50% or 80% boundary.
- Update Stripe webhook handling for `2026-06-24.dahlia` payloads (reading
  item-level `current_period_end` and `invoice.parent.subscription_details`),
  require `payment_status` to be `paid` or `no_payment_required` before
  activating on `checkout.session.completed`, support
  `checkout.session.async_payment_succeeded`, deduplicate Stripe events in
  `stripe_webhook_events` with monotonic `last_stripe_event_created` guards in
  one transaction, prevent duplicate active paid subscriptions (`409
  ALREADY_SUBSCRIBED`), and reuse existing `stripe_customer_id` on re-checkout.
- Add `BILLING_ENFORCE_ACTIVE_STATUS` (default `false`) to require
  `subscriptions.status IN ('active', 'trialing')` across plan quota checks
  when enabled.

### Security - Outbound HTTP stability and SSRF hardening
- Handle null-body HTTP statuses (`204`, `205`, `304`) and reject invalid status
  codes cleanly inside `safeFetch`, preventing unhandled `Response` constructor
  exceptions from crashing the auth service on webhook or OIDC responses.
- Disable keep-alive socket reuse (`agent: false`) in `safeFetch` so pinned DNS
  resolution runs on every request, enforce a 30 s total wall-clock timeout,
  normalize IPv6 literals for 128-bit range checks (blocking NAT64, IPv4-translated,
  6to4, Teredo, discard/benchmarking, special-use IPv4, zone IDs and cloud
  metadata hosts), and fix public IPv6 literal resolution.
- Route Resend email delivery and Plural provider requests through `safeFetch`
  with explicit timeouts and URL validation, and bound custom-domain DNS TXT
  verification with a 5 s timeout.

### Security - Go 1.26.12 toolchain, auth image digest and coordinated dependency batch
- Build, test, audit and release workflows move to Go 1.26.12 (GO-2026-7051,
  GO-2026-7052 in `net/http` and `golang.org/x/net`); `packages/go-sdk`,
  `packages/terraform-provider-grantex` and `examples/quickstart-go` set
  `toolchain go1.26.12`, `packages/terraform-provider-grantex` updates
  `golang.org/x/net` to `v0.64.0`, and the SDK authority audit container moves
  to digest-pinned `golang:1.26.12`.
- Refresh `apps/auth-service/Dockerfile` to the reviewed `node:26.14.0-alpine`
  digest (`454d0b047f8c...`) and update `tests/scripts/runtime-image.test.mjs`.
- Update `tests/base-usdc/TestUSDC.sol` pragma for `solc` 0.9.0 and combine the
  56 open dependency updates across the auth service, portal, SDKs, packages,
  examples and workflows; no API or behaviour change.

### Changed - Primary SDK release candidates
- Prepare TypeScript 0.9.0, Python 0.8.0 and Go v0.5.0 with budget-debit
  idempotency keys. Python 0.8.0 requires Python 3.10 or newer and retains the
  security-supported dependency floors. Client retries reuse a key, but actual
  deduplication still requires the server replay flag; no flag is activated by
  installing or publishing an SDK.
- Package versions, Python distribution metadata and HTTP user agents agree.
  Registry availability remains recorded separately in Release Status; these
  candidate version changes alone are not evidence of publication.
- Release the additive OACP artifact and mandate verification APIs in the Go
  minor version rather than a patch to the published v0.4.x line.
- Bundle the unchanged shared OACP and canonicalization vectors with the Go
  module, so its full tests work outside the monorepo; verify their byte parity.

### Fixed - MCP release metadata
- Align the MCP 0.1.12 candidate package, registry metadata and protocol handshake.
  Require Node 22.12 or newer, matching the SDK dependency's supported runtime.
- Add an MCP-only publication selector, without releasing unrelated packages.
  Refuse publication when the registry cannot establish that the version is unused.
  These source changes do not establish registry availability or activate any flag.
- Prepare MCP Auth 4.2.0 for the opt-in UCP identity-linking and ACP delegated-authentication
  scope support already in source, without reusing the published 4.1.0 version.

### Security - Auth service image refresh (#2196)
- The auth service now builds on digest-pinned Node 26.14.0 (Alpine) and the
  runtime stage upgrades busybox, ssl_client, libcrypto3 and libssl3 to the
  fixed Alpine builds (CVE-2026-140044, CVE-2026-107494, CVE-2026-124709).
- `ws` is overridden to ^8.23.1 (CVE-2026-140009); viem pins 8.21.0 exactly.
- Combines 85 Dependabot updates across the SDKs, examples, portal and
  auth service; no API or behaviour change.

### Fixed - Atomic budget debit replay storage (#2049)
- Migration `139` adds tenant/grant-scoped, hashed idempotency keys and request
  fingerprints. With `BUDGET_DEBIT_IDEMPOTENCY_ENABLED=true`, a matching retry
  within 24 hours returns the original response without another debit, ledger
  entry or threshold event. Concurrent retries serialize under the allocation
  row lock. A changed amount, description or metadata returns `409
  IDEMPOTENCY_CONFLICT`; inactive grants and foreign tenants remain denied.
- Replay state, balance and ledger writes commit or roll back together. Expired
  reply state is pruned by successful keyed debits for that grant; financial
  ledger history is retained. No existing allocation requires a backfill.
- The flag defaults off. No-key calls and flag-off behavior remain unchanged;
  merely deploying this code does not activate duplicate-debit protection.
  Activation and rollback requirements are in the budget-controls guide.

### Fixed - Budget debits carry an Idempotency-Key from the SDKs (#2049)
- The Python, TypeScript and Go SDKs now send an `Idempotency-Key` header on
  `budgets.debit()`, generated per call when the caller does not supply one, and
  the SDK's automatic retries reuse it. Previously a debit whose reply was lost
  was retried as a new request. Deduplication requires the server replay flag
  above; a header alone does not deduplicate debits. New
  optional parameter: `idempotency_key` (Python), `idempotencyKey` (TypeScript),
  `IdempotencyKey` (Go); 16-256 characters.

### Changed - Python security-supported runtime
- The current Python SDK and integration source requires Python 3.10 or newer;
  Strands retains its existing Python 3.11 minimum. Python 3.9 cannot resolve
  the upstream security fixes used by this candidate.
- Runtime dependency floors exclude vulnerable AnyIO and Starlette releases.
  Both Python 3.10 and 3.12 CI environments audit their actual installed runtime,
  development and bootstrap dependencies, including licenses and OSV failures.
- Installed audits independently reconcile every package and version, scan the
  complete frozen third-party inventory in strict mode, and verify that the
  auditor reports every entry. Verified local editable projects retain license
  checks without being mistaken for failed public dependency lookups.
- Security tooling runs in an independently audited Python 3.12 environment,
  so its patched Filelock dependency does not remove Python 3.10 SDK support.
  Runtime, development and bootstrap packages in each target environment still
  receive complete installed license and strict vulnerability audits.
- This source change does not republish SDKs or alter existing customer
  credentials or feature flags. Published artifact requirements remain unchanged.

### Fixed - PostgreSQL regression test coordination
- The concurrent-index repair regression waits for its real row lock before
  running the conflicting migration, and propagates setup failures.
- The polling deduplication regression uses the existing clock input to stay
  inside the one-second interval. Runtime behavior, feed latency limits,
  timeout bounds and all original failure and survivor assertions are unchanged.

### Fixed - Deterministic emergency-stop release race
- The release test queues a real delegation on the existing PostgreSQL tree
  lock, starts the real stop, and releases the barrier only after the stop is
  running. It no longer assumes that a stop lasts longer than one polling cycle.
- All three emergency-stop cases, survivor and overlap assertions, and the
  two-second denial budget remain intact. Barrier cleanup and refusal paths
  have regression controls; production behavior and feature defaults are unchanged.

### Fixed - OACP packed-client peer validation
- The TypeScript SDK source is prepared as unpublished 0.9.0 for its OACP
  verifier APIs. Published release records remain at 0.8.2, which does not
  contain those APIs; this change does not publish an SDK or create a release.
- OACP CI installs the packed SDK and runner with strict peer resolution and
  checks the complete installed graph. npm success alone can omit an
  incompatible optional peer, leaving the verifier unavailable at runtime.

### Changed - Reviewed dependency compatibility updates
- The auth service uses digest-pinned Node 26.13.1 and postgres 4.1.1.
  Integration tooling explicitly loads Node types with TypeScript 7; Vitest 5
  retains the existing denial assertions, including awaiting empty-scope refusal.
- Breaking runtime requirement for the unpublished MPP source update: the
  JOSE 6 integration requires Node.js 22.12 or newer, matching the TypeScript SDK. Node 18 users
  must remain on the previously published package until upgrading their runtime.
  This source update does not publish an SDK or change token verification policy.
- The two Express 5 example services use the reviewed Body Parser 2 security
  patch, with compressed-body liveness regressions retained.
- DPDP's built-package ESM checks use the compiler entry declared by TypeScript,
  including TypeScript 7's package export boundaries. Privacy assertions and
  compiler/test timeouts are unchanged.
- The full Node suite runs native scoped examples with their declared command,
  validates their local-only proof, and retains strict Vitest JSON verification.
  Unsupported test commands and missing or invalid proof fail the suite.

### Fixed - Plural webhooks resolve their payment intent (#1987)
- The Plural provider no longer reports its merchant order reference as the
  webhook's `merchant_ref`. That reference is derived from the Grantex payment
  intent id and is already the provider payment id; the webhook route matches
  `merchant_ref` against the Grantex merchant id, so a correctly signed Plural
  webhook could be recorded as `payment_intent_not_found` and leave the payment
  intent unchanged. The reference stays in the event's provider metadata.
- A real-Postgres integration test drives signed Plural sandbox webhooks
  through the route (by order reference and by Plural order id, plus an
  unknown reference) and checks that the mock provider's `merchant_ref` still
  scopes the lookup to the Grantex merchant.

### Changed - Dependency updates for 15 November 2026
- The auth service image builds and runs on `node:26.13.0-alpine` (digest
  pinned in both stages), with the minor and patch group update: OpenTelemetry
  0.301 / 3.1, postgres 4.1.0, jose 6.2.17, viem 2.57.17, `@x402/evm` 2.30.0,
  `@simplewebauthn/server` 14.1.0 and others.
- The auth service overrides gaxios to `^7.3.1`. gcp-metadata 8.1.4 (from the
  OpenTelemetry GCP resource detector) pins gaxios 7.1.3, whose rimraf 5
  dependency brings glob 10.5.0 (GHSA-3g3m-2fjr-6pw4, fixed in glob 14.0.2);
  gaxios 7.3.1, already locked before this update, has no rimraf dependency.
  The dependency policy test rejects vulnerable glob and hono releases in every
  tracked lockfile.
- Patch and minor updates for SDK packages, examples, the portal's test
  dependencies (including jsdom 31) and pinned GitHub Actions.

### Fixed - Go 1.26.11 for the net/http advisory, hono 4.13.18 in the MCP package
- Build, test, audit and release workflows use Go 1.26.11 (GO-2026-6859,
  `MaxBytesReader` header race in `net/http`, fixed in 1.26.11); the SDK
  authority audit image moves to a digest-pinned `golang:1.26.11`.
- The Go SDK, Terraform provider and Go quickstart modules name
  `toolchain go1.26.11`. Their minimum `go` versions are unchanged.
- `packages/mcp` locks hono 4.13.18 (GHSA-4m76-xfj5-7975, GHSA-h7mg-cq63-vhpq,
  GHSA-3gg2-335m-rxc6, GHSA-46wx-v44x-9hh2 and GHSA-4h7h-rv7c-7m2v, fixed in
  4.13.16).

### Added - Commercial agreement notices
- `README.md`, `COMMERCIAL-LICENSE.md`, `DEPLOYMENT.md` and the self-hosting
  guides open with a "Commercial agreement required" notice: any organisation
  needs a signed agreement with Orchestrum Technologies LLP before using,
  evaluating, self-hosting or deploying the Grantex platform, or using the
  hosted service commercially. The licence terms are unchanged.
- The auth service logs one fixed `[licence]` warning line at startup with the
  same terms and where to find them.
- The developer portal sign-in page shows a one-line licence notice linking to
  `LICENSE`.

### Added - OACP service-tenant enrolment and catalogue upload source
- `POST /v1/commerce/oacp/service-tenants` (AgenticOrg service token, scope
  `oacp.service_tenants.enrol`, or the platform admin) enrols a tenant UUID with
  a merchant and catalogue source (`shopify` or `catalog_upload`). Idempotent:
  merchants and sources are unions, and the answer is `200` with the enrolment.
  A revoked tenant is refused `403 service_tenant_revoked`; only the platform
  admin re-enrols it. `GET .../service-tenants/{tenant_id}` and
  `POST .../service-tenants/{tenant_id}/revoke` are platform-admin only.
  Migration `137_oacp_service_tenant_enrolments.sql` adds the enrolment table
  and the append-only `oacp_service_tenant_enrolment_events` trail.
- The service token may act for a tenant on `COMMERCE_C6Z_AUTHORITY_SERVICE_TENANTS`
  (now a bootstrap list, behaviour unchanged) or with an active enrolment; for an
  enrolled tenant every OACP route requires one of its enrolled merchants
  (`403 service_tenant_merchant_not_enrolled`, or `404` on by-id routes). One
  reader with a 15-second in-process cache replaces the five copies of the
  allowlist check. Audit witness checkpoints apply the same check to a
  `tenant_ref` that is a tenant UUID.
- C6Z issuance accepts `connector_choice: "catalog_upload"` for env-listed
  tenants and tenants enrolled with that source, with lineage
  `source_system: "catalog_upload"` and `merchant_system_source_of_record: true`.
  Public discovery issuance treats enrolled tenants like env-listed ones, still
  behind `OACP_PUBLIC_DISCOVERY_ISSUANCE_ENABLED`. The synthetic demo source is
  unchanged.
- CI job `oacp-conformance` runs the `oacp` conformance suite against a live
  auth service built from the change and enrols a tenant through the new route.

### Fixed - Commerce audit metadata stored as JSON strings
- `appendCommerceAudit` passed `JSON.stringify(metadata)` to a `::jsonb`
  parameter, which postgres.js encodes again, so metadata was stored as a jsonb
  string (`metadata->>'key'` read NULL). It is now written with `sql.json`, and
  migration `138_commerce_audit_metadata_objects.sql` rewrites existing string
  rows that hold a JSON object as that object (idempotent; the append-only
  trigger is disabled only inside the migration's transaction).

### Fixed - Opt-in consent retention on agent deletion
- With `AGENT_CONSENT_RETENTION_GUARD_ENABLED=true` (default off), refuse agent
  deletion with `409 AGENT_HAS_CONSENT_HISTORY` when any consent bundle refers
  to the agent or its grants, preserving consent and synced audit history.
  With the flag off, the existing deletion path is unchanged. No database
  constraints or history records are removed. Production activation requires
  separate operator approval after the local retention checks pass.

### Fixed - Gemma audit-sync example
- Pass the API origin from a consent bundle's sync URL to the audit-sync helper,
  avoiding a duplicated route. Retain the helper's existing base-URL contract and
  verification policy, with executable documentation regression coverage.

### Added - Opt-in mixed signing-key conformance profile
- Add `--allow-additional-signing-keys` to validate additional ES256 P-256 and
  EdDSA Ed25519 public signing keys while retaining an RS256 grant key. Reject
  private/symmetric keys, weak RSA keys and inconsistent signing metadata.
  The existing RS256-only default and grant-token algorithm rules are unchanged.

### Security - Auth runtime security release
- Pin both auth image stages to Node 26.12.1, including patched bundled Undici
  8.12.2. Verify native fetch integrity rejection and process liveness in the
  actual isolated production image; retain existing container scanner gates.

### Security - URI and HTTP dependency patches
- Refresh affected lockfiles to fast-uri 3.1.9/4.2.3 and undici 7.30.1/8.12.3
  within existing consumer majors. Add URI normalization, host confusion,
  response integrity and excessive content-encoding denial regressions.

### Fixed - Starter rendering dependencies
- Keep the Next.js starter's React and React DOM versions aligned so the server
  renderer does not reject a mismatched patch release.

### Fixed - LangChain dependency compatibility
- Keep the LangSmith override within the installed LangChain core's supported
  range and exercise the real tool runtime in compatibility tests.

### Fixed - Scoped example issuer verification
- Bind the LangChain example's token and tool verification to its configured
  issuer and exercise the denied tool before claiming scope enforcement.
- Bind the Anthropic example's token and tool verification to its configured
  issuer and use the verified principal and registered agent identity for audit.

### Security - Dependency advisory fixes
- Pin Zod 4.6.7 in the six affected auth, payment and integration dependency
  trees for GHSA-mrhx-c7xc-m3w5. Add v1/v2 payment schema compatibility and
  rejection regressions; preserve dependency audit enforcement without exclusions.
- Update the affected Express body parsers to patched releases within their
  existing major versions for GHSA-27r3-jxmh-p828; retain compressed-request
  handling and add local HTTP liveness regression coverage.
- Raise Vitest and coverage package minimums to patched mocker releases,
  refresh the IP address parser, and update the gateway's Fastify minimum.
- Update the Next.js starter and its image processor override to patched
  releases. Add dependency policy regressions for the affected versions;
  dependency audits and secret scanning remain enforced without exceptions.
- Register the starter's exact configured callback URI for new and reused demo
  agents and send it during token exchange, retaining strict redirect validation.

### Fixed - OACP Token Status Lists reachable at the issuer origin
- OACP artifacts and mandates name `https://grantex.dev/status/oacp/<list>`
  as their Token Status List (the issuer origin, `PUBLIC_BASE_URL` falling
  back to `JWT_ISSUER`), but the static host behind `grantex.dev` did not
  route `/status/oacp/**` to the auth service and answered 404, so strict
  verifiers refused every artifact with `revocation_status_unavailable`.
  `firebase.json` now routes `/status/oacp/**` to `grantex-auth`, and the
  documentation integrity check fails if that rewrite is missing.

### Added - Synthetic demo source for C6Z authority requests
- `POST /v1/commerce/oacp/c6z/authority-requests` accepts
  `connector_choice: "synthetic_demo"` (connector evidence
  `source_system: "synthetic_demo"`) for a demonstration merchant whose
  catalogue is invented, only when the tenant is on the new
  `COMMERCE_C6Z_DEMO_SOURCE_TENANTS` (comma-separated, empty by default) and
  on `COMMERCE_C6Z_AUTHORITY_SERVICE_TENANTS`, and both the request and the
  evidence carry `synthetic_data: true`. Otherwise it is refused as before
  (`422 unsupported_or_enabling_authority_request`, recorded).
- Artifacts issued from it carry `source_system: "synthetic_demo"` and
  `synthetic_data: true` in the signed payload and in `source_lineage`, with
  `merchant_system_source_of_record: false`, and never name Shopify. Public
  discovery follows the existing opt-in; the `public_discovery_state`
  artifact carries `synthetic_data: true` and `GET /v1/commerce/oacp/ucp-profile`
  adds `synthetic_data: true` to its render for such a scope.
- Shopify issuance is unchanged: its payloads are byte-identical (a test pins
  their hashes) and the UCP render of a Shopify scope gains no member.

### Fixed - Go 1.26.10 for the crypto/x509 advisory
- Build, test, audit and release workflows use Go 1.26.10 (GO-2026-6809,
  compromised intermediate certificates in `crypto/x509`, fixed in 1.26.10);
  the SDK authority audit image moves to a digest-pinned `golang:1.26.10`.
- The Go SDK, Terraform provider and Go quickstart modules name
  `toolchain go1.26.10`. Their minimum `go` versions are unchanged; the
  directive only applies when the module itself is the main module.

### Breaking - Platform licensed under the Orchestrum Personal Use License 1.0; SDKs stay Apache-2.0
- Grantex now has two licences; [LICENSING.md](LICENSING.md) lists the
  directories. The SDKs and client packages in `packages/`, and `examples/`,
  stay Apache-2.0: open source and free for any use, including commercial use.
- From 21 October 2026, the rest of the repository (the Grantex platform),
  including all updates, is licensed under the Orchestrum Personal Use License
  1.0 ([LICENSE](LICENSE), SPDX `LicenseRef-Orchestrum-Personal-Use-1.0`),
  licensor Orchestrum Technologies LLP. That covers the auth service and
  developer portal (`apps/`), the protocol specification text, documentation,
  website and tooling. Only an individual using these parts for their own
  personal purposes is free. Every organisation (companies, firms, sole
  proprietors' businesses, charities, schools, universities, research bodies
  and government) needs prior written permission from Orchestrum Technologies
  LLP in a signed agreement, including for evaluation, testing, pilots,
  internal use, hosting, resale and embedding, paid or free
  ([COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)). Commercial use of the
  hosted services needs an agreement too, even through the open SDKs. There is
  no opt-out. To keep running the server in an organisation without an
  agreement, stay on a release published before that date; the SDKs are
  unaffected.
- This replaces the PolyForm Noncommercial License 1.0.0 that was on `main`
  for these parts earlier on 21 October 2026; no release used it.
- Releases published before 21 October 2026 remain available under the terms
  they were released with.
- [TRADEMARKS.md](TRADEMARKS.md): "Grantex" and "AgenticOrg" and their logos are
  trademarks of Orchestrum Technologies LLP. Commercial use of the names,
  logos, hosted services or brand needs prior written approval, including with
  the Apache-licensed SDKs and earlier versions.
- The interoperability test vectors in `spec/examples/` and the
  `spec/*.schema.json` files, which the SDKs use, are Apache-2.0 as well
  ([spec/examples/LICENSE](spec/examples/LICENSE)).
- Packages: every package now ships the Apache LICENSE, including the 14 that
  had none. `grantex-strands` (Python) moves from MIT to Apache-2.0, like the
  other packages. Package NOTICE files and READMEs state Apache-2.0 and point
  to the separate server licence.
- Server and docs: SPDX headers outside `packages/` read
  `LicenseRef-Orchestrum-Personal-Use-1.0`, as do the `apps/auth-service`,
  `apps/portal` and `apps/mpp-demo-service` package metadata and
  `release-status.json` (which adds `licenseName`, `licenseUrl` and
  `sdkLicense: Apache-2.0`); the OpenAPI `info.license` names the licence and
  links the root LICENSE. Third-party files (RFC 8785 test vectors, copied
  UCP and ACP JSON Schemas, IETF Internet-Draft texts) keep their own licences;
  see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- [CONTRIBUTING.md](CONTRIBUTING.md) has a contribution licence that lets
  Orchestrum Technologies LLP license contributions, including commercially.
- The documentation site has a Licence page, and the commercial licensing,
  terms of service, DPA, ownership and introduction pages are updated. The
  canonical definition now mentions "open-source SDKs and a source-available
  server".
- Removed the 12 October 2026 transition draft (`licensing/`) and its test,
  which no release adopted. `tests/scripts/licensing.test.mjs` checks the
  split: the approved Orchestrum Personal Use License 1.0 text (by hash) in the
  root LICENSE, Apache under `packages/` and `examples/`,
  `LicenseRef-Orchestrum-Personal-Use-1.0` SPDX headers and metadata on the
  platform, and the public statements.

### Changed - Re-implemented contributed code, behaviour unchanged
- `grantex-strands` (Python) has a new implementation of
  `create_grantex_tool`, `get_tool_scopes`, its errors and its offline claims
  reader, and a new test suite. The public API, error messages and checks are
  unchanged; the earlier suite passes against the new code.
- The `audit-dashboard` and `token-expiry-refresh` TypeScript examples, their
  READMEs and documentation pages are rewritten. They make the same API calls
  in the same order; the printed report wording is new.
- The portal error boundary's "Go to Dashboard" handler and its test, and the
  consent-bundle list response assertions, are rewritten with the same
  behaviour.

### Changed - OACP documentation matches what is merged, deployed and turned on
- The OACP runtime launch closure PRD has a 2026-10-20 status: what Phases 1
  to 5 merged and deployed, and what is not yet turned on in production (no
  OACP issuer key, `OACP_STATUS_LIST_PUBLIC_ENABLED` off, AgenticOrg's
  arbiter, ledger and checkout work still in review). The operator runbook
  gains the production turn-on order (first issuer key, then the public
  status list, then AgenticOrg), a flag table and checks for the protocol
  surfaces, settlement receipts and key directory.
- The OACP overview, truth inventory, AgenticOrg integration guide,
  merchant configuration, POS bridge, protocol adapter, launch readiness and
  provider boundary pages, the adapter mappings guide and the end-user flow
  describe signed artifacts, mandates and the UCP / ACP / AP2 surfaces instead
  of the removed preview adapters, and say what each flag does when on and
  off. The signed `protocol_adapter` payload's earlier `*_style` surface labels
  are explained as kept labels, not routes.
- SDK, conformance, x402, MPP, mcp-auth and agent-httpsig READMEs mark the
  OACP and network-identity additions as unreleased source, note the status
  list dependency, and document the token-binding helpers and the refusal of
  `policy_arbiter` decision grants by human verifiers.
- Earlier OACP blog posts carry a dated update note, and the new OACP
  explainer post separates what Grantex has deployed from AgenticOrg work in
  review. C6W, C6X and C6Y internal reports are marked historical.

### Fixed - OACP canonical JSON keeps a member named `__proto__`
- `stripUndefinedMembers` (used by `canonicalizeOacpPayload` and the OACP
  payload hash) copied members by assignment, so a member named `__proto__`
  replaced the copy's prototype and was dropped from the canonical bytes.
  It is now kept as an ordinary member, as RFC 8785 and the Python verifiers
  do. No issued payload uses that member name.

### Added - Suspension of OACP mandates and artifacts (status 2)
- `POST /v1/commerce/oacp/mandates/{jti}/suspend` and `/reinstate`, and
  `POST /v1/commerce/oacp/artifacts/{artifact_id}/suspend` and `/reinstate`,
  set the Token Status List entry to SUSPENDED (2) or back to VALID
  (draft-ietf-oauth-status-list section 7.1). Platform admin, or the service
  token with the new route scopes `commerce.oacp.mandates.suspend` /
  `commerce.oacp.artifacts.suspend`; tenant operators cannot suspend.
  Verifiers refuse `mandate_suspended` / `artifact_suspended` meanwhile;
  issuance under a suspended parent is refused `parent_mandate_suspended`.
  Revocation stays final: a suspended item can be revoked, a revoked one
  cannot be suspended or reinstated (409). Mandate suspensions are audited
  (`oacp.mandate.suspended`, `oacp.mandate.reinstated`). Migration
  `135_oacp_mandates.sql` adds `suspended_at` and `suspension_reason` to
  `oacp_mandates` and `oacp_artifacts`. New endpoints, enabled behind
  authentication.

### Changed - No placeholder values in signed OACP artifacts (breaking, signed content)
- `mandate_capability` no longer carries `offline_pos_evidence_ref:
  "pos:provider_or_simulator:handoff_or_receipt:pending:redacted"`, a value
  that looked like evidence; it states `offline_pos_evidence_status:
  "unverified"` instead, as `mandate_capability_status` does without capability
  evidence (G43).
- `protocol_adapter` `adapter_surfaces` names `ap2_payment_mandate` instead of
  `ap2_style_payment_mandate_evidence`, now that signed AP2-mapped mandates
  exist. The other adapter members are unchanged.
- No opt-out: AgenticOrg reads neither member (its launch check uses its own
  surface list).

### Added - Go SDK OACP mandate verifier
- `grantex.VerifyOacpMandate`, `CheckOacpMandateChain`, `OacpCheckoutHash`
  and `OacpMandateHash` in the Go SDK, mirroring `verifyOacpMandate` (order,
  refusal codes, fail-closed status list, repeated JSON member names refused)
  and running both shared mandate vector files.

### Fixed - Mandate verifier refuses repeated JSON member names
- The auth-service mandate verifier now refuses a header or claims set that
  repeats a member name (at any depth) as `mandate_malformed`, as the SDKs
  already did; before, `JSON.parse` silently kept the last value. New shared
  cases in `spec/examples/oacp/oacp-mandates-v1-extra.json` (own synthetic
  key, generated by `gen-mandates-extra.mjs`), run by the auth service and
  the TypeScript, Python and Go verifiers.

### Added - Commerce audit events for OACP mandates
- Every mandate issuance, refusal and revocation writes `oacp.mandate.issued`,
  `oacp.mandate.refused` or `oacp.mandate.revoked` to `commerce_audit_events`
  (`resource_type` `oacp_mandate`), in the same transaction as the
  `oacp_mandates` row and, for revocation, the status-list change. A refusal
  that names no known commerce tenant is recorded in `oacp_mandates` only.
  Issue responses carry `audit_event_id`; refusals carry
  `error.audit_event_id`.

### Added - OACP mandate verifiers in the SDKs (G41)
- `@grantex/sdk`: `verifyOacpMandate`, `checkOacpMandateChain`,
  `oacpCheckoutHash`, `oacpMandateHash` and the mandate constants. The
  verifier mirrors the auth service in order and refusal codes, reads the
  Token Status List through `createOacpStatusListFetcher` (fail closed), and
  accepts a status the caller already read.
- `grantex` (Python): `grantex.oacp.verify_oacp_mandate`,
  `check_oacp_mandate_chain`, `oacp_checkout_hash`, `oacp_mandate_hash`.
- Both run every case of `spec/examples/oacp/oacp-mandates-v1.json`.

### Changed - `mandate_capability` carries provider capability evidence, not a placeholder (G43, breaking)
- The C6Z authority request accepts a top-level `mandate_capability_evidence`:
  the redacted result of AgenticOrg's provider capability verifier. It holds
  `schema_version` `oacp.mandate_capability_evidence.v1`, `evidence_id`,
  tenant, merchant, `provider`, `provider_environment`, `result_status`,
  `external_validation_performed`, `rails`, `caps`, `token_types`,
  `verified_at`, `expires_at`, `redacted_evidence_ref` and `evidence_hash`.
  The object is closed and must hold no secrets. Grantex binds it into the
  signed `mandate_capability` artifact (`mandate_capability_evidence` plus an
  `evidence_object_hash`, and `mandate_capability_ref` = the redacted
  reference) with `mandate_capability_status` `verified`, or `unavailable`
  for any other provider result. Invalid, stale, out-of-scope or placeholder
  evidence is refused as `mandate_capability_evidence_invalid`.
- Breaking, signed content: without evidence the artifact now says
  `mandate_capability_status: "unverified"` (was
  `provider_owned_verification_required`) and carries no
  `mandate_capability_ref`. The placeholder
  `provider:mandate_rail:capability:pending:redacted`, which looked like
  evidence, is gone. No opt-out: AgenticOrg reads neither member.
- `GET /v1/commerce/oacp/ucp-profile` emits `dev.ucp.shopping.checkout` (and
  so `order`) only while the live `mandate_capability` artifact is
  `verified`; otherwise it is withheld as `mandate_capability_unverified`.

### Added - OACP Intent, Cart and Payment mandates (G41, G45, G46)
- `POST /v1/commerce/oacp/mandates/intent`, `/cart` and `/payment` issue
  mandates as ES256 JWTs (`typ` `oacp-intent-mandate+jwt`,
  `oacp-cart-mandate+jwt`, `oacp-payment-mandate+jwt`). They are signed by the
  OACP issuer key (`oacp-` kid in `/.well-known/jwks.json`; a retired key stays
  published while any mandate it signed is unexpired). The claims carry AP2
  v0.2 member names: `checkout_hash` = b64url SHA-256 of the RFC 8785 checkout,
  `transaction_id`, `checkout.allowed_merchants` / `payment.amount_range`
  constraints, `cnf` with the buyer agent key, `payee`, and a `token_binding`
  in the role of `payment_instrument`. They also carry `presence`, `amr`,
  `passport_ref` and `consent_ref`. Decision and mapping table:
  `docs/guides/oacp/mandates-decision.mdx` (plain JWT chosen; AP2 v0.2 SD-JWT
  VCs and W3C VC 2.0 not chosen).
- Every issuance verifies a checkout Commerce Passport in payment-affecting
  mode and its consent. It refuses, and records the refusal in
  `oacp_mandates` without a token, on any of: amount above the passport or
  intent cap, inactive consent, chain mismatch, expired or revoked parent,
  `human_not_present` under a `human_present` consent, card data, or an
  unknown rail.
- G45 (a Grantex extension, not part of AP2 or Verifiable Intent): a
  `human_present` cart is issued only with a WebAuthn assertion that is
  user-verified, made by a passkey the buyer registered, and whose challenge
  is the cart's `checkout_hash`. It is verified with
  `lib/webauthn-evidence.ts`, kept as a `GrantexWebAuthnAssertion`, and named
  in the `webauthn` claim. One assertion backs one mandate.
- G46: every mandate is on the OACP Token Status List, with the entry
  allocated in the issuing transaction.
  `POST /v1/commerce/oacp/mandates/{jti}/revoke` sets the mandate and every
  mandate issued under it to INVALID (final, idempotent).
  `POST /v1/commerce/oacp/mandates/verify` verifies any of the three, status
  included.
- Service-token route scopes: `commerce.oacp.mandates.intent.issue`,
  `.cart.issue`, `.payment.issue`, `commerce.oacp.mandates.verify`,
  `commerce.oacp.mandates.revoke`. New endpoints, enabled behind
  authentication. Migration `135_oacp_mandates.sql` adds `oacp_mandates`.
  Shared verifier vectors: `spec/examples/oacp/oacp-mandates-v1.json`
  (generated by `gen-mandates.mjs` with a discarded synthetic key).

### Fixed - Commerce passport public keys stored as JSON strings
- Auto-generated commerce passport keys stored their public JWK as a JSON
  string inside jsonb (`JSON.stringify(jwk)` sent to a jsonb parameter is
  encoded again by postgres.js). Verification of passports signed by such a
  key failed (`JWK must be an object`), and the JWKS published a string. The
  key is now written with `sql.json`, readers accept either form, and
  migration `135_oacp_mandates.sql` rewrites existing string rows as objects.

### Breaking - Unsigned AP2-style evidence preview removed (G42)
- `GET /v1/commerce/merchants/{merchant_id}/ap2-evidence-preview` is removed
  (now 404) with `lib/commerce/ap2-evidence-preview.ts`, its OpenAPI path and
  `Ap2EvidencePreview` schema, its tests, and its two C6Oa preview-conformance
  fixtures (corpus now 4 fixtures, 2 surfaces, 56 scans). It returned unsigned
  AP2-shaped evidence that no relying party could verify. The signed
  PaymentMandate at `POST /v1/commerce/oacp/mandates/payment` replaces it. No
  opt-out: the preview proved nothing and was sandbox-only.

### Added - Presence mode and `amr` on the consent record and Commerce Passport (G44)
- `POST /v1/commerce/passports/consent-requests` accepts `presence`
  (`human_present` | `human_not_present`, default `human_not_present`), the
  AP2 human-present / human-not-present modes: `human_present` means every
  cart is confirmed with the buyer's passkey, `human_not_present` that the
  buyer delegated purchases within the consented caps. The consent page and
  its JSON view show it, and it joins the payload whose hash the buyer
  approves. Approval records `amr: ["consent", "otp"]` on the consent record.
- Commerce Passports carry `presence` and `amr` claims copied from the
  consent; `commerce_passports` stores both. Verifiers read a passport or
  consent row from before this change as `human_not_present` with no methods
  (the stricter mode). Migration `135_oacp_mandates.sql` adds the nullable
  columns. No human step is added: presence is chosen when consent is
  requested, and AgenticOrg applies its stricter not-present rule set.

### Added - RSA-PSS (`rsa-pss-sha512`) for agent request signatures; `grantex-agent-httpsig` 0.2.0 (unreleased) (G60, G49)
- `@grantex/agent-httpsig` and `grantex-agent-httpsig` sign and verify RFC 9421
  section 3.3.1 `rsa-pss-sha512` (RSASSA-PSS, SHA-512, MGF1 SHA-512, 64-octet
  salt) with RSA JWKs of at least 2048 bits, under the `tap` and `web-bot-auth`
  profiles and for TAP body objects (`PS512`). RFC 7638 thumbprints cover RSA
  keys. The grantex profile is unchanged: it signs and verifies P-256 and
  Ed25519 only, and refuses an RSA key (`key_mismatch`).
- The shared vectors now verify the RFC 9421 RSA-PSS examples (sections 3.2,
  B.2.1, B.2.3) with the Appendix B.1.2 public key (verification only, since
  PSS is randomized) and include the RFC 7638 section 3.1 RSA thumbprint.
- `grantex-agent-httpsig` is version 0.2.0, unreleased (still marked
  `Private :: Do Not Upload` until it is published). `grantex-verifier` now
  pins `grantex-agent-httpsig==0.2.0`; the `grantex` profile it uses is
  unchanged.
- G50 is partly closed: the registry key directory carries the registry's
  platform-key countersignature; per-key directory response signatures need
  agent-held keys and remain future work.

### Added - x402 and MPP settlement receipts as OACP commitment evidence; the MPP 402 challenge flow (G59)
- `POST /v1/commerce/oacp/commitment-evidence/settlement-receipts` (AgenticOrg
  service token, new scope `commerce.oacp.commitment_evidence.write`, tenant
  allowlist of the C6Z route) binds a successful x402 settlement
  (SettlementResponse of `PAYMENT-RESPONSE`, optionally naming the
  authorizing GDT `jti`) or an MPP `Payment-Receipt` to a commitment as a
  signed OACP `commitment_evidence` artifact on the OACP status list:
  `commitment_type: "settlement_receipt_reference"`, the artifacts relied on
  (issued, unrevoked, same tenant and merchant), the receipt's SHA-256 over
  RFC 8785, network or method, transaction or reference; never the payer.
  Receipts are unsigned, so the artifact records
  `receipt_verification: "reported_not_verified_by_grantex"`. Idempotent per
  commitment (409 `commitment_receipt_conflict` for another receipt); a failed
  settlement is 422 `settlement_not_successful`. No payment is executed.
- `@grantex/mpp` implements the "Payment" HTTP authentication scheme
  (draft-ryan-httpauth-payment-01): `WWW-Authenticate: Payment` challenges
  with the stateless HMAC-bound id, `Authorization: Payment` credentials and
  their checks (realm, method, expiry, body digest), `Payment-Receipt`, RFC
  9457 problem details, and the `requirePayment` Express middleware (the
  payment method's proof is verified by the integrator's verifier).
- Correction to the program's naming: MPP has no `Payment-Signature` header.
  `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` are x402 v2's
  headers, which `@grantex/x402` already speaks; it now also reads the
  settlement receipt (`readSettlementResponse`, v2 and v1) and shapes it for
  commitment evidence (`settlementReceiptEvidence`).

### Added - KYA tier claim on the Agent Passport, mapped from trust marks (G54)
- `POST /v1/passport/issue` adds `credentialSubject.kyaTier`
  (`{tier, trustMarks, mappingVersion}`) when the new flag
  `AGENT_PASSPORT_KYA_TIER_ENABLED` is on (default off) and the
  operator-configured `AGENT_PASSPORT_KYA_TIER_MAP` maps the agent's counted
  registry trust marks to a tier. The table is empty by default, pending the
  card networks' and wallet schemes' KYA specifications; Grantex defines no
  tiers and passes the label through. A table that does not parse refuses
  issuance instead of issuing without the claim.
- `@grantex/mpp` `verifyPassport` returns the signed `kyaTier` and refuses a
  malformed one (`MALFORMED_CREDENTIAL`).

### Changed - Verifiable Intent documentation says what is implemented (G53)
- `docs/features/verifiable-credentials.mdx` replaces the Verifiable Intent
  table with an exact account: OACP mandates (Intent, Cart, Payment mandate
  JWTs mapped to the AP2 v0.2 member names) and passkey evidence for
  human-present cart mandates are what Grantex implements toward Verifiable
  Intent; Verifiable Intent's layered SD-JWT credentials (L1/L2/L3), open
  mandates, the card credential and any Mastercard certification or Agent Pay
  integration are not implemented. `docs/features/sd-jwt.mdx` and
  `docs/integrations/overview.mdx` no longer claim Verifiable Intent
  compatibility and point to that section.

### Added - Scheme token binding on the payment capability (G52)
- New shared type `{scheme, token_ref, agent_id, merchant_scope, limits}`
  (`SchemeTokenBinding`, `parseSchemeTokenBinding`,
  `checkTokenBindingWithinCapability`) in `@grantex/sdk` and the auth service
  (`lib/commerce/scheme-token-binding.ts`; a test keeps the two equal).
  Schemes `visa`, `mastercard`, `upi_autopay`, `provider_token`; `token_ref` is an
  opaque reference and an account-number-like value is refused; limits are
  integer minor units with an ISO 4217 currency and an optional expiry.
- The OACP `mandate_capability` artifact may carry it as `token_binding`;
  schema validation refuses (`token_binding_invalid`) a binding that does not
  parse or does not sit inside the capability (buyer agent, merchant scope,
  currency, cap, expiry). A capability without one validates as before.
  Grantex never executes a binding.

### Added - Scheme agent ids on registry attestations, published in the registry manifest (G51)
- Behind the new flag `REGISTRY_SCHEME_AGENT_IDS_ENABLED` (default off), an
  accredited issuer's agent attestation may carry `scheme_agent_ids`: 1 to 8
  `{scheme, agent_id}` objects with `scheme` `visa_tap` or
  `mastercard_agent_pay`. The identifiers are opaque, scheme-scoped strings:
  neither scheme publishes a format, so the registry stores them verbatim
  and never parses them. Off, the member is refused as unknown exactly as
  before; on a provider attestation it is refused.
- Stored in `registry_attestations.scheme_agent_ids` (migration
  `136_agent_network_identity.sql`, GIN index). `GET /v1/registry/agents?scheme=&scheme_agent_id=`
  finds the one agent an accepted attestation names with that pair; counted
  attestations show their `scheme_agent_ids` in the lookup answer.
- `/.well-known/agent-registry.json` names the schemes
  (`scheme_agent_ids: [{scheme, id_format: "opaque"}]`) and the
  `agent_by_scheme_agent_id` lookup template while the flag is on; the
  manifest is unchanged while it is off. `spec/attestation-1.0.md` documents
  the member.

### Added - Registry HTTP Message Signatures key directory and Signature-Agent (G50)
- `GET /.well-known/http-message-signatures-directory`
  (draft-meunier-webbotauth-httpsig-directory-00), media type
  `application/http-message-signatures-directory+json`, behind the new flag
  `HTTP_SIGNATURE_DIRECTORY_ENABLED` (default off; public and
  unauthenticated when on, rate limited, CORS-open). It lists the usable
  P-256 and Ed25519 keys (active, or rotated within their overlap; never
  pending, unproven or compromised) of active agents whose developers opted
  in, with `kid` = RFC 7638 thumbprint, `use`, `nbf`, `exp`,
  `Content-Digest` and `Cache-Control: public, max-age=300`.
- The registry does not hold agent private keys, so it cannot add the
  per-key response signatures the draft recommends. It signs the response
  once with the platform key over `"@authority";req` and `content-digest`
  with `tag="grantex-registry-directory"` (kid from `/.well-known/jwks.json`).
- New developer route `PUT /v1/agents/:id/http-signature-directory`
  (`{published: boolean}`, audited as `grantex.agent.http_signature_directory`).
  Migration `136_agent_network_identity.sql` adds
  `agents.http_signature_directory` (default false).
- `@grantex/agent-httpsig` / `grantex-agent-httpsig`: directory build, per-key
  response signing and verification (keys without their own valid signature
  are ignored), and `combineSignatures` / `combine_signatures` to send a
  grantex and a web-bot-auth signature (with `Signature-Agent`) on one request.

### Added - Visa TAP header profile, body objects and the Grantex consent record object (G49)
- `@grantex/agent-httpsig` / `grantex-agent-httpsig`: builders and a checker
  for the TAP `agenticConsumer` and `agenticPaymentContainer` body objects,
  bound to the `tap` profile signature's nonce and keyid. A failed consumer
  object is reported; a failed payment container is never usable for payment
  (fail closed, also when its key cannot be found).
- The objects' body placement and signature canonicalization are not
  confirmed by the published TAP specification; both are configurable, with
  RFC 8785 JCS and top-level `agenticConsumer` / `agenticPaymentContainer`
  members as documented defaults. ES256 and EdDSA only.
- `buildGrantexConsentRecord` / `build_grantex_consent_record`: the
  `grantexConsentRecord` object (Grantex extension) from a granted, unexpired
  commerce consent, bound to the message nonce, without any principal
  identifier; refuses a consent that is not granted, has no scopes or has
  expired.
- New shared vectors `spec/examples/agent-httpsig-profile-vectors.json`
  (deterministic Ed25519, synthetic): both libraries reproduce the TAP and
  Web Bot Auth signatures and the body objects byte for byte.

### Added - Profile-driven agent request signatures: Grantex, Visa TAP, Web Bot Auth (G60)
- `@grantex/agent-httpsig` and `grantex-agent-httpsig` add
  `signWithProfile` / `verifyWithProfile` (`sign_with_profile` /
  `verify_with_profile`): one RFC 9421 signer and verifier whose tag, covered
  components, window, nonce rule and keyid rule come from the profile named:
  `grantex` (the default: `sign()` / `verify()` unchanged, the shared vectors
  pass through both paths), `tap` (Visa Trusted Agent Protocol:
  `agent-payer-auth` or `agent-browser-auth`, at least `@authority @path`,
  `expires - created` at most 8 minutes, `alg`, a nonce equal across the
  message's signatures and refused when seen in the last 8 minutes, an opaque
  key-store `keyid`) and `web-bot-auth` (draft-ietf-webbotauth-httpsig-protocol-00:
  `tag="web-bot-auth"`, `@authority` or `@target-uri` plus
  `"signature-agent";key=...`, the `Signature-Agent` Dictionary with
  `directory` / `jwks_uri` / `cimd` types, thumbprint `keyid`, keys resolved
  by the (Signature-Agent URL, keyid) pair, at most 24 hours).
- The signature base implements the RFC 9421 component parameters `key`
  (section 2.1.2) and `req` (section 2.4) and the derived component
  `@target-uri` (section 2.2.2), with the RFC's examples as tests. Other
  component parameters still fail.
- No behaviour change for existing callers: `sign()`, `verify()` and their
  exports are untouched; the new profiles are opt-in by name.

### Added - Merchant opt-in to public discovery on C6Z issuance (G17 enabler)
- The C6Z authority request may set `public_discovery_requested: true` (with
  `no_public_discovery_enablement` false or absent; `no_payment_execution: true`
  stays mandatory), `namespace_attestation_ref` and `serving_host`. Grantex then
  issues `public_discovery_state` with `public_discovery_state: "enabled"`,
  `public_discovery_publication_allowed: true`, the attestation ref and serving
  host in the signed payload, and `public_discovery_publication` removed from
  that artifact's blocked capabilities, only when the new flag
  `OACP_PUBLIC_DISCOVERY_ISSUANCE_ENABLED` is on (default off), the tenant is
  on `COMMERCE_C6Z_AUTHORITY_SERVICE_TENANTS`, and both attestation members
  are present. Otherwise the artifacts are issued disabled as before, with a
  `public_discovery_withheld_reason`. A request without the opt-in issues the
  same payload as before. A malformed opt-in is refused
  (`public_discovery_request_invalid`). `no_public_discovery_enablement` in the
  issuance result is `false` when enabled.
- `GET /v1/commerce/oacp/ucp-profile` sets `publication_allowed` only from an
  enabled, attested `public_discovery_state` artifact and only when the
  `rest_endpoint` host equals the attested `serving_host`; it echoes them in
  `public_discovery`.

### Added - ACP order events for Grantex orders (G37)
- `GET /v1/commerce/oacp/acp/orders/{order_id}/event?tenant_id&permalink_base`
  maps a Grantex order (`commerce_orders`) and its handoffs to the ACP
  2026-04-17 `WebhookEvent` body: `order_create` for an order never changed and
  without handoffs, otherwise `order_update` (or `event_type`), with the full
  order snapshot (`type: order`, `checkout_session_id` = the ACP session given,
  else the Grantex cart, else the payment intent; `permalink_url`; `status`
  mapped from the Grantex status; line items; totals; fulfillments from
  fulfillment / delivery handoffs with a known method; refund / return
  adjustments). No buyer, agent, audit or provider identifiers are emitted;
  unknown prices are omitted. Tenant-scoped reads; another tenant's order
  answers 404; an order without a checkout reference answers 409. Service token
  route scope `commerce.acp.order_events.read`. Validated against the saved
  ACP webhook and order schemas. Trailing slashes of `permalink_base` are
  stripped in linear time (no backtracking regular expression on the
  caller-supplied value).
- `acpMerchantSignature` / `verifyAcpMerchantSignature`
  (`apps/auth-service/src/lib/commerce/acp-order-events.ts`) implement
  `Merchant-Signature: t=<unix>,v1=<hex HMAC-SHA256>` with the 300 s receiver
  window; shared vectors in `spec/examples/acp/merchant-signature-v1.json`
  (synthetic secret). Grantex sends no outbound webhooks: the merchant runtime
  signs and delivers.

### Added - ACP delegate-payment allowance from the Commerce Passport cap (G35)
- `POST /v1/commerce/oacp/acp/delegate-payment-allowance` verifies a checkout
  Commerce Passport in payment-affecting mode (online revocation check, fails
  closed with 503) for the body's tenant and optional merchant, and returns the
  ACP 2026-04-17 delegate-payment `allowance` (`reason: one_time`,
  `max_amount` = the passport cap in minor units, lowercase `currency`,
  `checkout_session_id`, `merchant_id`, `expires_at` = the passport expiry),
  `risk_signals` (empty: Grantex computes no `card_testing` score), a
  string-only `metadata` map and the `authority` checks. A requested `amount`
  above the cap, a browse passport, a passport without
  `commerce:payment.initiate` or without a cap is refused. Grantex never
  handles card data: a body with any payment-method member is refused 422
  `card_data_refused`. Every issue and refusal is written to
  `commerce_audit_events` (`acp.delegate_payment_allowance.issued` /
  `.refused`); the allowance is returned only after it is recorded. Service
  token route scope `commerce.acp.delegate_payment_allowance.issue`.
- FINDINGS G-137 and `spec/verification.md` section 7.8 record that the ACP
  allowance is now rendered by the auth service and schema-validated; the
  verifier libraries still render nothing, so G-137 stays open.

### Added - Buyer identity linking and ACP scopes on `@grantex/mcp-auth` (G24, G36)
- `commerce.ucpIdentityLinking` offers the six well-known UCP
  identity-linking scopes (`dev.ucp.shopping.checkout:manage`, `cart:manage`,
  `order:read`, `order:manage`, `catalog.search:read`, `catalog.lookup:read`)
  for UCP 2026-04-08 or 2026-08-25; `commerce.acpDelegatedAuthentication`
  offers the Grantex extension scopes `dev.grantex.acp.checkout:manage`,
  `dev.grantex.acp.delegate_authentication:manage` and
  `dev.grantex.acp.order:read` (ACP defines no OAuth scopes). With `commerce`
  set, an undefined `dev.ucp.*` or `dev.grantex.acp.*` scope is refused at
  start-up and the metadata carries `grantex_extensions.commerce`. Servers
  without `commerce` are unchanged.
- `TokenIssuedEvent` gains `subject` and, on code exchange, `principalId`, so a
  merchant records the (`iss`, `sub`) to merchant-account link at issuance.
  The flow and token claims are in `packages/mcp-auth/README.md`.

### Breaking - UCP-style and ACP-style preview routes removed (G18)
- Removed `GET /v1/commerce/merchants/{merchant_id}/ucp-capability-profile-preview`
  (C6K), its Grantex-private namespace `dev.grantex.commerce.discovery.preview`,
  and `GET /v1/commerce/merchants/{merchant_id}/acp-checkout-shape-preview`
  (C6L), with their OpenAPI schemas, tests and the matching surfaces of the
  internal C6Oa preview conformance fixtures, validator and gate (now 6
  fixtures, 3 surfaces, 72 scans). Both now answer 404. No SDK or portal page
  called them. Migrate to `GET /v1/commerce/oacp/ucp-profile` (below); the
  schema.org JSON-LD and AP2-style evidence previews are unchanged. No opt-out:
  the preview shapes used free-text capability names that no UCP or ACP client
  accepts.

### Added - UCP business profile from issued OACP artifacts (G18)
- `GET /v1/commerce/oacp/ucp-profile` renders the `ucp` member of a UCP
  business profile at `2026-04-08` (default) or `2026-08-25` for a merchant /
  seller-agent scope: `dev.ucp.*` names only, every entry at the profile's
  `ucp.version`, `spec` / `schema` on ucp.dev for that release, `services` and
  `payment_handlers` always present. A capability (catalog search / lookup,
  cart, checkout, order, identity linking) is rendered only when the host lists
  it in `served` and every OACP artifact family that backs it is issued,
  unrevoked and unexpired; the rest are returned in `withheld` with the reason.
  Identity-linking `config.scopes` keeps only scopes of rendered capabilities.
  Also returns `source_artifacts`, `valid_until` and `publication_allowed`.
  Authenticated with the AgenticOrg service token (new route scope
  `commerce.oacp.ucp_profile.read`, tenant allowlist), an operator of the
  tenant, or the platform admin. Validated in tests against the saved UCP
  schemas (`apps/auth-service/tests/fixtures/protocol-schemas/`).

### Added - Tamper-evident wallet ledger (G16)
- `wallet_ledger_entries` gains `chain_seq`, `prev_hash` and `entry_hash`
  (migration `134_commerce_ledger.sql`): a `BEFORE INSERT` trigger chains every
  entry per wallet under a per-wallet advisory lock, on every insert path, and
  overwrites any caller-supplied value; a unique `(wallet_id, chain_seq)` index
  backstops forks. Existing entries are backfilled per wallet in
  `(created_at, id)` order. Additive, so not behind a flag: no existing
  response changes, and every insert site already holds the wallet row lock.
  The migration takes an exclusive lock on `wallet_ledger_entries` while it
  backfills.
- `GET /v1/admin/prepaid-wallets/{walletId}/ledger/verification` (service
  administrator) and `GET /v1/principal/prepaid-wallets/{walletId}/ledger/verification`
  (wallet owner) recompute a wallet's chain and list every edited, deleted,
  inserted or reordered entry.

### Added - Audit witness checkpoints (G16)
- `POST /v1/audit/witness-checkpoints`, authenticated with the AgenticOrg
  internal service token, stores an AgenticOrg audit chain head and answers
  `{witness_id, countersignature}`: a compact JWS (`typ`
  `audit-witness+jwt`, platform key, `kid` in the JWKS) over the head and
  `witnessed_at`. Idempotent on (source, tenant_ref, chain, head_seq,
  head_hash); a different hash for a witnessed position is refused with 409
  `WITNESS_FORK`, recorded in `audit_witness_forks`, and answered with the
  stored witness as evidence. `GET /v1/audit/witness-checkpoints?source&tenant_ref`
  reads heads and forks back. Tables are append-only (migration 134).

### Added - OACP arbiter decision ledger (G16)
- `POST /v1/commerce/oacp/arbiter-decisions`, authenticated with the AgenticOrg
  internal service token and tenant allowlist of the C6Z authority route,
  records every policy-arbiter decision append-only in
  `commerce_arbiter_decisions` (migration `134_commerce_ledger.sql`),
  idempotent on `decision_id` (a different body is refused 409). An `allow`
  is answered with a decision grant in the new machine profile
  (`spec/decision-grant.md` section 10: `approver_auth: "policy_arbiter"`,
  `amr` from the evidence, no `acr`, `dwell_ms: 0`, hex `action_hash`, at most
  ten minutes), signed with the platform key and verifiable with the existing
  JWKS. A `refuse` is recorded and nothing is minted.
- Human decision-grant verification refuses a `policy_arbiter` grant as
  `malformed`: the auth service's consumption endpoints and both SDKs'
  `verifyDecisionGrant(s)` / `verify_decision_grant(s)` (and so `enforce()` and
  `grantexDecisionVerifier`). Shared vectors added to
  `spec/examples/decision-grant/verification.json`. No human-issued grant ever
  carries that value, so existing grants verify as before.
### Added - Signed, persisted and revocable OACP artifacts (G1-G4)
- OACP artifacts are signed with an ES256 detached JWS (RFC 7515 Appendix F,
  typ `oacp-artifact+jws`) over the RFC 8785 envelope without `signature`,
  and verified in a fixed eight-step order with fixed refusal codes
  (`lib/commerce/oacp-jws.ts`; shared vectors
  `spec/examples/oacp/oacp-artifact-jws-v1.json`). The template-string signer,
  the string-equality verifier and the fabricated `kid_c6z_internal_demo` key
  metadata are deleted (G1).
- DB-backed OACP issuer keys (`oacp-YYYYMMDD-<hex>` kids, private JWK
  encrypted and bound to the kid) published in `/.well-known/jwks.json`;
  retired keys stay published until every artifact they signed has expired
  (plus 600 s), revoked keys are withdrawn. Platform-admin routes:
  `GET /v1/commerce/oacp/issuer-keys`, `POST .../issuer-keys/rotate`,
  `POST .../issuer-keys/:kid/revoke`. No active key: issuance answers 503;
  `OACP_AUTO_GENERATE_ISSUER_KEY=true` creates one outside production (G2).
- Migration `133_oacp_issuer_keys_artifacts.sql`: `oacp_issuer_keys`,
  `oacp_artifacts`, `oacp_status_lists`, `oacp_status_entries`. Every issue
  and refusal is stored; internal routes `GET /v1/commerce/oacp/artifacts/:id`,
  `GET /v1/commerce/oacp/artifacts` (replay, `next_cursor`) and
  `POST /v1/commerce/oacp/artifacts/:id/revoke` accept the AgenticOrg
  authority service token for allow-listed tenants (G3).
- Every artifact carries `status.status_list` and an https
  `revocation_status_url` on an OACP Token Status List, served unauthenticated
  at `GET /status/oacp/:list` (`application/statuslist+jwt`, ttl 30 s) when
  `OACP_STATUS_LIST_PUBLIC_ENABLED=true` (default off). Revoking sets the entry
  INVALID and issues a signed `revocation` artifact; the `revocation` family
  TTL is now 24 hours instead of 0 (G4).
- `OACP_ALLOW_LOOPBACK_HTTP=true` (default off, ignored when `NODE_ENV` is
  production) lets a local stack whose `PUBLIC_BASE_URL` is
  `http://localhost:<port>` (or 127.0.0.0/8, `::1`) issue artifacts with an
  http status list URI on that loopback host, so the `oacp` conformance suite
  and the SDK verifiers' loopback mode can run end to end locally. Every other
  host still requires https (G8).

### Changed - C6Z authority route (breaking for artifact consumers)
- Artifacts now carry `issuer` = `JWT_ISSUER`, `schema_version`
  `oacp.artifact.v1`, a unique `oacp_art_<ULID>` id per issuance, a real
  `issuer_key_id` and a verifiable signature. Consumers that matched the old
  template signature or the `internal:oacp:` revocation URL must verify the
  JWS against the JWKS instead. There is no opt-out: the previous signature
  proved nothing.
- `now_iso` in the request body is ignored; artifacts are stamped with the
  issuer clock.
- An operator caller may issue only for its own commerce tenant (the platform
  admin for any); previously any operator could name any tenant.

### Fixed - OACP canonical JSON is RFC 8785 (G1)
- `canonicalizeOacpPayload` and `hashOacpPayload` use RFC 8785 (JCS) after
  removing absent members, instead of an order based on `localeCompare` that
  was not RFC 8785 and gave a different `payload_hash` from Python verifiers
  for member names such as `a_b`/`ab` or upper-case first letters. No OACP
  hash was stored before this change. Commerce idempotency hashing is
  unchanged. Shared vectors: `spec/examples/oacp/oacp-artifact-jws-v1.json`
  (synthetic test key; `gen.mjs` regenerates them).

### Removed - Unmounted OACP library helpers (G7)
- Delete the C6W4-C6W9 and C6X2 helpers from `oacp-trust-artifacts.ts`
  (adapter previews, commitment boundary, prepared envelopes, response
  reconciliation, eligibility packets, dry-run verifier, cached-artifact
  verifier) and their tests, including the C6X3-C6Y5 compatibility tests built
  on the cached-artifact verifier. No route, job or package called them, and
  the cached-artifact verifier accepted a caller-supplied `signature_verified`
  flag. Decision and the rejected alternative (mounting them behind the
  authority route): `docs/guides/oacp/library-helper-decision.mdx`.
### Added - OACP artifact verifiers in the SDKs (source only)
- `verifyOacpArtifact()` (TypeScript) verifies an OACP artifact
  (profile `oacp-artifact-jws-v1`): detached ES256 JWS over the RFC 8785
  canonical envelope, payload hash, pinned issuer and JWK Set key, timestamps,
  per-type TTL and expected scope, then the Token Status List entry
  (draft-ietf-oauth-status-list). Checks run in one fixed order with fixed
  refusal codes and pass every case of the shared vectors in
  `spec/examples/oacp/`. An unreachable, expired or unverifiable status
  list refuses the artifact with `revocation_status_unavailable`.
- JWK Set and status-list fetchers bound to configured issuer URLs: no
  redirects, bounded responses, https only (http on loopback when enabled),
  status lists cached for no longer than their `ttl`.
- `grantex.oacp.verify_oacp_artifact()` (Python, async) mirrors the
  TypeScript verifier: the same check order and refusal codes, every vector
  case, a fail-closed Token Status List check and `httpx.AsyncClient`
  fetchers with the same bounds. Status URIs with dot segments (also
  percent-encoded) are refused before any request.
- `VerifyOacpArtifact()` (Go) mirrors the same checks and codes on the
  standard library, with its own RFC 8785 canonicalizer, and
  `NewOacpJWKSFetcher` / `NewOacpStatusListFetcher` (redirects disabled,
  bounded bodies, five-second deadline, safe for concurrent use).
- `revocation` artifacts may live up to 24 hours (86400 s) in the verifier's
  per-type TTL table, matching the auth service's issuing TTL for that type.

### Added - `oacp` conformance suite (source only)
- `grantex-conformance --include oacp --suite oacp` checks issue, read-back
  and replay, the Token Status List, SDK verification and tamper refusal,
  revoke, the status flip to INVALID and the protocol adapter artifact against
  a live auth service. The internal service token comes from
  `GRANTEX_CONFORMANCE_INTERNAL_TOKEN`; `--oacp-issuer` and `--oacp-tenant`
  pin the issuer and tenant. `@grantex/sdk` is an optional peer dependency
  used by this suite only.
- The runner sets up its shared agent only when a selected suite uses it, so
  suites that do not need one make no agent calls.

### Changed - CERT-In security guidance
- Simplify the agent-security article with accessible workflows for scoped
  access, independent human decisions and revocation. Distinguish product
  mechanisms, opt-in source controls and operator-owned compliance duties.

### Added - Restricted agent deployment controls (source only)
- Opt-in gateway `restrictedEgress` with exact origin configuration and no
  redirect following on upstream and credential-reference requests. The
  TypeScript API transport also accepts `rejectRedirects: true` for API calls
  and event streams; compatibility defaults remain unchanged.
- Opt-in Helm ingress/egress NetworkPolicy with explicit destination ports,
  optional cluster DNS and no automatic service-account token mount. Requires
  an enforcing CNI and operator-selected destinations; not a Cloud Run policy.

### Fixed - Demo, CLI and release-test security boundaries
- Keep demo grant handoff in a bounded stdin pipe rather than a local file.
  Pin demo requests to their own loopback servers and reject redirects.
- Require an unambiguous HTTPS DPDP origin, with HTTP limited to loopback
  development. Reject malformed keys and redirects before forwarding data.
- Persist only validated release measurements and a locally generated run ID;
  report files are exclusive/private, not overwritten. The report uses
  `run_id` instead of `stop_id`; the server ID remains in the local test log.
- Refuse non-loopback targets for destructive release rehearsals. Preserve
  the Python source-origin check while using one SDK import style.

### Fixed - Dependency security and compatibility
- Refresh AI SDK patch dependencies and require Strands integration 0.2.2 in
  root installs. Exercise actual AI SDK argument parsing and audited tool
  execution, including invalid-input, missing-scope and authority denials.
- Bind the chatbot example's audit principal to its verified grant, use the
  configured auth service for JWKS, and demonstrate scope denial at execution.
- Refresh reviewed framework, service, test-tool and workflow dependencies.
- Require the patched MCP 1.x compatibility line for the Strands integration
  and root Python requirements, excluding vulnerable session-retention releases
  without suppressing the dependency audit. Package publication is separate.
- Keep CodeQL action revisions synchronized and group their future updates.
  Align dependency review with the existing permissive Python license policy.
- Keep automatic MCP version updates within the patched compatibility major;
  require explicit framework compatibility review before a major migration.

### Fixed - Marketing enquiry delivery
- Replace the separate form-vendor handoff with the shared SMTP-backed marketing
  intake. Require a durable receipt, omit browser credentials, preserve failed
  form input and keep a direct-email recovery path. This changes marketing
  contact handling only, not authorization or commerce transaction routing.

### Fixed - SAML callback documentation metadata
- Give the callback reference an explicit page title while retaining the same
  operation selector and description. Verify the rendered HTML separately from
  its machine-readable documentation output.

### Fixed - Documentation discovery and pilot enquiries
- Fill all 99 remaining missing or short navigable API/Go SDK descriptions,
  preserving operation selectors and document bodies. Require useful metadata
  across the public navigation in the documentation regression suite.
- Add bank, fintech and merchant evaluation paths and clarify the agent-runtime,
  delegated-authority and operational-source boundaries.
- Bound contact submission time, prevent duplicate pending requests, retain
  failed enquiries and provide a direct email recovery path without exposing
  provider errors or sending contact details as analytics event fields.
- Align the security report search title with its subject and add practical
  integration/author links without implying its project evidence was refreshed.

### Fixed - Agent authorization API discovery
- Add operation-specific search descriptions to 17 agent, authorization, grant
  and token reference pages. Preserve authentication, consent, delegation,
  revocation and expiry limits and unchanged OpenAPI method/path selectors.
- Add regressions for unique metadata and the documented authority boundaries.

### Documentation - existing-user commercialization policy
- Clarify that existing and new covered users require a commercialization
  agreement, with no account-age exemption. Self-use remains free of a software
  license fee; existing hosted customers transition through required contractual
  notice and acceptance. Prior Apache grants, release scope, billing and runtime
  are unchanged.

### Documentation - approved prospective licensing policy
- Add concrete candidate source-available license terms and an explicitly
  publication-approved, empty release-scope manifest for eligible future platform material.
  Preserve legacy grants and separate hosted/reseller/brand agreements.
- Publish the owner-approved self-use/commercial-agreement policy and quiet
  legal/footer links. No software release has adopted it; existing Apache-2.0 grants,
  contribution terms, package metadata, billing and runtime remain unchanged.

### Fixed - Documentation discovery integrity
- Give seven public disclosure and relying-party pages explicit search metadata
  and a single documentation-generated title, preserving their review caveats.
- Point migration-guide repository references to their actual source files rather
  than nonexistent documentation routes, with regression coverage for both cases.

### Fixed - Production E2E pacing
- Wait for the shared token issuance rate-limit window before principal-session
  tests. Keep the production limiter and test assertions unchanged, and add
  workflow regressions so a failed suite cannot be ignored.

### Fixed - Idle event stream startup
- Add the default-off `EVENT_STREAM_READY_ENABLED` flag to flush an initial SSE
  readiness comment after subscription setup. Hosted deployments explicitly
  enable it so the Events page does not wait for the 30-second heartbeat.
- Preserve the configured CORS/security response headers on opted-in streams,
  allowing the hosted dashboard to read its authenticated cross-origin stream
  without reflecting untrusted origins.
- Add real-HTTP startup regression coverage and make event E2E timeouts fail
  instead of silently accepting aborted connections. No SDK wire format changes.

### Fixed - Public commerce and documentation presentation
- Keep the commerce adapter comparison table within narrow mobile viewports.
- Remove duplicate document H1s from 38 public guides and articles;
  their documentation titles remain the page headings, with navigation-wide
  regression coverage.
- Add source-backed meta descriptions to the four credential API reference pages.

### Fixed - Dependency validation and runtime image hygiene
- Reconcile overlapping dependency updates and refresh local-package lockfile
  metadata so clean CI installs retain the requested versions.
- Exclude optional native TypeScript compiler peers from the auth-service runtime
  image while retaining compilation in its builder stage.
- Use patched Go 1.26.9 in validation, security audits and release workflows.
- Refresh the pinned auth image base to patched Alpine OpenSSL libraries and
  update the development-only fast-copy dependency to its fixed release.
- Patch transitive proxy-addr, source-map-js, sharp and MCP dependencies across
  affected lockfiles. Update the Terraform provider's HTTP/2 dependency to
  golang.org/x/net v0.60.0; source builds now require Go 1.26 or newer, with
  Go 1.26.9 recommended for its standard-library security fixes.

### Documentation - Inventor profile
- Add the approved founder bio and public profile links to the ownership page,
  and link to it from the introductory article and public homepage.

### Published - Registry artifact parity (2026-10-04)
- Publish TypeScript SDK 0.8.2, Python SDK 0.7.2, Go SDK v0.4.3 and
  `@grantex/dpdp` 0.2.0 with their typed DPDP client updates.
- Publish gateway 0.3.0, MCP Auth 4.1.0, MCP 0.1.11, MPP 0.1.3,
  Gemma 0.1.2 and conformance 0.1.9 on npm.
- Publish Python A2A 0.1.6, ADK 0.1.8, CrewAI 0.1.9, FastAPI 0.1.7,
  Gemma 0.1.2, OpenAI Agents 0.1.8 and Strands 0.2.2 on PyPI.
- Verify every new npm tarball and PyPI distribution against its validated
  archive and verify the Go tag through the public module proxy. The
  [registry audit](docs/reports/sdk-registry-sync-2026-10-04.md) records
  tests and remaining publishing automation setup.

### Fixed - SDK release documentation
- Align the TypeScript, Python, Go and DPDP package READMEs with their source
  versions. Update the release snapshot, installation guides, integration
  matrix, indexed website pages, and machine-readable AI guidance only after
  their public registry artifacts were verified.

### Fixed - Public-page search and accessibility clarity
- Give MPP and x402 links descriptive names, align install-button names with
  visible commands, restore heading order, and improve inline-link and wallet
  flow text contrast on the public homepage. Improve x402 text and button
  contrast, distinguish footer links, and add main landmarks to x402 and MCP
  integration pages.

### Fixed - Public release guidance
- Update indexed MCP authorization and x402 pages to the published SDK and MCP
  Auth versions. Clarify the production host responsibilities for human consent,
  shared state, and current-grant enforcement. Guard public install selectors
  against future release-manifest drift in the SEO integrity check.

### Fixed - Dependency bundle compatibility
- Align the root Python requirements with the published 0.7.1 SDK required by
  current integration packages. Upgrade example SDKs together with their
  adapters so clean installs satisfy peer dependency requirements.

### Fixed - Region-only tools entries (auth service, @grantex/gateway)
- The code exchange signs stored tools entries without a purpose only when they
  are the region-only entries issuance writes: one `urn:grantex:tools:v1` entry
  for every connector of the approved scopes and no other, each with a
  well-formed `data_region` (the same on every entry) and no purpose. A stored
  row with anything else (an empty object, a decision entry, a missing or
  malformed region, a connector outside the scopes, a scoped connector left
  unbound, a repeated connector) is refused as inconsistent rather than signed.
- `@grantex/gateway` refuses a token that names a tools connector twice even
  when one of the entries names no region; the repeat was only caught when
  both entries carried one.

### Agent lifecycle states (auth service, SDKs)
- Behind `AGENT_LIFECYCLE_STATES_ENABLED` (off by default; off, the routes accept
  `active` and `suspended` as before and ignore `status` at registration and
  `statusReason`): an agent is `draft` (registered, not yet usable), `active`,
  `suspended` (paused, resumable) or `retired` (final). `POST /v1/agents` may
  register a draft; `PATCH /v1/agents/{id}` moves an agent along the lifecycle,
  refuses a transition outside it with `409 AGENT_STATUS_TRANSITION` and one
  that races another change with `409 AGENT_STATUS_CONFLICT` (the write is
  conditional on the state that was checked), records `statusChangedAt`,
  `statusReason` (kept by a same-state request) and `retiredAt`, and emits
  `agent.status_changed`. The compliance summaries count `draft` and `retired`
  agents alongside the other states. Issuance requires `active`. With the flag on,
  suspending or retiring an agent now revokes its unexpired active or suspended
  grants and delegated descendants in the status-change transaction, including
  wallet reservations and issued credentials; resuming a suspended agent first
  sweeps any grants left from before this behavior. Online Grantex token checks
  reject a non-active agent even if a historical grant row remains active.
  Same-state suspend/retire PATCH requests can sweep historical grants. Offline
  signature-only verifiers must use revocation-aware verification to see this
  change; disabling the flag retains the legacy behavior. Migration 132 adds
  the columns and a check constraint; existing agents are unchanged.
- SDKs: the agent type carries the new states and the lifecycle fields in all
  three; registration takes `status` (`draft` or `active`); `agents.update`
  takes `status` and `statusReason` (TypeScript), `status` and
  `status_reason` (Python), `StatusReason` (Go, serialised by the custom
  marshaller).
### Credentials by reference (@grantex/gateway)
- `credentialReference: on` redeems a `Grantex-Credential-Ref` request header (a
  reference from `POST /v1/vault/credentials/exchange` with `delivery: reference`)
  for the request's grant with the gateway's own API key
  (`POST /v1/vault/credentials/resolve`) and injects the credential upstream as
  `Authorization: Bearer`; the agent never holds the secret. A reference the auth
  service refuses (another grant's, expired, the grant revoked or stopped) denies
  the request with `CREDENTIAL_REF_INVALID`; an auth service that cannot be
  reached is `CREDENTIAL_RESOLVE_FAILED` (502), never a request forwarded without
  the credential. Off by default; with the check on the header is not forwarded
  upstream, off it is a header like any other.
### Credential references (auth service, SDKs)
- `POST /v1/vault/credentials/exchange` takes `delivery: "reference"` and, with
  `VAULT_CREDENTIAL_REFERENCES_ENABLED=true`, returns a short-lived credential
  reference (`vcr_...`, `VAULT_CREDENTIAL_REFERENCE_TTL_SECONDS`, 300 by default)
  instead of the credential. The relying party that holds the developer API key
  redeems it with the new `POST /v1/vault/credentials/resolve`, which checks the
  reference is the grant's, unexpired and that the grant is still active (a
  revocation or an emergency stop ends the reference with it), and injects the
  credential upstream itself; the agent never holds the secret. Off (the
  default), a request for a reference is refused with
  `CREDENTIAL_REFERENCE_DISABLED` rather than answered with the credential.
  Events `vault.credential.reference_issued` and `vault.credential.resolved`.
- SDKs: `vault.exchangeReference` (TypeScript), `vault.exchange_reference`
  (Python) and `Vault.ExchangeReference` (Go).
### Documentation
- Current-authority verification (`currentAuthorityCheck: true` in the gateway,
  `currentAuthority` in the SDK verifiers) is the documented default for
  stop-sensitive deployments: anywhere an emergency stop must take effect before
  token expiry. The gateway page and README gain a stop-sensitive deployments
  section and the `currentAuthorityCheck` and `grantexBaseUrl` configuration
  rows; the execution-authority guide and the platform baseline say the same.

### Data region follow-ups (auth service, SDKs, @grantex/gateway)
- `POST /v1/authorize` reads `dataRegion` only when `DATA_REGION_ISSUANCE_ENABLED=true`;
  off (the default), the member is ignored as before. The code exchange accepts
  region-only tools entries (a region bound without a purpose), which it refused
  as inconsistent. `AuthorizationRequest` carries `dataRegion` (TypeScript, Go) /
  `data_region` (Python) and the API documentation declares it.
- `@grantex/gateway`: a token whose tools entries repeat a connector is refused
  as `TOKEN_INVALID` instead of the later region silently replacing the earlier.
- The risk-tier example manifest names the canonical schema id.
### Tool-qualified scopes (TypeScript SDK, Python SDK)
- `enforce()` can honour the tool segment of `tool:<connector>:<permission>:<tool>`
  scopes (FINDINGS G-144): with `toolQualifiedScopes: true` /
  `tool_qualified_scopes=True`, a tool's permission comes from connector-level
  scopes and scopes naming that tool, and a connector whose scopes all name
  other tools denies with `tool_not_granted` / `tool_scope_missing` (`details`
  carries `tool_scopes`); a `*` in the tool position is connector-wide. Off by
  default in this release, so a tool-qualified
  scope is still read as the connector permission until a deployment turns
  it on; the next major flips the default. Shared cases in
  `spec/examples/enforce-tool-qualified-scopes.json`. The Go SDK has no
  `enforce` and is unaffected.

### Risk tiers on tool manifests (spec, TypeScript SDK, Python SDK, @grantex/mcp-auth)
- A tool object may declare `risk_tier: low | medium | high` (manifest 0.6). A
  `high` tool is enforced as if it declared `requires_decision: true`: `enforce()`
  denies a call without a valid decision grant with `decision_required`, and
  `toolPolicyFromManifests` sets `requiresDecision` for it. `high` is not allowed
  on `read` tools. `low` and `medium` are reported on `ToolSpec.riskTier` /
  `ToolSpec.risk_tier` for a platform's own policies. Shared cases in
  `spec/examples/manifest-0.6/`.
### Data region at issuance (auth service, SDKs)
- `POST /v1/authorize` takes `dataRegion` (`in`, `eu`, `in-south`: two letters and an
  optional qualifier, lowercased when stored). It needs at least one
  `tool:<connector>:<permission>` scope and is written as `data_region` on every
  `urn:grantex:tools:v1` entry of the issued token, alongside the purpose when
  one is given or on its own; a malformed value is refused with
  `INVALID_DATA_REGION`. Delegated and refreshed tokens keep it, as they keep
  the purpose. `AuthorizeParams.dataRegion` (TypeScript, Go) and
  `AuthorizeParams.data_region` (Python) send it.

### Data region enforcement (TypeScript SDK, Python SDK, @grantex/gateway)
- `enforce()` can check a grant's `data_region` (the `urn:grantex:tools:v1`
  entry member that names the region the grant's data may be processed in)
  against the relying party's: `dataRegion` / `data_region` names the
  relying party's region and `dataRegionCheck` / `data_region_check: 'on'`
  turns the check on. A connector entry that names another region is denied
  with `region_mismatch` / `region_mismatch`; one that names a region when the
  client has no region with `region_mismatch` / `region_unconfigured`; an
  entry without a region is unrestricted. Regions are compared after trimming
  and lowercasing. Per-call `enforce({ dataRegion })` overrides the client's.
  The denial is not relaxed by permissive mode. `RegionSubReason` is exported.
- `@grantex/gateway`: `dataRegion` and `dataRegionCheck` (top level, and
  `dataRegion` per route) refuse a region-bound grant with 403
  `REGION_MISMATCH` or `REGION_UNCONFIGURED`.
- The check is `off` by default in this release, so nothing changes until a
  deployment turns it on; `spec/examples/enforce-data-region.json` holds the
  shared cases.

### Accredited issuer adapters (Python SDK)
- `grantex.issuers`: the `AccreditedIssuerClient` seam between the registry
  and an accredited issuer, with exactly three operations
  (`issuer_metadata`, `request_attestation`, `fetch_status`), the records
  they exchange, and `load_issuer_client()`, which selects an adapter by the
  `grantex.issuers` entry point named in `GRANTEX_ISSUER_ADAPTER` and
  configures it from `GRANTEX_ISSUER_BASE_URL`, `GRANTEX_ISSUER_CLIENT_ID`,
  `GRANTEX_ISSUER_CLIENT_SECRET` (or `GRANTEX_ISSUER_TOKEN`) and
  `GRANTEX_ISSUER_SCOPES`. The SDK registers `mock`, which drives the
  repository's mock issuer CLI with no network. A name that is not installed
  fails closed with `adapter_not_installed`; nothing falls back to the mock.
  Documented for third parties in `docs/issuers/implementing-an-issuer-adapter.md`,
  whose example adapter is a test.
- The attestation step of registration: `client.agents.keys` (add, challenge,
  prove, rotate, compromise over `/v1/agents/{id}/keys`),
  `grantex.issuers.sign_key_proof()` and `generate_agent_key()` for the
  agent's side of possession (spec/agent-keys.md §4.2, RFC 7638 thumbprints),
  and `grantex.issuers.attest_agent()`, which hands the proved key to the
  adapter, posts the attestation to `POST /v1/registry/attestations` and reads
  the agent's computed level. A key that is not `active` is refused with
  `key_unproven` before the issuer is asked. `grantex-attest AGENT_ID --key
  FILE [--generate-key]` runs the whole step as one command; against
  `GRANTEX_ISSUER_ADAPTER=mock` it needs no external party.
- `make demo-attest` (`scripts/demo-attest.mjs`, CI job `Demo (attest)`):
  Demo 1 end to end against the mock issuer and a real auth service on a
  local port, every step labelled `live` or `fixture`: accredit the mock,
  sign up, register a provider and an agent, generate and prove the key,
  `grantex-attest`, public lookup at level `attested`, revoke at the issuer,
  lookup shows the drop and the revocation.
- `make demo-verify` (`scripts/demo-verify.mjs`, `scripts/demo_verify_step.py`,
  same CI job): Demo 2, a relying party's one-call verification: the mock's
  passport attested, a grant bound to it for `https://merchant.example`
  (sandbox approval), `verify()` passing every check on a signed request,
  the issuer revoking and `verify()` denying `passport_revoked`, the
  registry's acceptance entry turning INVALID, and the verifier's adversarial
  fixtures all denied. The demos share `scripts/lib/registry-demo.mjs`; the
  registry advertises `https://registry.example` and the demos map it to
  loopback. `grantex-attest --passport-out FILE` keeps the issuer's
  credential for such a flow.

### DPDP client releases
- Released versions for the DPDP client changes: `@grantex/sdk` 0.8.2,
  `grantex` (Python) 0.7.2, Go SDK v0.4.3 and `@grantex/dpdp` 0.2.0
  (minor: its types follow the server's grievance statuses, inline exports
  and consent proofs). All four are now published and registry verified;
  `@grantex/cli` 0.4.2 remains published.

### Agent callback URI management
- Dashboard agent create/edit now exposes registered redirect URIs, including
  adding, replacing, and removing callbacks without recreating the agent.
- CLI 0.4.2 adds repeatable `--redirect-uri` to agent registration and updates,
  plus explicit `--clear-redirect-uris` for updates. An update replaces the
  complete callback list; unrelated agent edits leave it unchanged.
- Added a live-mode regression test covering registration, exact authorization
  matching, replacement, unsafe URI refusal, clearing, and tenant isolation.

### Stable Ed25519 key id
- `ED25519_STABLE_KID=true` (default off) gives a configured
  `ED25519_PRIVATE_KEY` the key id `grantex-ed25519-<RFC 7638 thumbprint>`.
  Previously the id was the month the process started in, so after a restart
  in a later month the JWKS no longer carried the id a stored DPDP consent
  proof or credential named, and it stopped verifying. With the flag on, the
  key is also published under the month ids of this month and the previous
  `JWT_LEGACY_KID_MONTHS` months, in the JWKS and the DID document. A
  generated key keeps the month id.

### Enterprise SSO human enforcement
- Added server-gated, organization-level SSO enforcement for hosted dashboard
  humans and grant consent decisions. Consent requires an SSO bearer session
  bound to the same organization and principal; live passkey checks remain.
- Added opaque, hashed, revocable SSO session credentials to enterprise
  callbacks, with response types in the TypeScript, Python, and Go SDKs.
- Enabling enforcement requires an active JIT-enabled OIDC connection and a
  successful administrator login. It invalidates prior sessions and migrates
  only unambiguous, session-proven JIT subject bindings. Machine API keys
  intentionally remain valid for programmatic management.
- Added a signed local OIDC Docker integration fixture and corrected the
  legacy JSONB group-mapping representation.

### DPDP and EU AI Act documentation
- Rewrote `docs/features/dpdp-compliance.mdx` to document the shipped DPDP
  routes (the page described a `DPDPClient` API that does not exist), and
  `docs/compliance/dpdp-act-2023.mdx` against the DPDP Act 2023 and the final
  DPDP Rules 2025 (G.S.R. 846(E)): commencement on 13 November 2025,
  13 November 2026 and 13 May 2027, a corrected section and rule mapping
  (withdrawal s.6(4), cease processing s.6(6), grievances s.8(10) and s.13
  with a published period of at most 90 days, access s.11, erasure s.12,
  cross-border s.16 as a negative list), the one-year retention floors, and
  why Grantex is not a Consent Manager.
- Corrected `docs/compliance/eu-ai-act.mdx` to Regulation (EU) 2024/1689 as
  amended by Regulation (EU) 2026/1744: exact dates, provider and deployer
  duties, Art. 50 (not recorded by Grantex), Art. 73 timelines, the Art. 99
  penalty tiers, and code examples that compile against `@grantex/sdk`.
- API reference: named `Grantex` import, Python params dataclasses, real id
  formats (`crec_`, `notice_`, `GRV-YYYY-<ULID>`, `ER-YYYY-<ULID>`), statuses
  and legal citations. The integration page lists every DPDP route; the blog
  post of 2026-04-03 carries a dated correction; README and CLI examples use
  the required options.

### DPDP exports: EU AI Act evidence pack and per-person GDPR Art. 15 (auth service)
- New export type `eu-ai-act-evidence` (`POST /v1/dpdp/exports`): structured
  sections mapped to Regulation (EU) 2024/1689 as amended by Regulation (EU)
  2026/1744, each naming its data source and whether it was truncated:
  `art12RecordKeeping` (audit-chain events for the period, their count and
  time span, chain integrity by the same check as the compliance evidence
  pack, and a retention statement: Arts. 19(1) and 26(6), at least six
  months), `art14HumanOversight` (authorisation decisions, decision-grant
  approvals, payment approvals, revocations, emergency stops, consent
  withdrawals), `art26Deployer` (grants and scopes per agent),
  `art50Transparency` (states that no Art. 50 disclosure is recorded) and
  `art73Incidents` (breaches from the breach register), with an
  `applicability` block (Art. 50 from 2 August 2026, Annex III high-risk from
  2 December 2027, Annex I from 2 August 2028) and a `disclaimer` that the
  pack is evidence for the operator's own assessment, not a conformity
  assessment or certification. It does not take `dataPrincipalId`.
- `eu-ai-act-conformance` is kept: it returns the same keys as before and,
  when not filtered to a principal, the new sections alongside them.
- A `gdpr-article-15` export with `dataPrincipalId` adds an `article15` block:
  purposes, recipients (the agents authorised through grants and the grant
  audiences), retention (`retentionUntil` per record) and source, and states
  that automated decision-making is not recorded. It also carries the
  principal's own grievances filed in the period (`grievances`, newest first,
  at most 1,000), counted in `recordCount` and in `article15.grievances`; more
  than 1,000 sets `truncated` and `article15.truncated`.
- New flag `DPDP_EXPORT_GDPR_REQUIRES_PRINCIPAL` (off; exactly `true`) refuses
  a `gdpr-article-15` export without `dataPrincipalId` with `400`.

### DPDP consent notice content (auth service)
- `POST /v1/dpdp/consent-notices` takes optional structured fields for DPDP
  Act s.5 and DPDP Rules 2025 r.3: `itemisedPersonalData`, `purposeDetails`
  (with `goodsOrServices`), `withdrawalUrl`, `rightsUrl`,
  `boardComplaintUrl` and `contact` (s.8(9), r.9). The create response and
  both notice reads gain a `validation` block listing which r.3 elements are
  present or missing, and the reads return the new fields (`null` on older
  notices).
- New flag `DPDP_NOTICE_REQUIRE_RULE3` (off; exactly `true`): a notice missing
  an element, or in a language other than English or an Eighth Schedule
  language (ISO 639 codes, listed in the API reference), is refused with
  `400 NOTICE_INCOMPLETE`.
- One `noticeId` and `version` may now be registered once per `language`
  (the unique key includes the language; `409 CONFLICT` is per language).
  `POST /v1/dpdp/consent-records` takes an optional `consentNoticeLanguage`:
  with it, the pinned version in that language, or the newest notice row in
  that language, is bound. Without it the record binds, as before, the pinned
  version (or the version of the newest notice row) through its newest row,
  and records that row's language. Records return `consentNoticeLanguage`.
- New flag `DPDP_REQUIRE_NOTICE_LANGUAGE` (off; exactly `true`): a consent
  record without `consentNoticeLanguage` against a version that exists in
  several languages is refused with `400 NOTICE_LANGUAGE_REQUIRED`.
- Notices gain `noticeHash`: SHA-256 over the RFC 8785 canonical JSON of the
  whole notice (id, version, language, title, content, purposes, contacts and
  the structured fields). `contentHash` stays the hash of `content` alone. A
  consent record stores and returns the `noticeHash` of the notice it binds,
  and its signed proof gains the claims `noticeHash` and
  `consentNoticeLanguage` (additive; existing claims unchanged).
- Migration 129 adds the notice columns, the notice hash on notices and
  records (not backfilled: computed from the row for older notices, `null`
  on older records), and the record's notice language
  (backfilled from the matching notice), and replaces the unique index
  `(developer_id, notice_id, version)` with one that includes `language`;
  existing rows stay valid.

### DPDP breach register (auth service)
- New routes to keep a register of personal data breaches (DPDP Act s.8(6);
  DPDP Rules 2025 r.7, in force from 13 May 2027):
  `POST /v1/dpdp/breaches`, `GET /v1/dpdp/breaches` (paged, `status` filter),
  `GET /v1/dpdp/breaches/{breachId}`, `PATCH /v1/dpdp/breaches/{breachId}`
  (the r.7(2)(b) detailed report fields, Board intimation times, an
  extension, and `open -> initial_intimated -> reported -> closed`, other
  moves `409 INVALID_TRANSITION`) and
  `POST /v1/dpdp/breaches/{breachId}/principal-intimations` (who was told, by
  which channel, when, and which r.7(1)(a)-(e) content was included).
  Responses carry `boardDetailedReportDueAt` (`awareAt` + 72 hours, or a
  granted extension), `boardDetailedReportOverdue` and
  `principalIntimationRequired: true`. Grantex does not notify principals or
  file with the Board.
- New webhook events `dpdp.breach.recorded`,
  `dpdp.breach.principal_intimation_due` and `dpdp.breach.board_report_due`,
  and audit actions `grantex.dpdp.breach_recorded`,
  `grantex.dpdp.breach_updated`, `grantex.dpdp.breach_principals_intimated`
  and `grantex.dpdp.breach_deadline_alerted`.
- New flag `DPDP_BREACH_DEADLINE_ALERTS_ENABLED` (off; exactly `true`) runs a
  worker that emits `dpdp.breach.board_report_due` once
  `DPDP_BREACH_ALERT_LEAD_MINUTES` (default 720) before the deadline and once
  when it has passed.
- Migration 128 adds `dpdp_breaches` and `dpdp_breach_principal_intimations`
  (new, empty tables; no backfill).

### DPDP routes: correctness, erasure and audit (auth service)
- Withdrawal (`POST /v1/dpdp/consent-records/{id}/withdraw`) runs in one
  transaction and withdraws only an `active` record, so of two concurrent
  withdrawals exactly one succeeds (`409 ALREADY_WITHDRAWN` for the other); an
  erased record answers `409 CONSENT_ERASED`, an expired one
  `409 CONSENT_EXPIRED`. With `revokeGrant: true` the record's grant is
  revoked, as before, and only if it is still active; the revocation cache
  entry and `grant.revoked` for that grant now follow the commit. A missing
  or non-object body is `400` instead of `500`.
- New flag `DPDP_REVOCATION_CASCADE` (off; exactly `true`): a DPDP revocation
  (withdrawal with `revokeGrant`, erasure, and the expiry worker's
  `DPDP_CONSENT_EXPIRY_REVOKES_GRANT`) goes through the grant cascade: the
  grants delegated from the record's grant, their credentials and wallet
  reservations are revoked too. Off, only the record's own grant is revoked,
  as these routes always did.
- New flag `DPDP_WITHDRAWAL_REVOKES_GRANT` (off; exactly `true`): an omitted
  `revokeGrant` then means `true`, since after a withdrawal processing must
  cease (DPDP Act s.6(6)). An explicit `revokeGrant: false` still wins.
- `deleteProcessedData` no longer rewrites `audit_entries` metadata, which
  broke the tamper-evident hash chain (the compliance evidence pack then
  reported the chain as tampered). Grantex holds none of the fiduciary's
  processed data, so it emits a new `dpdp.data_deletion.requested` webhook
  event to the developer instead. Erasure no longer rewrites audit entries
  either.
- Erasure (`POST /v1/dpdp/data-principals/{id}/erasure`) is one transaction:
  it revokes the grants of the principal's records that are still active
  (root-only, as before; the cascade under `DPDP_REVOCATION_CASCADE=true`),
  marks the consent records `erased` (retained, with `erasedAt`), and stores
  the request (migration 127, `dpdp_erasure_requests`). A repeat for a
  principal with nothing left to erase returns the completed request with
  `200`. New `GET /v1/dpdp/erasure-requests/{requestId}`. The response's
  `retained` says what was kept and why, grievances and stored exports
  included.
- New flag `DPDP_ERASURE_EXPANDED` (off; exactly `true`): erasure also
  replaces the principal's grievance description and evidence with a fixed
  marker and deletes stored exports about the principal. Off, both are kept
  (`grievancesRedacted` and `exportsDeleted` are `0`) and `retained` lists
  them as kept because expanded erasure is not enabled.
- Consent record creation validates its input (`400` instead of `500`),
  refuses a grant that is not active or has expired (`400 INVALID_GRANT`),
  takes an optional `consentNoticeVersion` (default the latest, as before)
  and stores the version on the record. New flag `DPDP_ENFORCE_GRANT_PRINCIPAL`
  (off; exactly `true`) refuses a `dataPrincipalId` that is not the grant's
  principal (`400 PRINCIPAL_MISMATCH`).
- The consent proof is signed without `exp` (it is evidence, DPDP Act
  s.6(10)) and names its `kid`; when it cannot be signed no record is created
  (`503 CONSENT_PROOF_UNAVAILABLE`) instead of storing `type: 'none'`.
  With `NODE_ENV=production` and no `ED25519_PRIVATE_KEY`, startup logs a
  warning: a per-process key cannot verify proofs after a restart. The proof
  says which it was signed with, `keyPersistence: 'persistent'` (the
  configured `ED25519_PRIVATE_KEY`) or `'ephemeral'` (generated in-process;
  not verifiable on another instance or after a restart).
- New flag `DPDP_REQUIRE_PERSISTENT_PROOF_KEY` (off; exactly `true`): while
  the Ed25519 key is ephemeral, consent record creation is refused with
  `503 CONSENT_PROOF_KEY_NOT_PERSISTENT` and nothing is stored.
- `GET /v1/dpdp/consent-records/{id}` and
  `GET /v1/dpdp/data-principals/{id}/records` no longer increment
  `accessCount` or set `lastAccessedAt`: a developer read is not the
  principal's access.
- Consent notices: only a unique violation is `409 CONFLICT`; other failures
  propagate. New `GET /v1/dpdp/consent-notices` (paginated) and
  `GET /v1/dpdp/consent-notices/{noticeId}` (every version).
- Grievances: `recordId` must be one of the developer's records about the same
  principal (`400 INVALID_RECORD` instead of a cross-tenant reference or a
  `500`); an optional `responsePeriodDays` (1 to 90, DPDP Rules 2025 r.14(3);
  default 7) sets `expectedResolutionBy`. New `GET /v1/dpdp/grievances`
  (filter by `status`, `dataPrincipalId`; paginated) and
  `PATCH /v1/dpdp/grievances/{id}` (`submitted` -> `in_review` -> `resolved` |
  `rejected`, with a resolution; `409 INVALID_TRANSITION` otherwise), emitting
  the new `dpdp.grievance.updated` event.
- Exports: invalid dates, `dateFrom` after `dateTo`, and any `format` other
  than `json` are `400`; the response says `truncated` and `auditLogLimit`
  when the 1000-entry audit cap is hit; an export past `expiresAt` answers
  `410 GONE` and its data is purged. A principal-filtered export now filters
  grievances too, and takes the audit entries of the grants of the principal's
  consent records as well as entries naming the principal.
- Lists (`GET /v1/dpdp/consent-records`, `.../data-principals/{id}/records`
  and the new lists) take `limit` (default 50, at most 200) and `cursor` and
  return `nextCursor`; `totalRecords` counts every matching record. The two
  consent-record lists paginate only when the caller sends `limit` or
  `cursor`; without either they return what they did before: the newest 100
  records unfiltered, every matching record filtered by `dataPrincipalId`,
  and every record of the principal on `.../data-principals/{id}/records`.
  The new notice and grievance lists paginate by default.
- Every DPDP state change appends a platform entry to the developer's audit
  chain (`grantex.dpdp.consent_created`, `consent_withdrawn`,
  `consent_expired`, `erasure_completed`, `grievance_filed`,
  `grievance_updated`, `notice_created`, `export_created`).
- JSONB values (purposes, the consent proof, grievance evidence, the
  grievance officer, export data) are stored as JSON; they used to be stored
  as JSON-encoded strings, so reads returned strings. Migration 127 decodes
  the existing rows.
- New consent expiry worker, off unless `DPDP_CONSENT_EXPIRY_ENABLED=true`:
  active records past `processingExpiresAt` become `expired`
  (`dpdp.consent.expired`), and with `DPDP_CONSENT_EXPIRY_REVOKES_GRANT=true`
  their grants are revoked. A run takes developers in `developer_id` order
  from a cursor that resumes after the previous run's last developer and
  wraps, so no developer waits more than
  ceil(due developers / 100) runs.
- Migration 127 also adds CHECK constraints on the DPDP status columns and
  indexes, including `dpdp_exports(developer_id)`.

Response changes (clients may need updating):
- `consentProof.type` is `JWS-EdDSA`, not `Ed25519Signature2020` (the proof
  is a compact JWS, not a Data Integrity proof); `consentProof` gains `alg`,
  `kid`, `jwksUri` and `keyPersistence`; the proof JWT has no `exp`.
- Withdrawal: `dataDeleted` is always `false`; new `dataDeletionRequested`;
  `grantRevoked` is `true` only when an active grant was revoked.
- Erasure: `expectedCompletionBy` (deprecated) equals the new `completedAt`
  instead of submission plus seven days; new `delegatedGrantsRevoked`,
  `grievancesRedacted`, `exportsDeleted` (the last three `0` unless the
  matching flag is on) and `retained`; `grantsRevoked` counts only grants
  that were active; a repeat returns `200` with the existing request.
- Consent records: `accessCount` and `lastAccessedAt` are the stored values
  (no longer incremented or set to the read time); new `consentNoticeVersion`
  and `erasedAt`; lists gain `nextCursor` (`null` when every record was
  returned) and return the same records as before unless `limit` or `cursor`
  is sent.
- Grievances: new `responsePeriodDays` and `updatedAt`; the in-progress status
  is `in_review`.
- Exports: new `truncated`, `auditLogLimit` and `dataPrincipalId`; `410` after
  expiry.
- `purposes`, `evidence`, `grievanceOfficer` and export `data` read back as
  JSON values rather than JSON-encoded strings.

### DPDP clients match the server (@grantex/dpdp, SDKs, CLI, portal)
The DPDP clients now send what the routes read and decode what they return,
cover the new routes, and never retry a non-idempotent DPDP write (creating a
record, notice, grievance or export, withdrawing consent and updating a
grievance). Erasure is idempotent on the server (a replay returns the earlier
request), so it keeps the normal retry on transient failures. Every path
parameter is percent-encoded. Test fixtures use the synthetic
`https://issuer.example/.well-known/jwks.json` as the consent-proof `jwksUri`.
Every client reads the consent proof's optional `keyPersistence`
(`persistent` or `ephemeral`; absent from older servers), surfaces
`503 CONSENT_PROOF_KEY_NOT_PERSISTENT` with its code and `requestId`, and
passes through the erasure `retained` category `stored_exports`. The client
docs say that the two consent-record lists paginate only when `limit` or
`cursor` is sent.

- `@grantex/dpdp`: `createConsentNotice` sends the required `noticeId` and no
  longer sends `contentHash` (the server computes it); the grievance officer is
  `{ name, email, phone? }`. Purposes go on the wire as `{ code, description }`;
  the richer `ConsentPurpose` is still accepted and its other fields are
  local-only. `createConsentRecord` sends only the fields the server reads and
  returns the server's `consentProof` (`JWS-EdDSA`: `proofJwt`, `alg`, `kid`,
  `jwksUri`, `signedAt`); the IP, user-agent and notice-content hashes are
  local evidence (`localEvidence`) and never sent. `hashIpAddress` no longer
  calls `require`, which threw a `ReferenceError` in the published ES module
  whenever `proofIpAddress` was set; a test now runs the built package in
  plain Node. Statuses include `erased`, `expired` and `in_review`;
  `getDataPrincipalRecords` returns `totalRecords` (`totalCount` is a
  deprecated alias) and pages with `limit`/`cursor`; erasure sends no body and
  returns the full result, including `retained`, and is retried with backoff
  (up to 3 attempts) on a network error or 429/502/503/504, the only DPDP call
  that is; `fileGrievance` takes an
  optional `recordId`, a free-text `type`, `evidence` and `responsePeriodDays`;
  exports are JSON only, the include flags are optional, and an expired export
  raises `ExportExpiredError`. Errors carry `statusCode`, `code` and
  `requestId`. New: `listConsentRecordsPage`, `listConsentNotices`,
  `getConsentNotice`, `listGrievances`, `updateGrievance`, `getErasureRequest`.
  Region data: India is not a data-localisation regime (DPDP Act s.16) and its
  grievance period is the fiduciary's published period of at most 90 days; the
  EU region no longer claims a residency requirement (GDPR Chapter V governs
  transfers) and gains `consentMinAgeRange` 13 to 16 (GDPR Art. 8). EU AI Act
  Art. 50 is described as transparency for certain AI systems.
- TypeScript, Python and Go SDKs: new list/get consent notices, list and update
  grievances, get erasure request, and `limit`/`cursor` on the consent-record
  and principal-record lists; new fields `consentNoticeVersion`, `erasedAt`,
  `responsePeriodDays`, `dataDeletionRequested`, `truncated`, `auditLogLimit`,
  `totalRecords`, `nextCursor` and the erasure counts and `retained`. Fields
  only some routes return are optional, which fixes the Python `KeyError` on
  principal records without a per-record `dataPrincipalId`. DPDP POST and
  PATCH calls other than erasure are sent once (no retry on timeout or 5xx);
  erasure keeps the client's normal retry. Erasure no longer sends an ignored
  body. The error `requestId` falls back to the response body
  when there is no `x-request-id` header (TypeScript, Python). Python:
  `withdraw_consent(..., delete_processed_data=)` replaces `delete_data`, which
  is deprecated; explicit `False` flags are now sent. Go: `ListConsentRecords`
  is deprecated in favour of `ListConsentRecordsPage`, which returns
  `TotalRecords` and `NextCursor` (likewise `ListPrincipalRecordsPage`).
  Export status is `complete`, not `completed`.
- CLI: `grantex dpdp notices create --version` was swallowed by the root
  `--version` flag and never created the notice; the option is now
  `--notice-version`. The CSV export format is removed (the server only
  produces JSON); `--no-include-action-log` and `--no-include-consent-records`
  work; errors print the `code` and `requestId`; `consent create` prints the
  proof's `keyPersistence`; requests time out after 30
  seconds. New `notices list|get`, `grievances list|update`,
  `erasure status <requestId>` (and `erasure request <principalId>`), with
  `--limit`/`--cursor` on the lists.
- Portal: the consent record page loads the record; the list searches consent
  records by data principal, pages, and can erase a data principal after a
  confirmation that states what is erased and what is retained (the grant
  cascade and grievance and export removal only where the deployment enables
  them); the withdraw
  dialog requires a reason, offers to revoke the grant (checked by default) and
  explains 409 responses; grievances are listed from the server and move
  through review to resolved or rejected with a resolution (a row that leaves
  the active status filter is removed from the filtered list); exports include
  the whole of the end date, drop CSV, show truncation and report expiry. The
  compliance dashboard no longer shows "DPDP 2023", "EU AI Act" or "OWASP
  Agentic Top 10" percentages computed from unrelated counts. With the build
  flag `VITE_DPDP_DASHBOARD_INDICATORS=true` (off by default; only the exact
  value `true` enables it) it also shows consent record counts by status, open
  grievances with the next response due, and consent notice versions, which
  costs four DPDP list reads per visit; off, the dashboard makes no DPDP reads
  and shows no DPDP indicators.

### Status-list reconciliation with cascade (auth service)
- With `REGISTRY_STATUS_RECONCILIATION_ENABLED=true` (off by default), one
  instance at a time, under a Postgres advisory lock and after a random start
  delay, reads every active accredited issuer's Token Status List that an accepted
  attestation points into at the list's `ttl` (draft-ietf-oauth-status-list-21
  §13.7), never sooner than `REGISTRY_STATUS_POLL_MIN_INTERVAL_MS` after the
  last attempt, with one fetch per list however many attestations use it. A
  changed entry is recorded and audited; an unreadable list changes nothing
  and is counted, and once the last good read runs out bound grants refuse to
  refresh with `status_stale`. Off, the per-attestation recheck worker runs
  as before.
- The registry's acceptance entry follows what it read: INVALID for a revoked
  passport, SUSPENDED while the passport or its issuer is suspended or the
  issuer withdrawn, VALID again on reinstatement once a fresh read confirms
  it (a suspended issuer's lists are not read), each change audited
  (`grantex.registry.attestation_acceptance_changed`) and opening the
  acceptance lists' cascade window. An attestation signed with a revoked
  issuer kid is withdrawn (`requestedBy: registry:key_revoked`), however long
  ago the kid was revoked: the loop pages through every accepted attestation
  of an issuer with a revoked kid, a bounded number a run, so a kid revoked
  while reconciliation was off or whose cascade kept failing is still acted on.
- A status list read in flight when an operator suspends or withdraws its
  issuer, or revokes the key it was signed with, is discarded: the read is
  recorded only after checking again, under the issuer row's lock, that the
  issuer is active and the key still in force (poll failure reason
  `issuer_changed`).
- `REGISTRY_STATUS_RECONCILIATION_ENABLED=true` with `DATABASE_POOL_MAX=1`
  stops the service from starting: a run holds one connection for its lock
  and works through another, and with one it would stall every request.
- Grants bound to a passport follow the acceptance entry: INVALID revokes the
  grant and its delegated grants, SUSPENDED suspends them (cause `registry`),
  VALID resumes only what the registry suspended; the revocation feed, the
  audit chains and the `grant.revoked` / `grant.suspended` webhooks carry the
  change. `PATCH /v1/registry/issuers/{id}` cascades a suspension,
  reinstatement, withdrawal or revoked kid before it answers when the flag is
  on. The integration tests measure an issuer's flip reaching the revocation
  feed within 2 s with the mock issuer's 1 s `ttl`.
- `REGISTRY_STATUS_POLL_MIN_INTERVAL_MS` (default `30000`) may go below 30 s
  only when `NODE_ENV` is `development` or `test`, and never below `1000`;
  any other value stops the service from starting.
- New metrics (`grantex_registry_status_list_polls_total`,
  `grantex_registry_status_list_poll_failures_total`,
  `grantex_registry_status_flips_total`,
  `grantex_registry_acceptance_changes_total`,
  `grantex_registry_cascade_grants_total`,
  `grantex_registry_status_reconcile_runs_total`,
  `grantex_registry_status_reconcile_failures_total`,
  `grantex_registry_status_poll_lag_seconds`,
  `grantex_registry_status_lists_stale`), alert rules in
  `deploy/prometheus/registry-status-alerts.yml`, and the runbook
  `docs/runbooks/status-list-incident.md`.
### Per-merchant child grants (auth service)
- With `PASSPORT_BOUND_GRANTS_ENABLED=true`, `POST /v1/authorize` with a
  `passport` takes `authorization_details` with one `urn:grantex:commerce:v1`
  entry naming the merchants the grant is for: `allowed_merchants` (exact
  https origins) and optional `amount_range` and `budget`. A malformed entry,
  or the member without a passport, is refused `400
  invalid_authorization_details`. The grant token's commerce entry carries
  them after `acceptance_status`, at issuance and refresh. Off, the member is
  ignored as before.
- With the flag on, `GET /v1/consent/{id}` returns those constraints as
  `commerceConstraints` (`allowedMerchants`, and `amountRange` and `budget`
  when named) next to `agentPassport`, and the consent page shows the
  merchants, the amount per payment and the total budget before the
  Principal decides. Absent when the request named none, and with the flag
  off.
- With the flag on, `POST /v1/token` takes an RFC 8693 token exchange
  (`grant_type=urn:ietf:params:oauth:grant-type:token-exchange`,
  form-encoded or JSON) whose subject token is a passport-bound grant's
  token, with a `DPoP` proof (RFC 9449) signed with the key the subject
  token is bound to (`cnf.jkt`): `htm` `POST`, `htu` the token endpoint,
  fresh, and not replayed. A missing, invalid, stale or replayed proof, or
  one for another key, is refused `400 invalid_dpop_proof` with a `reason`,
  before anything is written. It then issues a child grant for one merchant: `aud` the merchant
  (`audience_mismatch` unless it is one of `allowed_merchants`), at most
  900 s and never beyond the parent, the passport or its attestation, the
  parent's `cnf.jkt`, passport reference, acceptance status and `act`,
  `urn:grantex:grant.parent_jti`, a fresh `jti`, and constraints attenuated
  to that merchant (wider requests are refused
  `invalid_authorization_details`). Every exchange checks the binding again,
  both status sources included. A child is a token of its parent grant:
  revoking the grant revokes it, and a budget debit made with its grant id is
  taken from the parent. Refusals are RFC 6749 §5.2 error responses, `400`
  with the Appendix C code in `code` (`503` for `status_stale`). Off, a token
  exchange is answered as before (`400`, and `415` for a form body). A child
  exchange is counted in `grantex_token_exchange_total` (`status` `success`
  or `failed`) and timed in `grantex_token_exchange_duration_seconds`, as a
  code exchange is.
- `POST /v1/tokens/revoke` also revokes, in the same transaction, the child
  grants exchanged from the revoked token, including one whose exchange was
  still committing (none exist until the flag issues one).
- The refusal of `POST /v1/grants/delegate` for a passport-bound grant
  (`403 PASSPORT_BOUND_DELEGATION_UNSUPPORTED`) covers its per-merchant
  children too, since a child's grant id is its parent's.
- Migration 126: `grant_passport_bindings.commerce_constraints` and
  `grant_child_tokens` (child `jti`, parent grant, `parent_jti`, merchant,
  constraints, expiry).
### Cross-language Authority Releases (2026-09-29)
- Publish Python 0.7.1 and Go v0.4.2 with opt-in per-invocation issuer authority
  and trusted human/agent binding; offline defaults remain unchanged.
- Publish distinct patch versions for ten changed npm integrations/CLI and six
  Python integrations. See the September 29 release receipt for artifact evidence.
- Restore Python 3.9-compatible FastAPI annotations, pin authority CI actions
  and images, and update affected ip-address, fast-uri and undici lockfile entries.

### SDK Execution Authority Audit
- TypeScript SDK 0.8.1 is npm-published and registry-integrity verified;
  Python SDK 0.7.1 is published on PyPI. Online grant verification requires a
  literal `active: true` and valid claim objects. Empty principal/token IDs
  and contradictory non-revoked status responses are refused.
- TypeScript, Python and Go token verification gain opt-in, uncached issuer
  authority callbacks plus trusted principal/agent binding. Online authority
  requires an explicit audience and matching token, grant, tenant and identity.
  Go adds `Grants.Verify` for `/v1/grants/verify`; legacy `Tokens.Verify` is not
  a replacement for this check.
- Framework wrappers, HTTP middleware, adapters and gateway expose the same
  opt-in controls. Their dependency minimums are SDK 0.8.1 / Python
  0.7.1, so older verifiers cannot silently ignore authority options in a
  supported installation. Signature-only defaults are unchanged; these are
  not current-authority or human-consent guarantees.
- Bound Strands online tools check identity before enforcement; the Python
  bound profile does not consume decisions or reserve caps during creation.
  Both wrappers require a literal `allowed: true` from online enforcement.
- The gateway adds `currentAuthorityCheck: true` for YAML/CLI configuration,
  requires server-held credentials and route audiences, and refuses malformed
  configuration instead of silently ignoring a requested authority check.
- Regression suites cover issuer revocation/outage, malformed authorization
  responses, token/principal/agent/tenant substitution, and denied callbacks.
  See the SDK execution authority guide for host-owned consent, action-bound
  decisions, caps accounting, and offline-verifier limitations.
- CLI and MCP Auth require SDK 0.8.1 as their minimum dependency. The
  validated MCP Auth 4.1.0 archive is now published.
- The private mock issuer compares persisted state contents rather than
  file timestamps, so same-size/coarse-timestamp revocations are observed.
  Missing previously loaded state fails closed. Documentation example tests
  accept both Windows and Unix line endings.

### Agent Trust Registry documentation
- The README has a section on the Agent Trust Registry: accredited issuers,
  agent keys, attestations and trust levels, the acceptance status lists, the
  lookup and signed manifest and passport-bound grants, with the flags that
  turn each on and links to the guides and specifications. The unpublished
  libraries and the mock issuer stay out of the README until they are released.
- The Trust Registry feature page links the issuer, provider and relying-party
  guides, and the docs navigation now lists Verifying Agents.
### Relying-party verifier for Python (`grantex-verifier`, not published)
- New package `packages/verifier-py` (`grantex-verifier` 0.1.0, not
  published; `Private :: Do Not Upload`; Python 3.9+), built on the local
  `grantex-agent-passport` and `grantex-agent-httpsig`. `verify(passport,
  grant, request, tx, config=...)` reports fourteen named checks
  (`issuer.accredited`, `passport.signature`, `passport.status`,
  `attestation.registered`, `attestation.accepted`, `grant.signature`,
  `grant.status`, `grant.audience`, `key.binding`, `key.status`,
  `request.signature`, `level`, `constraints`, `budget.remaining`), each with
  `ok`, `detail` and `cached_at`; the first that fails sets `denial_code`.
  It also returns the registry's level and flags, an informational tier and
  an evidence record (passport hash, attestation id, both status results and
  the level at verification time).
- Issuer keys come only from the signed registry manifest, verified with the
  registry JWK Set the relying party configures, as `verifyRegistryManifest`
  does. Both status sources are read (the issuer's Token Status List and the
  registry's acceptance list), and the staleness matrix applies: registry
  keys 24 hours, the manifest one hour, status lists their `ttl` and at most
  five minutes (60 seconds above the HITL threshold or for a
  human-not-present Tier A transaction), the revocation feed ten seconds
  after its last heartbeat. Anything older, or unreadable, is
  `status_stale`. Every document is read through an injected fetcher; the
  grant's revocation through an injected online status client or the
  revocation feed; the key's status through an injected registry lookup.
- WSGI and ASGI middleware read the `Agent-Passport`, `Agent-Grant` and
  signature headers (and presentations over 6 KB from the content), attach
  the verifier decision and refuse with `401` (request signature), `503`
  (`status_stale`) or `403` and the denial code; `reject=False` reports
  only. The ASGI middleware verifies in the event loop's default executor,
  so a slow fetcher or status client does not block the loop.
- A grant's constraint window is judged by the verifier's clock, not by the
  transaction time the agent supplies; a transaction time before the window
  or later than the verifier's clock plus the allowed skew is refused
  (`cap_exceeded`).
- No payment-protocol rendering: ACP and AP2 renderers are withheld until
  their member names can be checked against the protocols' texts (FINDINGS
  G-137).
- Specified in `spec/verification.md` section 7; the relying-party guide
  `docs/relying-parties/verifying-agents.md` has a Python section whose
  examples the package's tests run. Wired into `make check`, `make test` and
  the Python integrations CI job (3.9 and 3.12). FINDINGS G-135 to G-138.
### MCP Auth 4.0.0 (Breaking)
- Introspection requires authenticated confidential clients and checks current
  issuer authority by default. Evaluation-only opt-outs are
  `allowUnauthenticatedIntrospection: true` and `introspectionCurrentGrant: 'none'`.
- Human consent now requires an authenticated host principal resolver. Approval
  and callback recheck the same principal; exchange and refresh preserve the
  upstream subject. Legacy identity-unbound records require reauthorization.
- Resource guards require an explicit issuer-side `currentGrant` checker as
  well as local revocation. The package provides `grantexCurrentGrantVerifier`.
  Inactive authority and issuer outages fail closed before tool execution.
- Evaluation-only opt-outs are `allowLegacyClientPrincipal: true` and
  `currentGrant: 'none'`; neither is a production consent guarantee.
- Purpose/duration consent drift is refused, token-issued lifecycle hooks run,
  and current deployment documentation replaces the legacy package walkthrough.

### Passport binding at grant issuance (auth service)
- `POST /v1/authorize` takes an Agent Passport in `passport` when
  `PASSPORT_BOUND_GRANTS_ENABLED=true` (off by default; off, the member is
  ignored as every unknown member is, and nothing else changes). Before the
  request is recorded, the registry checks, in order: the issuer is
  accredited for `urn:grantex:tm:agent.identity` and not suspended; the
  passport verifies with the issuer key the registry recorded for its `kid`
  and is within its validity; its `sub` is the agent; its `attestation_id`
  names an attestation the issuer registered, with the passport's hash, still
  accepted; the registry's acceptance entry is VALID and the issuer's status
  valid and fresh (read again when stale); its `cnf` key is the attested key
  and a usable key of the agent; and the requested scopes are within the
  attestation's declared limits. Each refusal carries its PRD Appendix C code
  and a reason; an `attestation_mismatch` is also audited
  (`grantex.passport.attestation_mismatch`). `audience` is required with a
  passport. No KB-JWT is taken at consent. Only this route takes a passport;
  the OAuth PAR and authorize routes do not.
- A bound grant's token carries an `authorization_details` entry of type
  `urn:grantex:commerce:v1` (`passport` `{issuer, id, hash, key_thumbprint}`
  and `acceptance_status` `{uri, idx}`) after the existing entries, and
  `cnf.jkt` equal to the passport's key thumbprint. The code exchange and
  every refresh check the registry's records again and refuse with the
  Appendix C code once the registry no longer stands behind the passport,
  including `passport_expired` once the passport or its attestation has
  expired, and `status_stale` when the issuer's recorded status is no longer
  fresh and its list cannot be read again. A bound grant ends at the earlier
  of the requested lifetime and the `exp` of the passport and its attestation.
- With the flag on, `POST /v1/grants/delegate` refuses a passport-bound parent
  grant with `403` `PASSPORT_BOUND_DELEGATION_UNSUPPORTED` and writes
  nothing, so a delegated grant cannot outlive the parent's passport binding.
- `GET /v1/consent/{id}` returns `agentPassport` (trust level, verification
  level, issuers, declared limits, software) and the consent page shows it.
- Migration 125: `auth_requests.passport_binding` and
  `grant_passport_bindings` (with the passport's `exp`), indexed by attestation, registry attestation,
  acceptance entry and key, so a later cascade finds every bound grant.
- Specified in `spec/passport-binding.md`; see also
  `docs/concepts/passport-vs-grant.md`. The service verifies passports with a
  copy of the verification half of `@grantex/agent-passport`, held to the
  shared vectors.
### Registry lookup and signed registry manifest (auth service)
- New `GET /v1/registry/agents/{did}`, `GET /v1/registry/agents?key_thumbprint=`
  and `GET /v1/registry/agents?issuer=&external_credential_id=&hash=`: a
  relying party looks an agent up and reads its computed trust level and
  flags, the issuers, types and expiry of its counted attestations, its keys
  with whether each is current (active, or rotated within its overlap) and
  its `cimd_uri`. The thumbprint form also returns `key_status` and
  `key_current` for that key. The credential form needs all three values
  (any missing is `400`), and a mismatch on any one is the same `404` as an
  unknown credential.
- Minimised: without an API key the answer never carries the provider's
  legal identifiers or name, or any status list index. A request with a valid
  developer API key (the authenticated relying party of Phase 1; a dedicated
  relying-party credential will follow) also reads the provider's DID, name
  and legal identifiers and each attestation's registry id and status list
  entries. An invalid key is `401`, never answered as public.
- The unauthenticated form is served only with the new flag
  `REGISTRY_PUBLIC_ENDPOINTS_ENABLED=true` (default off; off, a lookup
  without a key is `401`). The authenticated form works either way. Each
  lookup route allows 120 requests a minute per client address, and an
  authenticated request also draws on the developer's plan budget. Answers
  carry an ETag and `Vary: Authorization`; public ones `Cache-Control: public,
  max-age=60`, authenticated ones `private, no-cache`.
- New `GET /.well-known/agent-registry.json`, only with
  `REGISTRY_PUBLIC_ENDPOINTS_ENABLED=true`: a compact JWS, `typ`
  `grantex-registry-manifest+jwt`, media type
  `application/grantex-registry-manifest+jwt`, signed with the platform key
  (kid in `/.well-known/jwks.json`), valid for one hour: every accredited
  issuer with its status in effect and its keys without revoked kids, the
  trust mark taxonomy, the registry's acceptance status lists in both forms,
  and the lookup, issuer list, status list and JWKS endpoints. Phase 1
  relying parties without OpenID Federation use it to check passports and
  attestations offline; `verifyRegistryManifest` in the auth service is the
  reference check (typ, algorithm, signature, exp, one-hour staleness, and
  `iss` against the registry the caller names, a required argument).
- Docs: `spec/registry-federation.md` ("Agent lookup", "Registry manifest"),
  new `docs/relying-parties/verifying-agents.md`, `docs/openapi.yaml`.

### Registry attestations and computed trust levels (auth service)
- New `POST /v1/registry/attestations`: an accredited issuer posts an
  attestation as a compact JWS (`typ` `grantex-attestation+jwt`, ES256, a
  `kid`; EdDSA only with `REGISTRY_ATTESTATION_EDDSA_ENABLED=true`) with the
  body type `application/jwt`. No API key: the signature, checked with the
  issuer's recorded key, is the authentication; limited to 30 requests a
  minute per client address. The registry checks, in order, the header, the
  issuer's accreditation for the type, the signature, every payload member
  (PRD Appendix A), that `sub` is a registered agent or provider, that an
  agent attestation names a key whose possession has been proven
  (`key_unproven`, `key_not_active`), the hash rule
  (`attestation_hash_mismatch`), the times (`passport_expired`) and the
  issuer's own Token Status List, fetched from under its `status_list_base`
  and signed by the same issuer (`status_stale`, `passport_revoked`). Every
  refusal carries a PRD Appendix C code and a reason. The JWS is stored
  exactly as received, the registry allocates a VALID acceptance entry for
  it and audits it; the same bytes posted again answer `200` without being
  checked again, other bytes under the same id `409`.
- The registry relies on its read of an issuer's status list only until the
  earliest of the list's `exp`, the time of reading plus its `ttl`, and one
  day (`issuer_status_fresh_until`); an attestation whose read is past that
  no longer counts toward a level. A new background worker rereads the lists
  every minute for attestations whose read goes stale within two minutes,
  recording a revocation or suspension and auditing the change.
- New `DELETE /v1/registry/attestations/{id}` (withdraw) and
  `POST /v1/registry/attestations/{id}/refresh` (renew with a new JWS and a
  new external credential; the old record is superseded). Both take the
  issuer's signed request (`Authorization: GrantexIssuer <JWS>`, typ
  `grantex-attestation-request+jwt`, single use, five minutes) or a registry
  operator key. The old acceptance entry becomes INVALID.
- Computed trust levels (PRD §5.1): `basic`, `verified` (DNS-verified
  provider), `attested` (a counted `agent.identity` attestation bound to a
  proven key and a counted `provider.entity` attestation of the provider,
  from accredited issuers independent of the provider) and
  `attested_verified`; any suspension of the agent, its provider, an
  attestation or its issuer reads `basic`. Flags `key_compromised`,
  `attestation_expiring` (30 days), `issuer_suspended` and
  `declared_limits_changed`; `provider_screening_hit`,
  `ownership_unresolved` and `security_review_failed` are defined but never
  set (FINDINGS G-112). `computeAgentTrust()` in
  `src/lib/registry/trust-level.ts` returns the level, flags, issuers, types,
  attestation ids, declared limits and the ids of attestations not counted
  because the issuer status read is stale, by agent DID or key thumbprint.
- Migration `124_registry_attestations.sql` adds `registry_attestations` and
  `registry_attestation_request_nonces` (empty), `legal_identifiers`,
  `suspended_at`, `computed_attested` and `computed_trust_level` (`basic`,
  `verified`, `attested`, `attested_verified`) on `trust_registry`, and `cimd_uri` and
  the declared purpose, categories, scopes, autonomy and limits on `agents`.
  `trust_level` keeps its values and its readers are unchanged;
  `computed_trust_level` is backfilled to `verified` for DNS-verified
  providers and kept in step with DNS verification and provider suspension
  by a trigger. No existing route changes behaviour.
- New development-only `REGISTRY_DEV_ISSUER_ORIGIN_MAP`: rewrites an issuer
  origin such as `https://mock-issuer.example` to a loopback server, so the
  mock issuer's status lists can be served without a network. The service
  refuses to start with it set unless `NODE_ENV` is `development` or `test`.
- Documented in `spec/attestation-1.0.md`,
  `docs/issuers/becoming-an-accredited-issuer.md`, `docs/openapi.yaml` and
  `docs/self-hosting.md`. New findings: FINDINGS G-111 to G-113.
### Agent Passport SD-JWT VC profile (new, unpublished packages)
- New `spec/agent-passport-1.0.md`: the Agent Passport as an SD-JWT VC
  (RFC 9901, draft-ietf-oauth-sd-jwt-vc) with `typ` `dc+sd-jwt`, `vct`
  `urn:grantex:agent-passport:1`, `cnf`, a Token Status List `status`
  reference, and `provider`, `agent`, `verification` and `attestation_id` as
  selectively disclosable claims. It defines the hash rule (the SHA-256 of the
  issuer-signed JWT only, never the disclosures), the key rule (keys are equal
  when their RFC 7638 thumbprints are), the P-256 rule for payments rails and
  the refusal codes. The VC-JOSE-COSE rendering is Phase 3.
- New `@grantex/agent-passport` (`packages/agent-passport`) and
  `grantex-agent-passport` (`packages/agent-passport-py`), both 0.1.0 and not
  published: `issuePassport` / `issue_passport` for the mock issuer and tests,
  `verifyPassport` / `verify_passport`, `createKeyBindingJwt` /
  `create_key_binding_jwt`, `selectDisclosures` / `select_disclosures`,
  `externalCredentialHash` / `external_credential_hash`, `jwkThumbprint` /
  `jwk_thumbprint` and `keysEqual` / `keys_equal`. Verification takes issuer
  keys only from an injected resolver, requires ES256 (EdDSA only when turned
  on) and refuses every failure with a `PassportError` code and reason.
  Verification requires a status decision and fails closed without one: pass a
  status resolver (`statusResolver` / `status_resolver`, `(uri, idx)` to
  `valid`, `invalid` or `suspended`), whose `invalid` or `suspended` answer is
  refused with `passport_revoked` and whose failure or unknown answer is
  refused with `status_stale`, or pass `statusCheckedBy: 'caller'` /
  `status_checked_by="caller"` to state that the caller resolves `status`
  itself; with neither, the call is refused as a configuration error (spec
  section 4). `sub` and `provider.did` must match the W3C DID Core section 3.1
  DID syntax in full. The hash names the exact issuer-signed JWT bytes, so it
  is not a deny-list key (spec section 6).
- Shared vectors in `spec/examples/agent-passport-vectors.json`, including
  status vectors, checked by both packages. Both run in `make check` /
  `make test` and in CI, and both have Dependabot entries. No existing
  path changes. `scripts/check-docs-integrity.mjs --live` skips a
  `pyproject.toml` with the `Private :: Do Not Upload` classifier, as it
  already skips a `package.json` with `"private": true`.
### Agent request signing libraries (not yet published)
- New `spec/verification.md`: the `Agent-Passport`, `Agent-Grant` and
  `Agent-Trust` headers (RFC 9651 Byte Sequences; above 6 KB the presentation
  moves to the JSON content under `agent_credentials` and the header carries
  `body;sha-256=:...:`, and the content is read only when it nests at most
  64 deep), `Content-Digest` (RFC 9530, SHA-256 only) and the
  RFC 9421 signing profile: covered components exactly `("@method"
  "@authority" "@path" "content-digest" "agent-passport" "agent-grant")`,
  parameters `created`, `expires`, `nonce`, `keyid` (RFC 7638 thumbprint) and
  `tag="agent-payer-auth"`, at most 300 seconds between `created` and
  `expires`, `ecdsa-p256-sha256` (r || s, not DER) and `ed25519`. The
  verification steps are ordered and each denial carries
  `request_signature_invalid` or `request_signature_stale` and a reason.
- New packages `@grantex/agent-httpsig` (`packages/agent-httpsig`) and
  `grantex-agent-httpsig` (`packages/agent-httpsig-py`), 0.1.0, not
  published: `sign()` and `verify()` for the profile with an injected key
  resolver and nonce store, an RFC 9421 signature base builder, and an RFC
  9651 parser and serializer. Both run the shared vectors in
  `spec/examples/agent-httpsig-vectors.json` (deterministic Ed25519 signing,
  ECDSA verification, 58 verification cases with their denial reasons, and
  the signature bases of RFC 9421 section 2.5 and Appendix B.2.1, B.2.3,
  B.2.4, B.2.5 and B.2.6 with the B.2.4 and B.2.6 signatures verified), and
  are in `make check`, `make test` and CI. `verify()` refuses an expected
  authority that carries the default port (`:80` or `:443`), which
  `@authority` never does, and a `now` that is not a finite, non-negative
  number (NaN or an infinity). The Python `InMemoryNonceStore` checks and
  records a nonce under a lock, so threads sharing one store cannot both
  accept the same nonce. The signature base builders accept a covered field
  only when its name is a lowercased RFC 9110 field name (a token), as
  RFC 9421 section 2.1 requires.
- `scripts/check-docs-integrity.mjs --live` skips a Python project that
  carries the `Private :: Do Not Upload` classifier, as it already skipped an
  npm package marked `"private": true`.
- New findings: FINDINGS G-95 (the query string is not signed) and
  FINDINGS G-96 (`Agent-Trust` is not bound to the request).
### Accredited issuers in the registry (auth service)
- New `POST /v1/registry/issuers` and `PATCH /v1/registry/issuers/{id}` for
  the registry operator: accredit an issuer with its `entity_id` (an https
  OpenID Federation Entity Identifier, a bare origin written without the
  trailing slash so one origin has one record), a static JWK Set of EC P-256 (ES256)
  or Ed25519 (EdDSA) public keys, its trust marks and its `status_list_base`;
  later suspend it from an `effective_from` time (past or future), reinstate
  or withdraw it, change its trust marks, replace its keys or revoke one key
  by `kid`. They authenticate with a key from the new
  `REGISTRY_OPERATOR_API_KEYS` (comma separated, each at least 32
  characters, compared in constant time) and answer `503` until one is
  configured. Every change goes on the registry's audit chain in the same
  transaction, with the operator's reason.
- New public `GET /v1/registry/issuers`: each issuer's `entity_id`,
  `trust_marks`, `status` in effect now, `status_list_base` and keys without
  revoked kids, with an `ETag` and `Cache-Control: no-cache` (a cache
  revalidates every read, so a revoked key is not served stale), limited to
  60 requests a minute per address.
  revoked kids, ordered by `entity_id` and paged with `page` (default 1) and
  `pageSize` (1 to 500, default 100), with `total`, the number of issuers in
  all, read in the same snapshot as the page. Each page has an `ETag` and
  `Cache-Control: no-cache` (a cache revalidates every read, so a revoked key
  is not served stale); limited to 60 requests a minute per address.
- The public list needs no credential, so it is off by default behind the new
  `REGISTRY_PUBLIC_ENDPOINTS_ENABLED`, on only for exactly `true`. Off, the
  route is not registered and answers as any unknown route does (`401`
  without an API key, `404` with one). The operator routes and the
  accreditation lookups are not behind the flag.
- Trust marks come from a fixed taxonomy:
  `urn:grantex:tm:provider.entity`, `provider.ownership`,
  `provider.screening`, `agent.identity` and `agent.security`; anything else
  is refused, by the route and by the table.
- Migration `121_registry_accredited_issuers.sql` adds two empty tables. No
  existing path changes. Documented in
  `docs/issuers/becoming-an-accredited-issuer.md`,
  `spec/registry-federation.md` and `docs/self-hosting.md`.
  `spec/registry-federation.md`, `docs/self-hosting.md` and
  `docs/openapi.yaml`.
### Opt-in admin key for the trust registry listing (auth service)
- New setting `TRUST_REGISTRY_ADMIN_LISTING_ENFORCED`, off by default and read
  when the service starts. `GET /v1/trust-registry` returns the 100 newest
  registry records of every developer, unverified ones included, and was
  documented as an admin route, but any developer API key can read it, so one
  tenant can list every other tenant's records. Operators should turn the
  setting on.
  - Off (unset, `false`, or any value other than exactly `true`): the route is
    unchanged, with standard developer API key auth and the plan budget.
  - `true`: the route takes the service administrator credential
    (`ADMIN_API_KEY`, as `Authorization: Bearer <key>`), as the other operator
    routes do. A developer API key, a wrong key or no key is refused with
    `401 UNAUTHORIZED` before anything is read, and the admin key is compared
    in constant time. While `ADMIN_API_KEY` is not configured, every call is
    refused with `503 SERVICE_UNAVAILABLE`. The route is limited to 20 calls a
    minute per address and no longer draws on a developer's plan budget.
  - The response is the same either way. `GET /v1/trust-registry/:orgDID`,
    `POST /v1/trust-registry/verify-dns` and the `/v1/registry/orgs` routes
    are unchanged.
- **Before turning it on:** a caller that reads this listing with a developer
  API key should look organizations up one at a time with the public
  `GET /v1/registry/orgs/:did` or search with `GET /v1/registry/orgs`; an
  operator uses `ADMIN_API_KEY`. Documented in
  `docs/features/trust-registry.mdx` ("Operator Listing"),
  `docs/openapi.yaml` and `docs/self-hosting.md`. The default stays off until
  operators have moved (FINDINGS G-106).
### Agent key history: possession proof, rotation and compromise (auth service)
- New: every agent key is kept in a history (`agent_keys`, migration 122),
  identified by its RFC 7638 JWK Thumbprint, with the states `pending`,
  `active`, `rotated` and `compromised`. A key belongs to one agent only, and
  a key reported compromised can never be registered again, by any agent: its
  thumbprint is kept in `compromised_agent_keys`, which outlives the agent.
- New routes, developer-authenticated and limited to the developer's own
  agents: `GET` and `POST /v1/agents/{id}/keys`,
  `PUT /v1/agents/{id}/declared-rails`, and
  `POST /v1/agents/{id}/keys/{thumbprint}/challenge`, `/prove`, `/rotate` and
  `/compromise`. Possession is proven with a compact JWS
  (`typ: agent-key-proof+jwt`) over a single-use, five-minute challenge;
  replayed, expired, wrong-key and wrong-audience proofs are refused with
  `key_unproven` or `audience_mismatch`.
- Rotation needs an active replacement and keeps the old key usable in the
  history for an overlap (`AGENT_KEY_ROTATION_OVERLAP_SECONDS`, default 7
  days, at most 30 per request). It does not change the agent's registered
  `publicJwk`, which the token endpoints still bind to (FINDINGS G-85): the
  rotated key keeps working there, after its overlap too, until the provider
  sets `publicJwk` to the replacement with `PATCH /v1/agents`.
- A compromise ends the key at once and revokes every grant whose `cnf.jkt`
  is that key, and everything delegated from them, through
  the cascade revocation, with audit entries; if it was the agent's
  registered `publicJwk`, the newest proven replacement takes its place, or
  the key is cleared and the agent suspended.
- An agent that declares a payments rail (`ap2`, `verifiable_intent`) may
  hold only ES256 keys on P-256, in its history and as its registered
  `publicJwk` (`KEY_ALGORITHM_NOT_ALLOWED`).
- Existing keys were backfilled: `active` when a DPoP proof of the registered
  key had been verified, `pending` otherwise; a registered key of a type the
  history cannot hold is reported with a migration warning. `POST` and
  `PATCH /v1/agents` behave as before; the keys they write also enter the history, and they
  refuse a key held in another agent's history (`AGENT_KEY_CONFLICT`), a
  compromised key (`key_not_active`) or a non-P-256 key under a payments rail.
  The token endpoints still bind to the registered key (FINDINGS G-85).
  history cannot hold is reported with a migration warning. The migration
  installs nothing on `agents` (no trigger). A DPoP proof of the registered key
  counts as possession: the key routes record it before they read the history.
- New flag `AGENT_KEY_HISTORY_MIRROR_ENABLED` (default off; only `true` turns
  it on). Off, `POST` and `PATCH /v1/agents` behave exactly as before: the keys
  they write are not added to the history, and they refuse nothing new. On,
  the key they write also enters the history in the same transaction (a key
  replaced by `PATCH` ends at once), and they refuse a key held in another
  agent's history (`AGENT_KEY_CONFLICT`), a compromised key (`key_not_active`)
  or a non-P-256 key under a payments rail (`KEY_ALGORITHM_NOT_ALLOWED`).
  The token endpoints still bind to the registered key (FINDINGS G-85).
- A compromise looks for the grants bound to the key under the developer's
  cascade lock, the lock delegation holds while it binds a grant to a key, so
  a delegation in flight cannot leave a live grant bound to the compromised
  key; `POST /v1/grants/delegate` re-checks the sub-agent's key under that
  lock and refuses one reported compromised (`409 key_not_active`). Only keys
  reported through the compromise route are ever refused there.
  Documented in `docs/providers/registering-agents.md` and
  `spec/agent-keys.md`.
### Registry attestation-acceptance status lists
- The registry now publishes, under its own issuer identifier (`JWT_ISSUER`),
  whether it accepts each attestation registered with it: VALID (accepted),
  INVALID (withdrawn, final) or SUSPENDED. Three new public routes serve each
  list: `GET /status/attestations/{list}` as a Token Status List token
  (draft-ietf-oauth-status-list-21, `application/statuslist+jwt`, two bits per
  entry), and `GET /status/attestations/{list}/bitstring` and
  `.../bitstring/suspension` as Bitstring Status List credentials (W3C
  Bitstring Status List v1.0, statusPurpose `revocation` and `suspension`)
  secured as VC-JWTs (`application/vc+jwt`). Both formats are built from the
  registry's store, never one from the other, and signed with the platform
  signing key, whose `kid` is in `/.well-known/jwks.json`.
- `ttl` is 600 seconds (600000 ms in the Bitstring Status List), or 60 seconds
  for one hour after any acceptance change or suspension, and
  `Cache-Control: public, max-age=<ttl>` matches it. `exp` is an hour after
  `iat`. Responses carry a weak `ETag` and answer `If-None-Match` with `304`.
  The routes need no authentication, are rate-limited to 300 requests a
  minute per client address, and allow any browser origin. A store that
  cannot be read is a `5xx`, never an older list.
- The three routes are served only when `REGISTRY_PUBLIC_ENDPOINTS_ENABLED` is
  exactly `true` at startup; it defaults off. With it off the paths are not
  routes and answer like any unknown path. Allocating and setting entries
  inside the service works either way.
- CORS for browser relying parties: an `OPTIONS` preflight (sent because
  `If-None-Match` is not a CORS-safelisted request-header) is answered `204`
  with `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET`
  and `Access-Control-Allow-Headers: If-None-Match`, and `200` and `304`
  responses carry `Access-Control-Expose-Headers: ETag`. No response allows
  credentials.
- Entries are allocated at random indices, from lists of 131,072 entries, and
  can never be handed out twice. The code that registers attestations uses
  `allocateAcceptanceEntry()`, `setAcceptance(uri, idx, status)` and
  `noteRegistryCascade()` (`src/lib/registry/acceptance-status.ts`); nothing
  calls them yet, so no list exists until the first registration. See
  `spec/registry-federation.md`.
- Migration `123_registry_acceptance_lists.sql` adds the
  `registry_acceptance_lists` and `registry_acceptance_entries` tables, created
  empty. The lists are the registry's own; they have no developer or tenant
  column.
### Enforcement SDK releases (2026-09-28)
- Publish TypeScript SDK 0.8.0 and Python SDK 0.7.0 for the breaking audience,
  amount-required and online-revocation changes documented below.
- Publish CLI 0.4.0, gateway/adapters/TypeScript Strands/Python Strands 0.2.0,
  and MCP Auth 3.0.0 with package-specific migration guidance and dependency
  floors that require the updated primary SDK.
- Correct Node.js support to 22.12+ for these npm releases; recommend Node.js
  24 LTS. Python SDK remains 3.9+ and Python Strands remains 3.11+.
- Go v0.4.1 and x402 0.4.1 are unchanged and compatibility-tested, not republished.
- All eight releases have matching registry hashes. Clean npm installation,
  public Python-wheel suites and production SDK enforcement passed. Normal
  pinned PyPI index installation also passed on the workstation and in Docker;
  see Release Status, validation and the migration guide for rollout/rollback.
- Preserve legacy claim compatibility defaults and correct stale deprecation
  warnings that promised an unimplemented version-based default flip. Tests
  verify the explicit standard-only setting is named in each warning.
- Audit pre-publication Python integration dependencies against a wheel built
  from this checkout, without relaxing vulnerability or license policy.

### Mock accredited issuer (new, unpublished package)
- New `@grantex/mock-issuer` (`packages/mock-issuer`), 0.1.0, private and not
  published, so the registry flow runs locally and in CI with no external
  party and no network. It is `https://mock-issuer.example` with a static JWKS
  of one ES256 key generated at start (kept in a directory named for the run
  when asked, never committed); OpenID Federation Entity Configuration and an
  SSF transmitter are Phase 2.
- It issues Agent Passports with `@grantex/agent-passport` (`vct`
  `urn:grantex:agent-passport:1`; `provider`, `agent`, `verification` and an
  issuer-minted `attestation_id` `att_<ulid>`) only after the agent signs the
  issuer's possession challenge (typ `agent-key-proof+jwt`); without a valid
  proof it refuses with the registry's codes: `key_unproven` (no proof, or a
  signature that does not verify), `key_binding_mismatch` (`kid` or `sub` for
  another key or agent) or `audience_mismatch`. It depends on
  `@grantex/agent-passport` by name, linked from the root `package.json` and
  built by `make install`, and uses only its exported API.
- Its own passport status lists hold 131,072 entries each with indices drawn at
  random, and are published from the store both as a Token Status List token
  (draft-ietf-oauth-status-list-21, `statuslist+jwt`, two bits per entry) and
  as Bitstring Status List credentials (`revocation` and `suspension`, VC-JWT),
  neither derived from the other. ttl is 1 s by default for the mock and CI and
  600 s with the standard profile. Passports can be revoked (final), suspended
  and reinstated; a passport's `provider.entity` attestation has its own entry
  and follows the passport.
- Attestations (typ `grantex-attestation+jwt`, ES256, `kid`) for
  `urn:grantex:tm:agent.identity` and `urn:grantex:tm:provider.entity`, with
  `key_thumbprint` (RFC 7638) and `external_credential_hash` by the Agent
  Passport hash rule, and `postAttestation` to POST one to a registry: the
  compact JWS itself as `application/grantex-attestation+jwt`, with no API key,
  a 10 s timeout and a 64 KiB bound on the answer.
- A server bound to 127.0.0.1 only serves `/.well-known/jwks.json`
  (`application/jwk-set+json`), `/status/N` (`application/statuslist+jwt`) and
  `/status/N/bitstring[/suspension]` (`application/vc+jwt`) for the registry's
  `REGISTRY_DEV_ISSUER_ORIGIN_MAP`; a CLI (`keys`, `serve`, `issue-passport`,
  `attest`, `revoke`, `suspend`, `reinstate`) wraps it for scripts. Documented
  in `docs/issuers/running-the-mock-issuer.md`. It runs in `make check` /
  `make test` and in CI. No existing path changes.
### Dashboard passkey removal
- Send JSON content type only when the dashboard request has a JSON body.
  Bodyless DELETE requests now reach the API instead of failing its JSON parser.
- Add a hosted-dashboard Chromium regression covering login, enrollment-link
  issuance, passkey registration, credential listing and confirmed removal.
- Keep the principal/request fields fixed during pending dashboard requests,
  preventing late enrollment responses from appearing beside a changed target.

### Passkey sandbox/live parity and retained credential history
- Preserve an interactively selected principal before replacing the hosted
  consent form, so live OAuth approval and denial can complete WebAuthn.
- Honor `fidoRequired: true` in sandbox authorization and OAuth PAR. Requests
  remain pending, and developer-key approve/deny shortcuts cannot bypass the
  passkey ceremony. Live mode remains passkey-required without a fallback.
- Reject agent hard deletion with `409 AGENT_HAS_CREDENTIAL_HISTORY` when
  issued VCs reference its grants, preserving credential status history rather
  than returning a foreign-key error or deleting that history. Row locking
  serializes deletion with new agent-referencing records.
- Add real Chromium/Postgres regressions, production sandbox/live and OAuth
  parity coverage, and explicit documentation of device/removal boundaries.

### Breaking: revocation is checked by default (TypeScript and Python SDKs, auth service, mcp-auth)
- **Breaking (default flip):** a `Grantex` client created without
  `revocationCheck` (TypeScript) or `revocation_check` (Python) now checks
  revocation `online`: `enforce()` asks the auth service about the grant
  (`GET /v1/revocations/status`) on every call, and denies with
  `grant_revoked` when the grant is revoked, suspended, expired or unknown,
  and with `grant_revoked` / `status_unavailable` when the auth service
  cannot answer. Before, a client did not check revocation: a revoked
  grant's token was accepted until it expired. **Opt-out:** pass
  `revocationCheck: 'offline'` / `revocation_check="offline"` to keep the
  previous behaviour. `feed` is unchanged. New exports:
  `DEFAULT_REVOCATION_CHECK` and `REVOCATION_CHECK_STRENGTH` (both SDKs).
- **Breaking:** the per-call `revocationCheck` / `revocation_check` option of
  `enforce()` may only tighten the client's mode, never loosen it. The modes
  are ordered by how soon a revocation is seen: `offline` < `feed` (within
  its staleness bound) < `online` (the next call). A weaker per-call value is
  refused before anything is checked: `enforce()` rejects with an `Error`
  (TypeScript) or raises `ValueError` (Python) naming both modes. **Opt-out:**
  none per call; configure the client with the weaker mode instead (a client
  configured `offline` can still ask for `feed` or `online` on one call).
- **Breaking (default flip):** the auth service serves the revocation feed and
  status endpoints (`/v1/revocations`, `/v1/revocations/status`,
  `/v1/revocations/stream`) by default, and while they are on prunes
  `grant_revocation_events` hourly. Before, they answered `404`
  unless `REVOCATION_FEED_ENABLED=true`. **Opt-out:**
  `REVOCATION_FEED_ENABLED=false` (any case); any other value leaves the feed
  on, so a typo cannot silently turn it off. A deployment that opts out, or
  limits the feed with `REVOCATION_FEED_DEVELOPER_IDS`, makes every default
  SDK client of an excluded developer deny every call, so opt out only when
  every client sets `offline`. The endpoints and triggers (migrations 112,
  114 and 116) are unchanged; the migrations already run at start-up.
- The triggers fill `grant_revocation_events` even while the feed is off, so
  the first prune after this upgrade can face a large backlog. The prune is
  now bounded, single-instance and jittered (FINDINGS G-66): it deletes in
  batches of 1000 rows, at most 50 batches or 60 seconds a run, leaving the
  rest to later runs; it holds a Postgres advisory lock
  (`hashtextextended('grantex:revocation-feed-prune', 0)`), so only one
  instance prunes and the others skip that run; and each instance's first run
  waits a random delay of up to `REVOCATION_FEED_PRUNE_JITTER_SECONDS`
  (default 300, 0 to 3600) instead of running at start, then runs hourly from
  there. A failed run is logged and retried next hour. New metrics
  `grantex_revocation_feed_pruned_total` and
  `grantex_revocation_feed_prune_runs_total{outcome}` (`complete`, `capped`,
  `skipped_locked`, `failed`); every run logs the rows it deleted.
- `GET /v1/revocations/status` now allows 6,000 requests a minute per client
  address, the developer's revocation-status budget, instead of 1,200
  (FINDINGS G-65). A default client makes one status request per `enforce()`,
  so a server running many tools behind one address was answered `429` below
  the developer's budget, and its SDK retried and denied with
  `status_unavailable`. The per-developer budget (6,000 a minute on every
  plan, 100 checked calls a second across a developer's instances) still
  applies, as does a per-address ceiling counted before authentication.
  `GET /v1/revocations` (600) and `/stream` (120) keep their per-address
  limits: they are called once per process, not once per call. A client above
  that rate should use `feed`.
- **Breaking:** `@grantex/mcp-auth` 3.0.0 (prepared, not published):
  `requireMcpAuth` (Express and Hono) and `createMcpResourceGuard()` refuse to
  start without a revocation configuration. `revocations` is now a required
  option: an object with `isTokenRevoked(jti)` (the authorization server's
  storage), or `'none'`. A missing value, or one that is neither, throws.
  **Opt-out:** `revocations: 'none'` starts the guard with a warning and no
  revocation check, as a guard without `revocations` did before.
- Migration: (1) upgrade the auth service first, or make sure
  `REVOCATION_FEED_ENABLED` is not `false` where it runs, so the status
  endpoint answers before SDK clients start asking; (2) on upgrading an SDK,
  either accept `online` (one request to the auth service per `enforce()`
  call; choose `feed` for the hot path) or pass `offline`; (3) remove any
  per-call `revocationCheck` / `revocation_check` weaker than the client's
  mode; (4) pass `revocations` to every `requireMcpAuth` /
  `createMcpResourceGuard()`. Documented in
  `docs/concepts/event-bridge-and-revocation.md`, `docs/self-hosting.md` and
  `docs/mcp-auth.md`.
### Capped scopes need an amount (TypeScript and Python SDKs)
- **Breaking:** `enforce()` denies a call under a `capped:N` scope that gives
  no `amount`, with `reason_code` / `reasonCode` `cap_exceeded` and the new
  `sub_reason` / `subReason` `amount_missing` (`details` carries `limit`).
  Before, such a call was allowed and the cap was never checked, and
  `wrap_tool` / `wrapTool` / `enforceMiddleware` never passed an amount, so a
  capped grant used through them was not capped at all. The cap is
  connector-wide, as it already was for amounts: the tightest `capped:N` on
  the connector applies to every tool of the connector, whatever permission
  the capped scope names, so read-only tools on such a connector need an
  amount too. A `capped:N` scope with a malformed cap is now denied
  (`malformed_cap`) whether or not an amount is given.
- **Opt-out:** `caps_mode="warn"` / `capsMode: 'warn'`, on the client or per
  call, keeps allowing a call without an amount (`amount_missing`, or
  `malformed_cap` when the cap cannot be read) and reports the denial in
  `result.would_deny_all` / `wouldDenyAll`, as warn mode already does for
  call caps; it does not print or log anything itself.
- New `EnforceResult.would_deny_all` / `wouldDenyAll`: every denial that caps
  or decisions warn mode let through on the call, in step order (decision,
  amount cap, call caps, decision consumption). Before, only the first was
  kept, so a call that lacked both a decision grant and an amount reported
  only the decision. `would_deny` / `wouldDeny` is unchanged: it is still the
  first of them. `caps_mode="off"` skips the check.
  An amount above the cap, a non-finite amount and a malformed cap with an
  amount are denied in every mode, as before.
- New amount extractor on the wrappers: `wrap_tool(extract_amount=...)`
  (receives the tool call's keyword arguments), `wrapTool({ extractAmount })`
  (receives the tool's input) and `enforceMiddleware({ extractAmount })`
  (receives the request); the TypeScript extractors may be async. The value
  is passed to `enforce()` as `amount`. `None` / `undefined` / `null` means no
  amount. An extractor that raises refuses the call before `enforce()` runs
  (`PermissionError` in Python, a thrown `Error` from `wrapTool`, a 403 with
  `cap_exceeded` / `invalid_amount` from the middleware), whatever the grant
  says and in every caps mode; a value that is not a finite number is denied
  with `invalid_amount`.
- Migration: for every grant that carries a `capped:N` scope, pass `amount`
  to `enforce()`, or give the wrapper an amount extractor, for every tool of
  that connector, including read-only tools with no monetary amount (pass
  `0`, or an extractor that returns `0`). To roll out
  gradually, set `caps_mode="warn"` / `capsMode: 'warn'`, log the full
  `would_deny_all` / `wouldDenyAll` list (not only `would_deny`, which holds
  just the first warning of the call and so hides `amount_missing` behind a
  decision warning), add amounts until no `amount_missing` appears in it, then
  return to `enforce`.
  Grants without a capped scope are unaffected. The FastAPI `GrantexEnforcer`
  and the Python Strands integration take no amount yet; where they meet
  capped grants, call `enforce()` with `amount` directly or use the opt-out.
  Documented in `docs/concepts/caps-and-metering.md` ("Amount caps") and
  `spec/manifest-0.6.md`.
### Breaking: `enforce()` checks the grant token audience (TypeScript and Python SDKs, `@grantex/gateway`, `@grantex/adapters`)
- **Breaking:** `enforce()` now checks the grant token's `aud` claim
  (RFC 7519 §4.1.3) right after its signature, before revocation and scopes.
  A token that carries `aud` is only for the relying parties it names, and
  earlier releases accepted it anywhere. `aud` may be a string or an array of
  strings; it matches when the expected audience equals one of its values
  exactly (no case folding, trailing-slash or prefix matching).
  - A token that carries `aud` when the client has no expected audience is
    denied with `reason_code` / `reasonCode` `token_invalid` and
    `sub_reason` / `subReason` `audience_unconfigured`.
  - A token whose `aud` does not contain the expected audience, or that has no
    `aud` while one is expected, is denied with `token_invalid` /
    `audience_mismatch`.
  - `details` carries `token_audience` and, for a mismatch,
    `expected_audience`. Both sub-reasons are exported on `TokenSubReason`.
  - Audience denials are not relaxed by permissive mode
    (`enforceMode: 'permissive'` / `enforce_mode="permissive"`): they stay
    `allowed: false` / `allowed=False`, with the same reason, sub-reason and
    `details`, in every enforce mode. Other denials behave in permissive mode
    as before.
  - Tokens issued without an audience (the auth service sets `aud` only when
    the authorization request names one) are unaffected while no audience is
    configured.
- New options: `audience` and `audienceCheck` on the TypeScript client and
  `audience` on `enforce()`; `audience` and `audience_check` on the Python
  client and `audience` on `enforce()`. The per-call value overrides the
  client's. `audienceCheck` / `audience_check` takes `'on'` (default) or
  `'off'`; any other value, an empty or non-string `audience`, and an
  `audience` combined with `'off'` are refused when the client is created (or,
  for the per-call value, when `enforce()` is called).
- `@grantex/gateway` applies the same check with `audience` and
  `audienceCheck` in its config and an `audience` per route (which overrides
  the top-level one), answering 401 `AUDIENCE_UNCONFIGURED` or
  `AUDIENCE_MISMATCH`. `@grantex/adapters` takes `audience` and
  `audienceCheck` in `AdapterConfig` and throws `GrantexAdapterError` with the
  same codes. Both read `aud` from the payload of the token the SDK has just
  verified, and refuse a token whose payload cannot be read (`TOKEN_INVALID`).
  As in `enforce()`, the audience is checked before the scopes, so the gateway
  answers a token for another relying party that also lacks the route's scopes
  with the audience code rather than 403 `SCOPE_INSUFFICIENT`.
  An invalid setting stops the gateway from starting and the adapter from
  being created.
- `grantex enforce test` (`@grantex/cli`) takes `--audience <audience>`,
  passed to `enforce()` as the per-call audience, and
  `--audience-check <on|off>`, passed to the client. Any other
  `--audience-check` value, an empty `--audience`, and `--audience` with
  `--audience-check off` are refused; so are both options when the installed
  `@grantex/sdk` has no audience check, rather than being ignored.
- `@grantex/strands` and `grantex-strands` pass their `audience` option to
  `client.enforce()` as the per-call audience in online mode, as offline
  verification already did; without it, online mode would deny every token
  that carries `aud` with `audience_unconfigured` unless the client had its
  own audience.
- **Opt-out:** `audienceCheck: 'off'` (TypeScript client, gateway config,
  adapter config) or `audience_check="off"` (Python client) restores the
  earlier behaviour exactly: `aud` is not read.
- **Migration:**
  1. Find whether the grant tokens your service receives carry `aud`: they do
     when the authorization request set `audience`.
  2. Set `audience` on the client (gateway: top-level or per route; adapters:
     `AdapterConfig`) to the identifier your service is issued tokens for.
     Use the per-call `audience` on `enforce()` where one client serves
     several audiences.
  3. Until you know the audience, set `audienceCheck: 'off'` /
     `audience_check="off"` to keep the earlier behaviour, and remove it once
     `audience` is set.
  4. Treat `audience_unconfigured` as a configuration error and
     `audience_mismatch` as a token presented to the wrong relying party.
- The cases shared by the four packages are in
  `spec/examples/enforce-audience.json`. Documented in the SDK enforce pages,
  the gateway and adapters pages, `spec/grant-token-0.6.md` (Validation) and
  `spec/manifest-0.6.md`.
### Emergency stop lockout
- The emergency stop can now freeze issuance as well as revoke. `lockout: true`
  on `POST /v1/emergency-stop` or `POST /v1/admin/emergency-stop` records a
  freeze over the stop's scope (grant, agent, principal or developer). The
  freeze is written before the first sweep, in the same transaction as the
  stop's record, and the response says `lockout: true` with a `freezeId`. A
  stop without the option is unchanged: it revokes what exists, says
  `lockout: false`, and the same key can mint a new grant straight afterwards.
- While a freeze is in force, every issuance path under its scope refuses with
  `403 ISSUANCE_FROZEN`: `POST /v1/authorize`, `POST /v1/token`,
  `POST /v1/token/refresh`, `POST /v1/grants/delegate`,
  `POST /v1/consent-bundles` and its refresh, and `POST /v1/passport/issue`.
  The OAuth profile's `POST /oauth/par` and `POST /oauth/token` (authorization
  code, refresh token and token exchange) answer `403 access_denied`. A freeze
  covers what a stop over the same scope would revoke, so a refresh,
  delegation, exchange or passport is checked against every grant above the
  one it acts on. If the freeze state cannot be read, issuance fails closed
  with `503 FREEZE_STATE_UNAVAILABLE` (`503 temporarily_unavailable` on the
  OAuth endpoints). A refused code is not consumed and a refused refresh token
  is not rotated, so both work once the freeze is lifted.
- New endpoints: `POST /v1/emergency-stop/unfreeze` (developer API key) and
  `POST /v1/admin/emergency-stop/unfreeze` (`ADMIN_API_KEY`) lift a freeze.
  Each must repeat `confirm: "unfreeze <type>:<id>"`. A freeze the operator
  placed, or reaffirmed, can only be lifted by the operator, because the
  tenant's own key may be the leaked credential. Placing and lifting both go
  on the audit hash chain (`grantex.issuance_frozen`,
  `grantex.issuance_unfrozen`), and `GET /v1/emergency-stops` now also lists
  the freezes in force, under `freezes`, oldest first and paged with `page`
  and `pageSize` (default 50, at most 200) as the other paged lists are, with
  `freezesTotal` giving how many are in force in all.
- Freezing and issuing share a per-developer advisory lock, so a grant written
  while a freeze lands is either found by the sweep or refused. The same holds
  for a passport: `POST /v1/passport/issue` now writes the passport and its
  credential in one transaction that takes the lock and reads the grant
  again, locked. A passport being written as a lockout lands is waited for,
  and the sweep sets its status bit. One whose grant a stop revoked while it
  was being issued is refused with `400 INVALID_GRANT`.
- The verifiable credential a code exchange or a delegation issues after its
  grant is committed (`credentialFormat: "vc-jwt"` or `"both"`, without
  portable passkey evidence) is written in a transaction of its own that
  reads the grant, locked, and the freeze again under the same lock. A lockout
  that lands between the grant and its credential either waits for the
  credential and sets its status bit, or, if it committed first, the call is
  refused with `403 ISSUANCE_FROZEN` and no credential is written. A grant
  revoked in between gets no credential, and the call returns without one, as
  when best-effort issuance fails.
- A lockout does not cover commerce passports
  (`POST /v1/commerce/passports/exchange`) or decision grants, which are not
  issued from grants. The runbook says how to contain commerce passports:
  disable the commerce tenant, and revoke those already issued.
- Off with the rest of the emergency stop. Unless `EMERGENCY_STOP_ENABLED=true`,
  the issuance paths do not read the freeze state and behave exactly as
  before: the passport route writes its two rows separately and the
  post-commit credential is issued as it was. Turning the flag off stops enforcing any freeze still in
  force; the runbook says to lift freezes first.
- Migration `120_emergency_stop_lockout.sql` adds the `issuance_freezes`
  table and an `emergency_stops.lockout` column with a constant default, so
  there is no table rewrite and existing stops read as sweeps. Metrics:
  `grantex_issuance_freeze_changes_total{action,scope}` and
  `grantex_issuance_refusals_total{path,reason}`. Alert rules:
  `GrantexIssuanceLockoutPlaced` and `GrantexIssuanceFreezeStateUnreadable`.
  The runbook is section 11 of `docs/self-hosting.md`.
### Revoking is no longer rate limited like ordinary traffic (default on)
- **Breaking (default flip):** while the Redis rate-limit counter is
  unavailable, revoking and the emergency stop are now served, counted per
  instance, where they used to answer `503 RATE_LIMIT_UNAVAILABLE`; and they
  and the revocation feed no longer draw on the plan budget. On by default,
  with no flag to turn on; opt out with `RATE_LIMIT_ROUTE_CLASSES_ENABLED=false`.
- Containment routes — `DELETE /v1/grants/:id`, `POST /v1/tokens/revoke`,
  `POST /v1/emergency-stop`, `POST /v1/passport/:id/revoke` and
  `POST /v1/consent-bundles/:id/revoke` — draw on a per-developer
  containment budget of 2,000 requests a minute on every plan instead of the
  plan budget. A tenant that has spent its plan quota on ordinary calls can
  still revoke; previously a free-plan tenant near its 100-a-minute quota
  waited out `Retry-After` on the one path that ends an incident.
- Containment routes fail open when the Redis rate-limit counter is
  unavailable or does not answer within 500 ms: each instance counts them in
  memory against the same ceiling, instead of answering
  `503 RATE_LIMIT_UNAVAILABLE`. The revocation itself is written to Postgres,
  so a cache outage no longer blocks it. Against a stopped Redis a revoke now
  commits after about half a second; it used to wait over a minute for the
  counter to fail and then answer `503`.
- The revocation feed and status reads (`GET /v1/revocations`, `/status`,
  `/stream`, and a consent bundle's `revocation-status`) draw on a
  per-developer status budget of 6,000 requests a minute instead of the plan
  budget, keep their per-address limits, and still fail closed.
- Every other standard API-key route is unchanged: plan budget, `503` when
  the counter is unavailable. That includes DPDP consent withdrawal and
  erasure, which can mark grants revoked but are compliance operations, not
  the incident path. Nothing previously accepted is now refused; the
  visible difference is the `X-RateLimit-*` values on the moved routes,
  which report the budget they draw on.
- New metric `grantex_rate_limit_decisions_total{bucket, outcome}` and two
  alert rules in `deploy/prometheus/revocation-feed-alerts.yml`.
- **Opt-out:** `RATE_LIMIT_ROUTE_CLASSES_ENABLED=false` puts these routes back
  in the plan budget, failing closed, as before. See the
  [rate limits guide](docs/guides/rate-limits.mdx).
### Portable WebAuthn SDK releases (2026-09-28)
- Published and independently verified `@grantex/sdk@0.7.1`, Python
  `grantex==0.6.1`, and Go SDK `v0.4.1` from the passkey release snapshot
  `a919ea8a`. They expose the typed signed grant-evidence reference and VC
  `webauthnVerified` response. npm integrity and PyPI wheel/sdist hashes match
  the verified artifacts; fresh registry installs and downloaded Go-module
  tests passed. x402 remains at `0.4.1` and was not republished.
- These artifacts do not include the subsequent audience enforcement and
  capped-scope missing-amount fixes from PRs #1440 and #1441. Those breaking
  changes remain source-only and need a separate versioned release. See
  `docs/internal/passkey-sdk-release-2026-09-28.md` for evidence and limitations.

### mcp-auth resource guard: grant token algorithms, `typ` and standard claims
Part of the unpublished `@grantex/mcp-auth` 3.0.0.
- **Breaking:** `requireMcpAuth` (Express and Hono) and
  `createMcpResourceGuard` accept only RS256 and ES256 grant tokens, as
  `spec/grant-token-0.6.md` requires, and refuse PS256 and EdDSA tokens with
  `401 invalid_token`. The default `algorithms` is `['RS256', 'ES256']`; an
  `algorithms` list naming any other algorithm throws when the middleware is
  created instead of being honoured. `/introspect` and `/revoke` verify with
  the same two algorithms. The auth service signs grant tokens only with
  RS256 or ES256, so its tokens are unaffected; an MCP server that verifies
  PS256 or EdDSA tokens from another issuer with this package must move that
  issuer to RS256 or ES256 first. There is no opt-out.
- **Breaking:** the guard, `/introspect` and `/revoke` require `typ: at+jwt`
  (or `application/at+jwt`, RFC 9068 §4). The auth service sets it on every
  grant token. Only a pre-0.6 token (no `urn:grantex:grant`, with `scp`) may
  omit it, so grant tokens issued before the auth service set `typ` keep
  working until they expire; another JWT signed with the same key, such as a
  decision grant, is refused.
- The guard reads the space-delimited `scope` claim first and falls back to
  `scp`; a pre-0.6 token is still read from `scp`, since its `scope` could
  split a scope containing whitespace. `agentDid`, `developerId`, `grantId`
  and `delegationDepth` come from `urn:grantex:grant`, then from `agt`, `dev`,
  `grnt` and `delegationDepth`. MCP servers behind the guard, including the
  developer check in `grantexDecisionVerifier`, keep working when the auth
  service sets `GRANT_TOKEN_LEGACY_CLAIMS=false` (the 0.7 default); before,
  they refused every such token. A token with neither `urn:grantex:grant` nor
  `scp`, such as an access token from the auth service's OAuth profile, is
  still refused: it is not a grant token, and the guard does not check the
  `cnf.jkt` such a token carries.
- **Breaking:** like the SDK verifiers, the guard refuses with
  `401 invalid_token` a 0.6 token whose standard claim and legacy alias
  disagree, a 0.6 token with no agent or developer in either form, a
  `urn:grantex:grant` that is not an object or has a `null` or mistyped
  member, a legacy `agt`, `dev`, `grnt` or `delegationDepth` that is `null` or
  mistyped (before, it was skipped), and a `scope` that is not a string. The
  auth service has never issued such a token.

### Decision grants are bound to the requesting agent
- Added `DECISION_GRANT_AGENT_BINDING` to the auth service, off by default.
  Only `true` and `false` are accepted; any other value makes the decision
  endpoints answer 503 rather than leave the binding silently off. **Off,
  request creation, `GET /v1/decisions/requests/{id}` and
  `POST /v1/decisions/consume` answer exactly as before**: GET returns
  `decisionGrants` to the developer API key once a request is approved, and
  consumption records `agentId` and `grantId` without comparing them and
  does not read `agentDid` or `grantToken`.
- **Breaking when turned on:** the developer API key alone never receives a
  decision grant. GET answers `decisionGrantsReady` and the approvals by
  `jti`, never `decisionGrants`. `POST /v1/decisions/consume` establishes
  the calling agent from its grant token (`grantToken`, verified as the
  release endpoint verifies it: signature, expiry, revocation, grant status
  and developer), never from `agentDid`, `agentId` or `grantId`, which, when
  sent, must be that token's agent and grant. It consumes the grants of a
  request that names an agent or a grant only with a live grant token of that
  agent and grant; no token, one that is not live, or another agent's or
  grant's is refused. A request that names no agent is consumed without a
  token, as before; a token sent with it must be live. New sub-reason
  `wrong_agent` (403), checked once the request row is locked and before any
  stored state of its grants is examined, and audited like every refusal,
  with why no agent was established (`token_check`) and the body's claims
  apart. A repeated request for the same action and case version while one
  is open for another agent or grant is refused (`wrong_agent`, 409) instead
  of answered with that request; a repeat for the same agent and grant
  answers the open request with its approvals as they stand.
- New endpoints, available whether or not the binding is on:
  `POST /v1/decisions/requests/{id}/grants` releases a request's grants only
  to a live grant token (signature, expiry, revocation and grant status
  checked) of the agent and grant it names, and records every hand-out
  (`decision.grants_released`) and refusal (`decision.release_refused`) in
  the audit chain, releasing nothing when the record cannot be written.
  `POST /v1/decisions/requests/{id}/consume` consumes the grants of a request
  that names no agent by its id, so a platform's own decision never leaves
  the auth service; a request that names an agent is refused.
- `enforce()` in both SDKs and `grantexDecisionVerifier` in `@grantex/mcp-auth`
  consume with the grant token they verified as `grantToken`, its agent DID
  as `agentDid` and its grant as `grantId` (`consume` takes `grantToken` /
  `grant_token`; the MCP guard hands the verified access token to the
  verifier). The DID never goes in `agentId`: an auth service from before
  this change accepts only a Grantex agent id there and ignores members it
  does not know, and one with the binding off reads neither `grantToken` nor
  `agentDid`, so the new SDKs consume against every version. A Python
  `DecisionConsumer` whose `consume` does not take `agent_did` or
  `grant_token` is called without them. New SDK methods `getGrants` /
  `get_grants` and `consumeRequest` / `consume_request`; both SDKs map
  `wrong_agent`.
- *Action before turning the binding on:* move every platform off reading
  `decisionGrants` from `GET /v1/decisions/requests/{id}`. A platform's own
  decision (its request names no agent) is consumed by request id; a decision
  for an agent names it on the request (`agentId`, `grantId`), is fetched with
  that agent's grant token and consumed with the same token. Map a 403 that
  carries a `subReason` as a refusal, not an authentication failure. SDKs from
  before this change send no grant token: with the binding on they cannot
  consume a decision that names an agent, and report it as
  `consume_unavailable` (still a denial). AgenticOrg governed cases read
  `decisionGrants` from GET today; the changes it needs first are listed in
  `docs/guides/agenticorg-governed-cases.mdx`.

### Bounded JWKS fetch and validated `did:web` issuers (TypeScript and Python SDKs, default off)
- Added an opt-in option, default `false`: `boundedJwksFetch` on
  `verifyGrantToken`'s options and on `verifyDecisionGrant` /
  `verifyDecisionGrants` (TypeScript), and `bounded_jwks_fetch` on
  `VerifyGrantTokenOptions` and on `grantex.decisions.verify_decision_grant` /
  `verify_decision_grants` (Python). One option covers the fetch bounds and
  the `did:web` checks below. Left off, verification is unchanged: the key set
  is fetched, and `issuerDid` / `issuer_did` is read, exactly as before. The
  clients' `enforce()` verifies with the option off and has no setting for it
  yet.
- With the option on, a JWK Set is read within the same bounds in both SDKs:
  an HTTP 200 (redirects are not followed) served as `application/json` or
  `application/jwk-set+json` (with, at most, a `utf-8` charset), no more than
  64 KiB, no more than 128 keys, and one 5-second deadline for the whole
  exchange, body included. A response outside them fails verification with a
  `GrantexTokenError` that names the endpoint and the reason, and nothing is
  cached. With it off, the Python SDK reads any `2xx` response whole under a
  10-second timeout per network operation, so a server sending a byte at a
  time is never cut off, and the TypeScript SDK takes any size, media type
  and number of keys. The cache TTL (10 minutes) and the unknown-`kid`
  refresh cooldown (30 seconds) are the same in both modes, and bounded and
  unbounded key sets for the same URL are cached separately.
- With the option on, the Python SDK asks for an unencoded body and refuses a
  compressed one, which it could only measure after decoding it; the
  TypeScript SDK measures a compressed body by its decoded size as it reads.
  Decision-grant verification with `jwksUri` / `jwks_uri` and the option on
  reads keys within the same bounds.
- With the option on, `issuerDid` / `issuer_did` is checked against the
  did:web method specification (§2.3, §2.5.2) before anything is fetched. A
  fully qualified domain name, a percent-encoded port and colon-separated path
  segments are accepted, and `did:web:issuer.example%3A8443` resolves to
  `https://issuer.example:8443/.well-known/jwks.json` (with the option off it
  still becomes a URL that cannot be fetched). An IP address, `localhost` or
  a name under `.localhost`, `.local`, `.home.arpa` or `.internal`, a
  single-label host, user information, a port outside 1–65535 and a path
  segment that is not plain DID characters are refused. A value that is not a
  `did:web` identifier is refused instead of being ignored in favour of
  `jwksUri` / `jwks_uri`.
- A DID is written in ASCII (did:web §3.5), so with the option on an
  internationalized domain is accepted in its IDNA A-label form
  (`did:web:xn--bcher-kva.example`) and any non-ASCII character is refused
  rather than converted: conversion maps some characters onto ASCII ones (the
  Kelvin sign, U+212A, becomes `k`), which would fetch keys from a host the
  DID does not spell. Both SDKs apply the same host rule, ASCII letters,
  digits and hyphens.
- `issuerDid: null` means no DID in either mode, as leaving it out does and
  as `issuer_did=None` does in Python; the TypeScript option's type is now
  `string | null`. With the option on, an empty string is refused in both
  SDKs; with it off, it is ignored, as before.
- **Planned breaking change:** a later major release turns the option on by
  default, with `boundedJwksFetch: false` / `bounded_jwks_fetch=False` as the
  explicit opt-out. Before turning it on, verify tokens from an issuer on a
  private network with `jwksUri` / `jwks_uri` and `issuer` instead of a DID.
  The 128-key cap leaves room for the auth service's default set (one signing
  key and 13 `grantex-YYYY-MM` aliases) and for `JWT_LEGACY_KID_MONTHS` at
  its maximum of 120; a self-hosted auth service keeps its whole JWK Set
  within 128 keys and 64 KiB (`docs/self-hosting.md`).
- The Go SDK and the other TypeScript verifiers (the CLI, mcp-auth and mpp)
  are not changed yet, and the auth service can be configured to publish a
  larger set than the bounded fetch accepts; `FINDINGS.md` tracks both, and
  the default flip.
### mcp-auth: the purpose on the consent page is the purpose on the grant
- `@grantex/mcp-auth` 3.0.0 (prepared, not published) sends `grant.purpose` to
  Grantex as the `purpose` of `POST /v1/authorize` once the Principal
  approves the consent page, so the grant, and its token's
  `authorization_details`, carry the purpose the page showed. Before, the
  purpose was only displayed. With a purpose configured, the page's note
  says that Grantex records it on the grant; without one, the note (new
  `consentPage.text.noPurposeNote`) speaks only of call limits, which are
  still labelled as declared by the service.
- Fails closed when Grantex does not confirm it: `POST /v1/authorize` echoes
  the purpose it bound, and an answer without it (a server that predates
  purpose-bound grants ignores the field) ends the authorization with
  `502 server_error` rather than issuing a grant without the purpose.
- A purpose Grantex refuses (`400 INVALID_PURPOSE`: a purpose outside the
  vocabulary, or requested scopes that name no connector) reaches the client
  on its redirect URI as `error=invalid_scope`, with a fixed description
  naming the purpose, instead of the generic `502` "The upstream
  authorization request failed". Upstream text is still not relayed to the
  client.
- New `warn` option (default `console.warn`) for the operator. A purpose
  refusal is reported with Grantex's reason, error code and request id, on
  one line with the reason cut to 300 characters; an unconfirmed purpose is
  reported too. Start-up still checks only the purpose's syntax, because
  Grantex does not publish its vocabulary in its metadata: a well-formed
  term outside the vocabulary starts cleanly and then refuses every
  authorization after consent with `invalid_scope`, as the guide now says.
- `grant.authorizeParams` cannot set the purpose. It may repeat
  `grant.purpose`; any other `purpose`, or one when `grant.purpose` is unset,
  refuses the authorization with `500 server_error` before Grantex is
  called, so neither value silently wins.
- Breaking: `createMcpAuthServer` refuses to start when `grant.dataRegion` is
  set. `POST /v1/authorize`, which mcp-auth calls, takes no data region, so
  a grant made through mcp-auth cannot carry one and the page showed a
  restriction the grant did not carry. Remove the option; the region row
  reads "None declared" and `ConsentViewModel.dataRegion` is never set.
- Breaking for a deployment that returned `purpose` from `authorizeParams`
  without setting `grant.purpose`, as the 3.0 guide suggested: set
  `grant.purpose` instead, which the page then shows.
- Not behind a flag: 3.0.0 is unpublished, and a purpose is sent only when
  `grant.purpose` is configured (leave it unset to send none). No
  auth-service or SDK change. Documented in `docs/mcp-auth.md` ("Purpose").
### Vendor denylist gate
- A new **Vendor Denylist** workflow fails a pull request that names a
  denylisted identity-verification, KYB/KYC, AML or screening vendor in its
  added lines, file paths, commit messages, branch name, title or description,
  and fails when any tracked file does. The check is
  `scripts/check_denylist.py`: only a salt and the salted SHA-256 hashes of the
  terms are committed (`security/denylist.sha256`), and a failure gives the
  location and word number, not the matched line. It fails closed when git,
  the hash file or a tracked file it has to read misbehaves, and when a path
  given to the audit matches no tracked file.
- The same check prints a warning, with the location and the house term, for
  each term the house terminology in `AGENTS.md` replaces (kill switch,
  white-label, anomaly, trust provider, verification partner, verification
  result). Warnings never change the result. The existing uses, most of them
  the published `/v1/anomalies` API and its documentation, are recorded in
  `FINDINGS.md`; renaming them is a separate product decision.
- `make check` runs the audit over every tracked file (`make check-denylist`)
  and `make test` runs the check's own tests (`make test-scripts`); the
  Python 3.9 SDK CI job runs those tests too. The check needs only Python 3.9
  or later and git. See "Vendor-neutral names" in `CONTRIBUTING.md`.
- Two existing lines the audit flagged were reworded without changing their
  meaning: a portal test title and one sentence of the draft privacy policy.
- CI and documentation only; no product change, nothing behind a flag.

### Portable evidence rollout and VC revocation
- Added `IRREGULARITY_CASCADE_REVOCATION_ENABLED` (default `false`). When enabled,
  high/critical irregularity responses revoke the affected agent's grants,
  descendants, wallet reservations, VCs, and status-list bits in one database
  transaction. Portable evidence requires this flag at startup.
- Added `PORTABLE_WEBAUTHN_EVIDENCE_STATUS_CHECK_ENABLED` (default `false`).
  When enabled, issuer verification checks evidence-bearing VCs against the
  stored credential and complete grant ancestry, rejecting broken and cyclic
  chains. Enable it before evidence issuance and keep it on during an issuance
  rollback; startup rejects issuance without this and cascade revocation.
  An explicit, idempotent reconciliation command repairs
  active descendants and VCs left behind by historical grant-only revocations,
  including public status-list bits. Local Postgres and Chromium regressions
  cover both paths.
- Expanded the isolated production passkey test to verify the exported
  assertion, grant-reference digest, refresh, delegation, and revocation.

### Portable WebAuthn assertion evidence (default off)
- Added `PORTABLE_WEBAUTHN_EVIDENCE_ENABLED` (default `false`). When enabled,
  verified consent assertions are retained, bound to new grants, referenced by
  signed grant tokens and opt-in VCs, and inherited by delegated grants.
  Requested VCs commit atomically with root and delegated grants when the
  feature is enabled or their parent already carries assertion evidence.
- Existing grants do not acquire historical assertion evidence. Once enabled,
  a previously approved live authorization request without captured evidence
  returns `PASSKEY_EVIDENCE_REQUIRED` at token exchange; the principal must
  complete new passkey consent. Deploy migration 119 and review the
  [WebAuthn rollout guide](docs/features/fido-webauthn.mdx) before enabling.
- TypeScript, Python, and Go SDK source now exposes the signed grant evidence
  reference and the corrected VC verification response. These source changes
  are not present in the previously published SDK versions until released.

### Primary SDK registry releases (2026-09-27)
- Published `@grantex/sdk@0.7.0` and `@grantex/x402@0.4.1` to npm from the
  verified main-branch artifacts. The registry SHA-512 integrity values match
  the tested tarballs exactly; a clean consumer installed both and resolved
  the hosted passkey, account irregularity policy, and x402 public APIs.
- Published Python `grantex==0.6.0` to PyPI from the verified main-branch
  artifact. The wheel SHA-256 is
  `3d4df0aef712945aaa89762b75403f9ca26460ff5a01f9cf69da4db71c8e7b76`;
  the sdist SHA-256 is
  `a4c0852cd5da812f520a596b063a1ae678079fbae365afd822c1972ea6f117c5`.
  A clean install from the public PyPI index succeeded.
- Published Go `github.com/mishrasanjeev/grantex-go@v0.4.0` from
  `cd3322e0bc8dd3a8a2afdbab729e6c68f0cb1a26`. The public Go proxy
  resolved the tag and its downloaded module passed `go test ./...`; the
  synced source also passed `go vet` and `go test -race`.
- The release workflow verified all four distributions, but automated
  publication still needs npm/PyPI trusted publisher setup and a Go release
  credential. These releases used the maintainer's authenticated npm/Twine
  CLIs and a tested Go repository tag.

### Hosted passkey enrollment and account irregularity response
- Added a default-off hosted passkey enrollment flow with authenticated,
  tenant-bound, one-use links, required user verification, and a browser page.
  Live consent still requires a verified passkey and has no weaker fallback.
- Added a default-off account response policy for the legacy irregularity
  detector: alert-only or automatic revocation of all active grants for a
  high/critical finding's agent. Existing accounts retain automatic revocation.
  Policy changes are recorded in a database history table in the same transaction.
- When the response-policy rollout is enabled, explicit detector runs now emit
  `anomaly.detected` via the existing event/webhook bus. Channel records do not
  independently dispatch notifications.
- Added TypeScript, Python and Go SDK methods, portal controls, migrations and
  tests. Deployment and registry publishing are tracked separately; consult
  the release matrix for the independently verified package versions.

### One engineering guide for every contributor
- `AGENTS.md` is the repository's engineering guide, and the other guide file
  in the root carries the same text. It sets out the hard rules (no tool
  attribution in commits, branches or docs; vendor-neutral provider
  interfaces; house terminology; no new public exposure; synthetic data;
  placeholder secrets; standards cited from their current text; new
  behaviour behind default-off flags, since a merge to `main` deploys the
  auth service) next to the existing security and verification conventions,
  branch-per-change and Conventional Commits.

### Integration tests keep off the shared database
- The auth-service suite fails if any test file created tables in the shared
  integration database (`AUDIT_INTEGRATION_DATABASE_URL`) rather than a
  database of its own. Every test can pass while the run fails, with a message
  naming the tables and `createTestDatabase`. The per-file databases that
  removed the migration deadlock were a convention; this enforces it.
  FINDINGS G-30.
- The Chromium decision-grant test (`npm run test:e2e`), which the guard
  caught migrating the shared database, now uses a database of its own too.
- The migration-ledger test creates its per-test databases through the same
  helper, so a database it fails to drop is reported instead of left behind
  unsaid. FINDINGS G-31.
- Integration test clean-up drops each database even when closing its pool
  throws, and the database helper closes its admin connection when
  `CREATE DATABASE` itself fails.
- The signing-key integration test that migrates its database from empty has
  a two-minute limit instead of the suite's ten seconds, which it could
  exceed on a loaded machine and then deadlock the next test. FINDINGS G-32.
- Test-only; no product change, no schema change, nothing behind a flag.

### Transaction handles stay transaction handles
- Every `sql.begin(...)` callback in the auth service types its handle as a
  transaction, and the query-only helpers those callbacks reach take that type
  rather than the pool's. Widening a transaction back to the pool type put
  `begin` within reach again, and a nested transaction throws
  `sql.begin is not a function`, aborts the caller's transaction and rolls its
  work back — which is how a cascade revocation once left grants active while
  reporting success. FINDINGS G-27.
- `queries()`, which presents the pool to those helpers, no longer offers a
  `savepoint` the pool does not have: reaching for it throws where the mistake
  is made rather than inside postgres.js.
- Types and one wrapper; no behaviour change, no schema change, nothing behind
  a flag.

### Outbound HTTP
- `safeFetch` frames a request body with `Content-Length`. Without it node
  sends the body with `Transfer-Encoding: chunked`, which is valid HTTP/1.1 but
  which plenty of servers, gateways and filtering proxies refuse on a POST - an
  OpenID Connect token endpoint among them, so an approver's sign-in for a
  decision grant could fail at the token exchange against such a provider. The
  length is always known, because the body is materialised before the request
  is made; an explicit `Content-Length` or `Transfer-Encoding` is left alone.

### Decision grants
- **`POST /v1/decisions/consume` now returns the grant identifier alongside
  each approver (`approvers[].jti`).** A platform that records who decided
  needs the pair, and the response gave it two arrays it could only line up by
  position - which is not safe: `jtis` is in the order the caller presented the
  tokens, while `approvers` is ordered by approval position, so for a four-eyes
  decision the two can genuinely disagree and a platform pairing them by index
  can attribute a grant to the wrong approver. The audit entry written in the
  same transaction already recorded the pair; the response was the same
  projection minus `jti`, and is now identical to it. Additive: every existing
  field is unchanged.

### Revocation feed: fewer entries, and a poll that does not nest
- Deleting an already-revoked grant's tokens no longer writes a second feed
  entry. Cascade revocation sets `grants.status` and leaves
  `grant_tokens.is_revoked` alone, so when `DELETE /v1/agents/:id` later
  removed the rows, the grant trigger correctly skipped the grant while the
  token trigger wrote a `token_revoked`/`deleted` entry for a credential the
  feed had already reported. Clients were told twice about something already
  revoked, and the feed re-inflated exactly while the prune worker was trying
  to bound it. Migration `116_revocation_feed_deletion_skip.sql` replaces the
  trigger function; it touches no table.
- The hub drains a backlog in a loop instead of calling itself. A full page
  used to re-enter the poll from inside itself, so a backlog of N entries
  nested N/`MAX_PAGE` promise frames — and a backlog is what a large cascade
  or an emergency stop produces. It is also bounded per call, so one
  developer's backlog cannot hold the event loop; the remainder is picked up
  on a later turn, on a timer the hub tracks and `stop()` clears.
- The drain only reads again when the cursor actually moved. `settledCursor`
  ignores entries younger than the settle window, so a large cascade — every
  entry brand new — left the cursor where it was while the page stayed full,
  and the loop re-read the same thousand rows for the whole window (1779 pages
  and 3558 round-trips over 15 s for one developer with a 2500-entry backlog,
  measured). The 500 ms poll interval owns that retry now. Delivery was always
  correct; the cost was load, on the path that has to deliver revocations
  within two seconds.
- `grantex_revocation_feed_polls_total` still counts polls, not pages, now
  that a poll can read several pages.
- **FINDINGS G-26** records that the settle window measures insert time rather
  than commit time.

### Revocation feed: no revocation lost, no stale suspension after a reconnect
- A poll that failed part way through could lose a revocation. `readSince`
  succeeded, the entries were marked delivered, then `settledCursor` threw —
  so nothing was sent, and the next successful poll filtered those entries out
  as already delivered and could advance the cursor past them. Nobody was ever
  told, while the stream's heartbeats kept reporting the feed healthy. Every
  query a poll needs now runs before any state changes.
- Both SDKs replace their in-memory set from a snapshot instead of applying it
  on top. A snapshot is the complete list of what is revoked or suspended
  *now*, so merging kept anything resumed while the client was disconnected: a
  grant suspended, then resumed during the outage, stayed denied until it
  expired. The new set is swapped in only after every page has arrived, so a
  failure part way through leaves the previous one intact.
- A revocation stream whose replay failed decremented the per-developer
  connection count without marking itself closed, so a later `close` event
  decremented it again and the cap drifted upwards. One cleanup path now
  handles every way a stream ends.

### Release versions for the SDKs
- `@grantex/sdk` 0.6.0 -> 0.7.0, `grantex` (Python) 0.5.1 -> 0.6.0, `@grantex/cli`
  0.3.0 -> 0.4.0, `@grantex/x402` 0.4.0 -> 0.4.1 and the Go SDK 0.3.0 -> 0.4.0.
  The published 0.6.0 and 0.5.1 packages predate decision grants and evidence
  packages, so the code in this repository could not be released under those
  numbers: npm and PyPI refuse to replace a published version.
- `@grantex/cli` now requires `@grantex/sdk >= 0.7.0`, the first version with the
  evidence module it loads. Publish the SDK before the CLI.
- `Publish primary SDKs` reads every version from its manifest instead of
  repeating literals in step names, assertions, artifact paths and the Go tag,
  and refuses to start when a version is already on npm or PyPI, naming the
  manifest to bump.

### Evidence export in the auth service
- **Breaking:** `POST /v1/audit/log` now refuses actions starting with
  `evidence.`, `decision.` or `grantex.` (`400 AUDIT_ACTION_RESERVED`) and
  metadata members starting with `grantex:` (`400 AUDIT_METADATA_RESERVED`).
  Those names are written only by the platform; accepting them from tenants
  would let a tenant forge an evidence anchor or a decision record.
- New `POST /v1/evidence/cases/{caseId}/records` (run context, tool calls,
  policy evaluations, recommendations, dispositions), off by default
  (`EVIDENCE_EXPORT_ENABLED`). Records are validated completely when written,
  including references to earlier records, the grant chain and grant
  validity; idempotent on their ids (same content: no-op, different: `409`);
  and stored as platform-authored audit entries in server recording order.
  `POST /v1/evidence/cases/{caseId}/void` withdraws a record without deleting it.
- New `POST /v1/evidence/cases/{caseId}/export`: re-verifies each source audit
  entry's hash and link, takes decisions only from the decision-grant store,
  marks records made after a consumption or export as late, derives the case
  state, keys identifiers and content per case, anchors the root as a
  platform audit entry (subject to plan limits), optionally signs root and
  anchor with the platform key, and returns the root and anchor in headers.
  Disclosure needs `EVIDENCE_DISCLOSURE_DEVELOPER_IDS`.
- Tampered or unlinked source entries return `409
  EVIDENCE_CHAIN_VERIFICATION_FAILED`, increment
  `grantex_evidence_chain_verification_failures_total` and raise the alert
  (`deploy/prometheus/evidence-alerts.yml`); export duration is
  `grantex_evidence_export_duration_seconds`.
- Migrations 099 and 100 add the `evidence_records`, `evidence_cases` and
  `audit_entry_counters` tables and a counter trigger on `audit_entries`,
  created with a two-second lock timeout so startup is never blocked. Invalid
  evidence settings stop the service at startup.

### Evidence CLI
- `grantex evidence verify package.json --root <root>` in `@grantex/cli`, and
  `grantex-evidence verify` in the Python SDK (a separate name so it does not
  clash with the npm `grantex` binary): exit 0 only when the package verifies,
  1 on any break with entry, field, expected and actual values, 2 on usage
  errors including a missing or malformed `--root`. The output states the
  trust basis: anchor internal-consistency-only, pinned or covered by the
  verified service signature. `--anchor`, `--require-anchor`, `--jwks`,
  `--require-signature`, `--skip-signature`, `--max-bytes`, `--json`.
- `grantex evidence export <caseId>` / `grantex-evidence export` verify the
  exported package against the returned root and anchor before writing it.
- `@grantex/cli` loads the evidence module lazily and starts with an
  `@grantex/sdk` that lacks it, reporting that evidence needs
  `@grantex/sdk >= 0.7.0`; the dependency floor is raised when that SDK is
  released. The command-count test changes to 33.
- Python: `grantex.evidence.record_evidence` (batches of 100),
  `void_record` and `export_package` call the evidence endpoints.

### Evidence package library
- New `grantex.evidence` (Python) and `evidence` namespace of `@grantex/sdk`
  (also `@grantex/sdk/evidence`): build, canonicalise and verify evidence
  packages (`spec/evidence-package.md`) with identical results in both
  languages for every case in `spec/examples/evidence/`.
- Verification requires a trusted root, fails closed and reports the exact
  failing link; it enforces privacy keying, entry authority, recording order,
  clock skew, grant and decision validity windows, complete single-use
  consumptions, unsourced-input marking and void records, and reports the
  anchor and signature trust status.
- Builders key `principal`, `approver`, `subject`, `record` identifiers and
  `content` digests per case (JCS-array HMAC derivations) and replace
  `action_hash` with a keyed `action_ref` while the subject is pseudonymised.
- Canonicalisation uses the shared RFC 8785 implementation
  (`grantex.canonical`, `canonical.ts`).

### Evidence package format
- New specification of the per-case evidence package, format 1.0
  (`spec/evidence-package.md`), JSON Schema
  (`spec/evidence-package-1.0.schema.json`) and shared examples and test cases
  (`spec/examples/evidence/`): grant chain, tool calls with keyed content
  digests and upstream record references, run context, policy evaluations,
  recommendations, screening dispositions, decisions and consumptions,
  revocations and voids; every entry records who asserted it and when it was
  recorded; hash chain, platform anchor and service signature over root and
  anchor.
- Private by default: identifiers, record references and content digests are
  keyed per case, with operator-approved disclosure.
- New concepts page `docs/concepts/evidence-and-verification.md`.

### Migrations are applied once per database
- `runMigrations` keeps a `schema_migrations` ledger (filename, checksum,
  applied-at) and applies each file at most once. Until now every process start
  re-executed all migration files; they are idempotent, so the result was
  correct, but ten of them are `ALTER TABLE grants ADD COLUMN IF NOT EXISTS …`
  and Postgres takes the `ACCESS EXCLUSIVE` lock **before** evaluating
  `IF NOT EXISTS` — a no-op statement still queued behind any in-flight
  transaction on `grants`, and every reader arriving after it queued behind
  that request. On a rolling deploy the starting instance could stall the
  running instance's authorization path. A start with nothing to apply now
  issues no DDL at all. FINDINGS G-18.
- The applying session sets `lock_timeout` (`MIGRATION_LOCK_TIMEOUT`, default
  `2s`) and retries a few times, so a boot that cannot take a lock fails
  loudly instead of stalling a table, then resets it before the connection
  returns to the pool so no application statement inherits it. The value is
  validated at startup rather than on the first boot with something pending.
  A file whose content changed after it was applied is reported and never
  re-applied; so is a ledger row whose file is no longer on disk, because a
  renamed migration counts as pending and runs again.
- An index a cancelled `CREATE INDEX CONCURRENTLY` left `INVALID` is dropped
  before its migration is retried; `CREATE INDEX CONCURRENTLY IF NOT EXISTS`
  matches such an index by name and would otherwise never rebuild it. The
  repair runs per file and on every attempt, and a file is **not** recorded in
  the ledger while one of its indexes is invalid — otherwise a build that
  timed out mid-attempt would be skipped by its own retry, recorded as
  applied, and never looked at again, leaving an index unusable for reads and
  still maintained on every write.
- New `node dist/cli/migrate-baseline.js` records every migration file as
  applied **without executing any of them**, for a database already at head
  that has no ledger. It verifies that precondition itself rather than trusting
  the operator: every `CREATE TABLE IF NOT EXISTS` and `ALTER TABLE ... ADD
  COLUMN IF NOT EXISTS` in the migration files must already exist in the
  database, or it refuses and names what is missing. Recording a file as
  applied means no later start ever applies it, so baselining a partly
  migrated database would leave the service on an incomplete schema for ever.
  `--dry-run` prints the verdict, writes nothing at all — not even the ledger
  table — and exits non-zero when the database is not at head, so it can gate
  a deploy script. On a database that is not at head it prints what is missing
  and *not* the count of files a baseline would record, which is the number a
  reader would otherwise latch onto.
- The migration summary is logged and counted (`grantex_migrations_total`) by
  both callers instead of being discarded.
- **Upgrade note:** on an existing database, run
  `node dist/cli/migrate-baseline.js` against it immediately before deploying
  this release; the deploy's first start then applies nothing. Without it that
  first start applies every file once (that is what fills the ledger, and all
  files are idempotent) — safe, but it fails the boot if a transaction is
  holding a row in `grants` past `MIGRATION_LOCK_TIMEOUT`, which means a
  retried deploy. See `docs/self-hosting.md` section 6.
- `runMigrations` now returns a summary (`applied`, `skipped`, `changed`,
  `repairedIndexes`) instead of `void`.

### Breaking changes from 0.5 (summary)
`docs/migration-0.6.md` explains each item and what to do. Manifests,
purpose-bound grants, caps, signing and claims each have their own entry
below.

- **Manifests.**
  - Object-form tool declarations are validated strictly.
  - Manifest files with a duplicate key are rejected.
  - `cost_units` is a reserved tool name.
  - `enforce()` denies calls it cannot evaluate: a tool with
    `allowed_purposes` needs a matching grant purpose, a tool with
    `requires_decision` needs decision grants (`decision_required` without
    them), and a tool with
    caps needs a caps meter.
- **Purpose-bound grants.**
  - `POST /v1/authorize` rejects an unknown `purpose`, or a purpose without a
    connector scope, with `INVALID_PURPOSE`.
  - `enforce()` denies every call on a token with malformed
    `authorization_details`.
  - `enforce()` applies a tools entry's `tools` list.
- **Caps.** Grant caps with wildcard or unknown keys, windows or counts deny
  every call on the connector. Units are not refunded when a call fails.
- **Signing.**
  - Key ids are RFC 7638 thumbprints. The RSA key is also published under
    the pre-0.6 `grantex-YYYY-MM` kids, which the auth service still
    accepts, so outstanding tokens keep verifying across months and
    instances.
  - Tokens may be ES256 when a deployment sets `JWT_SIGNING_ALG=ES256`, so
    verifiers that pin RS256 must allow ES256 first.
  - Switching to the postgres key store imports the env keys with the same
    kids.
  - SDK verifiers refuse a key whose type, curve, `alg` or `use` does not
    match the token's algorithm.
  - The auth service refuses to start with an RSA key under 2048 bits, a
    non-P-256 EC key, an invalid verification key set, or (postgres store) a
    retired-key grace shorter than `MAX_GRANT_LIFETIME_SECONDS`.
- **Claims.**
  - `GRANT_TOKEN_LEGACY_CLAIMS` keeps the `agt`, `dev`, `grnt`, `scp`,
    `parentAgt`, `parentGrnt`, `delegationDepth` and `bdg` aliases in tokens.
    It is on for 0.6 and **defaults to off in 0.7**, and SDK verifiers stop
    reading the aliases by default in 0.7.
  - Delegated `act` claims are nested.
  - A 0.6 token whose standard claim and alias disagree is refused; pre-0.6
    tokens are read from `scp`.
  - SDK verifiers refuse null or mistyped claims.
  - New authorization requests refuse scopes containing whitespace. Existing
    such grants keep working, but their tokens omit `scope`.
  - `enforce()` honours decision references in the grant.
  - TypeScript `GrantTokenPayload.agt`, `dev` and `scp` are optional and
    deprecated.

### Migration guide
- `docs/migration-0.6.md` covers every break from 0.5 to 0.6. It gives an
  upgrade order (verifiers first, then the auth service, then new features,
  then turning off legacy claims before 0.7), plus the database migrations,
  the new settings and a checklist.

### Event bridge: ingestion hardening
- Every unverifiable delivery now answers one opaque `401 {"err":
  "unverifiable"}`, including a source whose developer is outside
  `EVENT_BRIDGE_DEVELOPER_IDS`, which used to answer `404` and so was a
  source-existence oracle in exactly the staged rollout the docs recommend.
  Distinguishing an unknown source from a bad signature from a stale timestamp
  told anyone who could reach the endpoint which source ids exist and how far a
  guess had got. The precise reason stays in the log and in the `reason` label
  of the failure counter. The response *body* is what is indistinguishable: a
  real id still costs more time than an invented one, which the concepts page
  now says. **Break:** a sender that matched on the previous `err` values sees
  `unverifiable` instead.
- Ingestion rate limiting is keyed on the client address alone. Including the
  source id let an attacker mint a fresh bucket per made-up id — the bypass the
  default limiter already documents for bearer tokens — and
  `EVENT_BRIDGE_RATE_LIMIT_PER_MINUTE` is now read per request rather than once
  at boot, as its documentation said.
- An hourly worker prunes `event_bridge_receipts`, but only once a receipt is
  older than the window in which its own source would still accept that
  delivery, and never sooner than `EVENT_BRIDGE_RECEIPT_RETENTION_HOURS`
  (default 48): pruning earlier would re-open the replay window the receipt
  exists to close. That window is **twice** `toleranceSeconds` — the webhook
  timestamp check is two-sided, so a delivery timestamped in the future stays
  acceptable until `received_at + 2 × tolerance` — or `maxAgeSeconds` plus
  twice the clock skew for a SET. Raising a source's tolerance later widens the
  window only for new deliveries; rotate its secret at the same time, because
  receipts already pruned cannot come back.
### Revocation reliability
- Revocation transactions (cascade, suspend, resume and re-evaluation) retry on
  `deadlock_detected`, `serialization_failure` and `lock_not_available` instead
  of failing. A revocation competes with delegation, token refresh and — during
  a rolling deploy — the startup migrations, and Postgres raises those errors
  precisely because retrying is the right answer. See FINDINGS G-18.

### Event bridge: review fixes
- Credentials issued for a grant are revoked **in the same transaction** as the
  grant. Fire-and-forget left a status-list bit and a credential row untouched
  whenever the call failed, and because the delivery that caused it was already
  finalised, every retry was a duplicate — the credential stayed verifiable
  after its grant was revoked.
- A target that resolves a parent and its delegated children (a principal or an
  agent) now makes **one** suspension rooted at the top-most grant, instead of
  one per grant; resuming the top-level grant restores the whole subtree. A
  grant already held by an earlier suspension is never moved into a later one,
  so resuming the later one cannot resurrect it.
- Every action carries the context of the event that matched it. A Security
  Event Token carrying several events used to label every revocation with the
  first member's type, and re-evaluation entries inherited that type while
  carrying another event's subject.
- Re-evaluation is at most once per source, event and rule
  (`event_bridge_rule_actions`, migration 115, claimed in the same transaction
  as the audit entries). Revoking and suspending are idempotent; asking the
  relying platform to look again was not, so a retried delivery asked twice.
- The subject copied into the audit chain and the outbound event is bounded:
  scalar members with plain keys, values truncated at 256 characters, at most
  20 members, and `subject_truncated` when anything was dropped. It is
  provider-supplied and was written verbatim.
- Webhook subscriptions accept every event type the platform publishes. The
  route's list was three hardcoded values, so a developer could not subscribe
  to `grant.suspended`, `grant.resumed` or `grant.re_evaluation_requested`
  although they are delivered; both the validation and the error message are
  now derived from `EVENT_TYPES`, with a test that every publishable type is
  subscribable.
- `PUT /v1/grants/:id/subject-refs` checks the grant inside the transaction
  that writes the bindings, holding the row.

### Event bridge: mapping rules and cascade revocation
- Declarative mapping rules per developer (PRD G-6) turn a verified event into
  one action: `POST/GET /v1/event-mapping-rules`, `GET/PATCH
  /v1/event-mapping-rules/:id`. A rule names an event type (exact or a `*`
  prefix), up to ten conditions over paths inside the event, a target
  (`grant_id`, `principal_id`, `agent_id` or a `subject_ref` binding) and one
  action: `suspend`, `revoke` or `re_evaluate`. `mode: observe` records what a
  rule would have done and changes nothing.
- `PUT/GET /v1/grants/:id/subject-refs` binds the identifiers a grant was
  issued for (business reference, case id) so events about a subject resolve to
  it. Bindings on a parent grant cover everything delegated beneath it.
- `revoke` cascades: the grant and every grant delegated beneath it, to any
  depth, are revoked in one transaction, wallet reservations released,
  credentials revoked, one audit entry per grant appended to the developer's
  hash chain, and `grant.revoked` emitted. It takes the same per-developer lock
  as delegation, so a child delegated during a cascade is either included or
  never created.
- `suspend` is reversible revocation (new grant status `suspended`, which every
  authorisation check treats as inactive); `POST /v1/grants/:id/resume`
  restores exactly the grants one suspension suspended, refuses while an
  ancestor is revoked or suspended, and keeps working when the event bridge is
  off. `re_evaluate` changes nothing and emits
  `grant.re_evaluation_requested` to the relying platform.
- Actions of one developer can never reach another developer's grants: every
  resolution and update is scoped by `developer_id`, and a rule may only name
  an event source of its own developer.
- Audit actions `grantex.grant.revoked`, `grantex.grant.suspended`,
  `grantex.grant.resumed` and `grantex.grant.re_evaluation_requested` carry the
  cause, the trigger in the evidence-package vocabulary, the root grant and the
  depth. The `grantex.` prefix and the `grantex:platform` marker stay refused on
  `POST /v1/audit/log`, so a tenant cannot forge one.
- New events `grant.suspended`, `grant.resumed` and
  `grant.re_evaluation_requested` for webhooks and the event stream.
- Metrics `grantex_event_bridge_rule_matches_total{action,mode}`,
  `grantex_event_bridge_actions_total{action,outcome}`,
  `grantex_grant_revocations_total{action,cause}` and
  `grantex_revocation_propagation_seconds{stage}`, with alert rules for slow
  event-driven revocation, unreadable targets and revocation bursts.
- Migration `111_event_mapping_rules.sql` adds three tables (mapping rules,
  subject bindings and the suspension bookkeeping); it alters no existing
  table, and nothing reads them with the flag off.

### Revocation reliability
- Revocation transactions (cascade, suspend, resume, re-evaluation and the
  emergency stop summary) retry on `deadlock_detected`,
  `serialization_failure` and `lock_not_available` instead of failing. A
  revocation competes with delegation, token refresh and — during a rolling
  deploy — the startup migrations, and Postgres raises those errors precisely
  because retrying is the right answer. See FINDINGS G-18.

### Emergency stop
- `POST /v1/emergency-stop` (developer API key, own tenant) and
  `POST /v1/admin/emergency-stop` (`ADMIN_API_KEY`, any tenant) halt every
  agent under a grant, an agent, a principal or a whole developer (PRD G-6,
  US-5). Off unless `EMERGENCY_STOP_ENABLED=true`.
- `confirm` must repeat exactly `stop <type>:<id>`; anything else is refused
  with `412 CONFIRMATION_REQUIRED` before anything is revoked. The expected
  phrase is not echoed back — handing it over defeats the confirmation.
  `dryRun: true` reports how many grants the scope covers and revokes nothing,
  and the rehearsal is itself recorded with `dry_run = TRUE`, so
  `GET /v1/emergency-stops` shows who measured a tenant's blast radius and
  when. A developer key can only ever stop its own grants; an operator call
  records the address it came from, never the key.
- The stop sweeps: it revokes what the scope covers, then re-reads the scope
  until it comes back empty (up to five passes), so a grant delegated while it
  runs is caught. It is **not** a lockout — the same credential can mint a new
  grant immediately afterwards, the response says `lockout: false`, and the
  runbook gives the order (rotate the credential, then stop).
- The `emergency_stops` record is updated as each batch completes and carries a
  `status` (`running`, `completed`, `incomplete`, `failed`), the number of
  sweeps and the error, so a stop that failed part way through can never read
  as though nothing happened.
- Underneath it is a cascade revocation per matched grant, so a stop appears in
  the audit hash chain (one `grantex.grant.revoked` per grant with cause
  `emergency_stop`, plus a `grantex.emergency_stop` summary) and on the
  revocation feed, and SDKs in feed mode deny the agents' next calls.
  `GET /v1/emergency-stops` lists what was stopped, when, by whom and why.
  `agentsStopped` names at most 100 agents; `agentsStoppedTruncated` and
  `agentsStoppedTotal` say when that list was cut and how many there really
  were, in the response and in the permanent audit summary.
- Every grant the scope covers is revoked, including **suspended** ones, and
  the bookkeeping a resume needs goes with them: a suspension pending an
  investigation cannot be resumed after a stop over its scope. The runbook
  says so, alongside what a stop cannot reach at all (decision grants and
  passports already issued, work already in flight, agents watching neither
  the feed nor the status endpoint).
- Release test: `tests/e2e/emergency-stop.test.ts` runs agents at three depths
  of a delegation chain plus one that checks revocations `online` rather than
  through the feed, stops them with one call, cross-checks the reported count
  against the grants the API listed as live, asserts every agent's next call is
  denied within two seconds, and asserts that a grant minted afterwards is
  live — because the stop is a sweep, not a lockout; `scripts/revocation-release-test.sh` runs it
  beside the propagation measurement. A second case delegates grants **while**
  a stop is running and asserts nothing is left live, which is the property
  sweeping exists for.
- The revocation retry backs off with full jitter, so two transactions that
  deadlocked against each other do not collide again on the retry.
- The propagation harnesses now fail when the revoke call *itself* takes more
  than `REVOCATION_REVOKE_CALL_BUDGET_MS` (default 10 s). Propagation is timed
  from when that call returns, so a throttled call used to be printed and
  passed over — on the containment path (FINDINGS G-23). Any latency figure
  from a run is environment-specific: an independent reviewer measured p95
  100–506 ms where this checkout's machine measured tens of milliseconds. The
  release test asserts the requirement, not a number.
- Runbook: section 11 of `docs/self-hosting.md` (rehearsal, blast radius, what
  to do when an agent keeps running, and what to do if the API is
  unreachable). Metric `grantex_emergency_stops_total{scope,outcome}` with an
  alert rule; migration `113_emergency_stops.sql` adds one table, and adds its
  later columns with `ALTER TABLE … ADD COLUMN IF NOT EXISTS` rather than
  inside the `CREATE TABLE IF NOT EXISTS`, which a database that already had
  an earlier version of the table would skip whole.
- **FINDINGS G-22** records the lockout gap as a tracked follow-up: the stop
  revokes what exists and does not stop new grants being issued, which is
  disclosed everywhere but is still a design gap. **FINDINGS G-23** records
  that `DELETE /v1/grants/:id` and the stop share the plan rate-limit bucket,
  so containment is throttled like ordinary traffic on the free plan.

### Revocation feed: SDKs see revocations within seconds
- `enforce()` verifies a grant token offline, so a revoked grant's token stays
  valid until it expires. The revocation feed (PRD G-6) closes that gap. It is
  on by default and the SDKs default to `online` (see the Breaking entry
  above); `REVOCATION_FEED_ENABLED=false` turns it off, and
  `REVOCATION_FEED_DEVELOPER_IDS` limits it to named developers. With the feed
  off every route answers 404.
- `GET /v1/revocations` serves a paged snapshot of everything currently revoked
  or suspended with the cursor to stream from, or the changes after a cursor
  (ETag, `304`, optional `wait` long-poll); `GET /v1/revocations/stream` is a
  Server-Sent Events stream of `revocation` entries with a heartbeat every
  second; `GET /v1/revocations/status` answers for one grant or token.
- Both SDKs gain `revocationCheck` / `revocation_check`: `online` (a
  check per call; the default, see the Breaking entry above), `feed` (an
  in-memory set kept current by the feed) and `offline` (the opt-out: no
  check), settable per client or per call.
  `RevocationFeed`, `RevokedSet` and the feed state are exported from both.
- **Failing closed is the point.** A feed that has not heard from the auth
  service inside its staleness bound (`staleAfterMs` /
  `revocation_feed_stale_after`, default 5 s) denies every call with
  `grant_revoked` and sub-reason `feed_stale`; a deployment that does not serve
  the feed gives `feed_unavailable`; an online check that cannot be completed
  gives `status_unavailable`; a grant the auth service does not recognise is
  refused. New `RevocationSubReason` in both SDKs (`revoked`, `suspended`,
  `parent_revoked`, `feed_stale`, `feed_unavailable`, `status_unavailable`).
- Feed entries are written by database triggers on `grants` and `grant_tokens`
  — on status changes and on deletion — so every revocation path (API, cascade,
  emergency stop, consent withdrawal, anomaly, DPDP erasure, OAuth revocation,
  and the hard delete behind `DELETE /v1/agents/:id`) reaches the feed in the
  same transaction as the revocation. `pg_notify` wakes receivers on commit and each
  instance also polls, so a lost notification costs latency, not correctness.
  When the triggers are missing the endpoints answer `503 FEED_UNAVAILABLE`
  rather than an empty feed.
- The cursor never advances past entries younger than
  `REVOCATION_FEED_SETTLE_SECONDS` (default 15 s), so a transaction that
  committed out of sequence order is still delivered, and never past the page a
  response actually carried, so a client cannot skip the remainder of a large
  cascade while believing itself up to date.
- An hourly worker prunes feed entries once the credential they are about has
  been expired longer than `REVOCATION_FEED_RETENTION_HOURS`.
- `scripts/revocation-release-test.sh` measures the G-6 acceptance criterion
  against a real auth service with Postgres and Redis: revoke a parent grant,
  time how long the child keeps being authorised, through both SDKs.
- Metrics `grantex_revocation_feed_delivery_seconds`,
  `grantex_revocation_feed_entries_total{action}`,
  `grantex_revocation_feed_polls_total{outcome}`,
  `grantex_revocation_feed_subscribers` and
  `grantex_revocation_feed_stale_seconds`, with alert rules in
  `deploy/prometheus/revocation-feed-alerts.yml`.
- Python `SignupParams` accepts `mode` (`live` or `sandbox`), matching the
  TypeScript SDK.
- Migration `112_revocation_feed.sql` adds one table and two triggers; no
  existing table gains a column.

### Event bridge: signed event ingestion
- The auth service accepts provider events (PRD G-6), off unless
  `EVENT_BRIDGE_ENABLED=true` (optionally limited with
  `EVENT_BRIDGE_DEVELOPER_IDS`). With the flag off every new route answers
  `404` or `403 FEATURE_DISABLED` and nothing else changes.
- `POST/GET /v1/event-sources`, `GET/PATCH /v1/event-sources/:id` and
  `POST /v1/event-sources/:id/rotate-secret` register per-developer sources:
  SSF/CAEP transmitters (issuer, audience, inline JWK Set or `jwksUri`,
  algorithm allow list, maximum age) and generic signed webhook senders
  (secret returned once, stored encrypted with `VAULT_ENCRYPTION_KEY` and bound
  to the source; rotation keeps the previous secret for a grace period, or
  none).
- `POST /v1/event-bridge/ssf/:sourceId` receives Security Event Tokens
  (RFC 8417, RFC 8935 push): `typ` `secevent+jwt`, allow-listed algorithm,
  signature, `iss`, `aud`, `iat` window, `exp`, `jti` and `events` are all
  verified. `POST /v1/event-bridge/webhooks/:sourceId` receives JSON events
  signed with `X-Grantex-Signature: sha256=HMAC(secret, "<timestamp>.<raw
  body>")` inside a replay window, the scheme of the auth service's own
  outbound webhooks.
- Unverifiable deliveries get `401 {"err": "<reason>"}`, are counted and are
  never acted on. Each event id is claimed once per source: a retransmission
  is answered `duplicate` and not acted on again; a different payload reusing
  an id is refused. Verified events that no rule maps are logged, counted and
  ignored.
- Metrics `grantex_event_bridge_events_{received,verified,unmapped,duplicate}_total{source_type}`
  and `grantex_event_bridge_verification_failures_total{source_type,reason}`;
  alert rules in `deploy/prometheus/event-bridge-alerts.yml`.
- Migration `110_event_bridge_sources.sql` adds two tables; nothing existing
  changes. Guide: `docs/concepts/event-bridge-and-revocation.md`.

### Standard grant token claims
- Grant tokens follow the OAuth profile in `spec/grant-token-0.6.md`, and a
  stock JOSE library validates them with standard semantics. The claims are
  `iss`, `sub`, `aud` (when bound), `exp`, `iat`, `jti`, `client_id` and a
  space-delimited `scope`, plus:
  - `cnf.jkt` when the agent key is bound;
  - an RFC 8693 `act` chain on delegated grants;
  - `authorization_details` (RFC 9396) with purpose, tools, caps, budget and
    the new decision references (`urn:grantex:decision:v1`);
  - Grantex's grant record fields under `urn:grantex:grant` (`grant_id`,
    `agent_did`, `developer_id`, `parent_grant_id`, `delegation_depth`).
- **Legacy aliases behind a flag.** `agt`, `dev`, `grnt`, `scp`,
  `parentAgt`, `parentGrnt`, `delegationDepth` and `bdg` are still issued,
  with the same values, while `GRANT_TOKEN_LEGACY_CLAIMS=true`. That is the
  default for 0.6. **The default flips to `false` in 0.7**, when tokens stop
  carrying the aliases.
- **Break: delegation `act` is nested.** A delegated token's `act` now nests
  the parent token's `act`, so a second-level delegation carries
  `{"sub": <parent agent>, "act": {"sub": <grandparent agent>}}` instead of
  only the parent. The chain is stored on the grant (migration
  `098_grant_actor_chain.sql`), so refreshed tokens keep it. Grants delegated
  before the migration refresh with the parent agent only, as before.
- **Break: disagreeing claims are refused.** The auth service and the SDK
  verifiers refuse a 0.6 token (one with `urn:grantex:grant`) whose standard
  claim and legacy alias disagree (for example `scope` and `scp`), and an
  `act` claim without a string `sub` or deeper than 10. Tokens issued before
  0.6 are read from `scp`, so they keep verifying.
- **Break: null claims are refused.** The SDK verifiers refuse a token with a
  `null` `urn:grantex:grant` (or member), `scope`, `scp`, `act`, `cnf`,
  `client_id`, `aud` or `authorization_details`, and a mistyped `client_id`,
  `aud` or `authorization_details`, instead of treating it as absent.
- **Break: whitespace in new scopes.** `POST /v1/authorize` refuses a scope
  containing whitespace with `400 INVALID_SCOPE`. Grants created earlier
  keep working: refresh and delegation still issue tokens, which omit
  `scope` and always carry `scp`, so standard-only readers refuse them rather
  than read a different scope set.
- **`act.sub` is the delegating agent**, not the current actor as in the
  usual RFC 8693 reading. The current actor is `client_id`. The Go SDK keeps
  any other members of `act` (`ActorClaim.Members`).
- **Proof of possession.** The SDK verifiers return `cnf` but do not enforce
  it by default. `proof_jkt` / `proofJkt` / `ProofJKT` requires `cnf.jkt` to
  match a thumbprint the caller verified, and `require_proof_of_possession` /
  `requireProofOfPossession` / `RequireProofOfPossession` fails closed without
  one.
- The auth service logs a deprecation notice at start while
  `GRANT_TOKEN_LEGACY_CLAIMS=true`.
- `spec/examples/grant-token-0.6.issued.json` holds tokens issued by the auth
  service, which the Python and Go SDK tests validate with PyJWT and
  golang-jwt.
- **SDK verifiers.** The Python, TypeScript and Go verifiers read the
  standard claims first. They fall back to an alias when the standard claim
  is absent, and report each alias used:
  - Python: a `LegacyClaimsWarning` (a `FutureWarning`).
  - TypeScript: a `DeprecationWarning` with code `GRANTEX_LEGACY_CLAIM`.
  - Go: `OnLegacyClaim` or a log line.

  `legacy_claims=False` / `legacyClaims: false` / `StandardClaimsOnly: true`
  reads standard claims only and requires `typ: at+jwt`; this becomes the
  default in 0.7. `Grantex(legacy_claims=...)` and
  `new Grantex({ legacyClaims })` pass the setting to `enforce()`.
  `VerifiedGrant` adds `act`, `cnf`, `audience` and `legacy_claims_used` /
  `legacyClaimsUsed` (Go: `Act`, `Cnf`, `Audience`, `AuthorizationDetails`,
  `LegacyClaimsUsed`).
- **Break (TypeScript types):** in `GrantTokenPayload`, `agt`, `dev` and
  `scp` are now optional and deprecated, and `scope`, `act`, `cnf`, `aud`
  and `urn:grantex:grant` are added.
- **Decision references.** `enforce()` requires a decision grant for a tool
  listed in the grant's `urn:grantex:decision:v1` entry (`decision_required`
  without one), even when the manifest does not declare `requires_decision`;
  a decision in the entry's `four_eyes_on` needs two approvers. A malformed decision entry
  denies every call with `malformed_authorization_details`. A delegated grant
  keeps the decision references of the connectors it keeps.
  `parse_decision_references` / `parseDecisionReferences` read them.
- `SPEC.md` §6 and §9, the protocol and concept pages, and the SDK
  verification pages describe the profile.

### ES256 signing
- The auth service can sign grant tokens, OAuth access tokens and its other
  platform JWTs with ES256 (EC P-256) as well as RS256. `JWT_SIGNING_ALG`
  selects the algorithm per deployment and defaults to `RS256`, so existing
  deployments are unchanged. ES256 needs `EC_PRIVATE_KEY` (PKCS#8 PEM).
- **Key ids.** Every platform signing key is published in
  `/.well-known/jwks.json` with `kid`, `alg` and `use: "sig"`.
  - A key's `kid` is its RFC 7638 thumbprint (`grantex-rs256-…`,
    `grantex-es256-…`), so all instances agree whenever they started.
  - **Behaviour change:** the RS256 key's `kid` is no longer `grantex-YYYY-MM`
    of the process start month. Tokens with that kid, or with none, still
    verify in the auth service with the RSA key (`RSA_PRIVATE_KEY`, or
    `JWT_LEGACY_KID_KEY`).
  - The JWK Set also lists the RSA key under `grantex-YYYY-MM` for the last
    `JWT_LEGACY_KID_MONTHS` (13) months, so SDK verifiers find it too.
  - For `SIGNING_KEY_ACTIVATION_DELAY_SECONDS` after start, instances still
    sign under the legacy kid.
  - The JWK Set therefore has more entries than before.
- **Env store.**
  - A configured key for the algorithm that is not signing, and every key in
    `JWT_VERIFICATION_PUBLIC_KEYS`, is published for verification only.
    Rotation is publish-then-sign and never invalidates outstanding tokens.
  - The same key listed twice counts as one key, so rotating RSA to RSA in the
    same month raises no duplicate `kid`.
- **`SIGNING_KEY_STORE=postgres`** (migration `096_platform_signing_keys.sql`).
  - Keys are stored encrypted with `VAULT_ENCRYPTION_KEY` and bound to their
    `kid` as authenticated data.
  - The first start imports the configured env keys: the env signing key
    becomes the stored active key with the same `kid`, and other keys are
    stored as retired.
  - `node dist/cli/rotate-signing-key.js [--alg ES256]` publishes a new pending
    key, which signs after `SIGNING_KEY_ACTIVATION_DELAY_SECONDS` (default
    900). The previous key is then retired with its private key erased, and
    stays published for `SIGNING_KEY_RETIRED_GRACE_SECONDS` (default 30 days).
  - Instances reload every minute and on an unknown `kid`. Periodic reloads do
    not reset the unknown-kid cooldown.
- `MAX_GRANT_LIFETIME_SECONDS` (unset by default) caps grant `expiresIn` at
  authorization and delegation. With the postgres store, start-up refuses a
  retired-key grace shorter than it, and warns when it is unset.
- SSO state HMAC keys fall back to an HKDF of `VAULT_ENCRYPTION_KEY` when no
  `SSO_STATE_SECRET` or private key is configured, so instances agree.
  Production refuses to start without any of them.
- Signing keys are validated at start: an RSA modulus of at least 2048 bits,
  EC keys on P-256 only, no private members in published keys, unique `kid`s.
- Verification everywhere (auth service, Python, TypeScript and Go SDKs) uses
  an explicit allowlist of `RS256` and `ES256` and the JWK Set key named by
  `kid` whose type matches the algorithm. `alg: none`, HS256, a key published
  for another algorithm and a `kid` naming a key of the other type are
  rejected. The SDKs add `algorithms` / `Algorithms` options that can only
  narrow the list, and export `GRANT_TOKEN_ALGORITHMS` /
  `GrantTokenAlgorithms()`.
- **Break for verifiers:** code that pins RS256 on its own (for example a
  resource server calling a JOSE library with `algorithms: ['RS256']`) rejects
  tokens from a deployment that switches to ES256. Allow both algorithms
  before an issuer switches. See `docs/migration-0.6.md`.
- The `did:web` document lists every platform signing key instead of only the
  RS256 key.

### Caps meter
- This is the metering library for spend caps. The consent-page and per-case
  display of caps and remaining budget, and the platform's per-tenant
  `caps.enforce` rollout flag, are not included yet.
- New caps meter in both SDKs (`grantex.caps`, and `CapsMeter` in
  `@grantex/sdk`) enforces per-tool call caps over rolling `per_hour` and
  `per_day` windows and `per_case`, plus cost-unit budgets. Caps come from the
  manifest (tenant-wide) and from the grant's `urn:grantex:tools:v1` entry
  (per grant, including a `cost_units` budget for the connector). Every
  applicable counter is reserved atomically, so concurrent calls cannot exceed
  a cap.
- Backends: Redis (one Lua script, tenant-scoped keys with a shared hash tag,
  server time) and Postgres (row locks and upserts on `grantex_cap_counters` /
  `grantex_cap_reservations`; create them with `SCHEMA_SQL` /
  `CAPS_SCHEMA_SQL`), plus an in-memory backend for tests only. Python and
  TypeScript share counter keys, the Lua script and the SQL. There is no
  automatic failover between backends.
- `Grantex(caps_meter=...)` / `new Grantex({ capsMeter })` meters calls in
  `enforce()`, which takes `case_id` / `caseId` and `cost_components` /
  `costComponents`. Units are reserved as the last check, and
  `EnforceResult.reservation` identifies them. Exceeding a cap denies with
  `cap_exceeded` / `limit_reached` and details carrying error code `E1008`,
  the limit and the window. A cap of zero disables a tool. A missing or
  unavailable meter denies with `meter_unavailable`, a missing case for a
  per-case cap with `case_required`.
- Failed calls are not refunded. `CapsMeter.refund_unsent()` /
  `refundUnsent()` releases a reservation only when the provider call is
  known not to have been sent.
- A tool that declares `cost_units` while the grant sets no cost-unit budget
  is now allowed when a meter is configured, because there is nothing to
  meter. It is still denied without a meter.
- Grant `caps` are validated when the token's `authorization_details` is
  read, for every call on the connector. A key must be an exact tool name or
  `cost_units`; wildcard keys such as `screen_*`, unknown windows and invalid
  counts deny with `token_invalid` / `malformed_authorization_details` instead
  of being ignored.
- **Behaviour change:** `cost_units` is reserved and rejected as a manifest
  tool name, in both object-form and strings-only manifests, because grant
  caps use it for the cost-unit budget.
- `enforce(..., reserve=False)` / `reserve: false` checks caps against
  current usage without consuming anything, and returns `cap_limits` /
  `capLimits` and `caps_tenant_id` / `capsTenantId` for a later
  `CapsMeter.reserve()`. Check early (for example when validating scopes) and
  reserve once, at the call that incurs cost.
- `caps_mode` / `capsMode` on the client or per call: `enforce` (default)
  denies, `warn` allows a call a cap would deny and reports it in
  `would_deny` / `wouldDeny` (reserving only calls that fit), and `off`
  skips caps. Malformed grant caps are denied in every mode.
- `caps_tenant_id` / `capsTenantId` overrides the tenant of a call's counters
  (default: the grant's developer).
- Postgres backend: `prune()` deletes expired reservations and empty
  counters (run it periodically); reservations use READ COMMITTED explicitly.
  Redis backend: requires Redis 6.0 or later.
- CI's `make` job runs the caps integration tests against Redis and Postgres
  service containers.

### @grantex/mcp-auth 3.0.0 (prepared, not published)
`packages/mcp-auth` is at 3.0.0 in the repository. It is **not published**;
`@grantex/mcp-auth@2.0.2` remains the current npm release. Deployment,
configuration, consent-page customisation and the migration table are in
`docs/mcp-auth.md`.

Added
- Durable state: all authorization state (client registrations, consent
  records, pending authorizations, authorization codes with their PKCE
  challenges, refresh-token bindings, revocations) goes through
  `McpAuthStorage`. `PostgresStorage` (`@grantex/mcp-auth/postgres`, migrations
  in `migrations/` recorded in a `mcp_auth_schema_migrations` ledger,
  `runMigrations()`, `purgeExpired()`) and `RedisStorage`
  (`@grantex/mcp-auth/redis`, Redis 6.2+) survive restarts and serve replicas.
  Single-use records are consumed atomically; codes, refresh tokens and
  consent ids are stored only as SHA-256 keys and client secrets as hashes.
  `InMemoryStorage` (`@grantex/mcp-auth/testing`) is for tests and refuses
  `NODE_ENV=production`.
- MCP authorization specification (2026-07-28): RFC 9728 protected-resource
  metadata; RFC 8707 resource indicators with audience binding (an upstream
  token without the matching `aud` is not returned); RFC 8414 metadata at the
  path-inserted location, advertising `authorization_response_iss_parameter_supported`
  and `client_id_metadata_document_supported`; `iss` on every authorization
  response (RFC 9207); PKCE S256 only.
- OAuth Client ID Metadata Documents with SSRF protections (public addresses
  only with connection pinning, port 443 unless `allowedPorts`, no
  redirects, size and time limits, TTL cache, optional host trust policy),
  failing closed with a reason code.
- `/revoke` also revokes refresh tokens bound to the client (RFC 7009).
- Rendered consent page before anything reaches Grantex, showing the client,
  redirect host, purpose, duration, tools with caps and decision
  requirements. The purpose is sent to Grantex, which binds the grant to it;
  call limits are labelled as declared by the service. Strict CSP with no
  script, CSRF token plus a per-consent `__Host-` SameSite=Strict cookie;
  customisable theme (WCAG AA contrast enforced), text, `lang`, `extraCss`
  and `renderDetails`. New `grant` (`purpose`, `purposeDescription`,
  `duration`, and `authorizeParams` for extra authorize parameters, which
  cannot change the purpose), `consentPage` and `warn` options.
- Confused-deputy protection: approval sets a `__Host-` Secure HttpOnly
  SameSite=Lax callback-binding cookie whose hash is stored on the pending
  authorization, and `/callback` issues a code only to the browser that
  presents it.
- `manifests` option and `toolPolicyFromManifests()`: scopes derived from
  tool manifests in the 0.5 and 0.6 form.
- Resource-server guard (`requireMcpAuth` for Express and Hono,
  `createMcpResourceGuard`): RFC 9728 challenges, revocation checks against
  the same storage, and refusal of any `tools/call` outside the grant with
  403. Tools marked `requires_decision` are refused with a `decision_required`
  challenge unless a `DecisionVerifier` accepts (and consumes) a decision
  grant, and a batch with more than one such call is refused (format:
  `spec/mcp-auth-challenges.md`). With a tools policy, a body that is not
  parsed JSON-RPC 2.0 is refused (`body_not_parsed`). `onDenial` reports
  refusals with low-cardinality reasons (`grant_revoked`, ...); a guard
  without `revocations` warns at start-up.
- Tests: storage contract against memory, real Postgres and real Redis; a
  server-process restart test on both; a conformance suite mapping each
  server-side MUST of the specification and the Security Best Practices'
  state-binding and CSRF requirements to a test (SEC-12, not forwarding the
  client's token upstream, is listed as the host's responsibility); the
  consent page in
  Chromium at 375 px with axe-core; documentation examples compiled and run.

Fixed
- The upstream token exchange sends the consent callback as `redirectUri`;
  2.x omitted it, so live exchanges with the auth service failed.
- `/revoke` records the revocation locally, so `/introspect` and the
  middleware refuse the token even if the upstream call fails.
- Concurrent redemptions of one code or refresh token can no longer both
  succeed.
- An error thrown by a downstream Hono handler is no longer turned into a 401.

Breaking changes
- `storage` is required. `clientStore`, `codeStore`, `pendingStore`,
  `refreshTokenStore`, the `*Store` types and the `InMemory*Store` classes are
  removed; `createMcpAuthServer` throws when given them.
- `ClientRegistration.clientSecret` is replaced by `clientSecretHash`; code,
  pending-authorization and refresh-binding records no longer carry their own
  key. A client record without `tokenEndpointAuthMethod: 'none'` is
  confidential, and one without a secret hash cannot authenticate.
- `resource` (or `allowedResources`) is required; tokens are always
  audience-checked at `/introspect` and `/revoke`.
- `issuer` must be https (http only on localhost) with no query or fragment.
- `GET /authorize` returns the consent page (200 HTML) instead of a 302 to
  Grantex; the flow continues with `POST /consent`, which answers 303.
- `/callback` answers 403 unless the browser presents the callback-binding
  cookie set when it approved consent.
- `requireMcpAuth` requires `audience` and throws without it; its 401 and 403
  responses carry `WWW-Authenticate`.
- Requested scopes outside `scopes_supported` are refused with
  `invalid_scope`.
- `/register` refuses redirect URIs that are neither https nor loopback http,
  a `client_name` that is not 1-200 characters, and `grant_types` other than
  `authorization_code` with optional `refresh_token`.
- A refresh that returns the same refresh token no longer hands it out
  again; the response omits `refresh_token`.
- Upstream consent errors other than `access_denied` reach the client as
  `server_error`; upstream error text is not forwarded, including in
  `error_description` from `/authorize` and `/token`.
- Metadata documents are fetched only from port 443 unless
  `clientIdMetadataDocuments.allowedPorts` allows another.
- With a tools policy, `requireMcpAuth` refuses request bodies that are not
  parsed JSON-RPC 2.0 messages with 400.
- `consentPage.theme.fontFamily` allows only letters, digits, spaces, commas
  and hyphens; `consentPage.expiresInSeconds` must be 60-3600.
- `/introspect` reports a token without `jti` as inactive.
- `consentUi.appLogo`, `privacyUrl` and `termsUrl` must be https URLs.
- A URL-shaped `client_id` is resolved only as a metadata document.
- Removed: the unenforced `allowedRedirectUris` option, and the metadata's
  advertised `grantex_extensions.consent_ui` and `audit_stream` URLs, which had
  no routes.

### Decision grants: specification, concepts and breaking changes
- `spec/decision-grant.md`: the decision-grant profile (roles and
  credentials, semantic action, token header and claims, approver identity
  providers, browser sign-in and step-up, decision requests, approval on the
  auth service's page, audit, case-bound validity, verification and single
  use, errors, threat model, APIs).
- `docs/concepts/decision-grants.md`: who can approve and how, the four-eyes
  model, validity, enforcing, refusals, rolling out with `decisions.required`,
  operating, and what decision grants do and do not protect against. Its code
  examples are files under `packages/sdk-py/tests/docs_examples` and
  `packages/sdk-ts/tests/docs/examples`, run and checked verbatim in CI.
- `spec/manifest-0.6.md` and `docs/concepts/tool-manifests.mdx` describe
  `requires_decision` enforcement instead of the interim always-deny rule.

Breaking and behaviour changes across the decision-grant series, for
reviewers and integrators:
- **Behaviour:** `enforce()` can now **allow** a call to a
  `requires_decision` tool, when it carries decision grants that verify and
  that the auth service consumes. Before, every such call was denied. Calls
  without decision grants are denied as before.
- **Behaviour:** `decision_required` denials now carry
  `details: {"decision_required": "<connector>:<tool>"}` (previously empty
  `details`).
- **Rollout mode:** `decisions_mode="warn"` / `decisionsMode: 'warn'` does
  not deny calls that lack a valid decision grant; it reports them in
  `would_deny` / `wouldDeny`. It exists for measured rollout and must not be
  used where decisions are required. The default is `enforce`.
- **New dependency on the auth service at call time** for decision tools:
  `enforce()` consumes grants online and refuses the call when the service
  cannot confirm (`consume_unavailable`). Offline-only deployments cannot call
  decision tools. A consumed grant stays spent if the response is lost or the
  tool call fails.
- **Break:** decision actions whose `case_id`, `subject` or extra values
  contain invisible Unicode format characters are refused.
- **Break:** the manifest unknown-key error message now lists
  `decision_fields`.
- `@grantex/mcp-auth`: `DecisionOutcome` sub-reasons include the new values
  (`case_changed`, `wrong_case`, `four_eyes_incomplete`, `malformed`,
  `revoked`, `unknown_grant`, `consume_unavailable`); the type was already a
  string, so no type break. `grantexDecisionVerifier` refuses calls without
  the grant's developer or the tool's connector.
- Auth service: migration `097_decision_grants.sql` adds tables only (safe on
  a live database, no effect on issued tokens); all decision endpoints and
  pages are off unless `DECISION_GRANTS_ENABLED=true`. Approvals are possible
  only on the auth service's approval page, after signing in with an identity
  provider the service administrator allow-listed.
- Auth service: decision grants are verified against the platform signing
  key ring, so unconsumed grants survive a key rotation while the old key is
  kept for verification.
- No existing public API was removed or renamed.

### Decision grants in the SDKs and mcp-auth
- `enforce()` in both SDKs now accepts decision grants for tools whose
  manifest entry has `requires_decision` (previously every such call was
  denied): `decision_grants` / `decisionGrants` (one token, or two for a
  decision in `four_eyes_on`), the action to compare them with
  (`decision_action` / `decisionAction`, or derived from `arguments`) and
  `case_version` / `caseVersion`. Grants are verified offline (typ
  `decision+jwt`, signature by the issuer's JWKS, issuer, audience
  `urn:grantex:decision`, developer, connector, action hash, case version,
  expiry, four eyes with different `sub` and the second approval naming the
  first) and then consumed at the auth service as the last step, after caps
  are reserved; a failed consumption refunds the reservation. Without grants
  the result is `decision_required` (with `details.decision_required`
  `<connector>:<tool>`); otherwise `decision_invalid` with a sub-reason from
  the new `DecisionSubReason` (`action_mismatch`, `wrong_case`,
  `case_changed`, `expired`, `consumed`, `same_approver`,
  `four_eyes_incomplete`, `malformed`, `unknown_grant`, `revoked`,
  `consume_unavailable`). Offline verification alone never allows a call.
  `EnforceResult.decision` records what was consumed. Any consumer failure
  denies the call and refunds the caps reservation. Consumption spends the
  grant: a lost response or a tool failure afterwards needs a new approval.
- When both `decision_action` and `arguments` are given they must hash
  identically (`action_mismatch`). A tool's manifest `decision_fields` are
  read from the arguments and must be bound by the grant.
- Grants must carry a `kid`; keys are chosen by `kid` and type from the
  issuer's JWKS; RS256 and ES256 are accepted (`decision_algorithms` /
  `decisionAlgorithms` narrows the list). Grants must carry
  `dwell_source: "server"`, `memo_hash` and `policy_score_hash`.
- `wrap_tool` / `wrapTool` take `decision_grants` / `decisionGrants` and
  `case_version` / `caseVersion` (values or per-call getters) and derive the
  action from the tool input; `enforceMiddleware` takes
  `extractDecisionGrants`, `extractArguments` and `extractCaseVersion`, and
  its 403 body now includes `reason` and `subReason`.
- The FastAPI `GrantexEnforcer` passes decision grants to `enforce()`: grants
  from the `Grantex-Decision-Grant` header (comma-separated), arguments from
  the JSON body, and the case version from a required `case_version`
  callback (server case state); each source can be replaced. Its 403 detail
  adds `reason_code` and `sub_reason`.
- `decisions_mode` / `decisionsMode` (client option and per call):
  `enforce` (default) denies. `warn` is for rollout only and is not a
  control: it does not deny a `requires_decision` call without a valid
  decision grant; it lets the call through and reports what would have been
  denied in `would_deny` / `wouldDeny`. Valid grants presented in warn mode
  are still consumed. Platforms map their `decisions.required` flag to
  `enforce` (on) or `warn` (off). `decision_consumer` / `decisionConsumer`
  replaces the auth-service consumer.
- `grantex.decisions` / `Grantex.decisions`: `set_case_version`,
  `create_request` (with `memo` and `policy_score`), `get_request`,
  `cancel_request`, `consume` (never retried; an unconfirmed consumption
  raises `consume_unavailable`). There is no approval API: people approve on
  the auth service's approval page.
- Manifest 0.6: tools may declare `decision_fields` (requires
  `requires_decision`). **Break:** the unknown-key error message now lists
  `decision_fields` among the allowed keys.
- `verify_decision_grant(s)` / `verifyDecisionGrant(s)` for offline checks,
  with shared cases in `spec/examples/decision-grant/verification.json`.
- `@grantex/mcp-auth`: `grantexDecisionVerifier()` reference
  `DecisionVerifier`, reading grants from the `grantex-decision-grant` header,
  requiring the grant's developer and the tool's connector (refused as
  `malformed` otherwise), binding manifest `decision_fields`, and answering
  `valid` only after consumption. Tool policies carry `decisionFields`.
  The guard and the verifier apply the access token's
  `urn:grantex:decision:v1` entries: a listed tool needs a decision grant,
  the entry's `four_eyes_on` requires two approvers, and a token with a
  malformed decision entry is refused for every `tools/call`
  (`decision_invalid` / `malformed_authorization_details`). **Behaviour
  change** for tokens that carry such entries.
- Behaviour change (no API break): a call to a `requires_decision` tool that
  carries a valid decision grant which the auth service consumes is now
  allowed. Calls without one are denied exactly as before.

### Decision grants in the auth service
Behind `DECISION_GRANTS_ENABLED` (default off; every decision endpoint and page
answers 404 until it is `true`). Profile in `spec/decision-grant.md`.

- **Who can approve.** A person signed in on the service's approval page
  (`/decisions/:id`) through an OpenID Connect authorization code flow with
  PKCE, state bound to the browser and a nonce (`/decisions/login`,
  `/decisions/callback`), with an identity provider the **service
  administrator** allow-listed for the developer
  (`POST /v1/admin/developers/:developerId/decision-approver-idps`,
  `ADMIN_API_KEY`, the operator named and audited). A developer API key cannot
  add an identity provider, sign an approver in or approve; `sso_connections`
  are not used for approvals.
- **ID token checks.** Discovery `issuer` equals the configured issuer; key by
  `kid` from the provider's JWKS (refetched once for an unknown `kid`),
  asymmetric algorithms only; `iss`, `aud`, `azp`, `exp`, `iat`, `nonce`;
  step-up is an `acr` in `DECISION_STEP_UP_ACR` or an `amr` in
  `DECISION_STEP_UP_AMR` (default `mfa,hwk`) with `auth_time` within
  `DECISION_STEP_UP_MAX_AGE_SECONDS` (default 3600). A nonce is accepted once
  per issuer and subject. An email counts only when `email_verified`; an
  identity provider can require it.
- **Session.** The secret is only in a `__Host-` HttpOnly Secure SameSite=Lax
  cookie on the service's origin (only its hash is stored) and lasts until the
  step-up window ends.
- **Decision requests** (developer API key): `POST /v1/decisions/requests` with
  the semantic action, connector, case version, `memo` and `policyScore`
  (content stored with its SHA-256, shown verbatim, bound into the grant) and
  `fourEyesOn`; `GET`, `cancel`; `PUT /v1/decisions/cases/:caseId` supersedes
  open requests and revokes unconsumed grants (`case_changed`). Bodies with
  duplicate member names are refused.
- **Approval** only by form post from the approval page: session cookie, CSRF
  token bound to session, request and rendering, `Origin` of the service
  and `Sec-Fetch-Site: same-origin` both required, `Referrer-Policy:
  same-origin` (so the browser sends the real `Origin`), CSP without script,
  `frame-ancestors 'none'`. Dwell time is measured by the service from
  rendering to submission; approvals faster than `DECISION_MIN_DWELL_MS`
  (default 2000) are refused.
- **Token.** `typ: decision+jwt`, audience `urn:grantex:decision`, `kid`;
  `sub` is `user:<issuer hash>:<idp sub>`; `approver_auth`, `acr`, `amr`,
  `auth_time`, `action`, `action_hash`, `connector`, `case_version`,
  `dwell_ms`, `dwell_source: "server"`, `memo_hash`, `policy_score_hash`,
  `decision_request`, `jti`, expiry capped at 24 hours and at the request's
  expiry; for four eyes the second grant names the first. The same approver
  (namespaced subject) or the same verified email cannot approve twice.
- **Consumption** (developer API key): `POST /v1/decisions/consume` verifies
  (key chosen by `kid`, RS256 or ES256) and atomically consumes one grant or
  both grants of a four-eyes decision. Refusals carry `reason:
  decision_invalid` and a `subReason`. Every refusal is audited with the
  attempted action and hash; if that record cannot be written the answer is
  503 `DECISION_AUDIT_UNAVAILABLE`.
- **Audit chain:** identity-provider changes, sign-ins, requests, approvals
  (approver, identity provider, authentication method, dwell time and source,
  action, memo and policy score hashes), consumptions, refusals, case changes
  and cancellations, each in the transaction it records. Approver emails are
  stored only as keyed hashes and names encrypted.
- **Metrics:** `grantex_decision_grants_minted_total{approvals_required,position,dwell_source}`,
  `grantex_decision_grants_consumed_total`,
  `grantex_decision_grants_rejected_total{stage,reason}`,
  `grantex_decision_dwell_seconds{dwell_source}`.
- **Migration** `097_decision_grants.sql`: new tables only.
- No change to existing endpoints or tokens.

### Decision action hash: stricter inputs and extra decision fields
- The semantic action may carry `extra`: further fields the manifest declares
  for a tool (`decision_fields`, for example a currency), included in the
  hash. `from_tool_call` / `decisionActionFromToolCall` take the declared
  names and require them in the call. Hashes of actions without `extra` are
  unchanged.
- **Break:** `case_id`, `subject` and extra string values containing invisible
  Unicode format characters (soft hyphen, zero-width, bidirectional controls,
  tags) are now refused (`invalid_value`). Such actions hashed before.
- `DecisionAction.from_json` (Python) and `parseDecisionActionJson`,
  `parseJsonRejectingDuplicates` (TypeScript) refuse duplicate member names
  (`duplicate_key`).
- Python canonicalisation ignores overridden `__repr__` / `__str__` on
  `float`, `int` and `str` subclasses.

### Canonicalisation and decision action hash
- RFC 8785 JSON canonicalisation in both SDKs: `grantex.canonical`
  (`canonicalize`, `canonicalize_bytes`, `serialize_number`) and
  `canonicalize`, `canonicalizeToBytes`, `serializeNumber` in `@grantex/sdk`.
  Values without one canonical form (NaN, infinities, unpaired surrogates,
  non-JSON types, nesting deeper than 64; in Python, integers a double cannot
  hold exactly) raise `CanonicalizationError`. Tested against the RFC 8785
  test vectors, the first 100,000 lines of the RFC 8785 ES6 number test and
  shared fixtures in `spec/examples/canonicalization/`.
- The semantic action a decision grant approves (PRD G-3) and its hash:
  `grantex.decisions.DecisionAction` (`from_dict`, `from_tool_call`,
  `canonical_json`, `action_hash`), `compute_action_hash`, `is_action_hash`,
  and `parseDecisionAction`, `decisionActionFromToolCall`,
  `canonicalActionJson`, `computeActionHash`, `isActionHash` in
  `@grantex/sdk`. `action_hash = "sha256:" + base64url(SHA-256(JCS({case_id,
  action, decision, subject, amount?})))`. Extra tool arguments, member order
  and whitespace do not change the hash; any change to those five fields
  does. Rules in `spec/canonicalization.md`, cross-language cases in
  `spec/examples/decision-grant/action-hash.json`.
- New modules only; no existing API or behaviour changes.

### Purpose-bound grants
- `POST /v1/authorize` accepts `purpose`: a term from the controlled
  vocabulary (`aml.cdd.onboarding`, `aml.cdd.ongoing`, `aml.screening`,
  `procurement.vendor_onboarding`, `payments.payout`) or a private
  `x-<org>.<term>`. Anything else, or a purpose without a
  `tool:<connector>:<permission>` scope, is rejected with `INVALID_PURPOSE`.
- The approved purpose is shown on the consent page, stored on the grant,
  carried in grant tokens as `authorization_details` entries of type
  `urn:grantex:tools:v1` (one per connector), kept on refresh, inherited by
  delegated grants, returned by the grants API and recorded on audit entries.
  Migration `095_purpose_bound_grants.sql` adds nullable `purpose` columns to
  `auth_requests`, `grants` and `audit_entries`.
- The Python and TypeScript SDKs add the purpose vocabulary and matcher
  (`grantex.purpose`, `purposeMatches`), `purpose` on `AuthorizeParams`,
  `Grant`, `AuditEntry` and `EnforceResult`, and read
  `authorization_details` from verified grant tokens.
- `enforce()` denies a call to a tool that declares `allowed_purposes` with
  `purpose_not_allowed` when the grant has no purpose (`missing`), a purpose
  outside the vocabulary (`unknown_purpose`) or one that matches no pattern
  (`not_matched`). Wildcards are prefix-segment based: `aml.cdd.*` matches
  `aml.cdd.onboarding`, not `aml.cddx`, and `aml.*` does not match `aml`.
- `enforce()` also applies a `urn:grantex:tools:v1` entry's `tools` list
  (`tool_not_granted` / `not_in_authorization_details`), denies every call when
  `authorization_details` is malformed (`token_invalid` /
  `malformed_authorization_details`), and fails closed with
  `meter_unavailable` when the grant declares caps for the tool.
- No change for tools without `allowed_purposes` or for requests without a
  purpose.

### Tool manifest schema 0.6
- Tool values in a manifest may now be objects carrying `permission`,
  `allowed_purposes`, `caps` (`per_hour`, `per_day`, `per_case`),
  `cost_units`, `requires_decision` and `four_eyes_on`, alongside the existing
  permission strings; both forms can be mixed in one file. The schema is
  published as JSON Schema 2020-12 in `spec/manifest-0.6.schema.json`, with
  the rules in `spec/manifest-0.6.md`.
- The Python and TypeScript loaders validate such manifests strictly and raise
  `ManifestValidationError` naming the offending path for an unknown key, a
  `requires_decision` on a `read` tool, `four_eyes_on` without
  `requires_decision`, or a malformed purpose pattern, cap or cost unit. New
  exports: `ToolSpec`, `ToolCaps`, `ManifestValidationError`,
  `ToolManifest.get_tool_spec()` / `getToolSpec()`, `to_dict()` / `toJSON()`.
- Denied `enforce()` results carry a stable `reason_code` / `reasonCode` from
  the new `DenialReason` taxonomy (`purpose_not_allowed`, `tool_not_granted`,
  `permission_insufficient`, `cap_exceeded`, `decision_required`,
  `decision_invalid`, `grant_revoked`, `region_mismatch`,
  `manifest_unknown_tool`, `token_invalid`), an optional sub-reason and
  structured details. `reason` is unchanged.
- `enforce()` fails closed on declarations it cannot evaluate yet: a tool
  declaring `allowed_purposes` is denied (`purpose_not_allowed`), one with
  `requires_decision` returns `decision_required`, and one with `caps` or
  `cost_units` is denied (`cap_exceeded` / `meter_unavailable`).
- No change for existing manifests: tools declared with a permission string
  are enforced exactly as before. Manifests made only of permission strings
  still load with unknown top-level keys, now with a deprecation warning; a
  future minor release will reject them.
- **Behaviour change:** manifest files (JSON and YAML) with a key repeated
  inside one object are rejected with `ManifestValidationError`
  (`duplicate key "<key>" in manifest file`) by `from_file` / `fromFile` and
  `load_manifests_from_dir` / `loadManifestsFromDir`, instead of silently
  keeping the last value.

### Verified Python SDK publication (2026-09-15)
- Published Python `grantex==0.5.1` to PyPI (uploaded 2026-09-15 01:56 UTC),
  built from `main` at `1bc13b2e`. Distribution SHA-256 values:
  wheel `5fce7d63dc8d6202c9ed9a4213de0125bd6cde9fe15d5aa5c373b5c36c3e836d`,
  sdist `e1bd608fd236b30e93e4fc69ac5e2a596f7f80c254bfe53cc61b4e49065031cc`.
- Before upload, Ruff, strict Mypy and all 623 Python tests passed on
  Python 3.12 and 3.9. The installed PyPI wheel then passed the same 623 tests
  in a clean virtual environment.
- 0.5.1 is a patch release: `enforce()` applies the tightest cap and fails
  closed on malformed, negative or non-finite amounts; the FastAPI enforcer
  reads the `Authorization` header; JWKS verification is cached and runs off
  the event loop; resource ids are percent-encoded; single-use codes are never
  retried; and event streams bound connect time.
- The public release snapshot (`release-status.json`, verified 2026-09-15) and
  current-release documentation now advertise `grantex==0.5.1`. TypeScript
  `0.6.0`, x402 `0.4.0`, Go `v0.3.0`, CLI `0.3.0` and MCP Auth `2.0.2` are
  unchanged and re-verified against their registries. The OpenAPI contract
  version is unrelated and remains `0.5.0`.

### Python SDK 0.5.1
- Prepares `grantex==0.5.1`, a patch release of the Python SDK carrying the
  SDK fixes merged since 0.5.0: `enforce()` applies the tightest budget cap,
  honours `agenticorg:` scopes and denies malformed, negative or non-finite
  caps and amounts; the FastAPI enforcer reads the `Authorization` header
  instead of the query string; grant-token verification caches the JWKS
  (10-minute TTL, rate-limited refresh on an unknown `kid`) and runs off the
  event loop; resource ids are percent-encoded in every request path;
  single-use authorization codes are never retried; and event streams bound
  connect, write and pool time at 10 seconds.
- **Behaviour change:** calls that `enforce()` previously allowed with a
  malformed or negative cap, or a non-finite amount, are now denied.

### x402 UK Taxi / PHV compatibility fixture
- The external compatibility fixture and report now use the service's
  canonical host, `uk-taxi-phv-mcp-production.up.railway.app`, after the
  provider retired its previous Railway host (#1233). The 402 challenge was
  re-captured with the same unsigned request; payment terms are unchanged.

### Makefile
- `make install`, `make check` and `make test` cover the Python SDK, the
  TypeScript SDK, `@grantex/mcp-auth` and the auth service, and run as the
  `make` job in CI. See "Development Setup" in `CONTRIBUTING.md`.

### Published auth-service image
- `ghcr.io/mishrasanjeev/grantex-auth-service` is built for amd64 and arm64
  on changes to `main` and on `v*` tags, scanned before push, and published
  with build provenance and SBOM attestations and a keyless cosign signature.
  Pull requests build and scan without pushing. See "Prebuilt image" in
  `DEPLOYMENT.md`.

### Container scanning and SBOM
- CI builds the auth-service image on every pull request, push to `main` and
  weekly, scans it with Trivy 0.74.0 (failing on fixable HIGH/CRITICAL
  vulnerabilities) and publishes a CycloneDX SBOM artifact. Accepted
  exceptions are dated and expire; see "Container scanning" in
  `CONTRIBUTING.md`. The 16 findings in today's image are tracked in
  `FINDINGS.md` (base image OpenSSL, npm's bundled packages, and a TypeScript
  compiler binary in the runtime image) with exceptions expiring 2026-10-14.

### CodeQL for Python
- CodeQL analysis now covers the Python packages as well as
  JavaScript/TypeScript, on pull requests, pushes to `main` and weekly.

### Python static security analysis
- CI runs bandit 1.9.4 over every Python package's shipped source on each pull
  request, push to `main` and weekly. See "Python static security analysis" in
  `CONTRIBUTING.md`.

### Secret scanning
- CI scans every pull request, every push to `main` and, weekly, the full
  history with gitleaks 8.30.1 (pinned and checksum-verified). A pre-commit
  hook is available; see "Secret scanning" in `CONTRIBUTING.md`. Existing
  findings were triaged as placeholders and baselined in `.gitleaksignore`.

### Python SDK event stream timeouts
- `EventsClient.stream()` and `subscribe()` no longer wait forever for a server
  that never accepts the connection: connect, write and pool acquisition are
  bounded at 10 seconds. Reads stay unbounded so an idle stream is not closed
  between events.

### Security bug sweeps (2026-09-13)
- auth-service: inbound commerce webhooks verify the HMAC over the raw request
  bytes (canonical re-serialisation rejected real senders); tenant owners can no
  longer rebind another developer's default commerce tenant; MPP passport
  budget caps are enforced at zero remaining; vault credential exchange requires
  the exact `vault:<service>:exchange` scope and a DPoP proof for key-bound
  tokens; Plural sandbox webhooks are gated on the intent's environment;
  `/oauth/revoke` with a refresh token revokes the grant; string quantities pass
  the safe-integer check. Earlier in the series: consent FIDO gate, passport
  lifetime, SSO state key, mcp-auth exchange/introspect/revoke hardening.
- Public host: Firebase rewrites for `/mcp`, `/v1/commerce/**`, `/permissions`,
  `/v1/principal/**`, `/v1/agents`, `/v1/authorize`, `/v1/token/**` and
  `/v1/x402/**`; commerce discovery advertises the MCP endpoint from
  `MCP_PUBLIC_BASE_URL`; mpp-demo verify screen escapes pasted credentials; the
  playground mints a sandbox key instead of a dead hard-coded one.
- SDKs: gateway strips inbound `x-grantex-*` identity headers; Go `Exchange`
  never retries a single-use code; the Python FastAPI enforcer reads the
  `Authorization` header (it bound to the query string); JWKS caching and
  off-loop verification in Python and Go; CLI `verify` no longer fetches JWKS
  from the unverified `iss`; adapters pick the tightest constrained scope;
  mcp-auth binds refresh tokens to the authenticated client and rejects string
  `scp`; resource ids are percent-encoded in every SDK path. Python paths are
  3.9-compatible and `mypy --strict` clean.
- Conformance runner no longer deletes other agents in the target tenant;
  the Terraform provider matches the real SSO/webhook/budget/grants contracts,
  drops 404s from state and supports import.
- Rollout: grants issued with the old vault exchange scopes get 403 after
  deploy (re-issue with `vault:<service>:exchange`); set `MCP_PUBLIC_BASE_URL`
  where the public host serves a page at `/mcp`.

### Dependency integration (2026-09-07)
- Merged the 49 pending dependency PRs through integration PR #1156,
  including Vitest 5, SimpleWebAuthn 14, solc 0.8.36 and framework/type patches.
- Paired Vitest and coverage upgrades, regenerated overlapping lockfiles and
  grouped future Dependabot updates. CI source tooling uses Node.js 24.
- Updated the WebAuthn transport type for v14 and added real-library option
  generation and malformed-evidence rejection tests. Security policy is unchanged.
- Updated contributor, README, deployment and release-status guidance. Published
  SDK versions are unchanged; deployment/test evidence is recorded separately.
- Revalidated and merged three post-scan lockfile updates through PR #1160:
  x402 core/fetch 2.25.0 and destinations S3 3.1126.0. A fresh public npm consumer
  passed the local Docker payment suite and all 255 local API E2E tests.
- Cloud Run and Firebase deployments passed. The final production E2E run passed
  255/255 tests across 23 files, with zero skips. Full local SDK/app, Python,
  Go, security and deployment evidence is in the
  [validation report](docs/internal/dependency-batch-2026-09-07.md).
- Corrected Terraform availability guidance: its public provider registry lookup
  returns 404. Source builds pass, but publication and live provider acceptance
  remain separate work; ordinary registry installation is not available.

### Verified SDK publications (2026-09-07)
- Published `@grantex/sdk@0.6.0` and `@grantex/x402@0.4.0` to npm after the
  workstation publishing approval completed. Both registry integrity hashes
  exactly match the tested tarballs. A new consumer installed both exact versions
  from npm and passed public-export, license/notice, Base safety, authenticated
  reconciliation, and zero-vulnerability audit checks. The public registry
  packages also passed the isolated Docker Base and existing wallet lifecycles,
  then all 255 production E2E tests across 23 files in 281.80 seconds.
- Published Python `grantex==0.5.0` to PyPI and Go SDK `v0.3.0` to the standalone
  module. Verified distribution hashes, clean public-registry installs, all
  613 Python tests, the Go race suite, and production reconciliation authentication
  boundaries. Both expose EVM payment responses and principal/agent reconciliation;
  neither adds an automatic x402 HTTP payment wrapper.
- Included Apache-2.0 LICENSE and NOTICE files in the four primary release
  artifacts. The public snapshot now reflects all four verified versions.
  Local EVM tests do not prove a funded mainnet payment.

### SDK release candidates (2026-09-07)
- Prepared TypeScript SDK 0.6.0, x402 0.4.0, Python SDK 0.5.0 and Go SDK
  v0.3.0 for the governed Base USDC release. These versions add EVM payment
  responses and authenticated finalized-chain reconciliation. The x402 adapter
  provides opt-in request-bound Base 402/sign/retry; Python and Go do not add
  automatic HTTP payment wrappers. Existing prepaid behavior remains the default.
- Updated package runtime identifiers and the guarded primary-SDK publication
  workflow. Publication and clean-install verification subsequently completed
  for all four versions as recorded above.

### Added
- Added opt-in governed Base native USDC x402 v2 EIP-3009 payments, verified
  finalized funding, encrypted restart-safe signature recovery, and finalized
  settlement/expiry reconciliation. Signed exposure survives blocks and timeouts.
  Migration `094` and explicit custody/RPC provisioning are required. Added
  TypeScript/Python/Go reconciliation methods, API documentation and isolated
  Docker tests with official x402 facilitator execution. Published client versions
  are recorded separately in the verified SDK publications above.
- Added layered prepaid-wallet spend governance across assignment, wallet,
  agent, shared budget-group, principal, and developer scopes. Policies support
  deny, exact principal approval, amount/count limits, reservation-aware rolling
  and calendar windows, semantic filters, and verified-merchant requirements.
- Added safe assignment defaults, wallet balance/reload velocity limits,
  exact-bound single-use payment approvals, semantic authorization binding,
  durable append-only policy decisions, and principal dashboard approval/policy
  controls.
- Added wallet-governance clients to TypeScript `0.5.0`, x402 `0.3.0`, Python
  `0.4.0`, and Go `v0.2.0`, including ES256 DPoP agent requests in Python and Go.
- Added a responsibility and gap matrix separating Grantex governance from
  AgenticOrg/runtime, issuer/custodian, merchant, and principal obligations.
- Added TypeScript SDK 0.4.0 prepaid-wallet clients and auth-service APIs for principal-owned multi-wallet assignment, per-transaction and rolling cumulative spend limits, recipient/scope allowlists, threshold reload requests with separate principal approval/funding, reservation release, activity views, and assignment/wallet/all-wallet agent stop controls.
- Added durable atomic-unit wallet balances, reservations, reload requests, and append-only ledger entries with serialized concurrent spend enforcement and agent/principal-wide idempotency.
- Added `@grantex/x402` 0.2.0 integration with official x402 v2 headers and Foundation client packages, backed by DPoP wallet reservations and idempotent facilitator verification/settlement.
- Added profile-aware agent registration metadata, resolvable keyed agent DID documents, standard OAuth `scope` and `client_id` token claims, resource and redirect binding, signed audit checkpoints, and maintained SDK coverage for those custom API features.
- Published `@grantex/cli` 0.3.0 on 2026-08-10 with one-command Agent Skills installation for Hermes, OpenClaw, portable `.agents/skills` workspaces, and custom skill roots.
- Added the `use-grantex-cli` and `integrate-grantex` skills for safe JSON-first operations and service-boundary implementation guidance.
- Added cross-platform token input from environment variables, files, and stdin, plus non-zero JSON-mode status codes for invalid or denied checks.
- Added `audience` support to TypeScript, Python, and Go authorization requests.
- Added missing TypeScript Vault documentation, package READMEs, JSON-LD contexts, and documentation health checks.
- Added transactional Redis-backed throughput enforcement for developer API-key requests handled by the standard auth plugin, keyed by developer and plan: Free 100, Pro 500, and Enterprise 2,000 requests per 60 seconds. It runs after the active Fastify per-IP policy (the 5,000/min default or a route-specific override); exhaustion returns structured `429` headers, and counter unavailability fails closed with `503`.
  Commerce, SCIM Bearer data-plane, admin, and other custom-auth routes remain outside these plan buckets.

### Changed
- TypeScript, Python, and Go HTTP clients now honor an explicit server
  `Retry-After` window beyond the ten-second exponential-backoff ceiling, with
  a two-minute defensive cap.
- Published `@grantex/sdk@0.5.1` to npm on 2026-09-01 and verified the
  registry integrity, exact-version clean install, public exports, and
  zero-vulnerability consumer audit. TypeScript `0.5.1`, Python
  `grantex==0.4.1`, and Go SDK `v0.2.1` include five-minute in-process refresh
  retry-key retention and an explicit durable idempotency-key option for
  retries that cross restarts.
- Published Python SDK `grantex==0.4.1` to PyPI and Go SDK `v0.2.1` to the
  standalone module on 2026-09-01; verified both from clean public-registry
  installs, including the explicit refresh idempotency-key APIs.
- Published `@grantex/sdk@0.5.0` and `@grantex/x402@0.3.0` to npm on
  2026-08-31; verified registry integrity and installed both exact versions in
  a clean project, including the layered-wallet and x402 approval exports.
- Published Python SDK `grantex==0.4.0` to PyPI and Go SDK `v0.2.0` to the
  standalone Go module on 2026-08-31; verified both from clean registry
  installs, including the layered prepaid-wallet governance clients.
- Published `@grantex/sdk@0.4.0`, corrective `@grantex/sdk@0.4.1`, and `@grantex/x402@0.2.0` to npm on 2026-08-30; registry-smoke-tested the prepaid-wallet exports, corrected SDK runtime identifier, x402 exports, and `grantex-x402` CLI.
- Replaced the x402 client's simulated custom payment-proof flow with official x402 v2 `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, and `PAYMENT-RESPONSE` handling. The standalone GDT APIs remain available but are now documented as authorization context rather than durable cumulative spend enforcement.
- Published TypeScript SDK 0.3.13, Python SDK 0.3.14, and Go SDK v0.1.10 on 2026-07-11; synchronized the public release snapshot across the landing page, README, compatibility matrix, and SDK documentation.

### Fixed
- Made migration `093_encrypt_refresh_replay_state.sql` clear legacy plaintext
  replay state exactly once. A durable migration sentinel prevents subsequent
  auth-service restarts from erasing valid encrypted recovery responses.
- Encrypted refresh lost-response replay tokens at rest with AES-256-GCM,
  removed legacy plaintext replay state during migration, and added a bounded
  cleanup sweep that erases expired response material.
- Added 300-second lost-response recovery to standards-based OAuth refresh
  rotation. Recovery requires the same old refresh token, client, DPoP key,
  and idempotency key; mismatched reuse still revokes the token family.
- Closed npm and Go dependency advisories, pinned every GitHub Action to an
  immutable commit, added complete Dependabot manifest coverage, and added
  npm, Python, Go, and license-policy gates to the security workflow.
- Enabled generic SLSA provenance generation for tagged source releases using
  the verified upstream `v2.1.0` builder workflow.
- Preserved structured `PrepaidPaymentApprovalRequiredError` details across the
  official x402 fetch wrapper so an approved retry can reuse the exact wallet,
  approval request, and idempotency key.
- Serialized cross-agent policy evaluation and policy mutation under a shared
  advisory lock and fixed PostgreSQL array type inference in policy filters.
- Corrected the TypeScript SDK `User-Agent` version and tied its regression test to `package.json` so future package bumps cannot publish a stale runtime identifier.
- Hardened live authorization so policy decisions cannot replace authenticated Principal consent; bound redirects, resources, scopes, and registered agent keys through issuance and delegation.
- Made refresh rotation recoverable for 300 seconds only when the authenticated caller repeats the same old token and idempotency key; recovery returns the exact committed token values with a recalculated remaining lifetime and survives a server restart without extending expiry.
- Corrected the Go SDK source contract across Agent and Audit reads/writes: `agentId` mapping, optional registration fields, status updates, explicit scope clearing, required audit-write fields, `developerId` reads, and list envelopes.
  Removed unsupported audit filters and URL-encoded query values, with API-shaped regression tests.
  These fixes are not part of the currently published `v0.1.10` module.
- Corrected SDK quick starts, audit payloads, verification examples, endpoint paths, usage semantics, package metadata, and OpenAPI coverage.
- Fixed production issuer alias handling across offline verifiers and tightened Go grant-claim verification.
- Hardened JWKS key selection and caching, LDAP bind framing and DN escaping, and production deployment-secret validation.
- Secured Trust Registry DNS ownership verification, removed unsupported seeded claims, and fixed filtered cursor pagination.
- Prevented duplicate active MCP certification applications and persisted their pending state in the portal.
- Reconciled landing-page examples and product claims with the implemented APIs and supported verification workflows.

### Documentation
- Added a self-hosted prepaid-wallet production-readiness guide covering public OAuth resource routing, migration `091`, external custody fail-closed behavior, reload notification delivery, merchant idempotency, regulatory boundaries, and a guarded PowerShell npm publication runbook.
- Added dedicated Hermes, OpenClaw, and generic agent-CLI guides and made the support visible on the landing page, integration index, README, and machine-readable LLM guides.
- Expanded the core OpenAPI description and aligned landing pages, SDK guides, compatibility data, deployment guidance, and release metadata.
- Replaced unsupported certification, compliance, latency, cache, and automatic-audit claims with implementation-backed behavior.

## v0.3.12 / Integration SDK verification releases (2026-06-20)

### Added
- Added `@grantex/strands` 0.1.0, a TypeScript Strands Agents SDK integration with JWKS-backed grant verification, optional `client.enforce()` mode, and 9 Vitest coverage cases.

### Security
- Python SDK `grantex` 0.3.12 tightens published dependency floors for token verification libraries.
- A2A, AutoGen, LangChain, Vercel AI, CrewAI, Google ADK, OpenAI Agents, and Strands integrations now verify grant tokens against JWKS before enforcing scopes.

### Releases
- Publishable patch releases prepared: `@grantex/a2a` 0.1.3, `grantex-a2a` 0.1.3, `@grantex/autogen` 0.1.6, `@grantex/langchain` 0.1.7, `@grantex/vercel-ai` 0.1.6, `@grantex/strands` 0.1.0, `grantex-crewai` 0.1.6, `grantex-adk` 0.1.5, and `grantex-openai-agents` 0.1.5.
- `grantex-strands` 0.1.1 prepared as the corrected PyPI release with verification docs and project metadata.

## v0.3.11 (2026-06-14)

### Fixes
- TypeScript, Python, and Go SDKs trim API key input before constructing `Authorization` headers.
- TypeScript SDK package version advanced to `0.3.11` for the publishable Commerce V1/OACP npm release.
- Python SDK package version advanced to `0.3.11` after the `0.3.10` Commerce upload.

## v0.3.10 (2026-06-14)

### Added
- Python SDK: `client.commerce.*` Commerce V1/OACP client for merchant discovery, catalog grounding, MCP tool calls, carts, consent, Commerce Passport, payment intents, checkout links, provider credentials, webhook sources, and operator health.
- Go SDK: `client.Commerce.*` Commerce V1/OACP client with matching discovery, catalog, idempotent write, MCP, provider webhook, and ops helpers.
- Python and Go Commerce V1 SDK docs.

### Fixes
- Python and Go SDK HTTP clients now support per-call headers for idempotency keys and provider webhook handling.
- Python and Go SDK error handling now parses nested Commerce/Fastify error envelopes.
- Python and Go SDK user-agent versions updated to `0.3.10`.

## v0.3.9 (2026-06-14)

### Added
- TypeScript SDK: `grantex.commerce.*` Commerce V1/OACP client for merchant discovery, catalog grounding, MCP tool calls, carts, consent, Commerce Passport, payment intents, checkout links, provider credentials, webhook sources, and operator health.
- TypeScript SDK docs: Commerce V1 guide published under the TypeScript SDK resources.

### Fixes
- TypeScript SDK HTTP client now supports per-call headers for idempotency keys and provider webhook handling.
- TypeScript SDK error handling now parses nested Commerce/Fastify error envelopes.
- TypeScript SDK user-agent version updated to `@grantex/sdk/0.3.9`.

### Verification
- SDK typecheck, tests, build, Commerce hardening validator, pilot-readiness validator, and live production read-path SDK probe passed.
- Live probe covered the Shopify merchant profile, authenticated catalog search, MCP catalog search, ops health, and Plural webhook signature fail-closed behavior.

## v0.3.8 / @grantex/mcp 0.1.9 (2026-04-08)

### Security
- `@grantex/mcp` 0.1.8 → 0.1.9: include `server.json` in npm tarball so MCP registry can index the manifest
- `@grantex/mcp` 0.1.8: shipped hono >=4.12.12 override + @hono/node-server 1.19.13 (6 CVEs)

### Fixes
- Python SDK 0.3.8: fixed `dict` type annotation for mypy `--strict` compatibility
- MCP registry re-published at 0.1.9 (0.1.7 and 0.1.8 tarballs lacked `server.json`)

### CI
- Expanded CI from 5 to 22 tested packages across 10 jobs (all green)
- Fixed Vitest 4 constructor mock compatibility in auth-service, CLI, and policy tests
- Auth-service: `validateConfig()` now called on startup (was defined but never invoked)
- Added `vitest.config.ts` to adapters, excluded gemma E2E from unit test runs

### Documentation
- Updated test stats: 3,536 tests across 28 packages (was 3,332 / 27)
- CHANGELOG: added v0.3.5, v0.3.6, v0.3.7 entries
- SECURITY.md: updated supported versions (0.1.x → 0.3.x), added gateway/mcp/dpdp to scope
- Python SDK passports page added to docs.json navigation

## v0.3.7 (2026-04-08)

### Added
- **TypeScript SDK: DpdpClient** — 11 methods for DPDP Act 2023 compliance (consent records, notices, grievances, erasure, exports), 14 tests
- **Python SDK: DpdpClient** — full DPDP parity with TypeScript SDK, 13 tests
- **Go SDK: DPDPService** — full DPDP parity, 12 tests
- **CLI: `grantex dpdp`** — 11 subcommands for DPDP operations (consent CRUD, notices, grievances, erasure, exports, principal records), 42 tests
- Auth service: 11 DPDP endpoints with Ed25519 consent proofs, access tracking, 7-day grievance SLA, retention policies
- Auth service: auto-revoke on consent withdrawal, data deletion enforcement
- Auth service: CSP header enforcement

### Security
- Upgraded `hono` to 4.12.12 — resolved 5 CVEs (cookie bypass, IPv6 matching, path traversal, serveStatic bypass, setCookie validation)
- Upgraded `@hono/node-server` to 1.19.13 — resolved CVE-2026-39406 (middleware bypass)
- Fixed SSRF vulnerability in CLI `dpdp` command (CodeQL js/file-access-to-http)
- Resolved all 21 Dependabot vite alerts across packages

### Documentation
- README: DPDP CLI commands, SDK usage examples, API endpoint table
- Landing page: version badges updated, DPDP feature card
- Mintlify docs: CLI DPDP section, SDK overview pages (TS/Py/Go) updated
- llms.txt: updated SDK versions and resource count

### Fixes
- Fixed E2E health check (`"healthy"` vs `"ok"` mismatch)
- Regenerated root package-lock.json to sync with updated deps
- Updated stale version references across DEPLOYMENT.md, requirements.txt, llms.txt

## v0.3.6 (2026-04-06)

### Security
- Resolved all npm vulnerabilities across all packages
- Upgraded brace-expansion to fix CVE (moderate severity)
- Bumped Go SDK to go 1.26.1 (fixes 3 stdlib CVEs)
- Tightened dependency version minimums (grantex-fastapi 0.1.4)

### Documentation
- Added comprehensive DEPLOYMENT.md with production deployment guide
- Added requirements.txt for Python projects
- Expanded .env.example to all 30 environment variables

## v0.3.5 (2026-04-06)

### Added
- Enterprise hardening: Fastify per-IP rate limiting with endpoint overrides (JWKS exempt), HTTP security headers (HSTS, CSP, X-Frame-Options), SDK retry with exponential backoff, structured JSON logging via pino, database connection pools, graceful shutdown
- Landing page: test coverage trust card, enterprise hardening features section
- OWASP ZAP CI integration for security scanning

### Fixes
- Added vitest.config.ts to 6 packages with undiscoverable tests
- Windows compatibility for CLI tests (shell:true)
- SEO improvements: twitter:site meta tags, crawlability updates
- Resolved 3 Codex review comments on enterprise hardening PR

## v0.3.4 (2026-04-05)

### SDK Parity
- Python SDK: Added PassportsClient (issue, get, revoke, list)
- Python SDK: Added EventsClient.subscribe() with Subscription class
- Python SDK: Fixed usage.history() and budgets.transactions() optional parameters
- Go SDK: Added PassportsService and VaultService (20/20 service parity)
- TypeScript SDK: Added AuthorizationRequest optional fields (sandbox, policyEnforced, effect)
- Python SDK: Added SSO type aliases (SsoConnectionListResponse, SsoSessionListResponse)

### Documentation
- 35 new API reference pages (budgets, domains, usage, vault, events, tokens, signup, policies, anomalies)
- Custom Manifests dedicated guide page
- Manifest messaging reframed: "bring your own manifest" as primary story

### Testing
- 315+ new tests across all SDKs and packages
- Auth service passport endpoint tests (25)
- Anomalies endpoint tests expanded (15 new)
- MCP server tests expanded (43 new, all 17 tools covered)
- Gemma module tests (78), DPDP module tests (66), JWT tests (44)

### Fixes
- Fixed mcp-auth peer dep constraint (^0.1.8 → >=0.1.8)
- Fixed manifest count: 53 connectors / 339 tools (was incorrectly 54/340)
- Dropped orphaned signing_keys table (migration 030)
- Tightened SDK version constraints across 13 integration packages
- Corrected README badges: 3,900+ tests, 27 packages

## [2.5.0] — April 2026

### Added

#### Anomaly Detection Dashboard & Custom Rules
- Anomaly detection dashboard with severity overview, activity chart, and alert management
- Alert detail page with timeline, context viewer, and resolution notes
- Rule builder page: view built-in rules, create custom rules, toggle enable/disable
- Anomaly detection landing page (`/anomaly`) with built-in rules table, integration logos, custom rule DSL example
- Mintlify docs: `features/anomaly-detection.mdx` (full reference) and `guides/anomaly-detection-setup.mdx` (setup guide)
- Expanded portal API client: alert CRUD, metrics, rules, channels
- 10 built-in anomaly detection rules: velocity spike, scope escalation, unknown agent, token replay, off-hours activity, high failure rate, concurrent sessions, delegation depth, budget overspend, geographic anomaly
- Alert lifecycle: open, acknowledged, resolved with audit trail
- Multi-channel notifications: Slack, PagerDuty, Datadog, email, webhook
- Custom rule DSL with agent filters, scope filters, time windows, and thresholds

#### Trust Registry Portal & Documentation
- Trust Registry portal screens (search, org detail, registration wizard) in developer portal
- `src/api/registry.ts` — API client for registry endpoints
- `RegistrySearch` page — filterable org card grid with verification badges and stats
- `RegistryOrgDetail` page — org profile with compliance grid, agent table, public keys, and DNS verify
- `RegisterOrgForm` page — 4-step wizard (details, contact, verification method, review)
- Trust Registry sidebar link in portal navigation
- `web/registry.html` — landing page with live search, featured orgs, verification methods, embeddable trust badge demo
- `docs/features/trust-registry.mdx` — feature documentation (data model, API endpoints, SDK usage, embeddable widget)
- `docs/guides/trust-registry-setup.mdx` — step-by-step registration and verification guide

#### @grantex/dpdp — DPDP Act 2023 & EU AI Act Compliance
- `@grantex/dpdp` package — DPDP Act 2023, GDPR, and EU AI Act compliance module for AI agent deployments
- `DPDPConsentRecord` — structured consent records with purpose mapping, retention periods, and DPDP section references
- `DPDPClient.createConsentRecord()` — create DPDP-compliant consent records linked to Grantex grants
- `DPDPClient.withdrawConsent()` — one-click consent withdrawal with instant grant revocation and cascade
- `DPDPClient.checkPurposeAdherence()` — verify agents stay within declared processing purposes
- `DPDPClient.exportAudit()` — generate framework-specific audit exports (DPDP, GDPR, EU AI Act)
- `DPDPClient.submitGrievance()` — data principal grievance mechanism with SLA tracking
- `DPDPClient.exportPrincipalData()` — data principal data export (DPDP S.11 / GDPR Art.20)
- Data principal portal with consent management, activity history, and grievance submission
- Compliance dashboard with consent status, purpose adherence, and withdrawal metrics
- DPDP Act 2023 section-by-section compliance mapping documentation
- EU AI Act article-by-article compliance mapping documentation
- DPDP compliance landing page at `grantex.dev/dpdp`
- Blog post: "DPDP Act 2023 and AI Agents: What Your Engineering Team Must Know"

#### @grantex/gemma — Offline Authorization for Gemma 4
- `createConsentBundle()`: Issue offline-capable consent bundles (online, once)
- `createOfflineVerifier()`: < 5ms JWT verification with zero network calls
- `createOfflineAuditLog()`: Ed25519-signed, hash-chained local audit log
- `auditLog.sync()`: Batch sync offline entries when connectivity restores
- `withGrantexAuth()` adapter for Google ADK tool wrapping
- LangChain adapter
- New backend endpoints: POST /v1/consent-bundles, POST /v1/audit/offline-sync,
  GET /v1/consent-bundles/:bundleId/revocation-status
- Examples: Android (Kotlin), Raspberry Pi (Python), iOS (Swift bridging)
- `grantex init gemma` CLI scaffold command

#### grantex verify CLI enhancement
- Full token inspection: scopes, expiry, delegation chain, signature
- `--check-revocation`: live revocation status check
- `--json`: machine-readable JSON output for scripting
- `--verbose`: full JWT header and claims display
- `--jwks-file`: offline verification from local JWKS file
- `--stdin`: pipe token from stdin
- `grantex decode`: decode without verify (jwt.io equivalent)
- `grantex audit inspect`: local audit log viewer
- `grantex audit verify`: hash chain integrity check
- `grantex registry lookup`: registry DID lookup from CLI
- `grantex registry verify-dns`: DNS verification from CLI

#### @grantex/mcp-auth GA — OAuth 2.1 + PKCE for MCP Servers
- `@grantex/mcp-auth` GA release — OAuth 2.1 + PKCE authorization server for any MCP server
- `createMcpAuthServer()` — single function call to register six RFC-compliant endpoints
- OAuth 2.1 authorization endpoint with mandatory PKCE S256 (no `plain`, no implicit grant)
- Dynamic Client Registration (RFC 7591) at `/register`
- Server metadata discovery (RFC 8414) at `/.well-known/oauth-authorization-server`
- Token introspection (RFC 7662) at `/introspect` with Grantex-specific claims
- Token revocation (RFC 7009) at `/revoke` with per-RFC 200 OK semantics
- Express.js middleware (`requireMcpAuth`) for JWT validation with scope enforcement
- Hono middleware (`requireMcpAuth`) with the same API surface
- `McpGrant` decoded token type with `sub`, `agentDid`, `scopes`, `grantId`, `delegationDepth`
- Custom `ClientStore` interface for persistent client registrations (Postgres, Redis, etc.)
- Consent UI customization (`appName`, `appLogo`, `privacyUrl`, `termsUrl`)
- Lifecycle hooks (`onTokenIssued`, `onRevocation`) for audit logging
- Per-endpoint rate limiting (10/min authorize, 20/min token, 30/min introspect)
- MCP Server Certification program — Bronze, Silver, and Gold tiers
- MCP Server Registry with certification badges and scope listings
- 13 automated conformance checks for MCP auth compliance
- Landing page at `grantex.dev/mcp`
- Mintlify docs: `features/mcp-auth-server` and `guides/mcp-certification`

### Changed
- Dashboard: New Bundles section for consent bundle management
- API: `POST /v1/authorize` accepts optional `offlineTTL` parameter

### Security
- Offline verifier: algorithm confusion attack (alg:none, HS256) blocked
- PKCE code_verifier comparison: timing-safe across all runtimes

## [0.2.4-mpp] - 2026-03-20

### Added
- `@grantex/mpp` package — agent identity and delegation for MPP (Machine Payments Protocol)
- `AgentPassportCredential` — W3C VC 2.0 credential type for MPP agent identity
- `POST /v1/passport/issue` — issue an agent passport credential
- `GET /v1/passport/:id` — retrieve a passport
- `POST /v1/passport/:id/revoke` — revoke a passport (flips StatusList2021 bit)
- `GET /v1/trust-registry/:orgDID` — public org trust record lookup
- `verifyPassport()` — merchant-side offline passport verification (<50ms on warm cache)
- `requireAgentPassport()` — Express middleware for passport verification
- `createMppPassportMiddleware()` — fetch middleware to attach passport headers
- `lookupOrgTrust()` — trust registry client with in-memory caching
- `grantex.passports` namespace in `@grantex/sdk` (issue, get, revoke, list)
- `agent-passport` as a valid `credentialFormat` in `POST /v1/token`
- MPP Payment Scopes (`payments:mpp:*`) in SPEC.md §4.2
- SPEC.md §15 — MPP Agent Passport specification
- Trust registry database table with 5 seeded demo orgs
- MPP demo service (`apps/mpp-demo-service/`) — MPP 402 flow simulator
- MPP demo UI (`apps/mpp-demo/`) — 3-screen interactive demo (issue, flow, verify)
- W3C JSON-LD context document at `grantex.dev/contexts/mpp/v1`
- E2E test for full MPP passport lifecycle

## [0.1.5] - 2026-03-01

### Added
- Principal sessions — `POST /v1/principal-sessions` creates short-lived session JWTs for end-users
- End-user permissions dashboard — `GET /permissions` serves HTML self-service UI
- Three principal endpoints: `GET /v1/principal/grants`, `GET /v1/principal/audit`, `DELETE /v1/principal/grants/:id`
- Express middleware (`@grantex/express`) — drop-in Grantex token verification for Node.js APIs
- FastAPI middleware (`grantex-fastapi`) — drop-in Grantex token verification for Python APIs
- Go SDK (`github.com/mishrasanjeev/grantex-go`) v0.1.0 — 12 resource services, offline JWT verification, PKCE, webhook HMAC-SHA256
- Service provider adapters (`@grantex/adapters`) — Google Calendar, Gmail, Stripe, Slack
- Reverse-proxy gateway (`@grantex/gateway`) — YAML-configured, Fastify-based token verification proxy
- `principalSessions.create()` in TypeScript and Python SDKs
- Conformance suite: principal-sessions test suite

### Changed
- Bumped `@grantex/sdk` to 0.1.5 and `grantex` (Python) to 0.1.5
- Bumped `@grantex/conformance` to 0.1.2

## [0.1.4] - 2026-02-28

### Added
- Token refresh — `POST /v1/token/refresh` with single-use rotation per SPEC §7.4
- `tokens.refresh()` method in TypeScript and Python SDKs
- Conformance suite: token refresh tests
- Troubleshooting guide in docs

### Changed
- Bumped `@grantex/sdk` to 0.1.4 and `grantex` (Python) to 0.1.4

## [0.1.3] - 2026-02-28

### Added
- PKCE (S256) support in authorization and token exchange flows
- `generatePkce()` helper in TypeScript SDK
- `generate_pkce()` helper in Python SDK
- Rate limiting on auth-service (100/min global, 20/min token, 10/min authorize)
- CHANGELOG.md, CODE_OF_CONDUCT.md, issue templates, PR template

### Changed
- Bumped `@grantex/sdk` to 0.1.3 and `grantex` (Python) to 0.1.3

### Fixed
- "ML-based detection" copy corrected to "Pattern-based detection" on landing page

## [0.1.2] - 2026-02-27

### Added
- `tokens.exchange()` method to TypeScript and Python SDKs for exchanging authorization codes for grant tokens
- Python examples for the token exchange flow
- OpenAI Agents SDK integration (`grantex-openai-agents`)
- Google ADK integration (`grantex-adk`)
- MCP server package (`@grantex/mcp`) with 13 tools for Claude Desktop / Cursor / Windsurf
- Health endpoint (`GET /health`) in auth-service
- CLI commands for policies, billing, SCIM, and SSO
- Portal webhooks management page
- Webhook retry with exponential backoff (persistent delivery table + background worker)
- Anomaly detection background worker (runs every 60 minutes)
- Plan limit enforcement for grants, audit entries, and policies

### Changed
- Bumped `@grantex/sdk` and `grantex` (Python) to 0.1.2
- Webhook delivery is now persistent with retry instead of fire-and-forget

## [0.1.1] - 2026-02-26

### Added
- CrewAI integration (`grantex-crewai`) published to PyPI
- Vercel AI SDK integration (`@grantex/vercel-ai`)
- AutoGen integration (`@grantex/autogen`)
- CLI tool (`@grantex/cli`) with commands for agents, grants, tokens, audit, and anomalies
- LangChain integration (`@grantex/langchain`)
- Example apps: quickstart-ts, quickstart-py, langchain-agent, crewai-agent, vercel-ai-chatbot
- Developer portal with React dashboard (agents, grants, audit, policies, anomalies, compliance, billing, settings)
- Landing page deployed to Firebase Hosting at grantex.dev
- Comprehensive documentation across all packages

### Changed
- Bumped integration packages to 0.1.1

### Fixed
- Compliance timestamptz cast using null instead of empty string
- Startup migration runner for production DB schema

## [0.1.0] - 2026-02-25

### Added
- Protocol specification v1.0 (SPEC.md)
- Auth service (Fastify + PostgreSQL + Redis) with full API surface:
  - Authorization flow (`POST /v1/authorize`, consent, approve/deny)
  - Token exchange, verification, and revocation
  - Grant management with delegation support
  - Tamper-evident audit log with hash chaining
  - Anomaly detection (rate spikes, high failure rates, new principals, off-hours activity)
  - Policy engine (allow/deny rules with priority, scopes, time-of-day constraints)
  - SCIM provisioning (users + tokens)
  - SSO configuration (OIDC)
  - Billing integration (Stripe)
  - Webhook registration and delivery
  - JWKS endpoint for offline token verification
- TypeScript SDK (`@grantex/sdk`) published to npm
- Python SDK (`grantex`) published to PyPI
- CI/CD pipelines (GitHub Actions): CI, deploy, CodeQL, dependency review
- Cloud Run deployment configuration
- Docker Compose for local development

## Ownership

Grantex is owned by Orchestrum Technologies LLP. Inventor and owner: Sanjeev Kumar. Ownership contact: [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in) or [mishra.sanjeev@gmail.com](mailto:mishra.sanjeev@gmail.com).
