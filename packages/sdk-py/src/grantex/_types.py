from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Callable, Literal, TypedDict


# ─── Rate Limits ──────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class RateLimit:
    limit: int
    remaining: int
    reset: int
    retry_after: int | None = None


# ─── Signup ───────────────────────────────────────────────────────────────────


@dataclass
class SignupParams:
    name: str
    email: str | None = None
    mode: str | None = None
    """``"live"`` (the default) or ``"sandbox"``, as in the TypeScript SDK."""

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {"name": self.name}
        if self.email is not None:
            body["email"] = self.email
        if self.mode is not None:
            body["mode"] = self.mode
        return body


@dataclass(frozen=True)
class SignupResponse:
    developer_id: str
    api_key: str
    name: str
    email: str | None
    mode: str
    created_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SignupResponse:
        return cls(
            developer_id=data["developerId"],
            api_key=data["apiKey"],
            name=data["name"],
            email=data.get("email"),
            mode=data["mode"],
            created_at=data["createdAt"],
        )


@dataclass(frozen=True)
class RotateKeyResponse:
    api_key: str
    rotated_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RotateKeyResponse:
        return cls(
            api_key=data["apiKey"],
            rotated_at=data["rotatedAt"],
        )


# ─── Agent ────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Agent:
    id: str
    did: str
    name: str
    description: str
    scopes: tuple[str, ...]
    status: str
    developer_id: str
    created_at: str
    updated_at: str
    redirect_uris: tuple[str, ...] = ()
    resource_servers: tuple[str, ...] = ()
    public_jwk: dict[str, Any] | None = None
    key_thumbprint: str | None = None
    key_binding_configured: bool = False
    status_changed_at: str | None = None
    status_reason: str | None = None
    retired_at: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Agent:
        return cls(
            id=data.get("id") or data.get("agentId", ""),
            did=data.get("did", ""),
            name=data["name"],
            description=data.get("description", ""),
            scopes=tuple(data.get("scopes", [])),
            status=data["status"],
            developer_id=data["developerId"],
            created_at=data["createdAt"],
            updated_at=data["updatedAt"],
            redirect_uris=tuple(data.get("redirectUris", [])),
            resource_servers=tuple(data.get("resourceServers", [])),
            public_jwk=data.get("publicJwk"),
            key_thumbprint=data.get("keyThumbprint"),
            key_binding_configured=bool(data.get("keyBindingConfigured", False)),
            status_changed_at=data.get("statusChangedAt"),
            status_reason=data.get("statusReason"),
            retired_at=data.get("retiredAt"),
        )


@dataclass(frozen=True)
class ListAgentsResponse:
    agents: tuple[Agent, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ListAgentsResponse:
        return cls(
            agents=tuple(Agent.from_dict(a) for a in data.get("agents", [])),
        )


# ─── Authorization ────────────────────────────────────────────────────────────


@dataclass
class AuthorizeParams:
    agent_id: str
    user_id: str
    scopes: list[str]
    expires_in: str | None = None
    redirect_uri: str | None = None
    code_challenge: str | None = None
    code_challenge_method: str | None = None
    audience: str | None = None
    state: str | None = None
    purpose: str | None = None
    """Purpose of the grant (for example ``aml.cdd.onboarding``); see grantex.purpose."""
    data_region: str | None = None
    """The data region the grant's data may be processed in (``in``, ``eu``, ...), carried in the
    token's ``urn:grantex:tools:v1`` entries; relying parties with ``data_region_check="on"``
    refuse the token outside it."""

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "agentId": self.agent_id,
            "principalId": self.user_id,
            "scopes": self.scopes,
        }
        if self.audience is not None:
            body["audience"] = self.audience
        if self.state is not None:
            body["state"] = self.state
        if self.expires_in is not None:
            body["expiresIn"] = self.expires_in
        if self.redirect_uri is not None:
            body["redirectUri"] = self.redirect_uri
        if self.code_challenge is not None:
            body["codeChallenge"] = self.code_challenge
        if self.code_challenge_method is not None:
            body["codeChallengeMethod"] = self.code_challenge_method
        if self.purpose is not None:
            body["purpose"] = self.purpose
        if self.data_region is not None:
            body["dataRegion"] = self.data_region
        return body


@dataclass(frozen=True)
class AuthorizationRequest:
    request_id: str
    consent_url: str
    agent_id: str
    principal_id: str
    scopes: tuple[str, ...]
    expires_in: str
    expires_at: str
    status: str
    created_at: str
    code: str | None = None
    sandbox: bool | None = None
    policy_enforced: bool | None = None
    effect: str | None = None
    purpose: str | None = None
    data_region: str | None = None
    """Data region the request binds the grant to (lowercased), when one was given."""

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AuthorizationRequest:
        return cls(
            request_id=data.get("authRequestId", ""),
            consent_url=data.get("consentUrl", ""),
            agent_id=data.get("agentId", ""),
            principal_id=data.get("principalId", ""),
            scopes=tuple(data.get("scopes", [])),
            expires_in=data.get("expiresIn", ""),
            expires_at=data.get("expiresAt", ""),
            status=data.get("status", ""),
            created_at=data.get("createdAt", ""),
            code=data.get("code"),
            sandbox=data.get("sandbox"),
            policy_enforced=data.get("policyEnforced"),
            effect=data.get("effect"),
            purpose=data.get("purpose"),
            data_region=data.get("dataRegion"),
        )


# ─── Grants ───────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Grant:
    id: str
    agent_id: str
    agent_did: str
    principal_id: str
    developer_id: str
    scopes: tuple[str, ...]
    status: str
    issued_at: str
    expires_at: str
    revoked_at: str | None
    purpose: str | None = None
    webauthn_evidence: WebAuthnGrantEvidence | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Grant:
        return cls(
            id=data.get("id") or data.get("grantId", ""),
            agent_id=data.get("agentId", ""),
            agent_did=data.get("agentDid", ""),
            principal_id=data.get("principalId", ""),
            developer_id=data.get("developerId", ""),
            scopes=tuple(data.get("scopes", [])),
            status=data.get("status", ""),
            issued_at=data.get("issuedAt", ""),
            expires_at=data.get("expiresAt", ""),
            revoked_at=data.get("revokedAt"),
            purpose=data.get("purpose"),
            webauthn_evidence=(
                WebAuthnGrantEvidence.from_dict(data["webauthnEvidence"])
                if data.get("webauthnEvidence") else None
            ),
        )


@dataclass
class ListGrantsParams:
    agent_id: str | None = None
    principal_id: str | None = None
    status: str | None = None
    page: int | None = None
    page_size: int | None = None

    def to_dict(self) -> dict[str, Any]:
        result: dict[str, Any] = {}
        if self.agent_id is not None:
            result["agentId"] = self.agent_id
        if self.principal_id is not None:
            result["principalId"] = self.principal_id
        if self.status is not None:
            result["status"] = self.status
        if self.page is not None:
            result["page"] = self.page
        if self.page_size is not None:
            result["pageSize"] = self.page_size
        return result


@dataclass(frozen=True)
class ListGrantsResponse:
    grants: tuple[Grant, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ListGrantsResponse:
        return cls(
            grants=tuple(Grant.from_dict(g) for g in data.get("grants", [])),
        )


@dataclass(frozen=True)
class WebAuthnGrantEvidence:
    """Signed grant-token reference; raw assertion material is in an opt-in VC."""

    auth_request_id: str
    rp_id: str
    origin: str
    user_verified: bool
    asserted_at: str
    digest: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> WebAuthnGrantEvidence:
        return cls(
            auth_request_id=data["authRequestId"], rp_id=data["rpId"],
            origin=data["origin"], user_verified=data["userVerified"],
            asserted_at=data["assertedAt"], digest=data["digest"],
        )


@dataclass(frozen=True)
class VerifiedGrant:
    token_id: str
    grant_id: str
    principal_id: str
    agent_did: str
    developer_id: str
    scopes: tuple[str, ...]
    issued_at: int
    expires_at: int
    client_id: str | None = None
    parent_agent_did: str | None = None
    parent_grant_id: str | None = None
    delegation_depth: int | None = None
    authorization_details: Any = None
    """The raw ``authorization_details`` claim, when present."""
    act: Any = None
    """The RFC 8693 ``act`` claim: the delegating actor, earlier actors nested."""
    cnf: Any = None
    """The confirmation claim (``cnf``), e.g. ``{"jkt": ...}`` for a DPoP-bound token."""
    audience: Any = None
    """The ``aud`` claim, when the grant is bound to a resource."""
    webauthn_evidence: WebAuthnGrantEvidence | None = None
    legacy_claims_used: tuple[str, ...] = ()
    """Legacy claim aliases read because the token had no standard claim for
    them (for example ``scp`` without ``scope``). Empty for standard-claim tokens.
    Reading aliases is deprecated; disable ``legacy_claims`` for standard claims."""
    issuer: str | None = None
    """Signed issuer retained to bind current authority to this trust domain."""


# ─── Tokens ───────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class VerifyTokenResponse:
    valid: bool
    grant_id: str | None
    scopes: tuple[str, ...] | None
    principal: str | None
    agent: str | None
    expires_at: str | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> VerifyTokenResponse:
        raw_scopes = data.get("scopes")
        return cls(
            valid=data["valid"],
            grant_id=data.get("grantId"),
            scopes=tuple(raw_scopes) if raw_scopes is not None else None,
            principal=data.get("principal"),
            agent=data.get("agent"),
            expires_at=data.get("expiresAt"),
        )


@dataclass
class ExchangeTokenParams:
    code: str
    agent_id: str
    code_verifier: str | None = None
    credential_format: str | None = None  # 'jwt' | 'vc-jwt' | 'both'
    redirect_uri: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {"code": self.code, "agentId": self.agent_id}
        if self.code_verifier is not None:
            body["codeVerifier"] = self.code_verifier
        if self.credential_format is not None:
            body["credentialFormat"] = self.credential_format
        if self.redirect_uri is not None:
            body["redirectUri"] = self.redirect_uri
        return body


@dataclass(frozen=True)
class ExchangeTokenResponse:
    grant_token: str
    expires_at: str
    scopes: tuple[str, ...]
    refresh_token: str
    grant_id: str
    verifiable_credential: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ExchangeTokenResponse:
        return cls(
            grant_token=data["grantToken"],
            expires_at=data["expiresAt"],
            scopes=tuple(data.get("scopes", [])),
            refresh_token=data["refreshToken"],
            grant_id=data["grantId"],
            verifiable_credential=data.get("verifiableCredential"),
        )


@dataclass
class RefreshTokenParams:
    refresh_token: str
    agent_id: str
    idempotency_key: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {"refreshToken": self.refresh_token, "agentId": self.agent_id}


# ─── Principal Sessions ──────────────────────────────────────────────────────


@dataclass
class CreatePrincipalSessionParams:
    principal_id: str
    expires_in: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {"principalId": self.principal_id}
        if self.expires_in is not None:
            body["expiresIn"] = self.expires_in
        return body


@dataclass(frozen=True)
class PrincipalSessionResponse:
    session_token: str
    dashboard_url: str
    expires_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PrincipalSessionResponse:
        return cls(
            session_token=data["sessionToken"],
            dashboard_url=data["dashboardUrl"],
            expires_at=data["expiresAt"],
        )


# ─── Audit ────────────────────────────────────────────────────────────────────


@dataclass
class LogAuditParams:
    agent_id: str
    agent_did: str
    grant_id: str
    principal_id: str
    action: str
    metadata: dict[str, Any] | None = None
    status: str = "success"

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "agentId": self.agent_id,
            "agentDid": self.agent_did,
            "grantId": self.grant_id,
            "principalId": self.principal_id,
            "action": self.action,
            "status": self.status,
        }
        if self.metadata is not None:
            body["metadata"] = self.metadata
        return body


@dataclass(frozen=True)
class AuditEntry:
    entry_id: str
    agent_id: str
    agent_did: str
    grant_id: str
    principal_id: str
    action: str
    metadata: dict[str, Any]
    hash: str
    prev_hash: str | None
    timestamp: str
    status: str
    purpose: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AuditEntry:
        return cls(
            entry_id=data["entryId"],
            agent_id=data["agentId"],
            agent_did=data["agentDid"],
            grant_id=data["grantId"],
            principal_id=data["principalId"],
            action=data["action"],
            metadata=data.get("metadata", {}),
            hash=data["hash"],
            prev_hash=data.get("prevHash"),
            timestamp=data["timestamp"],
            status=data.get("status", "success"),
            purpose=data.get("purpose"),
        )


@dataclass
class ListAuditParams:
    agent_id: str | None = None
    grant_id: str | None = None
    principal_id: str | None = None
    action: str | None = None
    since: str | None = None
    until: str | None = None
    page: int | None = None
    page_size: int | None = None

    def to_dict(self) -> dict[str, Any]:
        result: dict[str, Any] = {}
        if self.agent_id is not None:
            result["agentId"] = self.agent_id
        if self.grant_id is not None:
            result["grantId"] = self.grant_id
        if self.principal_id is not None:
            result["principalId"] = self.principal_id
        if self.action is not None:
            result["action"] = self.action
        if self.since is not None:
            result["since"] = self.since
        if self.until is not None:
            result["until"] = self.until
        if self.page is not None:
            result["page"] = self.page
        if self.page_size is not None:
            result["pageSize"] = self.page_size
        return result


@dataclass(frozen=True)
class ListAuditResponse:
    entries: tuple[AuditEntry, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ListAuditResponse:
        return cls(
            entries=tuple(AuditEntry.from_dict(e) for e in data.get("entries", [])),
        )


@dataclass(frozen=True)
class AuditCheckpoint:
    checkpoint_id: str
    head_entry_id: str
    head_hash: str
    head_timestamp: str
    entry_count: int
    signed_checkpoint: str
    witness_required: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AuditCheckpoint:
        return cls(
            checkpoint_id=data["checkpointId"],
            head_entry_id=data["headEntryId"],
            head_hash=data["headHash"],
            head_timestamp=data["headTimestamp"],
            entry_count=data["entryCount"],
            signed_checkpoint=data["signedCheckpoint"],
            witness_required=data["witnessRequired"],
        )


# ─── Verify ───────────────────────────────────────────────────────────────────


@dataclass
class VerifyGrantTokenOptions:
    jwks_uri: str
    required_scopes: list[str] | None = None
    clock_tolerance: int = 0
    audience: str | None = None
    issuer_did: str | None = None
    """A ``did:web`` issuer. When set, the JWK Set is read from
    ``https://<host>[:<port>][/<path>]/.well-known/jwks.json`` instead of
    ``jwks_uri``, and the expected issuer defaults to that location without
    the suffix. ``None`` means no DID, as ``null`` or leaving it out does in
    the TypeScript SDK.

    With ``bounded_jwks_fetch=True`` it must name a fully qualified public
    domain, written in ASCII (an internationalized name in its ``xn--``
    form): an IP address, a local or private name (``localhost``, ``.local``,
    ``.home.arpa``, ``.internal``), a single label, user information, a
    non-ASCII character or another DID method is refused with
    :class:`GrantexTokenError`. Without it, a value that does not start with
    ``did:web:`` is ignored and the rest of the identifier is used as
    written, with each ``:`` read as ``/``."""
    issuer: str | None = None
    algorithms: list[str] | None = None
    """Signature algorithms to accept: a subset of ``["RS256", "ES256"]`` (the
    default). Any other value is rejected."""
    legacy_claims: bool = True
    """Read legacy claim aliases (``agt``, ``dev``, ``grnt``, ``scp``,
    ``parentAgt``, ``parentGrnt``, ``delegationDepth``) when a token lacks the
    standard claim. Defaults to ``True``, with a :class:`LegacyClaimsWarning` when
    an alias is used. With ``False`` only
    standard claims are read and the token must have ``typ: at+jwt``."""
    proof_jkt: str | None = None
    """RFC 7638 thumbprint of the key the caller proved possession of (for
    example with a verified DPoP proof). When set, the token's ``cnf.jkt`` must
    equal it. The verifier does not check DPoP proofs itself."""
    require_proof_of_possession: bool = False
    """Fail closed unless ``proof_jkt`` is given and matches ``cnf.jkt``. Without
    it, a token's ``cnf`` is returned but not enforced."""
    bounded_jwks_fetch: bool = False
    """Fetch the JWK Set within fixed bounds and check ``issuer_did`` against
    the did:web method before anything is fetched. The response must be an
    HTTP 200 (redirects are not followed) served as ``application/json`` or
    ``application/jwk-set+json`` without a content encoding, at most 64 KiB,
    with at most 128 keys, within one 5-second deadline for the whole
    exchange; otherwise verification fails with :class:`GrantexTokenError`
    and nothing is cached.

    ``False`` by default: a later major release makes ``True`` the default,
    with ``False`` as the opt-out. The last field, so that options built
    positionally keep their meaning."""
    current_authority: Callable[[str], VerifiedGrant] | None = None
    """Opt-in issuer authority callback, uncached per call. Requires audience."""
    expected_principal_id: str | None = None
    """Trusted authenticated human identity, never an agent-provided client ID."""
    expected_agent_did: str | None = None


# ─── Raw JWT payload shape ────────────────────────────────────────────────────


@dataclass(frozen=True)
class GrantTokenPayload:
    iss: str
    sub: str
    agt: str
    dev: str
    scp: tuple[str, ...]
    iat: int
    exp: int
    jti: str
    client_id: str | None = None
    grnt: str | None = None
    parent_agt: str | None = None
    parent_grnt: str | None = None
    delegation_depth: int | None = None
    authorization_details: Any = None
    act: Any = None
    cnf: Any = None
    aud: Any = None
    webauthn_evidence: WebAuthnGrantEvidence | None = None
    legacy_claims_used: tuple[str, ...] = ()


@dataclass
class DelegateParams:
    parent_grant_token: str
    sub_agent_id: str
    scopes: list[str]
    expires_in: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "parentGrantToken": self.parent_grant_token,
            "subAgentId": self.sub_agent_id,
            "scopes": self.scopes,
        }
        if self.expires_in is not None:
            body["expiresIn"] = self.expires_in
        return body


# ─── Webhooks ──────────────────────────────────────────────────────────────────


@dataclass
class CreateWebhookParams:
    url: str
    events: list[str]

    def to_dict(self) -> dict[str, Any]:
        return {"url": self.url, "events": self.events}


@dataclass(frozen=True)
class WebhookEndpoint:
    id: str
    url: str
    events: tuple[str, ...]
    created_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "WebhookEndpoint":
        return cls(
            id=data["id"],
            url=data["url"],
            events=tuple(data.get("events", [])),
            created_at=data["createdAt"],
        )


@dataclass(frozen=True)
class WebhookEndpointWithSecret:
    id: str
    url: str
    events: tuple[str, ...]
    created_at: str
    secret: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "WebhookEndpointWithSecret":
        return cls(
            id=data["id"],
            url=data["url"],
            events=tuple(data.get("events", [])),
            created_at=data["createdAt"],
            secret=data.get("secret", ""),
        )


@dataclass(frozen=True)
class ListWebhooksResponse:
    webhooks: tuple[WebhookEndpoint, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListWebhooksResponse":
        return cls(
            webhooks=tuple(WebhookEndpoint.from_dict(w) for w in data.get("webhooks", [])),
        )


# ─── Billing ──────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class SubscriptionStatus:
    plan: str  # 'free' | 'pro' | 'enterprise'
    status: str  # 'active' | 'past_due' | 'canceled'
    current_period_end: str | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SubscriptionStatus":
        return cls(
            plan=data.get("plan", "free"),
            status=data.get("status", "active"),
            current_period_end=data.get("currentPeriodEnd"),
        )


@dataclass
class CreateCheckoutParams:
    plan: str  # 'pro' | 'enterprise'
    success_url: str
    cancel_url: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "plan": self.plan,
            "successUrl": self.success_url,
            "cancelUrl": self.cancel_url,
        }


@dataclass
class CreatePortalParams:
    return_url: str

    def to_dict(self) -> dict[str, Any]:
        return {"returnUrl": self.return_url}


@dataclass(frozen=True)
class CheckoutResponse:
    checkout_url: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "CheckoutResponse":
        return cls(checkout_url=data["checkoutUrl"])


@dataclass(frozen=True)
class PortalResponse:
    portal_url: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "PortalResponse":
        return cls(portal_url=data["portalUrl"])


# ─── Policies ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Policy:
    id: str
    name: str
    effect: str  # 'allow' | 'deny'
    priority: int
    agent_id: str | None
    principal_id: str | None
    scopes: tuple[str, ...] | None
    time_of_day_start: str | None
    time_of_day_end: str | None
    created_at: str
    updated_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Policy":
        raw_scopes = data.get("scopes")
        return cls(
            id=data["id"],
            name=data["name"],
            effect=data["effect"],
            priority=data.get("priority", 0),
            agent_id=data.get("agentId"),
            principal_id=data.get("principalId"),
            scopes=tuple(raw_scopes) if raw_scopes is not None else None,
            time_of_day_start=data.get("timeOfDayStart"),
            time_of_day_end=data.get("timeOfDayEnd"),
            created_at=data["createdAt"],
            updated_at=data["updatedAt"],
        )


@dataclass
class CreatePolicyParams:
    name: str
    effect: str  # 'allow' | 'deny'
    priority: int = 0
    agent_id: str | None = None
    principal_id: str | None = None
    scopes: list[str] | None = None
    time_of_day_start: str | None = None
    time_of_day_end: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "name": self.name,
            "effect": self.effect,
            "priority": self.priority,
        }
        if self.agent_id is not None:
            body["agentId"] = self.agent_id
        if self.principal_id is not None:
            body["principalId"] = self.principal_id
        if self.scopes is not None:
            body["scopes"] = self.scopes
        if self.time_of_day_start is not None:
            body["timeOfDayStart"] = self.time_of_day_start
        if self.time_of_day_end is not None:
            body["timeOfDayEnd"] = self.time_of_day_end
        return body


class _UnsetType:
    """Sentinel distinguishing omitted fields from explicit JSON null clears."""


_UNSET = _UnsetType()


@dataclass
class UpdatePolicyParams:
    name: str | None = None
    effect: str | None = None
    priority: int | None = None
    agent_id: str | None | _UnsetType = _UNSET
    principal_id: str | None | _UnsetType = _UNSET
    scopes: list[str] | None | _UnsetType = _UNSET
    time_of_day_start: str | None | _UnsetType = _UNSET
    time_of_day_end: str | None | _UnsetType = _UNSET

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if self.name is not None:
            body["name"] = self.name
        if self.effect is not None:
            body["effect"] = self.effect
        if self.priority is not None:
            body["priority"] = self.priority
        if not isinstance(self.agent_id, _UnsetType):
            body["agentId"] = self.agent_id
        if not isinstance(self.principal_id, _UnsetType):
            body["principalId"] = self.principal_id
        if not isinstance(self.scopes, _UnsetType):
            body["scopes"] = self.scopes
        if not isinstance(self.time_of_day_start, _UnsetType):
            body["timeOfDayStart"] = self.time_of_day_start
        if not isinstance(self.time_of_day_end, _UnsetType):
            body["timeOfDayEnd"] = self.time_of_day_end
        return body


@dataclass(frozen=True)
class ListPoliciesResponse:
    policies: tuple[Policy, ...]
    total: int

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListPoliciesResponse":
        return cls(
            policies=tuple(Policy.from_dict(p) for p in data.get("policies", [])),
            total=data.get("total", 0),
        )


# ─── Compliance ────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class ComplianceSummary:
    generated_at: str
    agents: dict[str, int]
    grants: dict[str, int]
    audit_entries: dict[str, int]
    policies: dict[str, int]
    plan: str
    since: str | None = None
    until: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ComplianceSummary":
        return cls(
            generated_at=data["generatedAt"],
            agents=data["agents"],
            grants=data["grants"],
            audit_entries=data["auditEntries"],
            policies=data["policies"],
            plan=data["plan"],
            since=data.get("since"),
            until=data.get("until"),
        )


@dataclass
class ComplianceExportGrantsParams:
    since: str | None = None
    until: str | None = None
    status: str | None = None  # 'active' | 'revoked' | 'expired'

    def to_dict(self) -> dict[str, Any]:
        result: dict[str, Any] = {}
        if self.since is not None:
            result["since"] = self.since
        if self.until is not None:
            result["until"] = self.until
        if self.status is not None:
            result["status"] = self.status
        return result


@dataclass
class ComplianceExportAuditParams:
    since: str | None = None
    until: str | None = None
    agent_id: str | None = None
    status: str | None = None  # 'success' | 'failure' | 'blocked'

    def to_dict(self) -> dict[str, Any]:
        result: dict[str, Any] = {}
        if self.since is not None:
            result["since"] = self.since
        if self.until is not None:
            result["until"] = self.until
        if self.agent_id is not None:
            result["agentId"] = self.agent_id
        if self.status is not None:
            result["status"] = self.status
        return result


@dataclass(frozen=True)
class ComplianceGrantsExport:
    generated_at: str
    total: int
    grants: tuple[Grant, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ComplianceGrantsExport":
        return cls(
            generated_at=data["generatedAt"],
            total=data["total"],
            grants=tuple(Grant.from_dict(g) for g in data.get("grants", [])),
        )


@dataclass(frozen=True)
class ComplianceAuditExport:
    generated_at: str
    total: int
    entries: tuple[AuditEntry, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ComplianceAuditExport":
        return cls(
            generated_at=data["generatedAt"],
            total=data["total"],
            entries=tuple(AuditEntry.from_dict(e) for e in data.get("entries", [])),
        )


# ─── Anomalies ────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Anomaly:
    id: str
    type: str  # 'rate_spike' | 'high_failure_rate' | 'new_principal' | 'off_hours_activity'
    severity: str  # 'low' | 'medium' | 'high'
    agent_id: str | None
    principal_id: str | None
    description: str
    metadata: dict[str, Any]
    detected_at: str
    acknowledged_at: str | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Anomaly":
        return cls(
            id=data["id"],
            type=data["type"],
            severity=data["severity"],
            agent_id=data.get("agentId"),
            principal_id=data.get("principalId"),
            description=data["description"],
            metadata=data.get("metadata", {}),
            detected_at=data["detectedAt"],
            acknowledged_at=data.get("acknowledgedAt"),
        )


@dataclass(frozen=True)
class DetectAnomaliesResponse:
    detected_at: str
    total: int
    anomalies: tuple[Anomaly, ...]
    response_mode: str = "revoke_agent_grants"
    auto_revoked_grants: int = 0

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "DetectAnomaliesResponse":
        return cls(
            detected_at=data["detectedAt"],
            total=data["total"],
            anomalies=tuple(Anomaly.from_dict(a) for a in data.get("anomalies", [])),
            response_mode=data.get("responseMode", "revoke_agent_grants"),
            auto_revoked_grants=data.get("autoRevokedGrants", 0),
        )


@dataclass(frozen=True)
class ListAnomaliesResponse:
    anomalies: tuple[Anomaly, ...]
    total: int

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListAnomaliesResponse":
        return cls(
            anomalies=tuple(Anomaly.from_dict(a) for a in data.get("anomalies", [])),
            total=data.get("total", 0),
        )


# ─── Evidence pack ─────────────────────────────────────────────────────────────


@dataclass
class EvidencePackParams:
    since: str | None = None
    until: str | None = None
    framework: str | None = None  # 'soc2' | 'gdpr' | 'all'

    def to_dict(self) -> dict[str, Any]:
        result: dict[str, Any] = {}
        if self.since is not None:
            result["since"] = self.since
        if self.until is not None:
            result["until"] = self.until
        if self.framework is not None:
            result["framework"] = self.framework
        return result


@dataclass(frozen=True)
class ChainIntegrity:
    valid: bool
    checked_entries: int
    first_broken_at: str | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ChainIntegrity":
        return cls(
            valid=data["valid"],
            checked_entries=data["checkedEntries"],
            first_broken_at=data.get("firstBrokenAt"),
        )


@dataclass(frozen=True)
class EvidencePackMeta:
    schema_version: str
    generated_at: str
    framework: str
    since: str | None = None
    until: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "EvidencePackMeta":
        return cls(
            schema_version=data["schemaVersion"],
            generated_at=data["generatedAt"],
            framework=data["framework"],
            since=data.get("since"),
            until=data.get("until"),
        )


@dataclass(frozen=True)
class EvidencePack:
    meta: EvidencePackMeta
    summary: dict[str, Any]
    grants: tuple[Grant, ...]
    audit_entries: tuple[AuditEntry, ...]
    policies: tuple[Policy, ...]
    chain_integrity: ChainIntegrity

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "EvidencePack":
        return cls(
            meta=EvidencePackMeta.from_dict(data["meta"]),
            summary=data["summary"],
            grants=tuple(Grant.from_dict(g) for g in data.get("grants", [])),
            audit_entries=tuple(AuditEntry.from_dict(e) for e in data.get("auditEntries", [])),
            policies=tuple(Policy.from_dict(p) for p in data.get("policies", [])),
            chain_integrity=ChainIntegrity.from_dict(data["chainIntegrity"]),
        )


# ─── SCIM ──────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class ScimEmail:
    value: str
    primary: bool = False

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ScimEmail":
        return cls(value=data["value"], primary=data.get("primary", False))

    def to_dict(self) -> dict[str, Any]:
        return {"value": self.value, "primary": self.primary}


@dataclass(frozen=True)
class ScimUserMeta:
    resource_type: str
    created: str
    last_modified: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ScimUserMeta":
        return cls(
            resource_type=data["resourceType"],
            created=data["created"],
            last_modified=data["lastModified"],
        )


@dataclass(frozen=True)
class ScimUser:
    id: str
    user_name: str
    active: bool
    emails: tuple[ScimEmail, ...]
    meta: ScimUserMeta
    external_id: str | None = None
    display_name: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ScimUser":
        return cls(
            id=data["id"],
            user_name=data["userName"],
            active=data.get("active", True),
            emails=tuple(ScimEmail.from_dict(e) for e in data.get("emails", [])),
            meta=ScimUserMeta.from_dict(data["meta"]),
            external_id=data.get("externalId"),
            display_name=data.get("displayName"),
        )


@dataclass(frozen=True)
class ScimListResponse:
    total_results: int
    start_index: int
    items_per_page: int
    resources: tuple[ScimUser, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ScimListResponse":
        return cls(
            total_results=data["totalResults"],
            start_index=data["startIndex"],
            items_per_page=data["itemsPerPage"],
            resources=tuple(ScimUser.from_dict(u) for u in data.get("Resources", [])),
        )


@dataclass
class CreateScimUserParams:
    user_name: str
    display_name: str | None = None
    external_id: str | None = None
    emails: list[dict[str, Any]] | None = None
    active: bool = True

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {"userName": self.user_name, "active": self.active}
        if self.display_name is not None:
            body["displayName"] = self.display_name
        if self.external_id is not None:
            body["externalId"] = self.external_id
        if self.emails is not None:
            body["emails"] = self.emails
        return body


@dataclass(frozen=True)
class ScimToken:
    id: str
    label: str
    created_at: str
    last_used_at: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ScimToken":
        return cls(
            id=data["id"],
            label=data["label"],
            created_at=data["createdAt"],
            last_used_at=data.get("lastUsedAt"),
        )


@dataclass(frozen=True)
class ScimTokenWithSecret(ScimToken):
    token: str = ""

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ScimTokenWithSecret":
        return cls(
            id=data["id"],
            label=data["label"],
            created_at=data["createdAt"],
            last_used_at=data.get("lastUsedAt"),
            token=data.get("token", ""),
        )


@dataclass(frozen=True)
class ListScimTokensResponse:
    tokens: tuple[ScimToken, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListScimTokensResponse":
        return cls(tokens=tuple(ScimToken.from_dict(t) for t in data.get("tokens", [])))


# ─── SSO ───────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class SsoConfig:
    issuer_url: str
    client_id: str
    redirect_uri: str
    created_at: str
    updated_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SsoConfig":
        return cls(
            issuer_url=data["issuerUrl"],
            client_id=data["clientId"],
            redirect_uri=data["redirectUri"],
            created_at=data["createdAt"],
            updated_at=data["updatedAt"],
        )


@dataclass
class CreateSsoConfigParams:
    issuer_url: str
    client_id: str
    client_secret: str
    redirect_uri: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "issuerUrl": self.issuer_url,
            "clientId": self.client_id,
            "clientSecret": self.client_secret,
            "redirectUri": self.redirect_uri,
        }


@dataclass(frozen=True)
class SsoLoginResponse:
    authorize_url: str
    protocol: str | None = None
    connection_id: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SsoLoginResponse":
        return cls(
            authorize_url=data["authorizeUrl"],
            protocol=data.get("protocol"),
            connection_id=data.get("connectionId"),
        )


@dataclass(frozen=True)
class SsoCallbackResponse:
    developer_id: str
    email: str | None = None
    name: str | None = None
    sub: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SsoCallbackResponse":
        return cls(
            developer_id=data["developerId"],
            email=data.get("email"),
            name=data.get("name"),
            sub=data.get("sub"),
        )


# ─── Enterprise SSO ─────────────────────────────────────────────────────────


@dataclass(frozen=True)
class SsoConnection:
    id: str
    developer_id: str
    name: str
    protocol: str
    status: str
    domains: tuple[str, ...]
    jit_provisioning: bool
    enforce: bool
    group_mappings: dict[str, list[str]]
    default_scopes: tuple[str, ...]
    created_at: str
    updated_at: str
    issuer_url: str | None = None
    client_id: str | None = None
    idp_entity_id: str | None = None
    idp_sso_url: str | None = None
    sp_entity_id: str | None = None
    sp_acs_url: str | None = None
    group_attribute: str | None = None
    ldap_url: str | None = None
    ldap_bind_dn: str | None = None
    ldap_search_base: str | None = None
    ldap_search_filter: str | None = None
    ldap_group_search_base: str | None = None
    ldap_group_search_filter: str | None = None
    ldap_tls_enabled: bool | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SsoConnection":
        return cls(
            id=data["id"],
            developer_id=data["developerId"],
            name=data["name"],
            protocol=data["protocol"],
            status=data["status"],
            domains=tuple(data.get("domains", [])),
            jit_provisioning=data.get("jitProvisioning", False),
            enforce=data.get("enforce", False),
            group_mappings=data.get("groupMappings", {}),
            default_scopes=tuple(data.get("defaultScopes", [])),
            created_at=data["createdAt"],
            updated_at=data["updatedAt"],
            issuer_url=data.get("issuerUrl"),
            client_id=data.get("clientId"),
            idp_entity_id=data.get("idpEntityId"),
            idp_sso_url=data.get("idpSsoUrl"),
            sp_entity_id=data.get("spEntityId"),
            sp_acs_url=data.get("spAcsUrl"),
            group_attribute=data.get("groupAttribute"),
            ldap_url=data.get("ldapUrl"),
            ldap_bind_dn=data.get("ldapBindDn"),
            ldap_search_base=data.get("ldapSearchBase"),
            ldap_search_filter=data.get("ldapSearchFilter"),
            ldap_group_search_base=data.get("ldapGroupSearchBase"),
            ldap_group_search_filter=data.get("ldapGroupSearchFilter"),
            ldap_tls_enabled=data.get("ldapTlsEnabled"),
        )


@dataclass
class CreateSsoConnectionParams:
    name: str
    protocol: str
    issuer_url: str | None = None
    client_id: str | None = None
    client_secret: str | None = None
    idp_entity_id: str | None = None
    idp_sso_url: str | None = None
    idp_certificate: str | None = None
    sp_entity_id: str | None = None
    sp_acs_url: str | None = None
    ldap_url: str | None = None
    ldap_bind_dn: str | None = None
    ldap_bind_password: str | None = None
    ldap_search_base: str | None = None
    ldap_search_filter: str | None = None
    ldap_group_search_base: str | None = None
    ldap_group_search_filter: str | None = None
    ldap_tls_enabled: bool | None = None
    domains: list[str] | None = None
    jit_provisioning: bool | None = None
    enforce: bool | None = None
    group_attribute: str | None = None
    group_mappings: dict[str, list[str]] | None = None
    default_scopes: list[str] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "protocol": self.protocol,
            **({"issuerUrl": self.issuer_url} if self.issuer_url is not None else {}),
            **({"clientId": self.client_id} if self.client_id is not None else {}),
            **({"clientSecret": self.client_secret} if self.client_secret is not None else {}),
            **({"idpEntityId": self.idp_entity_id} if self.idp_entity_id is not None else {}),
            **({"idpSsoUrl": self.idp_sso_url} if self.idp_sso_url is not None else {}),
            **({"idpCertificate": self.idp_certificate} if self.idp_certificate is not None else {}),
            **({"spEntityId": self.sp_entity_id} if self.sp_entity_id is not None else {}),
            **({"spAcsUrl": self.sp_acs_url} if self.sp_acs_url is not None else {}),
            **({"ldapUrl": self.ldap_url} if self.ldap_url is not None else {}),
            **({"ldapBindDn": self.ldap_bind_dn} if self.ldap_bind_dn is not None else {}),
            **({"ldapBindPassword": self.ldap_bind_password} if self.ldap_bind_password is not None else {}),
            **({"ldapSearchBase": self.ldap_search_base} if self.ldap_search_base is not None else {}),
            **({"ldapSearchFilter": self.ldap_search_filter} if self.ldap_search_filter is not None else {}),
            **({"ldapGroupSearchBase": self.ldap_group_search_base} if self.ldap_group_search_base is not None else {}),
            **({"ldapGroupSearchFilter": self.ldap_group_search_filter} if self.ldap_group_search_filter is not None else {}),
            **({"ldapTlsEnabled": self.ldap_tls_enabled} if self.ldap_tls_enabled is not None else {}),
            **({"domains": self.domains} if self.domains is not None else {}),
            **({"jitProvisioning": self.jit_provisioning} if self.jit_provisioning is not None else {}),
            **({"enforce": self.enforce} if self.enforce is not None else {}),
            **({"groupAttribute": self.group_attribute} if self.group_attribute is not None else {}),
            **({"groupMappings": self.group_mappings} if self.group_mappings is not None else {}),
            **({"defaultScopes": self.default_scopes} if self.default_scopes is not None else {}),
        }


@dataclass
class UpdateSsoConnectionParams:
    name: str | None = None
    status: str | None = None
    issuer_url: str | None = None
    client_id: str | None = None
    client_secret: str | None = None
    idp_entity_id: str | None = None
    idp_sso_url: str | None = None
    idp_certificate: str | None = None
    sp_entity_id: str | None = None
    sp_acs_url: str | None = None
    ldap_url: str | None = None
    ldap_bind_dn: str | None = None
    ldap_bind_password: str | None = None
    ldap_search_base: str | None = None
    ldap_search_filter: str | None = None
    ldap_group_search_base: str | None = None
    ldap_group_search_filter: str | None = None
    ldap_tls_enabled: bool | None = None
    domains: list[str] | None = None
    jit_provisioning: bool | None = None
    enforce: bool | None = None
    group_attribute: str | None = None
    group_mappings: dict[str, list[str]] | None = None
    default_scopes: list[str] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            **({"name": self.name} if self.name is not None else {}),
            **({"status": self.status} if self.status is not None else {}),
            **({"issuerUrl": self.issuer_url} if self.issuer_url is not None else {}),
            **({"clientId": self.client_id} if self.client_id is not None else {}),
            **({"clientSecret": self.client_secret} if self.client_secret is not None else {}),
            **({"idpEntityId": self.idp_entity_id} if self.idp_entity_id is not None else {}),
            **({"idpSsoUrl": self.idp_sso_url} if self.idp_sso_url is not None else {}),
            **({"idpCertificate": self.idp_certificate} if self.idp_certificate is not None else {}),
            **({"spEntityId": self.sp_entity_id} if self.sp_entity_id is not None else {}),
            **({"spAcsUrl": self.sp_acs_url} if self.sp_acs_url is not None else {}),
            **({"ldapUrl": self.ldap_url} if self.ldap_url is not None else {}),
            **({"ldapBindDn": self.ldap_bind_dn} if self.ldap_bind_dn is not None else {}),
            **({"ldapBindPassword": self.ldap_bind_password} if self.ldap_bind_password is not None else {}),
            **({"ldapSearchBase": self.ldap_search_base} if self.ldap_search_base is not None else {}),
            **({"ldapSearchFilter": self.ldap_search_filter} if self.ldap_search_filter is not None else {}),
            **({"ldapGroupSearchBase": self.ldap_group_search_base} if self.ldap_group_search_base is not None else {}),
            **({"ldapGroupSearchFilter": self.ldap_group_search_filter} if self.ldap_group_search_filter is not None else {}),
            **({"ldapTlsEnabled": self.ldap_tls_enabled} if self.ldap_tls_enabled is not None else {}),
            **({"domains": self.domains} if self.domains is not None else {}),
            **({"jitProvisioning": self.jit_provisioning} if self.jit_provisioning is not None else {}),
            **({"enforce": self.enforce} if self.enforce is not None else {}),
            **({"groupAttribute": self.group_attribute} if self.group_attribute is not None else {}),
            **({"groupMappings": self.group_mappings} if self.group_mappings is not None else {}),
            **({"defaultScopes": self.default_scopes} if self.default_scopes is not None else {}),
        }


@dataclass(frozen=True)
class ListSsoConnectionsResponse:
    connections: tuple[SsoConnection, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListSsoConnectionsResponse":
        return cls(
            connections=tuple(SsoConnection.from_dict(c) for c in data.get("connections", [])),
        )


@dataclass(frozen=True)
class SsoConnectionTestResult:
    success: bool
    protocol: str
    issuer: str | None = None
    authorization_endpoint: str | None = None
    token_endpoint: str | None = None
    jwks_uri: str | None = None
    idp_entity_id: str | None = None
    idp_sso_url: str | None = None
    error: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SsoConnectionTestResult":
        return cls(
            success=data["success"],
            protocol=data["protocol"],
            issuer=data.get("issuer"),
            authorization_endpoint=data.get("authorizationEndpoint"),
            token_endpoint=data.get("tokenEndpoint"),
            jwks_uri=data.get("jwksUri"),
            idp_entity_id=data.get("idpEntityId"),
            idp_sso_url=data.get("idpSsoUrl"),
            error=data.get("error"),
        )


@dataclass
class SsoEnforcementParams:
    enforce: bool

    def to_dict(self) -> dict[str, Any]:
        return {"enforce": self.enforce}


@dataclass(frozen=True)
class SsoEnforcementResponse:
    enforce: bool
    developer_id: str = ""

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SsoEnforcementResponse":
        return cls(
            enforce=bool(data["enforce"]),
            developer_id=str(data.get("developerId", "")),
        )


@dataclass(frozen=True)
class SsoSession:
    id: str
    connection_id: str
    idp_subject: str
    groups: tuple[str, ...]
    mapped_scopes: tuple[str, ...]
    expires_at: str
    created_at: str
    principal_id: str | None = None
    email: str | None = None
    name: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SsoSession":
        return cls(
            id=data["id"],
            connection_id=data["connectionId"],
            idp_subject=data["idpSubject"],
            groups=tuple(data.get("groups", [])),
            mapped_scopes=tuple(data.get("mappedScopes", [])),
            expires_at=data["expiresAt"],
            created_at=data["createdAt"],
            principal_id=data.get("principalId"),
            email=data.get("email"),
            name=data.get("name"),
        )


@dataclass(frozen=True)
class ListSsoSessionsResponse:
    sessions: tuple[SsoSession, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListSsoSessionsResponse":
        return cls(
            sessions=tuple(SsoSession.from_dict(s) for s in data.get("sessions", [])),
        )


@dataclass
class SsoOidcCallbackParams:
    code: str
    state: str
    redirect_uri: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "state": self.state,
            **({"redirect_uri": self.redirect_uri} if self.redirect_uri is not None else {}),
        }


@dataclass
class SsoSamlCallbackParams:
    saml_response: str
    relay_state: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "SAMLResponse": self.saml_response,
            "RelayState": self.relay_state,
        }


@dataclass
class SsoLdapCallbackParams:
    username: str
    password: str
    connection_id: str
    org: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "username": self.username,
            "password": self.password,
            "connectionId": self.connection_id,
            "org": self.org,
        }


@dataclass(frozen=True)
class SsoCallbackResult:
    session_id: str
    groups: tuple[str, ...]
    mapped_scopes: tuple[str, ...]
    developer_id: str
    expires_at: str
    session_token: str | None = None
    email: str | None = None
    name: str | None = None
    sub: str | None = None
    principal_id: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SsoCallbackResult":
        return cls(
            session_id=data["sessionId"],
            groups=tuple(data.get("groups", [])),
            mapped_scopes=tuple(data.get("mappedScopes", [])),
            developer_id=data["developerId"],
            expires_at=data["expiresAt"],
            session_token=data.get("sessionToken"),
            email=data.get("email"),
            name=data.get("name"),
            sub=data.get("sub"),
            principal_id=data.get("principalId"),
        )


# ── Credential Vault ─────────────────────────────────────────────────────────


@dataclass
class StoreCredentialParams:
    principal_id: str
    service: str
    access_token: str
    credential_type: str | None = None
    refresh_token: str | None = None
    token_expires_at: str | None = None
    metadata: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "principalId": self.principal_id,
            "service": self.service,
            "accessToken": self.access_token,
            **({"credentialType": self.credential_type} if self.credential_type is not None else {}),
            **({"refreshToken": self.refresh_token} if self.refresh_token is not None else {}),
            **({"tokenExpiresAt": self.token_expires_at} if self.token_expires_at is not None else {}),
            **({"metadata": self.metadata} if self.metadata is not None else {}),
        }


@dataclass(frozen=True)
class StoreCredentialResponse:
    id: str
    principal_id: str
    service: str
    credential_type: str
    created_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "StoreCredentialResponse":
        return cls(
            id=data["id"],
            principal_id=data["principalId"],
            service=data["service"],
            credential_type=data["credentialType"],
            created_at=data["createdAt"],
        )


@dataclass(frozen=True)
class VaultCredential:
    id: str
    principal_id: str
    service: str
    credential_type: str
    token_expires_at: str | None
    metadata: dict[str, Any]
    created_at: str
    updated_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "VaultCredential":
        return cls(
            id=data["id"],
            principal_id=data["principalId"],
            service=data["service"],
            credential_type=data["credentialType"],
            token_expires_at=data.get("tokenExpiresAt"),
            metadata=data.get("metadata", {}),
            created_at=data["createdAt"],
            updated_at=data["updatedAt"],
        )


@dataclass
class ListVaultCredentialsParams:
    principal_id: str | None = None
    service: str | None = None


@dataclass(frozen=True)
class ListVaultCredentialsResponse:
    credentials: tuple[VaultCredential, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListVaultCredentialsResponse":
        return cls(
            credentials=tuple(VaultCredential.from_dict(c) for c in data["credentials"]),
        )


@dataclass(frozen=True)
class ExchangeCredentialReferenceResponse:
    """A credential handed out by reference: the relying party resolves it; the agent never holds the secret."""

    credential_ref: str
    service: str
    credential_type: str
    token_expires_at: str | None
    metadata: dict[str, Any]
    reference_expires_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ExchangeCredentialReferenceResponse":
        return cls(
            credential_ref=data["credentialRef"],
            service=data["service"],
            credential_type=data["credentialType"],
            token_expires_at=data.get("tokenExpiresAt"),
            metadata=data.get("metadata", {}),
            reference_expires_at=data["referenceExpiresAt"],
        )


@dataclass
class ExchangeCredentialParams:
    service: str

    def to_dict(self) -> dict[str, Any]:
        return {"service": self.service}


@dataclass(frozen=True)
class ExchangeCredentialResponse:
    access_token: str
    service: str
    credential_type: str
    token_expires_at: str | None
    metadata: dict[str, Any]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ExchangeCredentialResponse":
        return cls(
            access_token=data["accessToken"],
            service=data["service"],
            credential_type=data["credentialType"],
            token_expires_at=data.get("tokenExpiresAt"),
            metadata=data.get("metadata", {}),
        )


# ─── Budgets ─────────────────────────────────────────────────────────────────


@dataclass
class AllocateBudgetParams:
    grant_id: str
    initial_budget: float
    currency: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "grantId": self.grant_id,
            "initialBudget": self.initial_budget,
        }
        if self.currency is not None:
            body["currency"] = self.currency
        return body


@dataclass(frozen=True)
class BudgetAllocation:
    id: str
    grant_id: str
    developer_id: str
    initial_budget: str
    remaining_budget: str
    currency: str
    created_at: str
    updated_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "BudgetAllocation":
        return cls(
            id=data["id"],
            grant_id=data["grantId"],
            developer_id=data["developerId"],
            initial_budget=data["initialBudget"],
            remaining_budget=data["remainingBudget"],
            currency=data["currency"],
            created_at=data["createdAt"],
            updated_at=data["updatedAt"],
        )


@dataclass
class DebitBudgetParams:
    grant_id: str
    amount: float
    description: str | None = None
    metadata: dict[str, Any] | None = None
    # Sent as the Idempotency-Key header, not in the body. If omitted the SDK
    # generates one per call so that automatic retries reuse the same key.
    # Must be 16-256 characters.
    idempotency_key: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "grantId": self.grant_id,
            "amount": self.amount,
        }
        if self.description is not None:
            body["description"] = self.description
        if self.metadata is not None:
            body["metadata"] = self.metadata
        return body


@dataclass(frozen=True)
class DebitBudgetResponse:
    remaining: str
    transaction_id: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "DebitBudgetResponse":
        return cls(
            remaining=data["remaining"],
            transaction_id=data["transactionId"],
        )


@dataclass(frozen=True)
class BudgetTransaction:
    id: str
    grant_id: str
    allocation_id: str
    amount: str
    description: str
    metadata: dict[str, Any]
    created_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "BudgetTransaction":
        return cls(
            id=data["id"],
            grant_id=data["grantId"],
            allocation_id=data["allocationId"],
            amount=data["amount"],
            description=data["description"],
            metadata=data.get("metadata", {}),
            created_at=data["createdAt"],
        )


@dataclass(frozen=True)
class BudgetTransactionsResponse:
    transactions: tuple[BudgetTransaction, ...]
    total: int

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "BudgetTransactionsResponse":
        return cls(
            transactions=tuple(
                BudgetTransaction.from_dict(t)
                for t in data.get("transactions", [])
            ),
            total=data["total"],
        )


# ─── Event streaming ─────────────────────────────────────────────────────────


@dataclass(frozen=True)
class GrantexStreamEvent:
    """Event received from the SSE/WebSocket stream."""
    id: str
    type: str
    created_at: str
    data: dict[str, Any]

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "GrantexStreamEvent":
        return cls(
            id=d["id"],
            type=d["type"],
            created_at=d["createdAt"],
            data=d.get("data", {}),
        )


# ─── WebAuthn / FIDO ─────────────────────────────────────────────────────────

@dataclass(frozen=True)
class WebAuthnEnrollmentSession:
    enrollment_url: str
    expires_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "WebAuthnEnrollmentSession":
        return cls(enrollment_url=data["enrollmentUrl"], expires_at=data["expiresAt"])


@dataclass(frozen=True)
class WebAuthnRegistrationOptions:
    challenge_id: str
    public_key: dict[str, Any]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "WebAuthnRegistrationOptions":
        return cls(
            challenge_id=data["challengeId"],
            public_key=data["publicKey"],
        )


@dataclass
class WebAuthnRegistrationVerifyParams:
    challenge_id: str
    response: dict[str, Any]
    device_name: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "challengeId": self.challenge_id,
            "response": self.response,
        }
        if self.device_name is not None:
            body["deviceName"] = self.device_name
        return body


@dataclass(frozen=True)
class WebAuthnCredential:
    id: str
    principal_id: str
    device_name: str | None
    backed_up: bool
    transports: tuple[str, ...]
    created_at: str
    last_used_at: str | None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "WebAuthnCredential":
        return cls(
            id=data["id"],
            principal_id=data["principalId"],
            device_name=data.get("deviceName"),
            backed_up=data.get("backedUp", False),
            transports=tuple(data.get("transports", [])),
            created_at=data["createdAt"],
            last_used_at=data.get("lastUsedAt"),
        )


@dataclass(frozen=True)
class ListWebAuthnCredentialsResponse:
    credentials: tuple[WebAuthnCredential, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListWebAuthnCredentialsResponse":
        return cls(
            credentials=tuple(
                WebAuthnCredential.from_dict(c)
                for c in data.get("credentials", [])
            ),
        )


# ─── Verifiable Credentials ─────────────────────────────────────────────────


@dataclass(frozen=True)
class VerifiableCredentialRecord:
    id: str
    grant_id: str
    credential_type: str
    format: str
    credential: str
    status: str
    issued_at: str
    expires_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "VerifiableCredentialRecord":
        return cls(
            id=data["id"],
            grant_id=data["grantId"],
            credential_type=data["credentialType"],
            format=data["format"],
            credential=data["credential"],
            status=data["status"],
            issued_at=data["issuedAt"],
            expires_at=data["expiresAt"],
        )


@dataclass
class ListCredentialsParams:
    grant_id: str | None = None
    principal_id: str | None = None
    status: str | None = None

    def to_query(self) -> dict[str, str]:
        result: dict[str, str] = {}
        if self.grant_id is not None:
            result["grantId"] = self.grant_id
        if self.principal_id is not None:
            result["principalId"] = self.principal_id
        if self.status is not None:
            result["status"] = self.status
        return result


@dataclass(frozen=True)
class ListCredentialsResponse:
    credentials: tuple[VerifiableCredentialRecord, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ListCredentialsResponse":
        return cls(
            credentials=tuple(
                VerifiableCredentialRecord.from_dict(c)
                for c in data.get("credentials", [])
            ),
        )


@dataclass(frozen=True)
class VCVerificationResult:
    valid: bool
    vc_id: str | None = None
    payload: dict[str, Any] | None = None
    revoked: bool | None = None
    expired: bool | None = None
    error: str | None = None
    webauthn_verified: bool | None = None
    # Deprecated compatibility fields; current API values live under payload.
    credential_type: str | None = None
    issuer: str | None = None
    subject: dict[str, Any] | None = None
    expires_at: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "VCVerificationResult":
        return cls(
            valid=data["valid"],
            vc_id=data.get("vcId"),
            payload=data.get("payload"),
            revoked=data.get("revoked"),
            expired=data.get("expired"),
            error=data.get("error"),
            webauthn_verified=data.get("webauthnVerified"),
            credential_type=data.get("credentialType"),
            issuer=data.get("issuer"),
            subject=data.get("subject"),
            expires_at=data.get("expiresAt"),
        )


# ─── SD-JWT Presentation ─────────────────────────────────────────────────────


@dataclass
class SDJWTPresentParams:
    sd_jwt: str
    nonce: str | None = None
    audience: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {"sdJwt": self.sd_jwt}
        if self.nonce is not None:
            body["nonce"] = self.nonce
        if self.audience is not None:
            body["audience"] = self.audience
        return body


@dataclass
class SDJWTPresentResult:
    valid: bool
    disclosed_claims: dict[str, Any] | None = None
    error: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SDJWTPresentResult":
        return cls(
            valid=data["valid"],
            disclosed_claims=data.get("disclosedClaims"),
            error=data.get("error"),
        )


# ─── Developer Settings ──────────────────────────────────────────────────────


@dataclass
class UpdateDeveloperSettingsParams:
    fido_required: bool | None = None
    fido_rp_name: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if self.fido_required is not None:
            body["fidoRequired"] = self.fido_required
        if self.fido_rp_name is not None:
            body["fidoRpName"] = self.fido_rp_name
        return body


@dataclass(frozen=True)
class UpdateDeveloperSettingsResponse:
    updated: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "UpdateDeveloperSettingsResponse":
        return cls(updated=data["updated"])


# ─── Passports (MPP Agent Identity) ─────────────────────────────────────────


@dataclass(frozen=True)
class MaxTransactionAmount:
    amount: float
    currency: str

    def to_dict(self) -> dict[str, Any]:
        return {"amount": self.amount, "currency": self.currency}

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "MaxTransactionAmount":
        return cls(amount=data["amount"], currency=data["currency"])


@dataclass
class IssuePassportParams:
    agent_id: str
    grant_id: str
    allowed_mpp_categories: list[str]
    max_transaction_amount: MaxTransactionAmount
    payment_rails: list[str] | None = None
    expires_in: str | None = None
    parent_passport_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "agentId": self.agent_id,
            "grantId": self.grant_id,
            "allowedMPPCategories": self.allowed_mpp_categories,
            "maxTransactionAmount": self.max_transaction_amount.to_dict(),
        }
        if self.payment_rails is not None:
            body["paymentRails"] = self.payment_rails
        if self.expires_in is not None:
            body["expiresIn"] = self.expires_in
        if self.parent_passport_id is not None:
            body["parentPassportId"] = self.parent_passport_id
        return body


@dataclass(frozen=True)
class IssuedPassportResponse:
    passport_id: str
    credential: dict[str, Any]
    encoded_credential: str
    expires_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "IssuedPassportResponse":
        return cls(
            passport_id=data["passportId"],
            credential=data.get("credential", {}),
            encoded_credential=data.get("encodedCredential", ""),
            expires_at=data["expiresAt"],
        )


@dataclass(frozen=True)
class GetPassportResponse:
    status: str
    raw: dict[str, Any]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "GetPassportResponse":
        return cls(
            status=data["status"],
            raw=data,
        )


@dataclass(frozen=True)
class RevokePassportResponse:
    revoked: bool
    revoked_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "RevokePassportResponse":
        return cls(
            revoked=data["revoked"],
            revoked_at=data["revokedAt"],
        )


@dataclass
class ListPassportsParams:
    agent_id: str | None = None
    grant_id: str | None = None
    status: str | None = None

    def to_query(self) -> dict[str, str]:
        result: dict[str, str] = {}
        if self.agent_id is not None:
            result["agentId"] = self.agent_id
        if self.grant_id is not None:
            result["grantId"] = self.grant_id
        if self.status is not None:
            result["status"] = self.status
        return result


@dataclass(frozen=True)
class ListPassportsResponse:
    passports: tuple[IssuedPassportResponse, ...]

    @classmethod
    def from_list(cls, data: list[dict[str, Any]]) -> "ListPassportsResponse":
        return cls(
            passports=tuple(
                IssuedPassportResponse.from_dict(p) for p in data
            ),
        )


# ─── DPDP (Digital Personal Data Protection Act 2023) ─────────────────────────
#
# Shapes follow the auth-service /v1/dpdp routes. A field a route does not send
# is optional here, so decoding never raises KeyError on a real response.

ConsentRecordStatus = Literal["active", "withdrawn", "erased", "expired"]
"""Consent record lifecycle."""

GrievanceStatus = Literal["submitted", "in_review", "resolved", "rejected"]
"""Grievance lifecycle: submitted -> in_review -> resolved | rejected."""

DpdpExportType = Literal["dpdp-audit", "gdpr-article-15", "eu-ai-act-conformance"]

DpdpExportStatus = Literal["complete", "expired"]
"""``complete`` on GET; an expired export answers 410 GONE instead."""


class DpdpPurpose(TypedDict):
    """A processing purpose: ``{"code": ..., "description": ...}``."""

    code: str
    description: str


class _DpdpConsentProofRequired(TypedDict):
    type: str
    """``"JWS-EdDSA"``."""
    alg: str
    """``"EdDSA"``."""
    kid: str | None
    proofJwt: str
    jwksUri: str
    signedAt: str


class DpdpConsentProof(_DpdpConsentProofRequired, total=False):
    """Detached EdDSA proof over a consent record, returned only by create."""

    keyPersistence: Literal["persistent", "ephemeral"]
    """``"persistent"`` when the signing key comes from the server's
    configuration; ``"ephemeral"`` when it was generated in-process, so the
    proof cannot be verified on another instance or after a restart. Absent
    from older servers."""


class _GrievanceOfficerRequired(TypedDict):
    name: str
    email: str


class DpdpGrievanceOfficer(_GrievanceOfficerRequired, total=False):
    phone: str


class _ErasureRetainedRequired(TypedDict):
    category: str
    reason: str


class ErasureRetainedCategory(_ErasureRetainedRequired, total=False):
    """Data an erasure kept, and why. ``count`` is absent for uncounted categories."""

    count: int


def _purposes_to_json(
    purposes: Sequence[DpdpPurpose | Mapping[str, str]],
) -> list[dict[str, str]]:
    return [{"code": p["code"], "description": p["description"]} for p in purposes]


def _purposes_from_json(value: Any) -> list[DpdpPurpose] | None:
    if value is None:
        return None
    return [
        DpdpPurpose(code=p.get("code", ""), description=p.get("description", ""))
        for p in value
    ]


@dataclass
class CreateConsentRecordParams:
    grant_id: str
    data_principal_id: str
    purposes: Sequence[DpdpPurpose | Mapping[str, str]]
    consent_notice_id: str
    processing_expires_at: str
    consent_notice_version: str | None = None
    """Notice version to bind; the server uses the latest version when omitted."""

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "grantId": self.grant_id,
            "dataPrincipalId": self.data_principal_id,
            "purposes": _purposes_to_json(self.purposes),
            "consentNoticeId": self.consent_notice_id,
            "processingExpiresAt": self.processing_expires_at,
        }
        if self.consent_notice_version is not None:
            body["consentNoticeVersion"] = self.consent_notice_version
        return body


@dataclass(frozen=True)
class ConsentRecord:
    """A consent record.

    ``consent_proof`` and ``consent_notice_hash`` are only returned by create;
    create in turn omits ``purposes``, ``scopes``, ``consent_given_at`` and
    ``data_fiduciary_name``.
    """

    record_id: str
    grant_id: str
    data_principal_id: str
    status: ConsentRecordStatus
    consent_notice_hash: str | None = None
    consent_proof: DpdpConsentProof | None = None
    processing_expires_at: str | None = None
    retention_until: str | None = None
    data_fiduciary_name: str | None = None
    purposes: list[DpdpPurpose] | None = None
    scopes: list[str] | None = None
    consent_notice_id: str | None = None
    consent_given_at: str | None = None
    access_count: int = 0
    last_accessed_at: str | None = None
    withdrawn_at: str | None = None
    withdrawn_reason: str | None = None
    created_at: str | None = None
    consent_notice_version: str | None = None
    """``None`` on records written before notice versions were tracked."""
    erased_at: str | None = None

    @classmethod
    def from_dict(
        cls, data: dict[str, Any], default_data_principal_id: str = ""
    ) -> ConsentRecord:
        principal = data.get("dataPrincipalId")
        return cls(
            record_id=data["recordId"],
            grant_id=data.get("grantId", ""),
            data_principal_id=(
                principal if isinstance(principal, str) else default_data_principal_id
            ),
            status=data["status"],
            consent_notice_hash=data.get("consentNoticeHash"),
            consent_proof=data.get("consentProof"),
            processing_expires_at=data.get("processingExpiresAt"),
            retention_until=data.get("retentionUntil"),
            data_fiduciary_name=data.get("dataFiduciaryName"),
            purposes=_purposes_from_json(data.get("purposes")),
            scopes=data.get("scopes"),
            consent_notice_id=data.get("consentNoticeId"),
            consent_given_at=data.get("consentGivenAt"),
            access_count=data.get("accessCount") or 0,
            last_accessed_at=data.get("lastAccessedAt"),
            withdrawn_at=data.get("withdrawnAt"),
            withdrawn_reason=data.get("withdrawnReason"),
            created_at=data.get("createdAt"),
            consent_notice_version=data.get("consentNoticeVersion"),
            erased_at=data.get("erasedAt"),
        )


@dataclass(frozen=True)
class ListConsentRecordsResponse:
    records: tuple[ConsentRecord, ...]
    total_records: int
    next_cursor: str | None = None
    """Pass as ``cursor`` for the next page; ``None`` on the last page."""

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ListConsentRecordsResponse:
        return cls(
            records=tuple(
                ConsentRecord.from_dict(r) for r in data.get("records", [])
            ),
            total_records=data.get("totalRecords", 0),
            next_cursor=data.get("nextCursor"),
        )


@dataclass(frozen=True)
class WithdrawConsentResponse:
    record_id: str
    status: str
    withdrawn_at: str
    grant_revoked: bool
    data_deleted: bool
    """Always ``False``: see ``data_deletion_requested``."""
    data_deletion_requested: bool = False

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> WithdrawConsentResponse:
        return cls(
            record_id=data["recordId"],
            status=data["status"],
            withdrawn_at=data.get("withdrawnAt", ""),
            grant_revoked=data.get("grantRevoked", False),
            data_deleted=data.get("dataDeleted", False),
            data_deletion_requested=data.get("dataDeletionRequested", False),
        )


@dataclass(frozen=True)
class PrincipalRecordsResponse:
    data_principal_id: str
    records: tuple[ConsentRecord, ...]
    total_records: int
    next_cursor: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PrincipalRecordsResponse:
        principal = data.get("dataPrincipalId", "")
        return cls(
            data_principal_id=principal,
            # Older servers omit the per-record dataPrincipalId; it is the
            # top-level one.
            records=tuple(
                ConsentRecord.from_dict(r, default_data_principal_id=principal)
                for r in data.get("records", [])
            ),
            total_records=data.get("totalRecords", 0),
            next_cursor=data.get("nextCursor"),
        )


@dataclass(frozen=True)
class ErasureResponse:
    """The result of an erasure (DPDP Act s.12), which completes synchronously."""

    request_id: str
    data_principal_id: str
    status: str
    records_erased: int
    grants_revoked: int
    submitted_at: str
    expected_completion_by: str
    """Deprecated: equal to ``completed_at``."""
    delegated_grants_revoked: int = 0
    grievances_redacted: int = 0
    exports_deleted: int = 0
    retained: tuple[ErasureRetainedCategory, ...] = ()
    completed_at: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ErasureResponse:
        completed_at = data.get("completedAt")
        return cls(
            request_id=data["requestId"],
            data_principal_id=data.get("dataPrincipalId", ""),
            status=data["status"],
            records_erased=data.get("recordsErased", 0),
            grants_revoked=data.get("grantsRevoked", 0),
            submitted_at=data.get("submittedAt", ""),
            expected_completion_by=data.get("expectedCompletionBy") or completed_at or "",
            delegated_grants_revoked=data.get("delegatedGrantsRevoked", 0),
            grievances_redacted=data.get("grievancesRedacted", 0),
            exports_deleted=data.get("exportsDeleted", 0),
            retained=tuple(data.get("retained") or ()),
            completed_at=completed_at,
        )


@dataclass
class CreateConsentNoticeParams:
    notice_id: str
    version: str
    title: str
    content: str
    purposes: Sequence[DpdpPurpose | Mapping[str, str]]
    language: str | None = None
    data_fiduciary_contact: str | None = None
    grievance_officer: DpdpGrievanceOfficer | Mapping[str, str] | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "noticeId": self.notice_id,
            "version": self.version,
            "title": self.title,
            "content": self.content,
            "purposes": _purposes_to_json(self.purposes),
        }
        if self.language is not None:
            body["language"] = self.language
        if self.data_fiduciary_contact is not None:
            body["dataFiduciaryContact"] = self.data_fiduciary_contact
        if self.grievance_officer is not None:
            body["grievanceOfficer"] = dict(self.grievance_officer)
        return body


@dataclass(frozen=True)
class ConsentNotice:
    """The result of registering a consent notice version."""

    id: str
    notice_id: str
    version: str
    language: str
    content_hash: str
    created_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ConsentNotice:
        return cls(
            id=data["id"],
            notice_id=data["noticeId"],
            version=data["version"],
            language=data.get("language", "en"),
            content_hash=data.get("contentHash", ""),
            created_at=data.get("createdAt", ""),
        )


@dataclass(frozen=True)
class ConsentNoticeSummary:
    id: str
    notice_id: str
    version: str
    language: str
    title: str
    content_hash: str
    created_at: str

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ConsentNoticeSummary:
        return cls(
            id=data["id"],
            notice_id=data["noticeId"],
            version=data["version"],
            language=data.get("language", "en"),
            title=data.get("title", ""),
            content_hash=data.get("contentHash", ""),
            created_at=data.get("createdAt", ""),
        )


@dataclass(frozen=True)
class ListConsentNoticesResponse:
    notices: tuple[ConsentNoticeSummary, ...]
    next_cursor: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ListConsentNoticesResponse:
        return cls(
            notices=tuple(
                ConsentNoticeSummary.from_dict(n) for n in data.get("notices", [])
            ),
            next_cursor=data.get("nextCursor"),
        )


@dataclass(frozen=True)
class ConsentNoticeVersion:
    id: str
    version: str
    language: str
    title: str
    content: str
    purposes: list[DpdpPurpose]
    content_hash: str
    created_at: str
    data_fiduciary_contact: str | None = None
    grievance_officer: DpdpGrievanceOfficer | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ConsentNoticeVersion:
        return cls(
            id=data["id"],
            version=data["version"],
            language=data.get("language", "en"),
            title=data.get("title", ""),
            content=data.get("content", ""),
            purposes=_purposes_from_json(data.get("purposes")) or [],
            content_hash=data.get("contentHash", ""),
            created_at=data.get("createdAt", ""),
            data_fiduciary_contact=data.get("dataFiduciaryContact"),
            grievance_officer=data.get("grievanceOfficer"),
        )


@dataclass(frozen=True)
class ConsentNoticeDetail:
    """Every version of a consent notice, newest first."""

    notice_id: str
    versions: tuple[ConsentNoticeVersion, ...]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ConsentNoticeDetail:
        return cls(
            notice_id=data["noticeId"],
            versions=tuple(
                ConsentNoticeVersion.from_dict(v) for v in data.get("versions", [])
            ),
        )


@dataclass
class FileGrievanceParams:
    data_principal_id: str
    type: str
    """Free text up to 128 characters, e.g. ``consent-violation``,
    ``data-breach``, ``unauthorized-processing``."""
    description: str
    record_id: str | None = None
    evidence: dict[str, Any] | None = None
    response_period_days: int | None = None
    """1..90 days; the server default is 7 (a product default, not statutory)."""

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "dataPrincipalId": self.data_principal_id,
            "type": self.type,
            "description": self.description,
        }
        if self.record_id is not None:
            body["recordId"] = self.record_id
        if self.evidence is not None:
            body["evidence"] = self.evidence
        if self.response_period_days is not None:
            body["responsePeriodDays"] = self.response_period_days
        return body


@dataclass(frozen=True)
class Grievance:
    """A grievance. List items omit ``description`` and ``evidence``; the file
    response (202) also omits ``data_principal_id``."""

    grievance_id: str
    status: GrievanceStatus
    type: str | None = None
    reference_number: str | None = None
    data_principal_id: str | None = None
    record_id: str | None = None
    description: str | None = None
    evidence: dict[str, Any] | None = None
    expected_resolution_by: str | None = None
    resolved_at: str | None = None
    resolution: str | None = None
    created_at: str | None = None
    response_period_days: int | None = None
    updated_at: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Grievance:
        return cls(
            grievance_id=data["grievanceId"],
            status=data["status"],
            type=data.get("type"),
            reference_number=data.get("referenceNumber"),
            data_principal_id=data.get("dataPrincipalId"),
            record_id=data.get("recordId"),
            description=data.get("description"),
            evidence=data.get("evidence"),
            expected_resolution_by=data.get("expectedResolutionBy"),
            resolved_at=data.get("resolvedAt"),
            resolution=data.get("resolution"),
            created_at=data.get("createdAt"),
            response_period_days=data.get("responsePeriodDays"),
            updated_at=data.get("updatedAt"),
        )


@dataclass(frozen=True)
class ListGrievancesResponse:
    grievances: tuple[Grievance, ...]
    next_cursor: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ListGrievancesResponse:
        return cls(
            grievances=tuple(Grievance.from_dict(g) for g in data.get("grievances", [])),
            next_cursor=data.get("nextCursor"),
        )


@dataclass
class CreateExportParams:
    type: DpdpExportType
    date_from: str
    """ISO date-time. A bare YYYY-MM-DD means 00:00Z of that day."""
    date_to: str
    """ISO date-time. Send an end-of-day time to include the whole last day."""
    format: str | None = None
    """Only ``json`` is produced."""
    include_action_log: bool | None = None
    include_consent_records: bool | None = None
    data_principal_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "type": self.type,
            "dateFrom": self.date_from,
            "dateTo": self.date_to,
        }
        if self.format is not None:
            body["format"] = self.format
        if self.include_action_log is not None:
            body["includeActionLog"] = self.include_action_log
        if self.include_consent_records is not None:
            body["includeConsentRecords"] = self.include_consent_records
        if self.data_principal_id is not None:
            body["dataPrincipalId"] = self.data_principal_id
        return body


@dataclass(frozen=True)
class ComplianceExport:
    """A compliance export. ``status``, ``date_from`` and ``date_to`` are only
    returned by GET; create returns no status."""

    export_id: str
    type: DpdpExportType
    status: DpdpExportStatus | None = None
    format: str | None = None
    record_count: int = 0
    data: dict[str, Any] | None = None
    date_from: str | None = None
    date_to: str | None = None
    expires_at: str | None = None
    created_at: str | None = None
    truncated: bool | None = None
    """True when the audit log hit ``audit_log_limit`` and was cut off."""
    audit_log_limit: int | None = None
    data_principal_id: str | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ComplianceExport:
        return cls(
            export_id=data["exportId"],
            type=data["type"],
            status=data.get("status"),
            format=data.get("format"),
            record_count=data.get("recordCount", 0),
            data=data.get("data"),
            date_from=data.get("dateFrom"),
            date_to=data.get("dateTo"),
            expires_at=data.get("expiresAt"),
            created_at=data.get("createdAt"),
            truncated=data.get("truncated"),
            audit_log_limit=data.get("auditLogLimit"),
            data_principal_id=data.get("dataPrincipalId"),
        )


DpdpExport = ComplianceExport
"""Alias matching the TypeScript SDK name."""
