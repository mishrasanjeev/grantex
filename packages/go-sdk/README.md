# Grantex Go SDK

Version v0.7.1 upgrades the transitive `golang.org/x/crypto` dependency to
`v0.62.0` to address `GO-2026-5932`, `GO-2026-6354`, and `GO-2026-6355`.

Version v0.7.0 adds the fail-closed `RevocationFeed` (snapshot pagination,
incremental long-polling, exponential backoff, and expiry pruning for O(1)
hot-path checks), single-flight stale-while-revalidate caching on OACP JWKS
and status-list fetchers, and default HTTP timeout/retry hardening.

Version v0.6.0 adds local fail-closed `Enforce` / `ToolManifest` enforcement,
`Registry`, `ConsentBundles`, `EmergencyStop`, `Revocations`, and `Decisions`
services, `AuthorizeParams.Purpose`, `UpdatePolicyParams.ClearFields`, developer
settings (`Me`, `UpdateSettings`), health probes (`Livez`, `Health`), SSO
enforcement/logout methods, and DPDP breach register methods.

Version v0.5.0 is the release candidate for OACP artifact and mandate
verification APIs and budget-debit idempotency keys. A key
only prevents duplicate debits when the server's replay flag is enabled;
publication does not activate that flag. Check Release Status before upgrading.

Version v0.4.3 adds typed DPDP client responses. Version v0.4.2 adds opt-in
per-invocation current-authority checks and trusted
principal/agent binding. Offline defaults remain unchanged. Verify public
module availability before upgrading; see the execution-authority guide below.

**Version v0.4.1:** exposes the signed WebAuthn evidence reference on grants
and the VC attestation field. A signed reference is not the raw assertion or
a current revocation check; verify the issuer, enrollment, RP ID, origin,
digest, and status. See the
[passkey guide](https://docs.grantex.dev/features/fido-webauthn).

**Version v0.4.0:** adds hosted passkey enrollment sessions and account-level
irregularity response policy methods. Both require the server's corresponding
feature flags and an authenticated customer handoff for enrollment. Confirm
the published version in [Release Status](https://docs.grantex.dev/release-status)
before installing.

Server-side portable issuance requires an explicit rollout.

**v0.3.0:** wallet responses include typed
`EVMPayment`/`EVMAuthorization` fields and agent/principal clients expose
`ReconcileReservation`. Automatic x402 HTTP retries are currently provided by
the TypeScript adapter. See [Base custody setup](https://docs.grantex.dev/guides/base-usdc-custody).

Official Go SDK for the [Grantex](https://grantex.dev) delegated authorization protocol — OAuth 2.0 for AI agents.

## Installation

```bash
go get github.com/mishrasanjeev/grantex-go@latest
```

Requires Go 1.26.1 or newer, matching the module's `go.mod` directive.

Version `v0.2.1` adds bounded refresh lost-response recovery to the corrected
Agent/Audit contracts and layered prepaid-wallet governance clients from `v0.2.0`.

## Quick Start

```go
package main

import (
    "context"
    "fmt"
    "log"

    grantex "github.com/mishrasanjeev/grantex-go"
)

func main() {
    ctx := context.Background()
    client := grantex.NewClient("your-api-key")

    // Register an agent
    agent, err := client.Agents.Register(ctx, grantex.RegisterAgentParams{
        Name:        "Email Assistant",
        Description: "Reads and sends emails on behalf of users",
        Scopes:      []string{"read:email", "send:email"},
    })
    if err != nil {
        log.Fatal(err)
    }

    // Create authorization request
    authReq, err := client.Authorize(ctx, grantex.AuthorizeParams{
        AgentID:     agent.ID,
        PrincipalID: "user-123",
        Scopes:      []string{"read:email", "send:email"},
        Audience:    "https://mail-api.example.com",
    })
    if err != nil {
        log.Fatal(err)
    }
    fmt.Printf("Send user to: %s\n", authReq.ConsentURL)

    // Exchange code for token (after user consents)
    tokenResp, err := client.Tokens.Exchange(ctx, grantex.ExchangeTokenParams{
        Code:    "authorization-code",
        AgentID: agent.ID,
    })
    if err != nil {
        log.Fatal(err)
    }
    fmt.Printf("Grant token: %s\n", tokenResp.GrantToken)
}
```

## Configuration

```go
client := grantex.NewClient("api-key",
    grantex.WithBaseURL("https://your-instance.example.com"),
    grantex.WithTimeout(60 * time.Second),
    grantex.WithHTTPClient(customClient),
)
```

## Available Resources

| Service | Methods |
|---------|---------|
| `client.Agents` | Register, Get, List, Update, Delete |
| `client.Tokens` | Exchange, Refresh, Verify, Revoke |
| `client.Grants` | Get, List, Revoke, Delegate |
| `client.Audit` | Log, List, Get |
| `client.Webhooks` | Create, List, Delete |
| `client.Billing` | GetSubscription, CreateCheckout, CreatePortal |
| `client.Policies` | Create, List, Get, Update, Delete |
| `client.Compliance` | GetSummary, ExportGrants, ExportAudit, EvidencePack |
| `client.Anomalies` | Detect, List, Acknowledge |
| `client.SCIM` | CreateToken, ListTokens, RevokeToken, ListUsers, GetUser, CreateUser, ReplaceUser, UpdateUser, DeleteUser |
| `client.SSO` | Enterprise connections, enforcement, sessions, login, OIDC/SAML/LDAP callbacks, and legacy config methods |

The repository source adds optional `SsoCallbackResult.SessionToken`; a
subsequent module release is needed for consumers to receive this field. The
server returns it only when human SSO sessions are enabled. It is an opaque
bearer credential, not the audit `SessionID`; keep it secret. Hosted dashboard
login currently uses OIDC, and enforcement does not revoke machine API keys.
See the [enterprise SSO guide](https://docs.grantex.dev/guides/enterprise-sso).
| `client.PrincipalSessions` | Create |
| `client.Budgets` | Allocate, Debit, Balance, Allocations, Transactions |
| `client.Events` | Stream |
| `client.Usage` | Current, History |
| `client.Domains` | Create, List, Verify, Delete |
| `client.WebAuthn` | CreateEnrollmentSession, RegisterOptions, RegisterVerify, ListCredentials, DeleteCredential |
| `client.Credentials` | Get, List, Verify, Present |
| `client.Passports` | Issue, Get, List, Revoke |
| `client.Vault` | Store, List, Get, Delete, Exchange |
| `client.DPDP` | Consent records/notices, grievances, erasure, principal records, exports |
| `client.Commerce` | GetProfile, SearchCatalog, CreateCart, CreatePaymentIntent, CreateCheckoutLink, GetOpsHealth |
| `client.WalletSpendPolicies` | Create, List, SetStatus for developer-level wallet policy |

In v0.4.0, `client.WebAuthn.CreateEnrollmentSession` requires
`PASSKEY_ENROLLMENT_ENABLED=true` on the server and must be issued after your
application authenticates the principal. `client.Anomalies.GetResponsePolicy`
and `SetResponsePolicy` require `IRREGULARITY_RESPONSE_POLICY_ENABLED=true`;
`alert_only` stops this detector's automatic agent-grant revocation but not
other security controls.

New passkey-approved grants expose a compact `WebAuthnEvidence` reference on
`VerifiedGrant` and `Grant`. Request an opt-in VC during token exchange for
raw assertion evidence. `client.Credentials.Verify` sends `credential` and
returns `Valid`, `VCID`, `Payload`, `Revoked`, `Expired`, `Error`, and
`WebAuthnVerified`. Verifiers must trust the issuer and enrollment, check
revocation, pin the RP ID/origin, and compare the VC digest to the grant
reference. Raw public keys can correlate presentations.

## Agent prepaid wallets (v0.2.0+)

```go
key, err := grantex.GenerateDPoPKey()
if err != nil {
    log.Fatal(err)
}
agentWallets, err := grantex.NewAgentPrepaidWalletClient(
    accessToken,
    key,
    "https://grantex.dev/v1/prepaid-wallets",
)
if err != nil {
    log.Fatal(err)
}

authorization, err := agentWallets.AuthorizePayment(ctx, grantex.PrepaidAuthorizationRequest{
    Amount:            "2500",
    Asset:             "USDC",
    Network:           "grantex:prepaid",
    Recipient:         "merchant:data-api",
    Resource:          "https://merchant.example/data",
    Scope:             "data:read",
    MerchantID:        "merchant:data-api",
    Purpose:           "research",
    MaxTimeoutSeconds: 120,
    IdempotencyKey:    logicalPaymentID,
})

principal, err := grantex.NewPrincipalPrepaidWalletClient(sessionToken)
if err != nil {
    log.Fatal(err)
}
if authorization.Status == "approval_required" {
    _, err = principal.DecidePaymentApproval(
        ctx, authorization.ApprovalRequestID, "approved", "Exact request reviewed",
    )
}
```

The agent client creates a fresh ES256 DPoP proof bound to the access token,
method, and exact URL. Principal methods cover wallets, safe-default assignment,
reload controls, layered policies, exact approvals, activity, and stop controls.
Grantex does not replace issuer KYC, sanctions, custody, network authorization,
settlement, dispute, or reconciliation systems.

## Commerce V1 / OACP

```go
profile, err := client.Commerce.GetProfile(ctx, "mch_shopify_mgx0n6_22")
products, err := client.Commerce.SearchCatalog(ctx, grantex.CommerceRecord{
    "merchant_id": "mch_shopify_mgx0n6_22",
    "limit":       3,
})
```

### Verifying OACP artifacts

> This is a source addition, not yet in a published release of this module.
> Check [release status](https://docs.grantex.dev/release-status) before relying on
> an installed version.

`grantex.VerifyOacpArtifact` checks an OACP artifact (profile
`oacp-artifact-jws-v1`) before a relying party caches or uses it. It needs no
Grantex account: only the issuer you pin, its JWK Set and its Token Status
Lists. It uses the standard library only (`crypto/ecdsa`, `compress/zlib`,
`net/http`).

```go
issuer := "https://issuer.example" // the issuer you trust, from your configuration
jwks, err := grantex.NewOacpJWKSFetcher(issuer, grantex.OacpJWKSFetcherOptions{})
if err != nil {
    return err
}
lists, err := grantex.NewOacpStatusListFetcher(grantex.OacpStatusListFetcherOptions{
    AllowedPrefixes: []string{issuer + "/status/oacp/"},
})
if err != nil {
    return err
}
tenant, merchant, seller := "cten_01", "mch_01", "seller_01"
result := grantex.VerifyOacpArtifact(ctx, envelopeJSON, payloadJSON, grantex.OacpVerifyOptions{
    Issuer:            issuer,
    JWKSFetcher:       jwks,
    StatusListFetcher: lists.Fetch,
    ExpectedScope: &grantex.OacpArtifactScope{
        TenantID: &tenant, MerchantID: &merchant, SellerAgentID: &seller,
    },
})
if !result.Valid {
    return fmt.Errorf("OACP artifact refused: %s", result.RefusalCode)
}
```

The checks run in a fixed order and stop at the first failure, with the same
refusal codes as the TypeScript and Python SDKs:

| Step | Check | Refusal code |
|------|-------|--------------|
| 1 | `signature` is a detached compact JWS (RFC 7515 Appendix F) | `signature_missing_or_placeholder` |
| 2 | `signature_alg` is `ES256` | `signature_algorithm_unsupported` |
| 3 | SHA-256 of the RFC 8785 canonical payload equals `payload_hash` | `payload_hash_mismatch` |
| 4 | Protected header is exactly `alg` `ES256`, `kid` = `issuer_key_id`, `typ` `oacp-artifact+jws` | `detached_jws_verification_failed` |
| 5 | `issuer` is the pinned issuer; exactly one usable P-256 key with the kid | `issuer_key_untrusted` |
| 6 | ES256 over the canonical envelope without `signature` | `detached_jws_verification_failed` |
| 7 | Artifact type, public-safe safety block, no private fields, timestamps, per-type TTL, expected scope | `artifact_missing_or_invalid`, `artifact_not_yet_valid`, `artifact_expired_or_stale`, `artifact_ttl_exceeds_default`, `artifact_scope_mismatch` |
| 8 | Token Status List entry (draft-ietf-oauth-status-list) is VALID | `artifact_revoked`, `artifact_suspended`, `revocation_status_unavailable` |

Step 8 fails closed: an unreachable, expired, unsigned or undecodable list,
or no `StatusListFetcher`, refuses the artifact with
`revocation_status_unavailable`. Set `SkipStatusCheck` only to check
signatures offline; the result's `Status` is then `not_checked`. The fetchers
copy the `http.Client` you pass (default `http.DefaultClient`) with redirects
disabled, read bounded responses within a five-second deadline, refuse status
URIs outside the allowed prefixes or with a query, fragment, credentials or
dot segments, cache the JWK Set for ten minutes (refetching an unknown kid at
most every 30 seconds) and a status list for no longer than its `ttl`. Plain
http is accepted only on loopback hosts with `AllowLoopbackHTTP`. Both
fetchers are safe for concurrent use. The shared test vectors are in
[`spec/examples/oacp/`](../../spec/examples/oacp/oacp-artifact-jws-v1.json).


### Verifying OACP mandates

> This is a source addition, not yet in a published release of this module.

`grantex.VerifyOacpMandate` checks a Grantex Intent, Cart or Payment mandate
(compact ES256 JWT, claims mapped to AP2 v0.2) with the same refusal codes as
the TypeScript and Python SDKs, and `grantex.CheckOacpMandateChain` checks
verified claims against each other (`mandate_chain_mismatch`).

```go
r := grantex.VerifyOacpMandate(ctx, cartJWT, grantex.OacpMandateVerifyOptions{
	Issuer:            issuer,
	JWKSFetcher:       jwks,
	StatusListFetcher: lists.Fetch,
	ExpectedType:      grantex.OacpMandateCart,
	ExpectedAudience:  "mch_01",
})
if !r.Valid {
	return fmt.Errorf("mandate refused: %s", r.RefusalCode)
}
// store r.JTI and r.MandateHash (hex SHA-256 of the JWT)
```

Vectors: `spec/examples/oacp/oacp-mandates-v1.json` and `oacp-mandates-v1-extra.json`.

Both verifiers need the issuer's Token Status List. A Grantex deployment
serves it only with `OACP_STATUS_LIST_PUBLIC_ENABLED=true`; until then every
artifact and mandate is refused with `revocation_status_unavailable`.

## Standalone Functions

```go
// Local JWT verification using remotely retrieved JWKS
grant, err := grantex.VerifyGrantToken(ctx, token, grantex.VerifyOptions{
    JwksURI:        "https://api.grantex.dev/.well-known/jwks.json",
    RequiredScopes: []string{"read:email"},
    Audience:       "https://api.example.com",
})

// PKCE challenge generation
pkce, err := grantex.GeneratePKCE()

// Webhook signature verification
valid := grantex.VerifyWebhookSignature(payload, signature, secret)

// Developer signup (no API key needed)
resp, err := grantex.Signup(ctx, grantex.SignupParams{Name: "My App"})
```

`VerifyGrantToken` always validates the RS256 signature, expiry, issuer, and the
required Grantex claims (`jti`, `sub`, `agt`, `dev`, `scp`, `iat`, and `exp`).
The hosted JWKS URL is automatically mapped to the canonical
`https://grantex.dev` issuer. For custom deployments, set `Issuer` explicitly or
set `IssuerDID` to a `did:web` identifier; otherwise the issuer is derived from
`JwksURI`. `Audience` and `RequiredScopes` add application-specific checks.

## Error Handling

```go
agent, err := client.Agents.Get(ctx, "id")
if err != nil {
    switch e := err.(type) {
    case *grantex.AuthError:
        // 401/403
    case *grantex.APIError:
        // Other HTTP errors
    case *grantex.NetworkError:
        // Connection/timeout
    case *grantex.TokenError:
        // JWT verification errors
    }
}
```

## Documentation

Full documentation at [docs.grantex.dev](https://docs.grantex.dev).

## License

Apache-2.0 ([LICENSE](https://github.com/mishrasanjeev/grantex/blob/main/packages/go-sdk/LICENSE)).
This package is open source and free for any use, including commercial use.
The Grantex auth service, developer portal and hosted services are licensed
separately under the Orchestrum Personal Use License 1.0; any use of those by
or for an organisation needs written permission from Orchestrum Technologies LLP (see
[licensing](https://github.com/mishrasanjeev/grantex/blob/main/LICENSING.md)).
"Grantex" is a trademark of Orchestrum Technologies LLP
([trademarks](https://github.com/mishrasanjeev/grantex/blob/main/TRADEMARKS.md)).

## Ownership

Grantex is owned by Orchestrum Technologies LLP. Inventor and owner: Sanjeev Kumar. Ownership contact: [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in) or [mishra.sanjeev@gmail.com](mailto:mishra.sanjeev@gmail.com).
> Released in v0.4.2: `Grants.Verify` and `VerifyOptions.CurrentAuthority` add
> per-operation issuer authority with trusted principal/agent binding. This is
> not a Go manifest/decision/caps enforcement engine. See the
> [SDK execution authority guide](https://docs.grantex.dev/guides/sdk-execution-authority).
