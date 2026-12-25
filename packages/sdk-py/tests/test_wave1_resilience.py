from __future__ import annotations

import asyncio
import time
from types import SimpleNamespace

import httpx
import pytest

from grantex import AuthorizeParams, Grantex, GrantexApiError


def test_non_idempotent_posts_never_retry_on_503() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(503, json={"message": "temporarily unavailable"})

    client = Grantex(api_key="gx_test", base_url="https://api.example.test", max_retries=2)
    client._http._client = httpx.Client(transport=httpx.MockTransport(handler))

    operations = [
        lambda: client.authorize(
            AuthorizeParams(agent_id="ag_1", user_id="usr_1", scopes=["read"])
        ),
        lambda: client.decisions.create_request(
            {
                "case_id": "case_1",
                "action": "payment_approve",
                "decision": "approve",
                "subject": "inv:001",
            },
            connector="erp",
            case_version="v1",
            memo="approve",
            policy_score={"score": 1},
        ),
        lambda: client.commerce.exchange_consent_for_passport({"code": "c1"}),
        lambda: client.commerce.rotate_webhook_source_secret("src_1"),
    ]

    for op in operations:
        calls = 0
        with pytest.raises(GrantexApiError):
            op()
        assert calls == 1


def test_wrap_tool_arun_offloads_sync_enforce_from_event_loop() -> None:
    async def _run() -> None:
        client = Grantex(api_key="gx_test", base_url="https://api.example.test")

        def slow_enforce(**_kwargs):
            time.sleep(0.08)
            return SimpleNamespace(allowed=True, reason="")

        client.enforce = slow_enforce  # type: ignore[method-assign]

        class _FakeAsyncTool:
            async def _arun(self, **kwargs):
                return {"ok": True, **kwargs}

        tool = client.wrap_tool(
            _FakeAsyncTool(),
            connector="erp",
            tool_name="read_ledger",
            grant_token="tok_123",
        )

        ticks = 0

        async def ticker() -> None:
            nonlocal ticks
            for _ in range(4):
                await asyncio.sleep(0.015)
                ticks += 1

        res, _ = await asyncio.gather(tool._arun(limit=5), ticker())
        assert res == {"ok": True, "limit": 5}
        # If _check had blocked the event loop synchronously, ticker could not advance during sleep.
        assert ticks >= 2

    asyncio.run(_run())
