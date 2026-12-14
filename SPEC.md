# Grantex Protocol Specification

**Version:** 1.0
**Status:** Final
**Last updated:** February 2026 (rev 3)

> Specification is now frozen. Changes require a new version.

---

## Abstract

Grantex defines an open protocol for delegated authorization of AI agents acting on behalf of human users. It specifies: cryptographic agent identity, a human-consent-based grant flow, a signed token format, a revocation model, an append-only audit trail schema, a policy engine for automated authorization decisions, enterprise identity federation, and anomaly detection for runtime behavioral monitoring.

---

## 1. Motivation

AI agents increasingly take autonomous actions — submitting forms, initiating payments, sending communications — on behalf of humans across third-party services. No interoperable standard exists for:

1. Verifying that an agent is who it claims to be
2. Confirming that a specific human authorized a specific agent to perform a specific action
3. Revoking that authorization in real time
4. Producing a tamper-proof record of what the agent did

Grantex fills this gap as an open, model-neutral, framework-agnostic protocol.

---

## 2. Definitions

| Term | Definition |
|------|-----------|
| **Agent** | An AI-powered software process that takes autonomous actions on behalf of a Principal |
| **Principal** | The human user who authorizes an Agent to act on their behalf |
| **Developer** | The organization or individual who built and operates the Agent |
| **Service** | Any API or platform that receives requests from an Agent |
| **Grant** | A record of permission given by a Principal to an Agent for specific Scopes |
| **Grant Token** | A signed JWT representing a valid, non-revoked Grant |
| **Scope** | A named permission following the format `resource:action[:constraint]` |
| **DID** | Decentralized Identifier — the Agent's cryptographic identity |
| **Policy** | A rule that auto-approves or auto-denies an authorization before the consent UI is shown, evaluated by the Policy Engine |
| **Anomaly** | A detected behavioral deviation from an agent's established activity baseline |

---

## 3. Agent Identity

### 3.1 DID Format

Every Agent registered with a Grantex-compatible Identity Service receives a DID:

```
did:grantex:<agent_id>
```

Where `<agent_id>` is a ULID (Universally Unique Lexicographically Sortable Identifier).

Example: `did:grantex:ag_01HXYZ123abcDEF456ghi`

### 3.2 Identity Document

The DID resolves to an identity document containing:

```json
{
  "@context": "https://grantex.dev/v1/identity",
  "id": "did:grantex:ag_01HXYZ123abcDEF456ghi",
  "developer": "org_yourcompany",
  "name": "travel-booker",
  "description": "Books flights and hotels on behalf of users",
  "declaredScopes": ["calendar:read", "payments:initiate:max_500"],
  "status": "active",
  "createdAt": "2026-02-01T00:00:00Z",
  "verificationMethod": [{
    "id": "did:grantex:ag_01HXYZ123abcDEF456ghi#key-1",
    "type": "JsonWebKey2020",
    "publicKeyJwk": { ... }
  }]
}
```

### 3.3 Key Management

- Identity Services MUST sign with RS256 (RSA + SHA-256, at least 2048 bits) or ES256 (ECDSA P-256 + SHA-256)
- Private keys MUST never leave the Identity Service
- Public keys MUST be published at `/.well-known/jwks.json`, each with `kid`, `alg` and `use: "sig"`
- Key rotation MUST be supported without changing the DID

---

## 4. Scopes

### 4.1 Format

```
resource:action[:constraint]
```

- `resource` — the data or service being accessed (e.g., `calendar`, `payments`, `email`)
- `action` — the operation (e.g., `read`, `write`, `send`, `initiate`, `delete`)
- `constraint` *(optional)* — a limiting parameter (e.g., `max_500` for a spending limit)

### 4.2 Standard Scope Registry

| Scope | Description |
|-------|-------------|
| `calendar:read` | Read calendar events |
| `calendar:write` | Create, modify, and delete calendar events |
| `email:read` | Read email messages |
| `email:send` | Send emails on the Principal's behalf |
| `email:delete` | Delete email messages |
| `files:read` | Read files and documents |
| `files:write` | Create and modify files |
| `payments:read` | View payment history and balances |
| `payments:initiate` | Initiate payments of any amount |
| `payments:initiate:max_N` | Initiate payments up to N in the account's base currency |
| `profile:read` | Read profile and identity information |
| `contacts:read` | Read address book and contacts |

#### MPP Payment Scopes

| Scope | Description |
|-------|-------------|
| `payments:mpp:inference` | Pay for AI inference services via MPP |
| `payments:mpp:compute` | Pay for compute services via MPP |
| `payments:mpp:data` | Pay for data services via MPP |
| `payments:mpp:storage` | Pay for storage services via MPP |
| `payments:mpp:search` | Pay for search services via MPP |
| `payments:mpp:media` | Pay for media services via MPP |
| `payments:mpp:delivery` | Pay for delivery services via MPP |
| `payments:mpp:browser` | Pay for browser services via MPP |
| `payments:mpp:general` | Pay for general services via MPP |

### 4.3 Custom Scopes

Services MAY define custom scopes using reverse-domain notation:

```
com.stripe.charges:create:max_5000
io.github.issues:create
```

### 4.4 Scope Governance

Grantex maintains the canonical scope registry in §4.2 as normative. Implementations MUST support all standard scopes. Custom scopes MUST use reverse-domain notation. The Grantex working group governs additions to the standard registry.

### 4.5 Scope Display

Identity Services MUST maintain a human-readable description for each scope. Consent UIs MUST display human-readable descriptions, never raw scope strings.

---

## 5. Grant Flow

### 5.1 Overview

```
Developer App          Grantex                    Principal
     │                    │                           │
     │  POST /authorize    │                           │
     │  {agentId, scopes,  │                           │
     │   redirectUri}      │                           │
     │────────────────────►│                           │
     │                     │                           │
     │◄────────────────────│                           │
     │  {consentUrl}        │                           │
     │                     │                           │
     │  redirect user ─────────────────────────────►  │
     │                     │  consent UI displayed     │
     │                     │◄──────────────────────────│
     │                     │  Principal approves       │
     │                     │                           │
     │◄────────────────────────────────────────────────│
     │  redirectUri?code=AUTH_CODE                     │
     │                     │                           │
     │  POST /token        │                           │
     │  {code}             │                           │
     │────────────────────►│                           │
     │◄────────────────────│                           │
     │  {grantToken,        │                           │
     │   refreshToken}      │                           │
```

### 5.2 Authorization Request

```http
POST /v1/authorize
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "agentId": "ag_01HXYZ123abc",
  "principalId": "user_abc123",
  "scopes": ["calendar:read", "payments:initiate:max_500"],
  "expiresIn": "24h",
  "redirectUri": "https://yourapp.com/auth/callback",
  "state": "<csrf_token>",
  "audience": "https://api.targetservice.com"
}
```

`audience` is optional. When provided, it is embedded as the `aud` claim in the issued Grant Token (see §6.2). Services that accept tokens MUST reject tokens whose `aud` does not match their own identifier (§6.4).

Response:

```json
{
  "authRequestId": "areq_01HXYZ...",
  "consentUrl": "https://consent.grantex.dev/authorize?req=eyJ...",
  "expiresAt": "2026-02-01T00:15:00Z"
}
```

### 5.3 Token Exchange

After Principal approves, Grantex calls `redirectUri?code=AUTH_CODE&state=STATE`.

```http
POST /v1/token
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "code": "AUTH_CODE",
  "agentId": "ag_01HXYZ123abc"
}
```

Response:

```json
{
  "grantToken": "eyJhbGciOiJSUzI1NiJ9...",
  "refreshToken": "ref_01HXYZ...",
  "grantId": "grnt_01HXYZ...",
  "scopes": ["calendar:read", "payments:initiate:max_500"],
  "expiresAt": "2026-02-02T00:00:00Z"
}
```

---

## 6. Grant Token Format

### 6.1 Header

```json
{
  "alg": "RS256",
  "typ": "at+jwt",
  "kid": "grantex-2026-02"
}
```

`alg` is `RS256` (RSA, at least 2048 bits) or `ES256` (ECDSA on P-256). An
implementation signs with one algorithm per deployment; RS256 is the default.
`kid` names the signing key in the issuer's JWK Set, where every key carries
`kid`, `alg` and `use: "sig"`. A `kid` MUST identify one key on every instance
(the reference implementation uses the RFC 7638 thumbprint). Keys that no
longer sign stay in the JWK Set while tokens they signed can still be
presented, and a key that signed tokens under an earlier `kid` (such as the
pre-0.6 `grantex-YYYY-MM`) MUST also be published under that `kid` for as long
as those tokens are valid.

### 6.2 Payload

A Grant Token is a JWT access token as profiled by RFC 9068 and validates with
any OAuth or JOSE library using standard semantics. The full profile, with the
`authorization_details` entry types and the validation rules, is
[`spec/grant-token-0.6.md`](spec/grant-token-0.6.md).

```json
{
  "iss": "https://grantex.dev",
  "sub": "user_abc123",
  "aud": "https://api.targetservice.com",
  "exp": 1709086400,
  "iat": 1709000000,
  "jti": "tok_01HXYZ987xyz",
  "client_id": "ag_01HXYZ123abc",
  "scope": "calendar:read payments:initiate:max_500",
  "cnf": {"jkt": "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs"},
  "authorization_details": [
    {"type": "urn:grantex:tools:v1", "connector": "acme_kyb", "purpose": "aml.cdd.onboarding"}
  ],
  "urn:grantex:grant": {
    "grant_id": "grnt_01HXYZ...",
    "agent_did": "did:grantex:ag_01HXYZ123abc",
    "developer_id": "org_yourcompany"
  },
  "agt": "did:grantex:ag_01HXYZ123abc",
  "dev": "org_yourcompany",
  "grnt": "grnt_01HXYZ...",
  "scp": ["calendar:read", "payments:initiate:max_500"]
}
```

The last four claims are legacy aliases (6.3).

| Claim | Type | Description |
|-------|------|-------------|
| `iss`, `sub`, `aud`, `exp`, `iat`, `jti` | RFC 7519 | Issuer, principal, resource (when bound), expiry, issue time, token ID |
| `client_id` | string | The agent's client identifier (RFC 9068) |
| `scope` | string | Granted scopes, space-delimited (RFC 9068) |
| `cnf` | object | `jkt`: thumbprint of the agent key that must prove possession (RFC 9449), when key-bound |
| `act` | object | Delegation chain (RFC 8693 syntax): `act.sub` is the delegating agent, not the current actor (the current actor is `client_id`); nested `act` members are earlier delegators |
| `authorization_details` | array | Purpose, tools, caps, budget and decision references (RFC 9396) |
| `urn:grantex:grant` | object | `grant_id`, `agent_did`, `developer_id`, and for delegated grants `parent_grant_id` and `delegation_depth` |

### 6.3 Legacy Claim Aliases

The claims used before 0.6 are issued next to the standard claims, with the
same values, while the authorization server's compatibility flag
(`GRANT_TOKEN_LEGACY_CLAIMS`) is on. It is on by default in 0.6 and off by
default in 0.7. Verifiers MUST prefer the standard claim, MUST reject a token
whose standard claim and alias disagree, and SHOULD warn when they fall back to
an alias.

| Alias | Type | Standard claim |
|-------|------|----------------|
| `agt` | string | `urn:grantex:grant.agent_did` |
| `dev` | string | `urn:grantex:grant.developer_id` |
| `grnt` | string | `urn:grantex:grant.grant_id` |
| `scp` | string[] | `scope` |
| `parentAgt` | string | `act.sub` |
| `parentGrnt` | string | `urn:grantex:grant.parent_grant_id` |
| `delegationDepth` | number | `urn:grantex:grant.delegation_depth` |
| `bdg` | number | the `urn:grantex:params:oauth:authorization-details:budget` entry |

### 6.4 Validation Rules

Services receiving a Grant Token MUST verify:

1. Signature using the JWKS at `iss/.well-known/jwks.json`, with an explicit
   algorithm allowlist of `RS256` and `ES256`. The key is the JWK Set entry named
   by `kid` whose key type matches the algorithm (RSA for RS256, EC P-256 for
   ES256) and whose `alg`, when present, equals the token's `alg`
2. `typ` is `at+jwt`, `iss` is the expected issuer, and `exp` has not passed
3. `aud` matches the service's identifier (if set)
4. `scope`, split on spaces, contains the required scopes for the requested operation
5. When `cnf.jkt` is present, the caller proves possession of that key (RFC 9449)
6. The grant's `authorization_details` permit the operation (purpose, tools, caps, decision references)
7. *(Online verification only)* Token has not been revoked via the revocation endpoint

---

## 7. Revocation

### 7.1 Revoke a Grant

```http
DELETE /v1/grants/{grantId}
Authorization: Bearer <principal_token>
```

Effect: all active tokens under this Grant are immediately invalidated. The Grant record is marked `revoked` with a timestamp.

### 7.2 Revoke a Specific Token

```http
POST /v1/tokens/revoke
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "jti": "tok_01HXYZ987xyz"
}
```

### 7.3 Online Revocation Check

```http
POST /v1/tokens/verify
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "token": "eyJhbGciOiJSUzI1NiJ9..."
}
```

Response:

```json
{
  "valid": true,
  "grantId": "grnt_01HXYZ...",
  "scopes": ["calendar:read"],
  "principal": "user_abc123",
  "agent": "did:grantex:ag_01HXYZ123abc",
  "expiresAt": "2026-02-02T00:00:00Z"
}
```

### 7.4 Token Lifetime Guidance

| Use Case | Recommended TTL |
|----------|----------------|
| High-stakes actions (payments, send) | 1 hour |
| Standard agent tasks | 8 hours |
| Long-running background agents | 24 hours (max) |

Refresh tokens are single-use and rotated on every refresh. Authorization Servers MAY allow a five-minute (300-second) idempotent replay of the immediately previous refresh token solely to recover a lost refresh response; replay returns the already-rotated refresh token and MUST NOT extend the rotation chain.

Implementations caching revocation state MUST NOT cache for longer than **5 minutes**. High-stakes scopes (`payments:initiate`, `email:send`, `files:write`) SHOULD always use online verification.

---

## 8. Audit Trail

### 8.1 Log Entry Schema

```json
{
  "entryId": "alog_01HXYZ...",
  "agentId": "did:grantex:ag_01HXYZ123abc",
  "grantId": "grnt_01HXYZ...",
  "principalId": "user_abc123",
  "developerId": "org_yourcompany",
  "action": "payment.initiated",
  "status": "success",
  "metadata": {
    "amount": 420,
    "currency": "USD",
    "merchant": "Air India"
  },
  "timestamp": "2026-02-01T12:34:56.789Z",
  "hash": "sha256:abc123...",
  "prevHash": "sha256:xyz789..."
}
```

### 8.2 Hash Chain

Each entry's `hash` is the lowercase hex SHA-256 of the UTF-8 JSON object:

```json
{"id":"...","agentId":"...","agentDid":"...","grantId":"...","principalId":"...","developerId":"...","action":"...","metadata":<canonical_json>,"timestamp":"...","prevHash":"..."|null,"status":"..."}
```

where `metadata` is serialized as deterministic JSON with object keys sorted lexicographically at every nesting depth (RFC 8785 / canonical object ordering), and `prevHash` is `null` for the genesis entry of a developer's chain and the immediately preceding entry's `hash` for every subsequent entry.

To keep chain ordering deterministic across multi-instance replicas:
- Writers MUST serialize per-developer chain appends and advance entry timestamps and identifiers monotonically (`(timestamp, id)` strictly greater than the current head).
- Storage SHOULD enforce append-only immutability (rejecting `UPDATE`, `DELETE`, and `TRUNCATE` on `audit_entries`) and verifiers MUST confirm that the first entry has `prevHash === null` before trusting the chain.

### 8.3 Log Action SDK Method

```typescript
await grantex.audit.log({
  agentId: string,
  grantId: string,
  action: string,          // format: "resource.verb" e.g. "payment.initiated"
  status: 'success' | 'failure' | 'blocked',
  metadata?: Record<string, unknown>,
});
```

---

## 9. Multi-Agent Authorization

When Agent A spawns Agent B, B's Grant Token must chain back to the original Principal's authorization.

```json
{
  "sub": "user_abc123",
  "client_id": "ag_B_456",
  "scope": "email:read",
  "act": {"sub": "did:grantex:ag_A_123"},
  "urn:grantex:grant": {
    "agent_did": "did:grantex:ag_B_456",
    "parent_grant_id": "grnt_parentXYZ",
    "delegation_depth": 1
  }
}
```

Each further delegation nests the previous chain (RFC 8693): a token delegated
by B to C carries `"act": {"sub": "did:grantex:ag_B_456", "act": {"sub": "did:grantex:ag_A_123"}}`
and `delegation_depth` 2. While legacy aliases are issued (§6.3) the token also
carries `agt`, `parentAgt`, `parentGrnt`, `scp` and `delegationDepth`.

Rules:
- Sub-agent scopes MUST be a subset of the parent's scopes
- `delegationDepth` is incremented at each hop
- Implementations MUST enforce a developer-configurable delegation depth limit. The default RECOMMENDED limit is **3**. Implementations MUST enforce a hard cap of **10**.
- The original Principal can revoke the root Grant to invalidate the entire chain

### 9.1 Delegation Endpoint

```http
POST /v1/grants/delegate
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "parentGrantToken": "eyJhbGciOiJSUzI1NiJ9...",
  "subAgentId": "ag_01HXYZ_sub",
  "scopes": ["email:read"],
  "expiresIn": "1h"
}
```

The server MUST:
1. Verify `parentGrantToken` cryptographically against the server's active/verification keys (signature, algorithm, issuer, and `exp`), and confirm that the token belongs to the authenticated developer
2. Reject with `400` if the parent grant (or its token `jti`) is revoked, suspended, expired, or not active, or if the parent grant is under an emergency-stop lockout
3. Reject with `400` if `parentDepth + 1` exceeds the configured delegation depth limit (hard cap **10**)
4. Reject with `400` if any requested scope is not present in the parent grant's active scopes (read from `scope` or legacy `scp` and confirmed against the persisted parent grant)
5. Reject with `404` if `subAgentId` does not belong to the authenticated developer, and reject with `400` if `subAgentId` is not active
6. Evaluate the configured policy backend against the delegated `(subAgentId, principalId, scopes, delegationDepth)` context and reject with `403` on a `deny` decision
7. Compute expiry as `min(parent grant exp, now + expiresIn, now + maxGrantLifetimeSeconds)` and intersect audience (`aud`) with `subAgent`'s configured resource servers when present

Response `201`:

```json
{
  "grantToken": "eyJhbGciOiJSUzI1NiJ9...",
  "grantId": "grnt_01HXYZ_sub",
  "scopes": ["email:read"],
  "expiresAt": "2026-02-01T01:00:00Z"
}
```

The issued `grantToken` carries `act` (the parent's agent, with the parent token's `act` nested), `urn:grantex:grant.parent_grant_id`, and `urn:grantex:grant.delegation_depth = parentDepth + 1` (plus the legacy `parentAgt`, `parentGrnt` and `delegationDepth` while §6.3 aliases are issued).

### 9.2 Cascade Revocation

Revoking a Grant via `DELETE /v1/grants/:id` MUST atomically revoke both active and suspended grants and traverse all descendant grants (grants whose `parent_grant_id` traces back to the revoked grant, at any depth, including descendants beneath already-suspended or revoked intermediate nodes). Implementations SHOULD use a recursive CTE or equivalent to traverse the delegation tree in a single database transaction.

---

## 10. Self-Hosting

### 10.1 Core Endpoints

All compliant Grantex implementations MUST expose the following endpoints:

| Endpoint | Description |
|----------|-------------|
| `POST /v1/agents` | Register agent |
| `POST /v1/authorize` | Initiate authorization |
| `POST /v1/token` | Exchange code for token |
| `POST /v1/tokens/verify` | Verify token online |
| `POST /v1/tokens/revoke` | Revoke token |
| `GET /v1/grants` | List principal's grants |
| `GET /v1/grants/:id` | Get a single grant |
| `DELETE /v1/grants/:id` | Revoke grant (cascades to all descendants) |
| `POST /v1/grants/delegate` | Issue a delegated sub-agent grant |
| `POST /v1/audit/log` | Write audit entry |
| `GET /v1/audit/entries` | Query audit log |
| `GET /v1/audit/:id` | Get a single audit entry |
| `GET /.well-known/jwks.json` | Public keys for offline verification |
| `GET /health` | Health check |

### 10.2 Optional Extensions

Minimal implementations MAY omit the following endpoints. Implementations that choose to support an extension MUST implement it as specified.

**Policy Engine**

| Endpoint | Description |
|----------|-------------|
| `POST /v1/policies` | Create a policy rule |
| `GET /v1/policies` | List policy rules |
| `GET /v1/policies/:id` | Get a single policy rule |
| `PATCH /v1/policies/:id` | Update a policy rule |
| `DELETE /v1/policies/:id` | Delete a policy rule |

**Webhooks**

| Endpoint | Description |
|----------|-------------|
| `POST /v1/webhooks` | Register a webhook |
| `GET /v1/webhooks` | List webhooks |
| `DELETE /v1/webhooks/:id` | Delete a webhook |

**SCIM Tokens**

| Endpoint | Description |
|----------|-------------|
| `POST /v1/scim/tokens` | Create a SCIM Bearer token |
| `GET /v1/scim/tokens` | List SCIM tokens |
| `DELETE /v1/scim/tokens/:id` | Delete a SCIM token |

**SCIM 2.0**

| Endpoint | Description |
|----------|-------------|
| `GET /scim/v2/ServiceProviderConfig` | SCIM capability discovery |
| `GET /scim/v2/Users` | List provisioned users |
| `POST /scim/v2/Users` | Provision a user |
| `GET /scim/v2/Users/:id` | Get a provisioned user |
| `PUT /scim/v2/Users/:id` | Replace a provisioned user |
| `PATCH /scim/v2/Users/:id` | Partially update a provisioned user |
| `DELETE /scim/v2/Users/:id` | Deprovision a user |

**SSO (OIDC)**

| Endpoint | Description |
|----------|-------------|
| `POST /v1/sso/config` | Configure SSO provider |
| `GET /v1/sso/config` | Get SSO configuration |
| `DELETE /v1/sso/config` | Remove SSO configuration |
| `GET /sso/login` | Initiate SSO login (redirects to IdP) |
| `GET /sso/callback` | OIDC callback handler |

**Anomaly Detection**

| Endpoint | Description |
|----------|-------------|
| `POST /v1/anomalies/detect` | Submit anomaly signal |
| `GET /v1/anomalies` | List detected anomalies |
| `PATCH /v1/anomalies/:id/acknowledge` | Acknowledge an anomaly |

**Compliance**

| Endpoint | Description |
|----------|-------------|
| `GET /v1/compliance/summary` | Compliance posture summary |
| `GET /v1/compliance/evidence-pack` | Generate SOC2/GDPR evidence pack |
| `GET /v1/compliance/export/grants` | Export grant data |
| `GET /v1/compliance/export/audit` | Export audit log |

**Billing**

| Endpoint | Description |
|----------|-------------|
| `GET /v1/billing/subscription` | Get current subscription |
| `POST /v1/billing/checkout` | Create a checkout session |
| `POST /v1/billing/portal` | Create a billing portal session |

---

## 11. Policy Engine

### 11.1 Purpose

The Policy Engine evaluates rules against each authorization request before the consent UI is displayed. Policies enable developers to auto-approve routine, low-risk requests and auto-deny requests that violate organizational rules — reducing friction for Principals while maintaining control.

### 11.2 Effects

| Effect | Description |
|--------|-------------|
| `allow` | Grant is issued immediately without showing the consent UI |
| `deny` | Authorization request is rejected immediately with a `403` response |

### 11.3 Condition Fields

| Field | Type | Description |
|-------|------|-------------|
| `priority` | integer | Higher priority rules are evaluated first (tie-broken by creation order) |
| `scopes` | string[] | For `allow`, matches when every requested scope is covered; for `deny`, matches on any scope overlap |
| `principalId` | string | Matches a specific Principal |
| `agentId` | string | Matches a specific Agent |
| `timeOfDayStart` / `timeOfDayEnd` | string | Optional UTC `HH:MM` window (`[start, end)`, supports midnight wrap) |

### 11.4 Evaluation Order

Recommended (strict deny-before-allow, enabled in the reference server via `POLICY_DENY_BEFORE_ALLOW=true`):
1. Matching `deny` rules are evaluated first (highest priority first). The first matching `deny` rule wins.
2. Matching `allow` rules are evaluated next (highest priority first). The first matching `allow` rule issues the grant.
3. If no rule matches, the consent UI is shown to the Principal.

Compatibility mode (default in the reference server while `POLICY_DENY_BEFORE_ALLOW=false`): rules are evaluated strictly by descending `priority`, first match wins. External OPA and Cedar backends evaluate according to their configured policy sets.

### 11.5 Example Policy

Auto-deny payment requests outside business hours:

```json
{
  "name": "block-off-hours-payments",
  "effect": "deny",
  "priority": 100,
  "scopes": ["payments:initiate"],
  "timeOfDayStart": "18:00",
  "timeOfDayEnd": "09:00"
}
```

### 11.6 CRUD API

```http
POST   /v1/policies         — Create a policy rule
GET    /v1/policies         — List all policy rules
GET    /v1/policies/:id     — Get a single policy rule
PATCH  /v1/policies/:id     — Update a policy rule
DELETE /v1/policies/:id     — Delete a policy rule
```

---

## 12. Enterprise Identity — SCIM & SSO

### 12.1 SCIM 2.0 User Provisioning

Enterprises may sync users from their Identity Provider into Grantex as Principals using the SCIM 2.0 protocol. The SCIM base path is `/scim/v2/`.

SCIM endpoints authenticate via a dedicated SCIM Bearer token, separate from developer API keys. This ensures that IdP provisioning credentials are isolated from application credentials.

When a user is deactivated (`active: false`) or deleted via SCIM, the server MUST immediately revoke that user's active SSO sessions and refuse subsequent SSO logins for the deactivated record. Implementations SHOULD also support cascade-revoking the deactivated principal's grants (enabled in the reference server via `SCIM_DEPROVISION_REVOKES_GRANTS=true`).

**SCIM token lifecycle:**

```http
POST /v1/scim/tokens
Authorization: Bearer <api_key>
```

Response:

```json
{
  "token": "scim_...",
  "tokenId": "scimtok_01HXYZ...",
  "createdAt": "2026-02-01T00:00:00Z"
}
```

The `token` value is passed as `Authorization: Bearer <scim_token>` on all `/scim/v2/*` requests.

### 12.2 SSO (OIDC)

Developers may configure an OIDC-compliant Identity Provider to enable single sign-on.

**Configure an IdP:**

```http
POST /v1/sso/config
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "issuerUrl": "https://idp.example",
  "clientId": "...",
  "clientSecret": "...",
  "redirectUri": "https://api.example/sso/callback"
}
```

**Login flow:**

1. Direct users to `GET /sso/login` — the auth service redirects to the IdP with a generated `state` and `nonce`.
2. The IdP authenticates the user and redirects to `GET /sso/callback`.
3. The callback validates the discovery document `issuer` against the configured `issuerUrl`, verifies the ID token signature (refreshing JWKS on key rotation), validates `state` (CSRF protection) and `nonce` (replay protection), checks that any provisioned SCIM record is active, and creates or updates the Principal session.

---

## 13. Anomaly Detection

### 13.1 Purpose

The Anomaly Detection system monitors agent behavior at runtime against each agent's established activity baseline. It identifies requests that deviate from normal patterns and surfaces them to developers for review.

### 13.2 Detection Trigger

After token issuance, the auth service emits an anomaly signal asynchronously. Anomaly detection MUST NOT block token issuance; it operates as an advisory layer only.

### 13.3 Anomaly Types

| Type | Description |
|------|-------------|
| `unusual_scope_access` | Agent requested scopes outside its typical pattern |
| `high_frequency` | Token issuance rate significantly exceeds the agent's baseline |
| `off_hours_activity` | Agent activity detected outside the Principal's normal active hours |
| `new_principal` | Agent is requesting access for a Principal it has never served before |
| `cascade_delegation` | Delegation chain depth approaching or exceeding configured limits |

### 13.4 Severity Levels

`low` | `medium` | `high` | `critical`

### 13.5 Acknowledge Workflow

Developers review and acknowledge alerts via `PATCH /v1/anomalies/:id/acknowledge` (or resolve them via `PATCH /v1/anomalies/:id/resolve`) to preserve audit history without deleting resolved records:

```http
PATCH /v1/anomalies/:id/acknowledge
Authorization: Bearer <api_key>
Content-Type: application/json

{
  "notes": "Authorized off-hours run for scheduled maintenance"
}
```

---

## 14. Security Considerations

- Tokens MUST be signed with RS256 or ES256. Symmetric algorithms (HS256) are NOT permitted. RSA keys MUST have a modulus of at least 2048 bits (RFC 7518 §3.3).
- Implementations MUST explicitly reject JWTs with `alg: none`. Both `alg: none` and HS256 MUST be rejected by all verifiers.
- Verifiers MUST NOT use a key for an algorithm other than the one it is published for, and MUST NOT fall back to another key when `kid` does not match: an RS256 token naming an EC key, or an ES256 token naming an RSA key, is rejected.
- Token replay MUST be detectable via `jti` tracking.
- Consent UIs MUST validate `state` parameter to prevent CSRF.
- Redirect URIs MUST be pre-registered and exactly matched.
- Services SHOULD implement online revocation checks for high-stakes operations.
- Audit logs MUST be append-only at the API and storage layers (no update or delete endpoints, with database-level immutability enforcement).
- SCIM endpoints MUST authenticate with a dedicated SCIM Bearer token, separate from developer API keys.
- SSO callbacks MUST validate OIDC `state` and `nonce` parameters to prevent CSRF and replay attacks.
- Policy engines SHOULD evaluate `deny` rules before `allow` rules (`POLICY_DENY_BEFORE_ALLOW=true`) so restrictive policies cannot be bypassed by higher-priority allow rules.
- Detection signals MUST NOT be used to synchronously block token issuance; the detection pipeline is advisory and asynchronous.
- Consent UIs MUST display: agent name, developer name, all requested scopes with human-readable descriptions, token expiry, and a prominent deny/cancel action.

---

## 15. MPP Agent Passport

The Machine Payments Protocol (MPP) defines how AI agents pay for services via HTTP 402 flows. Grantex extends MPP with a verifiable identity layer via the `AgentPassportCredential`.

### 15.1 AgentPassportCredential

An `AgentPassportCredential` is a W3C Verifiable Credential (VC 2.0) that binds an agent's identity, human delegation, and MPP payment authorization into a single, offline-verifiable credential.

**Type:** `["VerifiableCredential", "AgentPassportCredential"]`

**Credential Subject fields:**
- `id` — Agent DID (`did:grantex:ag_...`)
- `type` — `"AIAgent"`
- `humanPrincipal` — DID of the authorizing human
- `organizationDID` — DID of the organization (`did:web:<domain>`)
- `grantId` — Links to the underlying Grantex grant
- `allowedMPPCategories` — Array of permitted MPP service categories (see §4.2 MPP Payment Scopes)
- `maxTransactionAmount` — `{ amount, currency }` ceiling per transaction
- `paymentRails` — Array of payment networks (e.g., `["tempo"]`)
- `delegationDepth` — Inherited from the grant's delegation chain (§9)
- `parentPassportId` — (Optional) For delegated sub-agent passports

**Revocation:** Uses StatusList2021 (existing infra). Revoking a passport flips the corresponding bit.

**Maximum expiry:** 720 hours (30 days).

### 15.2 MPP Header Convention

Agents attach passports to outgoing MPP requests via the `X-Grantex-Passport` HTTP header:

```
X-Grantex-Passport: <base64url-encoded-credential>
```

### 15.3 Merchant Verification Algorithm

1. Decode base64url → parse JSON → validate W3C VC 2.0 structure
2. Check `issuer` against trusted issuers list
3. Check `validUntil > now`
4. Resolve issuer DID document → fetch JWKS → verify Ed25519/RS256 signature
5. (Optional) Check revocation via StatusList2021
6. Validate `allowedMPPCategories` includes the requested service category
7. Validate `maxTransactionAmount.amount >= transaction amount`
8. Return `VerifiedPassport` with extracted identity fields

Target: <50ms on warm JWKS cache.

### 15.4 Trust Registry

A public registry mapping organization DIDs to verified trust records. Each record includes:
- `organizationDID` — e.g., `did:web:acme.com`
- `verificationMethod` — `dns-txt` | `manual` | `soc2`
- `trustLevel` — `basic` | `verified` | `soc2`
- `domains` — Verified domain list

Endpoint: `GET /v1/trust-registry/:orgDID` (public, no auth required).

---

## Protocol Design Decisions

The following design questions that were open in v0.1-draft have been resolved for v1.0: **Scope standardization** — Grantex maintains a normative canonical scope registry (§4.2), governed by the Grantex working group; custom scopes must use reverse-domain notation. **Cross-chain identity** — Agent DIDs are scoped to the issuing Grantex-compatible implementation and are not required to be portable across implementations in v1.0. **Offline revocation** — Implementations caching revocation state MUST NOT cache for longer than 5 minutes (§7.4). **Delegation depth** — The protocol mandates a developer-configurable limit with a recommended default of 3 and a hard cap of 10 (§9). **Consent UI requirements** — Compliant consent UIs MUST display agent name, developer name, all requested scopes with human-readable descriptions, token expiry, and a prominent deny/cancel action (§14).

---

## Changelog

| Version | Date | Notes |
|---------|------|-------|
| 1.0 | Feb 2026 | Final. §11 Policy Engine, §12 Enterprise Identity (SCIM/SSO), §13 Anomaly Detection; expanded §10 endpoint table with Core vs. Optional Extensions; resolved all open design questions; specification frozen. |
| 0.1-draft rev 2 | Feb 2026 | Add `audience` to §5.2; add `status` to §8.2 hash formula; add §9.1 delegation endpoint and §9.2 cascade revocation; expand §10 endpoint table |
| 0.1-draft | Feb 2026 | Initial draft — seeking community feedback |

---

*Grantex Protocol Specification is licensed under the [Orchestrum Personal Use License 1.0](https://github.com/mishrasanjeev/grantex/blob/main/LICENSE); any use by or for an organisation needs prior written permission from Orchestrum Technologies LLP ([COMMERCIAL-LICENSE.md](https://github.com/mishrasanjeev/grantex/blob/main/COMMERCIAL-LICENSE.md)). The Grantex SDKs that implement it are Apache-2.0.*

## Ownership

Grantex is owned by Orchestrum Technologies LLP. Inventor and owner: Sanjeev Kumar. Ownership contact: [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in) or [mishra.sanjeev@gmail.com](mailto:mishra.sanjeev@gmail.com).
