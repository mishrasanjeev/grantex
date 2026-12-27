from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx
import pytest

from grantex import (
    AsyncAuditBuffer,
    AsyncGrantex,
    AsyncHttpClient,
    AuthorizeParams,
    ExchangeTokenParams,
    GrantexApiError,
    LogAuditParams,
)
from grantex.manifest import EnforceResult


def test_async_grantex_non_idempotent_posts_never_retry() -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.method} {request.url.path}")
        if request.url.path in ("/v1/authorize", "/v1/token"):
            return httpx.Response(503, json={"message": "temporarily unavailable"})
        return httpx.Response(200, json={"status": "healthy"})

    async def _run() -> None:
        transport = httpx.MockTransport(handler)
        async with AsyncGrantex(
            api_key="gx_test_key",
            base_url="https://api.example.test",
            max_retries=3,
            transport=transport,
        ) as client:
            with pytest.raises(GrantexApiError) as exc_info:
                await client.authorize(
                    AuthorizeParams(agent_id="ag_1", user_id="usr_1", scopes=["read"])
                )
            assert exc_info.value.status_code == 503

            with pytest.raises(GrantexApiError) as tok_exc:
                await client.exchange_token(
                    ExchangeTokenParams(code="code_1", agent_id="ag_1")
                )
            assert tok_exc.value.status_code == 503

    asyncio.run(_run())
    assert calls == ["POST /v1/authorize", "POST /v1/token"]


def test_async_grantex_verify_grants_and_audit_buffer() -> None:
    audit_payloads: list[dict[str, Any]] = []
    verify_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal verify_calls
        if request.url.path == "/v1/tokens/verify":
            verify_calls += 1
            if verify_calls == 1:
                return httpx.Response(503, json={"message": "retryable"})
            return httpx.Response(
                200,
                json={
                    "valid": True,
                    "grantId": "grnt_1",
                    "scopes": ["data:read"],
                    "principal": "usr_1",
                    "agent": "did:grantex:ag_1",
                },
            )
        if request.url.path == "/v1/grants":
            return httpx.Response(
                200,
                json={"grants": [], "total": 0, "page": 1, "pageSize": 20},
            )
        if request.url.path == "/v1/audit/log":
            audit_payloads.append(json.loads(request.content.decode("utf-8")))
            return httpx.Response(
                201,
                json={
                    "entryId": "aud_1",
                    "agentId": "ag_1",
                    "agentDid": "did:grantex:ag_1",
                    "grantId": "grnt_1",
                    "principalId": "usr_1",
                    "action": "tool.run",
                    "status": "success",
                    "hash": "h",
                    "timestamp": "2026-12-25T00:00:00Z",
                },
            )
        return httpx.Response(404, json={"message": "not found"})

    async def _run() -> None:
        transport = httpx.MockTransport(handler)
        async with AsyncGrantex(
            api_key="gx_test_key",
            base_url="https://api.example.test",
            max_retries=2,
            audit_buffer_size=2,
            transport=transport,
        ) as client:
            verified = await client.verify_token("jwt.token.val")
            assert verified.valid is True
            assert verify_calls == 2

            grants = await client.list_grants()
            assert grants.grants == ()

            for i in range(4):
                client.enqueue_audit(
                    LogAuditParams(
                        agent_id="ag_1",
                        agent_did="did:grantex:ag_1",
                        grant_id="grnt_1",
                        principal_id="usr_1",
                        action=f"tool.{i}",
                    )
                )
            await client.audit_buffer.flush()
            assert client.audit_buffer.pending == 0
            assert client.audit_buffer.dropped == 2

    asyncio.run(_run())
    assert [p["action"] for p in audit_payloads] == ["tool.2", "tool.3"]


def test_async_grantex_wrap_tool_supports_async_and_sync_tools(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    async def _run() -> None:
        transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"status": "ok"}))
        async with AsyncGrantex(
            api_key="gx_test_key",
            base_url="https://api.example.test",
            transport=transport,
        ) as client:
            async def fake_enforce(**kwargs: Any) -> EnforceResult:
                calls.append(f"{kwargs['connector']}:{kwargs['tool']}:{kwargs['grant_token']}")
                if kwargs["grant_token"] == "expired":
                    return EnforceResult(allowed=False, reason="token expired")
                if kwargs["tool"] == "forbidden":
                    return EnforceResult(allowed=False, reason="scope denied")
                return EnforceResult(allowed=True, reason="")

            monkeypatch.setattr(client, "enforce", fake_enforce)

            tokens = iter(["expired", "fresh"])

            async def async_tool(q: str) -> str:
                await asyncio.sleep(0)
                return f"async:{q}"

            wrapped_async = client.wrap_tool(
                async_tool,
                connector="crm",
                tool_name="search",
                grant_token=lambda: next(tokens),
            )
            assert await wrapped_async(q="acme") == "async:acme"
            assert calls == ["crm:search:expired", "crm:search:fresh"]

            def sync_tool(x: int) -> int:
                return x * 2

            wrapped_sync = client.wrap_tool(
                sync_tool,
                connector="crm",
                tool_name="calc",
                grant_token="fresh",
            )
            assert await wrapped_sync(x=21) == 42

            denied = client.wrap_tool(
                async_tool,
                connector="crm",
                tool_name="forbidden",
                grant_token="fresh",
            )
            with pytest.raises(PermissionError, match="Grantex scope denied"):
                await denied(q="blocked")

    asyncio.run(_run())


def test_async_audit_buffer_rejects_non_positive_max_size() -> None:
    async def _run() -> None:
        http = AsyncHttpClient("https://api.example.test", "gx_key")
        try:
            with pytest.raises(ValueError, match="max_size"):
                AsyncAuditBuffer(http, max_size=0)
        finally:
            await http.aclose()

    asyncio.run(_run())


def test_async_grantex_agents_delegation_and_principal_session() -> None:
    from grantex import CreatePrincipalSessionParams

    calls: list[tuple[str, str, dict[str, Any] | None]] = []
    mock_agent = {
        "agentId": "ag_async_1",
        "did": "did:grantex:ag_async_1",
        "name": "async-agent",
        "description": "desc",
        "scopes": ["tool:erp:read:list_invoices"],
        "status": "active",
        "developerId": "dev_1",
        "createdAt": "2026-12-27T00:00:00Z",
        "updatedAt": "2026-12-27T00:00:00Z",
    }

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        calls.append((request.method, request.url.path, body))
        if request.method == "POST" and request.url.path == "/v1/agents":
            return httpx.Response(201, json=mock_agent)
        if request.method == "GET" and request.url.path == "/v1/agents/ag_async_1":
            return httpx.Response(200, json=mock_agent)
        if request.method == "PATCH" and request.url.path == "/v1/agents/ag_async_1":
            return httpx.Response(200, json={**mock_agent, "scopes": body["scopes"]})
        if request.method == "POST" and request.url.path == "/v1/grants/delegate":
            return httpx.Response(
                201,
                json={
                    "grantToken": "tok_delegated",
                    "grantId": "grnt_del_1",
                    "expiresAt": "2026-12-27T08:00:00Z",
                },
            )
        if request.method == "POST" and request.url.path == "/v1/principal-sessions":
            return httpx.Response(
                201,
                json={
                    "sessionToken": "ps_tok",
                    "dashboardUrl": "https://portal.example.test/sessions/1",
                    "expiresAt": "2026-12-27T01:00:00Z",
                },
            )
        return httpx.Response(404, json={"message": "not found"})

    async def _run() -> None:
        async with AsyncGrantex(
            api_key="gx_test_key",
            base_url="https://api.example.test",
            transport=httpx.MockTransport(handler),
        ) as client:
            reg = await client.register_agent(
                name="async-agent",
                scopes=["tool:erp:read:list_invoices"],
                description="desc",
            )
            assert reg.id == "ag_async_1"

            got = await client.get_agent("ag_async_1")
            assert got.did == "did:grantex:ag_async_1"

            upd = await client.update_agent(
                "ag_async_1",
                scopes=["tool:erp:read:list_invoices", "tool:erp:write:post_entry"],
            )
            assert len(upd.scopes) == 2

            delegated = await client.delegate_grant(
                parent_grant_token="parent_jwt",
                sub_agent_id="ag_async_1",
                scopes=["tool:erp:read:list_invoices"],
                expires_in="8h",
            )
            assert delegated["grantId"] == "grnt_del_1"

            session = await client.create_principal_session(
                CreatePrincipalSessionParams(principal_id="usr_1", expires_in="30m")
            )
            assert session.dashboard_url == "https://portal.example.test/sessions/1"

    asyncio.run(_run())
    assert [f"{m} {p}" for m, p, _ in calls] == [
        "POST /v1/agents",
        "GET /v1/agents/ag_async_1",
        "PATCH /v1/agents/ag_async_1",
        "POST /v1/grants/delegate",
        "POST /v1/principal-sessions",
    ]

