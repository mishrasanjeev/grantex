# Grantex Product Roadmap

> Last updated: December 19, 2026. Targets describe intended sequencing, not contractual delivery dates. Repository development progress belongs in the [Unreleased changelog](CHANGELOG.md#unreleased); current public package status belongs in [release-status.json](release-status.json) and [COMPATIBILITY.md](COMPATIBILITY.md).

## Product Direction

Grantex is the authorization and trust layer for AI agents: agent identity, scoped and time-limited authority, delegation, revocation, enforcement, and audit evidence. The current cycle prioritizes production dependability, end-to-end security hardening, and standards-aligned interoperability across commerce and identity ecosystems.

The north-star outcome is:

> A developer can put a Grantex-enforced agent into production without package-specific workarounds, with revocation, consent, rate limits, alerts, and recovery behavior that remain correct under failure and horizontal scale.

Roadmap priorities are evaluated against four product measures:

1. **Safe enforcement:** protected actions fail closed and current revocation state reaches every enforcement point within a documented bound.
2. **Fast adoption:** a new developer can issue and verify a first live grant in 10 minutes or less using any supported primary SDK.
3. **Operational trust:** production packages have no critical documented workarounds, and managed services have tested alerting, backup, restore, and incident procedures.
4. **Truthful interoperability:** protocol and compliance claims are backed by reproducible conformance evidence or clearly labelled as mappings and previews.

## Status Summary (December 2026)

Major `P0` and `P1` items from the July 2026 audit have now been delivered in published packages and/or repository `main` (distinguishing published registry versions from in-tree source):

| Area | Current status | Remaining gap |
| --- | --- | --- |
| **MCP Authorization** | **Published (`@grantex/mcp-auth@4.1.0`):** durable Postgres/Redis storage adapters, host-authenticated human-principal resolver, rendered consent handoff, current-grant verification, and high-risk decision-grant handling. | Independent cross-vendor MCP conformance certification remains open; memory store stays evaluation-only. |
| **Primary SDK parity** | **Published (`@grantex/sdk@0.8.2`, `grantex==0.7.2`, `grantex-go@v0.4.3`):** full Agent/Audit/DPDP/Passkey/Wallet parity; Dec 2026 `main` adds further verification/security hardening awaiting the next package publish. | Publish the next minor/patch SDK wave with OACP verifiers, `agent-httpsig`, and Dec 2026 SDK hardening. |
| **Revocation-aware enforcement** | **Delivered:** online revocation status (`/v1/revocations/status`), SSE revocation delta feed (`/v1/revocations/stream`), containment & status rate-limit buckets, emergency-stop lockouts, and recursive CTE cascade revocation. | Continue expanding cross-SDK revocation cache benchmarks. |
| **Runtime hardening & scaling** | **Delivered on `main` (Dec 2026):** `safeFetch` SSRF guard, `/livez` liveness vs coalesced `/health`, authenticated `/metrics`, `TRUST_PROXY` 1–8, production `CORS_ALLOWED_ORIGINS` checks, `POLICY_DENY_BEFORE_ALLOW`, advisory-locked workers (`withWorkerLock`), `EventSubscriberHub`, `FASTIFY_RATE_LIMIT_REDIS_ENABLED`, and GCP CI/runtime IAM split. | Define explicit custom-auth quota policy for Commerce/SCIM/Admin beyond Fastify per-IP limits. |
| **DPDP & privacy lifecycle** | **Delivered:** consent expiry worker (`DPDP_CONSENT_EXPIRY_ENABLED`), breach 72-hour deadline worker (`DPDP_BREACH_DEADLINE_ALERTS_ENABLED`), expanded erasure (`DPDP_ERASURE_EXPANDED`), and persistent Ed25519 proofs (`ED25519_STABLE_KID`). | Configurable per-tenant retention disposition schedules and legal holds. |
| **Irregularity detection & response** | **Delivered:** advisory-locked irregularity worker, `/v1/irregularities/response-policy` with cascade revocation, SSRF-validated/redacted notification channels, and non-destructive `resolve` workflow. | Dead-letter replay UI and portal mute windows remain open. |
| **Custom-domain runtime & TLS** | DNS ownership verification and custom-domain records implemented. | Automated per-tenant TLS provisioning and tenant-domain traffic routing remain open. |
| **Full LDAP/Active Directory** | Direct-bind preview with TLS and SSRF controls. | Paginated directory search, nested group retrieval, and multi-vendor compatibility matrix remain open. |
| **Multi-region managed cloud** | Single-region (`us-central1`) production deployment. | Demand-gated EU and India managed regions (H1 2027). |

## Release 2026.08 - Production Trust Baseline (Completed)

**Goal:** remove the workarounds from the primary authorization and enforcement paths.

### MCP Authorization 2.1

- [x] Add configurable `CodeStore` and transaction-safe single-use code consumption (`@grantex/mcp-auth@4.1.0`).
- [x] Persist the actual Grantex authorization code and complete the consent callback before issuing the MCP authorization code.
- [x] Define a host-owned authenticated human-principal resolver and reference consent page.
- [x] Enforce server-wide redirect URI policy during registration and authorization.
- [x] Invoke lifecycle hooks after durable issuance/revocation.
- [x] Separate authorization-server issuer metadata from the Grantex token JWKS/issuer configuration.
- [x] Add current-grant verification to middleware and introspection.
- [x] Pass multi-process / durable-store tests in CI.

### Primary SDK parity and release safety

- [x] Correct Go Agent/Audit read/write contracts, list envelopes, supported filters, and query encoding, and publish `github.com/mishrasanjeev/grantex-go@v0.4.3`.
- [x] Publish synchronized `@grantex/sdk@0.8.2`, `grantex==0.7.2`, `grantex-go@v0.4.3`, `@grantex/cli@0.4.2`, and `@grantex/x402@0.4.1`.
- [x] Define supported Go toolchains (Go 1.26.1+ / 1.26.12 toolchain for Go SDK; 1.25+ for Terraform provider) and enforce supply-chain checks in CI.
- [x] Enforce `release-status.json`, `COMPATIBILITY.md`, and docs integrity checks in CI (`scripts/check-docs-integrity.mjs`).

### Revocation and runtime enforcement

- [x] Publish revocation-check contracts covering online lookup, SSE revocation delta feed, and recursive CTE delegation-cascade revocation.
- [x] Enforce Redis-backed per-developer Free/Pro/Enterprise plan budgets plus dedicated containment (`2,000/min`, fails open per-instance) and revocation-status (`6,000/min`) buckets.
- [x] Add opt-in shared Redis store for Fastify pre-auth IP rate limiting (`FASTIFY_RATE_LIMIT_REDIS_ENABLED=true`) and normalize all 429 responses to `RATE_LIMIT_EXCEEDED`.
- [x] Return consistent rate-limit headers (`X-RateLimit-*`, `Retry-After`) and expose `lastRateLimit` across primary SDKs.
- [ ] Define and enforce dedicated quota policies for Commerce, SCIM Bearer data-plane, admin, and other custom-auth identities beyond Fastify per-IP limits.

### Production Commerce consent gate

- [x] Enforce strict redirect/SSRF controls, HMAC-signed session state, and verified consent handoffs.
- [ ] Deliver one-time challenges to verified principal emails through a production email provider with resend throttling and bounce handling before enabling non-test OTP commerce live mode.

## Release 2026.10 – 2026.12 - Enterprise Operations & Hardening

**Goal:** make policy, compliance, and security controls dependable under real production operations.

### Alerts and incident response

- [x] Deliver irregularity notifications to SSRF-validated/redacted webhook, Slack, and email channels and support account-wide response policies (`POST /v1/irregularities/response-policy`) with cascade revocation.
- [x] Preserve resolved irregularity alerts (`PATCH /v1/anomalies/:id/resolve`) and coordinate periodic scanning with PostgreSQL advisory locks (`withWorkerLock`).
- [ ] Add dead-letter replay controls and mute-window UI in the developer portal.

### Retention, privacy, and audit lifecycle

- [x] Add DPDP consent expiry worker (`DPDP_CONSENT_EXPIRY_ENABLED`, `DPDP_CONSENT_EXPIRY_REVOKES_GRANT`) and 72-hour Board breach deadline worker (`DPDP_BREACH_DEADLINE_ALERTS_ENABLED`).
- [x] Add expanded DPDP erasure (`DPDP_ERASURE_EXPANDED`), persistent Ed25519 proof keys (`ED25519_STABLE_KID`), and database-enforced append-only audit log immutability with serialized canonical hash chaining.
- [ ] Add configurable per-tenant retention disposition schedules and legal holds.

### Managed-cloud readiness

- [x] Split GCP Cloud Run runtime (`grantex-auth-sa`) and WIF CI deployer (`grantex-ci-deployer-sa`) service accounts, add `/livez` vs coalesced `/health`, authenticate `/metrics`, and document upgrade runbooks (`docs/runbooks/gcp-iam-split-and-scaling.md`).
- [ ] Publish scheduled backup/restore drill evidence and a public service-status surface.

### Custom domains and billing

- [x] Add Stripe subscription active-status enforcement (`BILLING_ENFORCE_ACTIVE_STATUS=true`) and budget debit idempotency (`BUDGET_DEBIT_IDEMPOTENCY_ENABLED=true`).
- [ ] Provision, renew, and revoke TLS certificates for verified tenant custom domains and route tenant traffic by hostname.
- [ ] Show projected overage and invoice reconciliation in the developer portal.

## Q4 2026 - Enterprise Identity and Ecosystem Confidence

**Goal:** deepen integrations and standards interoperability while preserving fail-closed security boundaries.

### Enterprise directory integration

- [x] Harden OIDC/SAML callbacks (HMAC `state`, `nonce`, discovery `issuer` check, JWKS rotation refresh), add `DELETE /v1/sso/sessions/current`, and revoke SSO sessions (plus opt-in grants via `SCIM_DEPROVISION_REVOKES_GRANTS`) on SCIM deactivation.
- [ ] Implement paginated LDAP/AD user search with RFC-compliant filter escaping, nested group retrieval, and a multi-vendor compatibility matrix before graduating LDAP from preview.

### Conformance and interoperability

- [x] Sign OACP artifacts (ES256 detached JWS over RFC 8785) with DB-backed, rotatable issuer keys; persist every issue and refusal; revoke and suspend on the OACP Token Status List; shared vectors and verifiers in the TypeScript, Python and Go SDK sources; `oacp` conformance suite.
- [x] Record and countersign AgenticOrg arbiter decisions (machine-profile decision grants), witness AgenticOrg audit chain heads, and hash-chain the wallet ledger.
- [x] Render a UCP business profile from issued artifacts, issue the ACP delegate-payment allowance and order events, and offer UCP identity-linking scopes in `@grantex/mcp-auth`.
- [x] Issue Intent, Cart and Payment mandates as ES256 JWTs mapped to AP2 v0.2, on the OACP Token Status List, with presence, `amr` and passkey anchoring of human-present carts; shared verifier vectors and mandate verifiers in the TypeScript, Python and Go SDK sources.
- [x] Agent request signatures under the Grantex, Visa Trusted Agent Protocol and Web Bot Auth profiles in one library (TypeScript and Python), with shared vectors, plus opt-in `GET /.well-known/http-message-signatures-directory`.
- [ ] Turn OACP on in production: create the first OACP issuer key, then enable `OACP_STATUS_LIST_PUBLIC_ENABLED`, then AgenticOrg. Exit criterion: an AgenticOrg tenant verifies production artifacts against the production JWKS and status list.
- [ ] Release the OACP verifiers, `oacp` conformance suite, agent-httpsig profiles, x402 receipt helpers, MPP Payment scheme, mcp-auth commerce scopes, and Dec 2026 SDK hardening in published packages.
- [ ] Offer AP2 v0.2 SD-JWT VC mandates (Checkout / Payment Mandate, KB-JWT holder binding) once a relying party verifies Delegate SD-JWT chains.
- [ ] Response signatures for the registry key directory by each listed key (the registry holds no agent private keys; today it countersigns with the platform key).
- [ ] KYA tier mapping table and scheme agent id formats once the card networks and wallet schemes publish their specifications (both are opaque or operator-configured today).
- [ ] Verify scheme-signed settlement receipts once a signed receipt format is published (x402 and MPP receipts are recorded as reported, not verified).
- [ ] Publish a machine-readable capability matrix for every SDK, middleware, adapter, and deployment mode.
- [ ] Publish an externally verifiable implementation report for the current IETF draft (`draft-mishra-oauth-agent-grants`).

### Developer experience

- [ ] Generate typed SDK contract fixtures from the canonical OpenAPI schema without erasing hand-written ergonomic APIs.
- [x] Add retry, idempotency, and rate-limit guidance across primary SDKs and documentation.
- [x] Provide Docker Compose local parity with PostgreSQL, Redis, migrations ledger, and E2E suites.
- [ ] Add a portal setup checklist that ends with a verified, revoked, and audited sample grant.

## H1 2027 - Regional Scale

**Goal:** offer managed deployment choices without weakening isolation or operational guarantees.

- [ ] Validate customer demand and legal requirements for EU and India regions before committing infrastructure.
- [ ] Define tenant placement, data-migration, key-management, backup, and telemetry-residency rules.
- [ ] Deploy one additional region behind the same conformance, restore, and security gates as `us-central1`.
- [ ] Add region selection and residency disclosure to onboarding and contracts.
- [ ] Test regional evacuation without silently moving restricted customer data across borders.
- [ ] Evaluate customer-managed keys only after key rotation, loss, recovery, and support boundaries are designed.

**Exit gate:** regional claims are backed by deployed storage/compute locations, tested recovery evidence, and customer-visible configuration.

## Explicit Non-Goals

These boundaries prevent the roadmap from duplicating adjacent products or overstating product authority:

- Grantex will not replace human OAuth/OIDC identity providers; it carries agent-specific delegated authority alongside them.
- Grantex will not own AgenticOrg buyer/seller runtime, merchant self-service connector execution, Shopify synchronization, or channel bridges.
- Grantex will not execute or declare payment, order, fulfillment, refund, settlement, or POS success without provider-owned evidence.
- Offline signature verification will not be described as proof of current revocation unless a bounded synchronization mechanism is configured.
- Compliance mappings and protocol adapters will not be marketed as certifications, approvals, or standards-body endorsements.

## Continuous Product Hygiene

Every roadmap feature must include:

- threat model and tenant-boundary tests;
- API, SDK, portal, documentation, and telemetry coverage where applicable;
- migration, rollback, and failure-mode documentation;
- an owner, public issue or milestone, and measurable exit criterion;
- release-status and compatibility updates at publication time.

The roadmap is reviewed monthly. Completed source-level task increments may be recorded under [Unreleased](CHANGELOG.md#unreleased) before the release exit gate; release-level items remain incomplete here until that gate is met.

## How to Influence the Roadmap

- Open a [GitHub Discussion](https://github.com/mishrasanjeev/grantex/discussions) with the use case, deployment model, security requirements, and expected scale.
- React to existing issues to signal demand.
- Contact [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in) or [mishra.sanjeev@gmail.com](mailto:mishra.sanjeev@gmail.com) for enterprise design-partner work.
- Submit a pull request that includes tests, documentation, and the relevant roadmap exit criteria.

## Ownership

Grantex is owned by Orchestrum Technologies LLP. Inventor and owner: Sanjeev Kumar. Ownership contact: [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in) or [mishra.sanjeev@gmail.com](mailto:mishra.sanjeev@gmail.com).
