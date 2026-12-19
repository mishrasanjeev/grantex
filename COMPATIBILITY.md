# Grantex Compatibility Matrix

Last updated: 2026-12-19
Release snapshot verified: 2026-12-19

This repository uses package-specific versions; there is no monorepo-wide SDK or package release number. The protocol specification remains v1.0 Final, while repository metadata and package registries can move independently during a release.

## Canonical Release Signals

| Surface | Current value | Notes |
| --- | --- | --- |
| Repository changelog | v0.3.12 | Latest top-level release entry in `CHANGELOG.md`. |
| TypeScript SDK | @grantex/sdk 0.9.0 published (source: 0.10.0) | Registry-verified npm release `0.9.0`. Source candidate `0.10.0` (verified in CI run `50486981776`) adds `Registry`, `ConsentBundles`, `EmergencyStop`, DPDP breach register, SSO enforcement/logout, `budgets.allocations`, and `me`/`livez`/`health`; awaits npm trusted-publisher or maintainer upload. |
| Python SDK | grantex 0.9.0 published | Published live on PyPI via trusted publishing with digital attestations (CI run `50486981776`); requires Python 3.10+. Adds `Registry`, `ConsentBundles`, `EmergencyStop`, DPDP breach register, SSO enforcement/logout, `budgets.allocations`, `me`/`livez`/`health`, and explicit `null` policy clears. Clean public-index install verified. No automatic x402 HTTP wrapper. |
| Go SDK | github.com/mishrasanjeev/grantex-go v0.5.0 published (source: v0.6.0) | Registry-verified public Go proxy release `v0.5.0`. Source candidate `v0.6.0` (verified in CI run `50486981776`) adds fail-closed `Enforce`, `ToolManifest`, `Registry`, `ConsentBundles`, `EmergencyStop`, `Revocations`, `Decisions`, `UpdateSettings`, DPDP breaches, and `UpdatePolicyParams.ClearFields`; Go 1.26.1+ required; awaits `GO_SDK_RELEASE_TOKEN` or maintainer tag push. |
| x402 | @grantex/x402 0.4.1 published (source: 0.4.2) | Retains opt-in request-bound Base USDC 402/sign/retry and layered wallet governance. Source candidate `0.4.2` updates Node `>=22.12.0` engines and verified tarball. Custody and trusted RPC remain operator-provisioned. |
| OpenAPI | 0.5.0 | Repository API contract including `/livez`, coalesced `/health`, `DELETE /v1/sso/sessions/current`, and layered prepaid-wallet governance; independent of the deployed/public snapshot. |
| MCP Auth | @grantex/mcp-auth 4.2.0 published (source: 4.2.1) | Registry-verified npm release `4.2.0`. Retains the breaking 4.0 host-authenticated human-principal resolver requirement, rendered consent and current-grant checks, and high-risk decision-grant handling. Durable state must be configured. Source candidate `4.2.1` verified in CI run `50486981776`. |
| Published snapshot | [release-status.json](release-status.json) | Machine-readable source for advertised versions and live registry checks. |

## Package Versions

The repository contains 35 packages under `packages/`. Each row maps a directory to its artifact name and the published version followed by a source candidate where they differ. A `published` status applies only to the first version, verified on its public registry; a source candidate is not yet installable from that registry. Current releases were checked against npm, PyPI or the public Go proxy; the previous Docker validation remains historical evidence for its tested versions.

| # | Directory | Published name | Version | Status |
| ---: | --- | --- | ---: | --- |
| 1 | `packages/sdk-ts` | @grantex/sdk | 0.9.0 (source: 0.10.0) | Published on npm; source candidate `0.10.0` CI-verified |
| 2 | `packages/sdk-py` | grantex | 0.9.0 | Published on PyPI via trusted publishing with attestations; clean public-index install verified |
| 3 | `packages/go-sdk` | github.com/mishrasanjeev/grantex-go | v0.5.0 (source: v0.6.0, Go 1.26.1) | Published tag and proxy; source candidate `v0.6.0` CI-verified |
| 4 | `packages/cli` | @grantex/cli | 0.4.2 (source: 0.5.0) | Published on npm; source candidate `0.5.0` CI-verified |
| 5 | `packages/mcp-auth` | @grantex/mcp-auth | 4.2.0 (source: 4.2.1) | Published on npm; deployment configuration required; source candidate `4.2.1` CI-verified |
| 6 | `packages/mcp` | @grantex/mcp | 0.1.12 (source: 0.1.13) | Published on npm; source candidate `0.1.13` CI-verified |
| 7 | `packages/langchain` | @grantex/langchain | 0.1.8 (source: 0.1.9) | Published on npm; source candidate `0.1.9` CI-verified |
| 8 | `packages/autogen` | @grantex/autogen | 0.1.7 (source: 0.1.8) | Published on npm; source candidate `0.1.8` CI-verified |
| 9 | `packages/vercel-ai` | @grantex/vercel-ai | 0.1.7 (source: 0.1.8) | Published on npm; source candidate `0.1.8` CI-verified |
| 10 | `packages/anthropic` | @grantex/anthropic | 0.1.2 (source: 0.1.3) | Published on npm; source candidate `0.1.3` CI-verified |
| 11 | `packages/crewai` | grantex-crewai | 0.1.9 (source: 0.1.10) | Published on PyPI; source candidate `0.1.10` CI-verified |
| 12 | `packages/openai-agents` | grantex-openai-agents | 0.1.8 (source: 0.1.9) | Published on PyPI; source candidate `0.1.9` CI-verified |
| 13 | `packages/google-adk` | grantex-adk | 0.1.8 (source: 0.1.9) | Published on PyPI; source candidate `0.1.9` CI-verified |
| 14 | `packages/strands-py` | grantex-strands | 0.2.2 (source: 0.2.3) | Published on PyPI; source candidate `0.2.3` CI-verified |
| 15 | `packages/strands` | @grantex/strands | 0.2.1 (source: 0.2.2) | Published on npm; source candidate `0.2.2` CI-verified |
| 16 | `packages/express` | @grantex/express | 0.1.6 (source: 0.1.7) | Published on npm; source candidate `0.1.7` CI-verified |
| 17 | `packages/fastapi` | grantex-fastapi | 0.1.7 (source: 0.1.8) | Published on PyPI; source candidate `0.1.8` CI-verified |
| 18 | `packages/gateway` | @grantex/gateway | 0.3.0 (source: 0.3.1) | Published on npm; source candidate `0.3.1` CI-verified |
| 19 | `packages/conformance` | @grantex/conformance | 0.1.9 (source: 0.1.10) | Published on npm; source candidate `0.1.10` CI-verified |
| 20 | `packages/adapters` | @grantex/adapters | 0.2.1 (source: 0.2.2) | Published on npm; source candidate `0.2.2` CI-verified |
| 21 | `packages/destinations` | @grantex/destinations | 0.1.2 (source: 0.1.3) | Event destinations; published `0.1.2` on npm |
| 22 | `packages/dpdp` | @grantex/dpdp | 0.2.0 (source: 0.3.0) | Published on npm; source candidate `0.3.0` CI-verified |
| 23 | `packages/gemma` | @grantex/gemma | 0.1.2 (source: 0.1.3) | Offline authorization (TS); published `0.1.2` on npm; source candidate `0.1.3` CI-verified |
| 24 | `packages/gemma-py` | grantex-gemma | 0.1.2 (source: 0.1.3) | Published on PyPI; source candidate `0.1.3` CI-verified |
| 25 | `packages/a2a` | @grantex/a2a | 0.1.4 (source: 0.1.5) | Published on npm; source candidate `0.1.5` CI-verified |
| 26 | `packages/a2a-py` | grantex-a2a | 0.1.6 (source: 0.1.7) | Published on PyPI; source candidate `0.1.7` CI-verified |
| 27 | `packages/mpp` | @grantex/mpp | 0.1.3 (source: 0.1.4) | Published on npm; source candidate `0.1.4` CI-verified |
| 28 | `packages/x402` | @grantex/x402 | 0.4.1 (source: 0.4.2) | Official x402 v2 layered-wallet integration with opt-in Base USDC; source candidate `0.4.2` CI-verified |
| 29 | `packages/terraform-provider-grantex` | terraform-provider-grantex | Go module (Go 1.25.0) | Source-only Terraform provider; public registry returned 404 on 2026-09-07 |
| 30 | `packages/agent-passport` | @grantex/agent-passport | 0.1.0 | Private source package; not part of this registry release |
| 31 | `packages/agent-passport-py` | grantex-agent-passport | 0.1.0 | Source package; not part of this registry release |
| 32 | `packages/agent-httpsig` | @grantex/agent-httpsig | 0.1.0 | Private source package; not part of this registry release |
| 33 | `packages/agent-httpsig-py` | grantex-agent-httpsig | 0.1.0 | Source package; not part of this registry release |
| 34 | `packages/mock-issuer` | @grantex/mock-issuer | 0.1.0 | Private source package; not part of this registry release |
| 35 | `packages/verifier-py` | grantex-verifier | 0.1.0 | Private source package; not part of this registry release |

## Known Published-Package Limitations

- **MCP Auth `4.2.0`:** configure shared durable storage, a host-authenticated
  human-principal resolver and trusted current-grant verification. The consent
  page does not replace human login or passkeys. Memory storage and explicitly
  disabled current-grant checks remain evaluation-only.
- **DPDP clients:** `grantex==0.9.0` (published on PyPI) includes DPDP breach
  register, `Registry`, `ConsentBundles`, `EmergencyStop`, and SSO enforcement/logout.
  Published `@grantex/sdk` 0.9.0, Go v0.5.0, `@grantex/dpdp` 0.2.0, and `@grantex/cli`
  0.4.2 precede the December 19 parity candidates (`0.10.0`, `v0.6.0`, `0.3.0`, `0.5.0`)
  which are CI-verified on `main` pending registry upload.
- **Integration artifact parity:** the published versions shown above were
  checked against npm, PyPI, and the public Go proxy on 2026-12-19.
- **Current SDK enforcement:** Node.js 22.12+ is required for changed npm
  packages; Python 3.10+ is required for `grantex==0.9.0`. Local verification is
  not current-state enforcement; legacy aliases remain enabled until explicitly disabled.

## Release boundaries

| Surface | Repository `main` status | Publication or deployment status |
| --- | --- | --- |
| Wallet governance | Layered policy, exact approvals, reload limits, safe assignment defaults, and durable decisions are implemented across the auth service and primary SDKs. | External custody, issuer controls, and merchant result recovery remain separately operated dependencies. |
| Standard-auth throughput | Auth service source enforces Redis-backed Free/Pro/Enterprise budgets of 100/500/2,000 requests per minute per developer on API-key routes handled by the standard auth plugin, after the active Fastify per-IP policy (5,000/min default, shareable in Redis via `FASTIFY_RATE_LIMIT_REDIS_ENABLED=true`, or route override). Revocation and emergency-stop routes use a 2,000/min containment budget instead, which is not refused when Redis is unavailable; the revocation feed and status reads use a 6,000/min status budget. Commerce, SCIM Bearer data-plane, admin, and other custom-auth routes remain outside these plan buckets. | Source completion does not confirm managed-service deployment. |
| Dec 2026 server, portal, and SDK parity | `auth-service` and `portal` on `main` include `safeFetch` SSRF enforcement, `/livez` + coalesced `/health`, authenticated `/metrics`, `TRUST_PROXY` 1–8, production `CORS_ALLOWED_ORIGINS` validation, `DELETE /v1/sso/sessions/current`, `POLICY_DENY_BEFORE_ALLOW`, advisory-locked workers (`withWorkerLock`), `EventSubscriberHub`, and opt-in hardening flags (`BILLING_ENFORCE_ACTIVE_STATUS`, `GRANTEX_V1_REFRESH_REUSE_REVOKES_GRANT`, `SCIM_DEPROVISION_REVOKES_GRANTS`, `WEBAUTHN_REQUIRE_ACTION_BINDING`, `VC_STRICT_REVOCATION_CHECK`, `CONSENT_BUNDLES_REQUIRE_EXISTING_GRANT`, `DELEGATE_ENFORCE_GRANT_QUOTA`, `COMMERCE_ENFORCE_INVENTORY_AND_STALENESS`, `ACP_ALLOWANCE_BIND_REQUESTED_AMOUNT`). Cross-SDK parity (`Registry`, `ConsentBundles`, `EmergencyStop`, DPDP breaches, SSO enforcement/logout, Go fail-closed `Enforce`/`ToolManifest`, CLI registry fix) is merged on `main` and CI-verified in run `50486981776`. | `auth-service`, `portal`, and Python `grantex==0.9.0` are published/deployed; npm (`@grantex/sdk@0.10.0`, `@grantex/cli@0.5.0`, `@grantex/dpdp@0.3.0`, `@grantex/mcp-auth@4.2.1`, integrations), Go (`v0.6.0`), and auxiliary PyPI integrations have verified CI release candidates pending registry trusted-publisher or maintainer upload. |

## Installation Guidance

Install the verified public releases needed by your application:

```bash
npm install @grantex/sdk@0.9.0
npm install @grantex/x402@0.4.1 @grantex/sdk@0.9.0
pip install grantex==0.9.0
go get github.com/mishrasanjeev/grantex-go@v0.5.0
npm install @grantex/mcp-auth@4.2.0 @grantex/sdk@0.9.0
```

Unpinned install commands resolve to the registry's current release. For reproducible builds, keep the explicit versions above and review this matrix before upgrading.

## Release Maintenance

- Treat package versions as independent and publish package-specific release notes for every release.
- Add release automation that verifies changed package source never reuses an already-published version and updates this matrix at publication time.
- Define and automate a supported Go toolchain policy for the SDK (Go 1.26.1) and Terraform provider (Go 1.25.0).

## Ownership

Grantex is owned by Orchestrum Technologies LLP. Inventor and owner: Sanjeev Kumar. Ownership contact: [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in) or [mishra.sanjeev@gmail.com](mailto:mishra.sanjeev@gmail.com).
