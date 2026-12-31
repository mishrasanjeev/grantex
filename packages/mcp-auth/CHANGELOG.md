# Changelog

## Unreleased

### 4.2.2

- Harden `/token` endpoint grant-type dispatch and authorization checks using
  typed handler maps and explicit callable checks (`src/endpoints/token.ts`).

### 4.2.1

- Align `@grantex/sdk` dev lockfile metadata and release packaging with
  `@grantex/sdk` `0.10.0` (retaining `>=0.8.1 <1` peer compatibility).

## 4.2.0

- `commerce.ucpIdentityLinking` offers the six well-known UCP
  identity-linking scopes (UCP 2026-04-08 / 2026-08-25) and
  `commerce.acpDelegatedAuthentication` the Grantex extension scopes
  `dev.grantex.acp.checkout:manage`, `dev.grantex.acp.delegate_authentication:manage`
  and `dev.grantex.acp.order:read`. With `commerce` set, an undefined
  `dev.ucp.*` or `dev.grantex.acp.*` scope is refused at start-up, and the
  metadata carries `grantex_extensions.commerce`. Servers without `commerce`
  are unchanged.
- `TokenIssuedEvent` gains `subject` (the token's `sub`) and, on code
  exchange, `principalId` (the host principal), for recording buyer identity
  links.

## 4.1.0

- A manifest tool with `risk_tier: high` requires an action-bound decision
  grant on each invocation, even when `requires_decision` is omitted. Invalid
  risk tiers and high-risk read tools are rejected.
- Existing manifests without `risk_tier` retain their previous policy.

## 4.0.0

### Breaking
- `/introspect` requires authenticated confidential clients and defaults to
  current online issuer verification. Explicit evaluation-only opt-outs are
  `allowUnauthenticatedIntrospection: true` and `introspectionCurrentGrant: 'none'`.
  Issuer outages report inactive rather than trusting a cached local signature.
- Authorization requires `resolvePrincipal`, derived from a verified host session.
  The OAuth client ID is no longer the human by default. An explicit
  `allowLegacyClientPrincipal: true` migration opt-out warns and is evaluation-only.
- Resource guards and Express/Hono middleware require `currentGrant`, in addition
  to `revocations`. Use `grantexCurrentGrantVerifier(grantex)` for issuer-side
  online authority checks. `currentGrant: 'none'` is a warned evaluation opt-out.
- Pending authorizations, codes and refresh bindings without principal bindings
  require reauthorization. Drain old requests before upgrading all replicas;
  do not mix v3 and v4 replicas against the same state namespace.
- `TokenIssuedEvent.agentDid` is optional when upstream tokens do not carry it.

### Security and consent
- Bind the authenticated human at authorization, approval and upstream callback.
  Logout, account switching, missing sessions and identity-service failures refuse
  issuance. Bind token exchange and refresh to the upstream principal subject.
- Refuse changed purpose/duration and hidden duration overrides after consent.
- Consult current upstream grant authority on every protected request; inactive
  grants return 401 and issuer outages return 503 without executing tools.
- Invoke `hooks.onTokenIssued` on successful exchange and refresh. A failed
  observability hook emits a fixed warning without breaking token delivery.
- Replace the package README's legacy v2 walkthrough with the current deployment
  contract. Historical v2 limitations remain in the dedicated archived guide.

## 3.0.0

- Durable Postgres/Redis state, rendered consent, browser/CSRF binding,
  PKCE/resource binding, tool/decision enforcement and explicit local revocation.
- Historical limitation: OAuth client ID was used as the upstream principal.

## 2.0.2

- Historical single-process evaluation release without a rendered consent page.
  It remains immutable; see the historical deployment guide.
