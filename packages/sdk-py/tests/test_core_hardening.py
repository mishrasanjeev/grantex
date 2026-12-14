from __future__ import annotations

import asyncio
import base64
import json
import time
from typing import Any

import httpx
import jwt
import pytest
import respx
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm

from grantex import Grantex, GrantexTokenError, Permission, ToolManifest, VerifyGrantTokenOptions, verify_grant_token
from grantex._fastapi import _header_decision_grants
from grantex._http import _parse_rate_limit_headers
from grantex._verify import GRANT_CLAIM, _build_payload, clear_jwks_cache
from grantex.caps import Reservation
from grantex.decisions import DecisionAction, DecisionGrantError, verify_decision_grant
from grantex.denials import CapSubReason, DecisionSubReason, DenialReason
from grantex.oacp import check_oacp_mandate_chain, create_oacp_status_list_fetcher
from grantex._types import AllocateBudgetParams


def _base_claims(**extra: Any) -> dict[str, Any]:
    now = int(time.time())
    claims: dict[str, Any] = {
        "iss": "https://issuer.example",
        "sub": "user_01",
        "jti": "tok_01",
        "iat": now - 10,
        "exp": now + 3600,
        "scope": "tool:payments:write",
        GRANT_CLAIM: {
            "agent_did": "did:grantex:ag_01",
            "developer_id": "dev_01",
            "grant_id": "grnt_01",
        },
    }
    claims.update(extra)
    return claims


def test_build_payload_rejects_non_array_auth_details_excess_depth_and_null_aliases() -> None:
    with pytest.raises(GrantexTokenError, match="authorization_details must be an array"):
        _build_payload(_base_claims(authorization_details={"type": "bad"}))

    with pytest.raises(GrantexTokenError, match="maximum delegation depth 10"):
        _build_payload(
            _base_claims(
                **{
                    GRANT_CLAIM: {
                        "agent_did": "did:grantex:ag_01",
                        "developer_id": "dev_01",
                        "grant_id": "grnt_01",
                        "delegation_depth": 11,
                    }
                }
            )
        )

    for alias in ("agt", "dev", "grnt", "parentAgt", "parentGrnt", "delegationDepth"):
        with pytest.raises(GrantexTokenError, match="must not be null"):
            _build_payload(_base_claims(**{alias: None}))


@respx.mock
def test_verify_rejects_wrong_typ_and_1024_bit_rsa_key() -> None:
    clear_jwks_cache()
    key_2048 = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk_2048 = json.loads(RSAAlgorithm.to_jwk(key_2048.public_key()))
    jwk_2048.update({"kid": "k-2048", "use": "sig", "alg": "RS256"})
    short_modulus = bytes([0x80]) + b"\x00" * 126 + bytes([0x01])
    jwk_1024 = {
        "kty": "RSA",
        "kid": "k-1024",
        "use": "sig",
        "alg": "RS256",
        "n": base64.urlsafe_b64encode(short_modulus).rstrip(b"=").decode(),
        "e": "AQAB",
    }

    jwks_uri = "https://issuer.example/.well-known/jwks.json"
    respx.get(jwks_uri).mock(return_value=httpx.Response(200, json={"keys": [jwk_2048, jwk_1024]}))

    wrong_typ = jwt.encode(_base_claims(), key_2048, algorithm="RS256", headers={"kid": "k-2048", "typ": "decision+jwt"})
    with pytest.raises(GrantexTokenError, match="typ"):
        verify_grant_token(wrong_typ, VerifyGrantTokenOptions(jwks_uri=jwks_uri))

    hdr = base64.urlsafe_b64encode(json.dumps({"alg": "RS256", "kid": "k-1024", "typ": "at+jwt"}).encode()).rstrip(b"=").decode()
    pay = base64.urlsafe_b64encode(json.dumps(_base_claims()).encode()).rstrip(b"=").decode()
    sig = base64.urlsafe_b64encode(b"\x01" * 128).rstrip(b"=").decode()
    weak_token = f"{hdr}.{pay}.{sig}"
    with pytest.raises(GrantexTokenError, match="at least 2048 bits"):
        verify_grant_token(weak_token, VerifyGrantTokenOptions(jwks_uri=jwks_uri))


@respx.mock
def test_enforce_rejects_negative_amount_and_catches_unexpected_meter_errors() -> None:
    clear_jwks_cache()
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = json.loads(RSAAlgorithm.to_jwk(key.public_key()))
    jwk.update({"kid": "k-enf", "use": "sig", "alg": "RS256"})
    respx.get("https://api.example/.well-known/jwks.json").mock(
        return_value=httpx.Response(200, json={"keys": [jwk]})
    )

    class BrokenMeter:
        def reserve(self, tenant_id: str, limits: Any) -> Reservation:
            raise RuntimeError("boom")

        def usage(self, tenant_id: str, limits: Any) -> Any:
            raise RuntimeError("boom")

        def refund_unsent(self, reservation: Reservation) -> None:
            return None

    token = jwt.encode(
        _base_claims(iss="https://issuer-custom.example", scope="tool:payments:write:capped:50"),
        key,
        algorithm="RS256",
        headers={"kid": "k-enf", "typ": "at+jwt"},
    )
    client = Grantex(
        api_key="gx_test",
        base_url="https://api.example",
        issuer="https://issuer-custom.example",
        revocation_check="offline",
        caps_meter=BrokenMeter(),
    )
    client.load_manifest(
        ToolManifest.from_dict(
            {
                "connector": "payments",
                "tools": {"pay": {"permission": Permission.WRITE, "caps": {"per_hour": 10}}},
            }
        )
    )

    neg = client.enforce(grant_token=token, connector="payments", tool="pay", amount=-1)
    assert not neg.allowed
    assert neg.reason_code == DenialReason.CAP_EXCEEDED
    assert neg.sub_reason == CapSubReason.INVALID_AMOUNT

    meter_err = client.enforce(grant_token=token, connector="payments", tool="pay", amount=10)
    assert not meter_err.allowed
    assert meter_err.reason_code == DenialReason.CAP_EXCEEDED
    assert meter_err.sub_reason == CapSubReason.METER_UNAVAILABLE


def test_http_date_retry_after_and_repeated_decision_headers() -> None:
    headers = httpx.Headers(
        {
            "x-ratelimit-limit": "100",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": "1700000000",
            "retry-after": "Wed, 21 Oct 2037 07:28:00 GMT",
        }
    )
    rl = _parse_rate_limit_headers(headers)
    assert rl is not None
    assert rl.retry_after is not None and rl.retry_after >= 0

    class MultiHeaders:
        def getlist(self, name: str) -> list[str]:
            return ["dgnt_one", "dgnt_two, dgnt_three"] if name == "grantex-decision-grant" else []

    class DummyRequest:
        headers = MultiHeaders()

    assert list(_header_decision_grants(DummyRequest())) == ["dgnt_one", "dgnt_two", "dgnt_three"]


@respx.mock
def test_non_idempotent_posts_do_not_retry_on_503() -> None:
    client = Grantex(api_key="gx_test", base_url="https://api.example", max_retries=2)
    endpoints = [
        ("POST", "https://api.example/v1/keys/rotate", lambda: client.rotate_key()),
        (
            "POST",
            "https://api.example/v1/grants/delegate",
            lambda: client.grants.delegate(parent_grant_token="t", sub_agent_id="ag", scopes=["a:read"]),
        ),
        (
            "POST",
            "https://api.example/v1/webhooks",
            lambda: client.webhooks.create(url="https://merchant.example/h", events=["grant.created"]),
        ),
        (
            "POST",
            "https://api.example/v1/audit/log",
            lambda: client.audit.log(
                agent_id="ag", agent_did="did:grantex:ag", grant_id="g", principal_id="u", action="x.y"
            ),
        ),
        (
            "POST",
            "https://api.example/v1/budget/allocate",
            lambda: client.budgets.allocate(AllocateBudgetParams(grant_id="g", initial_budget=100.0)),
        ),
    ]
    for method, url, call in endpoints:
        route = respx.request(method, url).mock(return_value=httpx.Response(503, json={"message": "busy"}))
        with pytest.raises(Exception):
            call()
        assert route.call_count == 1


@respx.mock
def test_decision_grant_rejects_enc_jwk_and_future_nbf() -> None:
    clear_jwks_cache()
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    enc_jwk = json.loads(RSAAlgorithm.to_jwk(key.public_key()))
    enc_jwk.update({"kid": "k-enc", "use": "enc", "alg": "RS256"})
    sig_jwk = json.loads(RSAAlgorithm.to_jwk(key.public_key()))
    sig_jwk.update({"kid": "k-sig", "use": "sig", "alg": "RS256"})
    jwks_uri = "https://dec.example/.well-known/jwks.json"
    respx.get(jwks_uri).mock(return_value=httpx.Response(200, json={"keys": [enc_jwk, sig_jwk]}))

    now = 1_750_000_000
    action = DecisionAction(case_id="case-1", action="case_decision", decision="approve", subject="gb:00000001")
    action_hash = action.action_hash()

    def make_tok(kid: str, nbf: int) -> str:
        return jwt.encode(
            {
                "iss": "https://dec.example",
                "aud": "urn:grantex:decision",
                "sub": "approver_1",
                "dev": "dev_1",
                "jti": "dgnt_01HXYZ0123456789ABCDEFGHJK",
                "idp": "idp",
                "approver_auth": "oidc",
                "amr": ["mfa"],
                "auth_time": now - 30,
                "action": action.to_dict(),
                "action_hash": action_hash,
                "connector": "acme_kyb",
                "case_version": "v1",
                "dwell_ms": 5000,
                "dwell_source": "server",
                "decision_request": "dreq_1",
                "memo_hash": action_hash,
                "policy_score_hash": action_hash,
                "iat": now - 10,
                "nbf": nbf,
                "exp": now + 300,
            },
            key,
            algorithm="RS256",
            headers={"kid": kid, "typ": "decision+jwt"},
        )

    with pytest.raises(DecisionGrantError) as exc_enc:
        verify_decision_grant(make_tok("k-enc", now - 5), action, "v1", jwks_uri=jwks_uri, issuer="https://dec.example", now=now)
    assert exc_enc.value.sub_reason == DecisionSubReason.MALFORMED

    verified = verify_decision_grant(
        make_tok("k-sig", now - 5), action, "v1", jwks_uri=jwks_uri, issuer="https://dec.example", now=now
    )
    assert verified.jti == "dgnt_01HXYZ0123456789ABCDEFGHJK"

    with pytest.raises(DecisionGrantError) as exc_nbf:
        verify_decision_grant(
            make_tok("k-sig", now + 120), action, "v1", jwks_uri=jwks_uri, issuer="https://dec.example", now=now
        )
    assert exc_nbf.value.sub_reason == DecisionSubReason.MALFORMED


def test_oacp_fetcher_prefix_encoded_separator_invalidate_and_mandate_bool_guard() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        payload = base64.urlsafe_b64encode(
            json.dumps({"ttl": 300, "exp": int(time.time()) + 600}).encode()
        ).decode().rstrip("=")
        return httpx.Response(200, text=f"hdr.{payload}.sig", headers={"content-type": "application/statuslist+jwt"})

    async def _exercise() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            fetcher = create_oacp_status_list_fetcher(["https://issuer.example/status/oacp"], client=client)
            with pytest.raises(ValueError, match="outside"):
                await fetcher("https://issuer.example/status/oacp-evil/lst_1")
            with pytest.raises(ValueError, match="encoded path separators"):
                await fetcher("https://issuer.example/status/oacp/a%2fb")

            await fetcher("https://issuer.example/status/oacp/lst_1")
            await fetcher("https://issuer.example/status/oacp/lst_1")
            assert calls == 1
            fetcher.invalidate("https://issuer.example/status/oacp/lst_1")
            await fetcher("https://issuer.example/status/oacp/lst_1")
            assert calls == 2

    asyncio.run(_exercise())

    # Python bool is a subclass of int; mandate chain must reject booleans as amounts.
    intent = {
        "tenant_id": "t1", "merchant_id": "m1", "sub": "u1", "buyer_agent_id": "a1",
        "consent_ref": "c1", "iss": "https://issuer.example", "jti": "im_1", "exp": 2000,
        "presence": "human_present",
        "intent": {"max_amount": {"currency": "USD", "value": 100}, "merchants": ["m1"]},
    }
    cart = {
        "tenant_id": "t1", "merchant_id": "m1", "sub": "u1", "buyer_agent_id": "a1",
        "consent_ref": "c1", "iss": "https://issuer.example", "jti": "cm_1", "exp": 1900,
        "presence": "human_present", "intent_mandate_jti": "im_1",
        "cart": {"total": {"currency": "USD", "value": True}},
    }
    assert check_oacp_mandate_chain(intent=intent, cart=cart) == "mandate_chain_mismatch"
