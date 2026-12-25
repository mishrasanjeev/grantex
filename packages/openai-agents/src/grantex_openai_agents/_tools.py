from __future__ import annotations

import asyncio
import inspect
from functools import wraps
from typing import Any, Callable

from grantex import GrantexTokenError, VerifiedGrant, VerifyGrantTokenOptions, verify_grant_token

from ._jwt import decode_jwt_payload

DEFAULT_JWKS_URI = "https://api.grantex.dev/.well-known/jwks.json"


def create_grantex_tool(
    *,
    name: str,
    description: str,
    grant_token: str,
    required_scope: str,
    func: Callable[..., Any],
    jwks_uri: str = DEFAULT_JWKS_URI,
    issuer: str | None = None,
    issuer_did: str | None = None,
    audience: str | None = None,
    clock_tolerance: int = 0,
    current_authority: Callable[[str], VerifiedGrant] | None = None,
    expected_principal_id: str | None = None,
    expected_agent_did: str | None = None,
) -> Any:
    """Create an OpenAI Agents SDK tool with Grantex scope enforcement.

    Uses the ``@function_tool`` decorator from the ``agents`` package to
    register ``func`` as a tool, after verifying that the grant token
    contains the required scope. Supports both synchronous and ``async def``
    tool callables without blocking the event loop on verification.

    Raises:
        PermissionError: if the grant token does not contain the required scope.
        ImportError: if ``agents`` is not installed.
    """
    from agents import function_tool  # type: ignore[import-not-found]

    verify_options = VerifyGrantTokenOptions(
        jwks_uri=jwks_uri,
        issuer=issuer,
        issuer_did=issuer_did,
        audience=audience,
        clock_tolerance=clock_tolerance,
        current_authority=current_authority,
        expected_principal_id=expected_principal_id,
        expected_agent_did=expected_agent_did,
    )

    def _verify_required_scope() -> None:
        try:
            grant = verify_grant_token(
                grant_token,
                verify_options,
            )
        except GrantexTokenError as exc:
            raise ValueError(f"Could not verify grant_token: {exc}") from exc
        scopes = list(grant.scopes)
        if required_scope not in scopes:
            raise PermissionError(
                f"Grant token is missing required scope '{required_scope}'. "
                f"Granted scopes: {scopes}"
            )

    _verify_required_scope()

    # Preserve the callable's signature so the Agents SDK can build a strict
    # JSON schema instead of treating the tool as an unbounded **kwargs object.
    if inspect.iscoroutinefunction(func):
        @wraps(func)
        async def _async_wrapper(*args: Any, **kwargs: Any) -> Any:
            await asyncio.to_thread(_verify_required_scope)
            return await func(*args, **kwargs)

        _async_wrapper.__name__ = name
        _async_wrapper.__doc__ = description
        return function_tool(_async_wrapper)

    @wraps(func)
    def _wrapper(*args: Any, **kwargs: Any) -> Any:
        _verify_required_scope()
        return func(*args, **kwargs)

    _wrapper.__name__ = name
    _wrapper.__doc__ = description

    return function_tool(_wrapper)


def get_tool_scopes(grant_token: str) -> list[str]:
    """Return the scopes embedded in a grant token (offline, no network call)."""
    payload = decode_jwt_payload(grant_token)
    scp = payload.get("scp")
    scope = payload.get("scope")
    is_pre_06 = "urn:grantex:grant" not in payload and scp is not None
    if not is_pre_06 and isinstance(scope, str):
        return [item for item in scope.split(" ") if item]
    if isinstance(scp, list) and all(isinstance(item, str) for item in scp):
        return list(scp)
    if isinstance(scope, str):
        return [item for item in scope.split(" ") if item]
    return []
