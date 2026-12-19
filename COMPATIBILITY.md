# Grantex Compatibility Matrix

Last updated: 2026-12-19
Release snapshot verified: 2026-10-04

This repository uses package-specific versions; there is no monorepo-wide SDK or package release number. The protocol specification remains v1.0 Final, while repository metadata and package registries can move independently during a release.

## Canonical Release Signals

| Surface | Current value | Notes |
| --- | --- | --- |
| Repository changelog | v0.3.12 | Latest top-level release entry in `CHANGELOG.md`. |
| TypeScript SDK | @grantex/sdk 0.8.2 published | Adds DPDP client coverage to opt-in current-authority verification and trusted principal/agent binding; retains hosted passkey enrollment, account policy, EVM responses and refresh recovery. npm archive integrity and release validation verified. |
| Python SDK | grantex 0.7.2 published | Adds DPDP client coverage to opt-in current-authority verification and trusted principal/agent binding. PyPI wheel/sdist hashes and a clean public-index install are verified. No automatic x402 HTTP wrapper. |
| Go SDK | github.com/mishrasanjeev/grantex-go v0.4.3 published | Adds DPDP client coverage to Grants.Verify, opt-in current authority and trusted principal/agent binding. Public proxy, downloaded-module tests and vet verified. Go 1.26.1 is required; no automatic x402 HTTP wrapper. |
| x402 | @grantex/x402 0.4.1 published | Retains opt-in request-bound Base USDC 402/sign/retry and layered wallet governance; npm integrity and fresh-install verified. Custody and trusted RPC remain operator-provisioned. |
| OpenAPI | 0.5.0 | Repository API contract including `/livez`, coalesced `/health`, `DELETE /v1/sso/sessions/current`, and layered prepaid-wallet governance; independent of the deployed/public snapshot. |
| MCP Auth | @grantex/mcp-auth 4.1.0 published | Retains the breaking 4.0 host-authenticated human-principal resolver requirement, rendered consent and current-grant checks; adds high-risk decision-grant handling. Durable state must be configured. Registry artifact integrity and release validation verified. |
| Published snapshot | [release-status.json](release-status.json) | Machine-readable source for advertised versions and live registry checks. |

## Package Versions

The repository contains 35 packages under `packages/`. Each row maps a directory to its artifact name and the published version followed by a source candidate where they differ. A `published` status applies only to the first version, verified on its public registry; a source candidate is not yet installable from that registry. Current releases were checked against npm, PyPI or the public Go proxy; the previous Docker validation remains historical evidence for its tested versions.

| # | Directory | Published name | Version | Status |
| ---: | --- | --- | ---: | --- |
| 1 | `packages/sdk-ts` | @grantex/sdk | 0.8.2 | Published; CI tarball integrity verified |
| 2 | `packages/sdk-py` | grantex | 0.7.2 | Published; CI wheel and sdist hashes verified |
| 3 | `packages/go-sdk` | github.com/mishrasanjeev/grantex-go | v0.4.3 (Go 1.26.1) | Published tag and proxy; downloaded-module tests and vet verified |
| 4 | `packages/cli` | @grantex/cli | 0.4.2 | Published; registry and clean-install verified |
| 5 | `packages/mcp-auth` | @grantex/mcp-auth | 4.1.0 | Published; deployment configuration required |
| 6 | `packages/mcp` | @grantex/mcp | 0.1.11 | Published; registry integrity verified |
| 7 | `packages/langchain` | @grantex/langchain | 0.1.8 | Published; registry verified |
| 8 | `packages/autogen` | @grantex/autogen | 0.1.7 | Published; registry verified |
| 9 | `packages/vercel-ai` | @grantex/vercel-ai | 0.1.7 | Published; registry verified |
| 10 | `packages/anthropic` | @grantex/anthropic | 0.1.2 | Published; registry verified |
| 11 | `packages/crewai` | grantex-crewai | 0.1.9 | Published; CI distribution hashes verified |
| 12 | `packages/openai-agents` | grantex-openai-agents | 0.1.8 | Published; CI distribution hashes verified |
| 13 | `packages/google-adk` | grantex-adk | 0.1.8 | Published; CI distribution hashes verified |
| 14 | `packages/strands-py` | grantex-strands | 0.2.2 | Published; CI distribution hashes verified |
| 15 | `packages/strands` | @grantex/strands | 0.2.1 | Published; registry verified |
| 16 | `packages/express` | @grantex/express | 0.1.6 | Published; registry verified |
| 17 | `packages/fastapi` | grantex-fastapi | 0.1.7 | Published; CI distribution hashes verified |
| 18 | `packages/gateway` | @grantex/gateway | 0.3.0 | Published; registry integrity verified |
| 19 | `packages/conformance` | @grantex/conformance | 0.1.9 | Published; registry integrity verified |
| 20 | `packages/adapters` | @grantex/adapters | 0.2.1 | Published; registry verified |
| 21 | `packages/destinations` | @grantex/destinations | 0.1.2 | Event destinations |
| 22 | `packages/dpdp` | @grantex/dpdp | 0.2.0 | Published; registry integrity verified |
| 23 | `packages/gemma` | @grantex/gemma | 0.1.2 | Offline authorization (TS); published archive integrity verified |
| 24 | `packages/gemma-py` | grantex-gemma | 0.1.2 | Published; CI distribution hashes verified |
| 25 | `packages/a2a` | @grantex/a2a | 0.1.4 | Published; registry verified |
| 26 | `packages/a2a-py` | grantex-a2a | 0.1.6 | Published; CI distribution hashes verified |
| 27 | `packages/mpp` | @grantex/mpp | 0.1.3 | Published; registry integrity verified |
| 28 | `packages/x402` | @grantex/x402 | 0.4.1 | Official x402 v2 layered-wallet integration with opt-in Base USDC |
| 29 | `packages/terraform-provider-grantex` | terraform-provider-grantex | Go module (Go 1.25.0) | Source-only Terraform provider; public registry returned 404 on 2026-09-07 |
| 30 | `packages/agent-passport` | @grantex/agent-passport | 0.1.0 | Private source package; not part of this registry release |
| 31 | `packages/agent-passport-py` | grantex-agent-passport | 0.1.0 | Source package; not part of this registry release |
| 32 | `packages/agent-httpsig` | @grantex/agent-httpsig | 0.1.0 | Private source package; not part of this registry release |
| 33 | `packages/agent-httpsig-py` | grantex-agent-httpsig | 0.1.0 | Source package; not part of this registry release |
| 34 | `packages/mock-issuer` | @grantex/mock-issuer | 0.1.0 | Private source package; not part of this registry release |
| 35 | `packages/verifier-py` | grantex-verifier | 0.1.0 | Private source package; not part of this registry release |

## Known Published-Package Limitations

- **MCP Auth `4.1.0`:** configure shared durable storage, a host-authenticated
  human-principal resolver and trusted current-grant verification. The consent
  page does not replace human login or passkeys. Memory storage and explicitly
  disabled current-grant checks remain evaluation-only.
- **DPDP clients:** `@grantex/sdk` 0.8.2, `grantex` 0.7.2, Go v0.4.3 and
  `@grantex/dpdp` 0.2.0 carry the DPDP client changes (the DPDP routes as
  shipped, `keyPersistence`, expanded erasure results). `@grantex/cli`
  0.4.2 supports `--notice-version`.
- **Integration artifact parity:** the published versions shown above were
  checked against their built archives, including Gemma TypeScript 0.1.2.
- **Current SDK enforcement:** Node.js 22.12+ is required for changed npm
  packages. Local verification is not current-state enforcement; legacy aliases
  remain enabled until explicitly disabled.

## Release boundaries

| Surface | Repository `main` status | Publication or deployment status |
| --- | --- | --- |
| Wallet governance | Layered policy, exact approvals, reload limits, safe assignment defaults, and durable decisions are implemented across the auth service and primary SDKs. | External custody, issuer controls, and merchant result recovery remain separately operated dependencies. |
| Standard-auth throughput | Auth service source enforces Redis-backed Free/Pro/Enterprise budgets of 100/500/2,000 requests per minute per developer on API-key routes handled by the standard auth plugin, after the active Fastify per-IP policy (5,000/min default, shareable in Redis via `FASTIFY_RATE_LIMIT_REDIS_ENABLED=true`, or route override). Revocation and emergency-stop routes use a 2,000/min containment budget instead, which is not refused when Redis is unavailable; the revocation feed and status reads use a 6,000/min status budget. Commerce, SCIM Bearer data-plane, admin, and other custom-auth routes remain outside these plan buckets. | Source completion does not confirm managed-service deployment. |
| Dec 2026 server, portal, and SDK hardening | `auth-service` and `portal` on `main` include `safeFetch` SSRF enforcement, `/livez` + coalesced `/health`, authenticated `/metrics`, `TRUST_PROXY` 1–8, production `CORS_ALLOWED_ORIGINS` validation, `DELETE /v1/sso/sessions/current`, `POLICY_DENY_BEFORE_ALLOW`, advisory-locked workers (`withWorkerLock`), `EventSubscriberHub`, and opt-in hardening flags (`BILLING_ENFORCE_ACTIVE_STATUS`, `GRANTEX_V1_REFRESH_REUSE_REVOKES_GRANT`, `SCIM_DEPROVISION_REVOKES_GRANTS`, `WEBAUTHN_REQUIRE_ACTION_BINDING`, `VC_STRICT_REVOCATION_CHECK`, `CONSENT_BUNDLES_REQUIRE_EXISTING_GRANT`, `DELEGATE_ENFORCE_GRANT_QUOTA`, `COMMERCE_ENFORCE_INVENTORY_AND_STALENESS`, `ACP_ALLOWANCE_BIND_REQUESTED_AMOUNT`). In-tree SDK/package sources also include December 2026 verification parity fixes and OACP/agent-httpsig modules. | Deployed on `main` for `auth-service` and `portal`; SDK registry releases remain at the published versions listed in [release-status.json](release-status.json) until the next tagged package publish. |

## Installation Guidance

Install the verified public releases needed by your application:

```bash
npm install @grantex/sdk@0.8.2
npm install @grantex/x402@0.4.1 @grantex/sdk@0.8.2
pip install grantex==0.7.2
go get github.com/mishrasanjeev/grantex-go@v0.4.3
npm install @grantex/mcp-auth@4.1.0 @grantex/sdk@0.8.2
```

Unpinned install commands resolve to the registry's current release. For reproducible builds, keep the explicit versions above and review this matrix before upgrading.

## Release Maintenance

- Treat package versions as independent and publish package-specific release notes for every release.
- Add release automation that verifies changed package source never reuses an already-published version and updates this matrix at publication time.
- Define and automate a supported Go toolchain policy for the SDK (Go 1.26.1) and Terraform provider (Go 1.25.0).

## Ownership

Grantex is owned by Orchestrum Technologies LLP. Inventor and owner: Sanjeev Kumar. Ownership contact: [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in) or [mishra.sanjeev@gmail.com](mailto:mishra.sanjeev@gmail.com).
