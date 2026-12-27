from __future__ import annotations

import asyncio
import inspect
import os
from collections import deque
from typing import Any, Callable, Mapping, Sequence
from urllib.parse import quote

import httpx

from ._async_http import AsyncHttpClient
from ._client import _DEFAULT_BASE_URL, Grantex
from ._types import (
    Agent,
    AuditEntry,
    AuthorizationRequest,
    AuthorizeParams,
    CreatePrincipalSessionParams,
    DelegateParams,
    ExchangeTokenParams,
    ExchangeTokenResponse,
    Grant,
    ListGrantsParams,
    ListGrantsResponse,
    LogAuditParams,
    PrincipalSessionResponse,
    RateLimit,
    VerifiedGrant,
    VerifyGrantTokenOptions,
    VerifyTokenResponse,
)
from ._verify import verify_grant_token
from .manifest import EnforceResult, ToolManifest


class AsyncAuditBuffer:
    """Bounded non-blocking background audit writer for async agent loops.

    Drops the oldest unsent entry if the buffer reaches ``max_size`` so an
    outage on ``POST /v1/audit/log`` never blocks tool execution or exhausts
    process memory. Call ``await flush()`` or ``await aclose()`` on shutdown.
    """

    def __init__(
        self,
        http: AsyncHttpClient,
        *,
        max_size: int = 1000,
    ) -> None:
        if max_size < 1:
            raise ValueError("max_size must be at least 1")
        self._http = http
        self._max_size = max_size
        self._queue: deque[dict[str, Any]] = deque()
        self._dropped = 0
        self._drain_task: asyncio.Task[None] | None = None

    @property
    def dropped(self) -> int:
        return self._dropped

    @property
    def pending(self) -> int:
        return len(self._queue)

    def enqueue(self, params: LogAuditParams) -> None:
        """Schedule an audit log entry without blocking the caller."""
        body: dict[str, Any] = {
            "agentId": params.agent_id,
            "agentDid": params.agent_did,
            "grantId": params.grant_id,
            "principalId": params.principal_id,
            "action": params.action,
        }
        if params.metadata is not None:
            body["metadata"] = params.metadata
        if params.status is not None:
            body["status"] = params.status
        if len(self._queue) >= self._max_size:
            self._queue.popleft()
            self._dropped += 1
        self._queue.append(body)
        self._ensure_drainer()

    def _ensure_drainer(self) -> None:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        if self._drain_task is None or self._drain_task.done():
            self._drain_task = loop.create_task(self._drain())

    async def _drain(self) -> None:
        while self._queue:
            body = self._queue.popleft()
            try:
                await self._http.post("/v1/audit/log", body)
            except Exception:
                # Non-blocking buffer drops failed audit deliveries rather than
                # stalling hot agent loops; dropped counter tracks loss.
                self._dropped += 1

    async def flush(self) -> None:
        """Wait for all queued audit entries to be sent."""
        self._ensure_drainer()
        if self._drain_task is not None:
            await self._drain_task
        if self._queue:
            await self._drain()

    async def aclose(self) -> None:
        await self.flush()


class AsyncGrantex:
    """Native async Grantex client for asyncio-based AI agents.

    Uses ``httpx.AsyncClient`` for all network I/O and offloads CPU/JWKS
    verification work to ``asyncio.to_thread`` so agent event loops are never
    blocked by synchronous HTTP calls or crypto operations.
    """

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str = _DEFAULT_BASE_URL,
        timeout: float = 30.0,
        max_retries: int = 3,
        transport: httpx.AsyncBaseTransport | None = None,
        audit_buffer_size: int = 1000,
    ) -> None:
        resolved_key = api_key or os.environ.get("GRANTEX_API_KEY")
        if not resolved_key:
            raise ValueError(
                "Grantex API key is required. Pass api_key=... or set the GRANTEX_API_KEY environment variable."
            )
        self._api_key = resolved_key
        self._base_url = base_url.rstrip("/")
        self._http = AsyncHttpClient(
            base_url=self._base_url,
            api_key=resolved_key,
            timeout=timeout,
            max_retries=max_retries,
            transport=transport,
        )
        self._audit_buffer = AsyncAuditBuffer(self._http, max_size=audit_buffer_size)
        self._sync_enforcer: Grantex | None = None
        self._manifests: list[ToolManifest] = []

    @property
    def last_rate_limit(self) -> RateLimit | None:
        return self._http.last_rate_limit

    @property
    def audit_buffer(self) -> AsyncAuditBuffer:
        return self._audit_buffer

    def load_manifest(self, manifest: ToolManifest) -> None:
        self._manifests.append(manifest)
        if self._sync_enforcer is not None:
            self._sync_enforcer.load_manifest(manifest)

    def _get_enforcer(self) -> Grantex:
        if self._sync_enforcer is None:
            self._sync_enforcer = Grantex(
                api_key=self._api_key,
                base_url=self._base_url,
            )
            for manifest in self._manifests:
                self._sync_enforcer.load_manifest(manifest)
        return self._sync_enforcer

    async def authorize(self, params: AuthorizeParams) -> AuthorizationRequest:
        body: dict[str, Any] = {
            "agentId": params.agent_id,
            "userId": params.user_id,
            "scopes": params.scopes,
        }
        if params.expires_in is not None:
            body["expiresIn"] = params.expires_in
        if params.redirect_uri is not None:
            body["redirectUri"] = params.redirect_uri
        if params.state is not None:
            body["state"] = params.state
        if params.code_challenge is not None:
            body["codeChallenge"] = params.code_challenge
        if params.code_challenge_method is not None:
            body["codeChallengeMethod"] = params.code_challenge_method
        if params.audience is not None:
            body["audience"] = params.audience
        if params.purpose is not None:
            body["purpose"] = params.purpose
        # Non-idempotent authorization request: never blindly retry on timeout/5xx.
        data = await self._http.post("/v1/authorize", body, retry=False)
        return AuthorizationRequest.from_dict(data)

    async def exchange_token(self, params: ExchangeTokenParams) -> ExchangeTokenResponse:
        body: dict[str, Any] = {
            "code": params.code,
            "agentId": params.agent_id,
        }
        if params.code_verifier is not None:
            body["codeVerifier"] = params.code_verifier
        # Authorization codes are single-use: never retry exchange on timeout/5xx.
        data = await self._http.post("/v1/token", body, retry=False)
        return ExchangeTokenResponse.from_dict(data)

    async def verify_token(self, token: str) -> VerifyTokenResponse:
        data = await self._http.post("/v1/tokens/verify", {"token": token})
        return VerifyTokenResponse.from_dict(data)

    async def revoke_token(self, jti: str) -> None:
        await self._http.post("/v1/tokens/revoke", {"jti": jti})

    async def list_grants(self, params: ListGrantsParams | None = None) -> ListGrantsResponse:
        qs: list[str] = []
        if params is not None:
            if params.agent_id:
                qs.append(f"agentId={quote(params.agent_id, safe='')}")
            if params.principal_id:
                qs.append(f"principalId={quote(params.principal_id, safe='')}")
            if params.status:
                qs.append(f"status={quote(params.status, safe='')}")
            if params.page is not None:
                qs.append(f"page={params.page}")
            if params.page_size is not None:
                qs.append(f"pageSize={params.page_size}")
        path = "/v1/grants" + (f"?{'&'.join(qs)}" if qs else "")
        data = await self._http.get(path)
        return ListGrantsResponse.from_dict(data)

    async def get_grant(self, grant_id: str) -> Grant:
        data = await self._http.get(f"/v1/grants/{quote(grant_id, safe='')}")
        return Grant.from_dict(data)

    async def revoke_grant(self, grant_id: str) -> None:
        await self._http.delete(f"/v1/grants/{quote(grant_id, safe='')}")

    async def register_agent(
        self,
        *,
        name: str,
        scopes: list[str],
        description: str = "",
        redirect_uris: list[str] | None = None,
        resource_servers: list[str] | None = None,
        public_jwk: dict[str, Any] | None = None,
        status: str | None = None,
    ) -> Agent:
        """Register an agent on Grantex without blocking the event loop."""
        body: dict[str, Any] = {
            "name": name,
            "description": description,
            "scopes": list(scopes),
        }
        if status is not None:
            body["status"] = status
        if redirect_uris is not None:
            body["redirectUris"] = list(redirect_uris)
        if resource_servers is not None:
            body["resourceServers"] = list(resource_servers)
        if public_jwk is not None:
            body["publicJwk"] = public_jwk
        data = await self._http.post("/v1/agents", body, retry=False)
        return Agent.from_dict(data)

    async def get_agent(self, agent_id: str) -> Agent:
        """Fetch an agent record asynchronously."""
        data = await self._http.get(f"/v1/agents/{quote(agent_id, safe='')}")
        return Agent.from_dict(data)

    async def update_agent(
        self,
        agent_id: str,
        *,
        name: str | None = None,
        description: str | None = None,
        scopes: list[str] | None = None,
        redirect_uris: list[str] | None = None,
        resource_servers: list[str] | None = None,
        public_jwk: dict[str, Any] | None = None,
        status: str | None = None,
        status_reason: str | None = None,
    ) -> Agent:
        """Update an agent record via PATCH /v1/agents/{id} without blocking the event loop."""
        body: dict[str, Any] = {}
        if status is not None:
            body["status"] = status
        if status_reason is not None:
            body["statusReason"] = status_reason
        if name is not None:
            body["name"] = name
        if description is not None:
            body["description"] = description
        if scopes is not None:
            body["scopes"] = list(scopes)
        if redirect_uris is not None:
            body["redirectUris"] = list(redirect_uris)
        if resource_servers is not None:
            body["resourceServers"] = list(resource_servers)
        if public_jwk is not None:
            body["publicJwk"] = public_jwk
        data = await self._http.patch(f"/v1/agents/{quote(agent_id, safe='')}", body)
        return Agent.from_dict(data)

    async def delegate_grant(
        self,
        *,
        parent_grant_token: str,
        sub_agent_id: str,
        scopes: list[str],
        expires_in: str | None = None,
    ) -> Any:
        """Delegate a subset of scopes to a sub-agent (non-retrying POST)."""
        params = DelegateParams(
            parent_grant_token=parent_grant_token,
            sub_agent_id=sub_agent_id,
            scopes=list(scopes),
            expires_in=expires_in,
        )
        return await self._http.post("/v1/grants/delegate", params.to_dict(), retry=False)

    async def create_principal_session(
        self,
        params: CreatePrincipalSessionParams,
    ) -> PrincipalSessionResponse:
        """Create a principal dashboard session asynchronously."""
        data = await self._http.post("/v1/principal-sessions", params.to_dict(), retry=False)
        return PrincipalSessionResponse.from_dict(data)

    async def log_audit(self, params: LogAuditParams) -> AuditEntry:
        body: dict[str, Any] = {
            "agentId": params.agent_id,
            "agentDid": params.agent_did,
            "grantId": params.grant_id,
            "principalId": params.principal_id,
            "action": params.action,
        }
        if params.metadata is not None:
            body["metadata"] = params.metadata
        if params.status is not None:
            body["status"] = params.status
        data = await self._http.post("/v1/audit/log", body)
        return AuditEntry.from_dict(data)

    def enqueue_audit(self, params: LogAuditParams) -> None:
        """Buffer an audit entry for non-blocking background delivery."""
        self._audit_buffer.enqueue(params)

    async def verify_grant_token(
        self,
        token: str,
        options: VerifyGrantTokenOptions,
    ) -> VerifiedGrant:
        """Verify a grant token without blocking the asyncio event loop."""
        return await asyncio.to_thread(verify_grant_token, token, options)

    async def enforce(
        self,
        *,
        grant_token: str,
        connector: str,
        tool: str,
        amount: Any = None,
        audience: str | None = None,
        case_id: str | None = None,
        cost_components: list[str] | None = None,
        decision_grants: Sequence[str] | None = None,
        arguments: Mapping[str, Any] | None = None,
        case_version: str | None = None,
    ) -> EnforceResult:
        """Evaluate manifest, token, revocation, cap, and decision policy off the event loop."""
        enforcer = self._get_enforcer()
        kwargs: dict[str, Any] = {
            "grant_token": grant_token,
            "connector": connector,
            "tool": tool,
            "amount": amount,
            "case_id": case_id,
            "cost_components": cost_components,
        }
        if audience is not None:
            kwargs["audience"] = audience
        if decision_grants is not None:
            kwargs["decision_grants"] = list(decision_grants)
        if arguments is not None:
            kwargs["arguments"] = arguments
        if case_version is not None:
            kwargs["case_version"] = case_version
        return await asyncio.to_thread(enforcer.enforce, **kwargs)

    def wrap_tool(
        self,
        tool: Any,
        *,
        connector: str,
        tool_name: str,
        grant_token: str | Callable[[], str],
        extract_amount: Callable[[Mapping[str, Any]], Any] | None = None,
    ) -> Any:
        """Wrap a sync/async callable or LangChain tool with non-blocking async enforcement."""
        async_client = self

        def _get_token() -> str:
            return grant_token() if callable(grant_token) else grant_token

        async def _acheck(call_arguments: Mapping[str, Any]) -> None:
            call_amount = extract_amount(call_arguments) if extract_amount is not None else None
            token = _get_token()
            result = await async_client.enforce(
                grant_token=token,
                connector=connector,
                tool=tool_name,
                amount=call_amount,
            )
            if not result.allowed and "expired" in result.reason.lower() and callable(grant_token):
                token = _get_token()
                result = await async_client.enforce(
                    grant_token=token,
                    connector=connector,
                    tool=tool_name,
                    amount=call_amount,
                )
            if not result.allowed:
                raise PermissionError(f"Grantex scope denied: {result.reason}")

        original_arun = getattr(tool, "_arun", None)
        if original_arun is not None:
            async def wrapped_arun(*args: Any, **kwargs: Any) -> Any:
                await _acheck(kwargs)
                return await original_arun(*args, **kwargs)

            tool._arun = wrapped_arun
            return tool

        if callable(tool):
            if inspect.iscoroutinefunction(tool):
                async def wrapped_async_fn(*args: Any, **kwargs: Any) -> Any:
                    await _acheck(kwargs)
                    return await tool(*args, **kwargs)

                return wrapped_async_fn

            async def wrapped_sync_as_async(*args: Any, **kwargs: Any) -> Any:
                await _acheck(kwargs)
                return await asyncio.to_thread(tool, *args, **kwargs)

            return wrapped_sync_as_async

        raise TypeError("tool must be callable or define an _arun method")

    async def health(self) -> dict[str, Any]:
        return dict(await self._http.get("/health"))

    async def livez(self) -> dict[str, Any]:
        return dict(await self._http.get("/livez"))

    async def aclose(self) -> None:
        await self._audit_buffer.aclose()
        await self._http.aclose()
        if self._sync_enforcer is not None:
            self._sync_enforcer.close()
            self._sync_enforcer = None

    async def __aenter__(self) -> AsyncGrantex:
        return self

    async def __aexit__(self, *args: object) -> None:
        await self.aclose()
