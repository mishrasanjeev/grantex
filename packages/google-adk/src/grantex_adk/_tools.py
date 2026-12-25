from __future__ import annotations

import asyncio
import inspect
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
) -> Callable[..., Any]:
    """Create a Google ADK-compatible tool function with Grantex scope enforcement.

    Google ADK uses plain functions with docstrings as tools — no decorator or
    base class required. This factory verifies the grant token contains the
    required scope, then returns a wrapper function with the correct
    ``__name__`` and ``__doc__`` for ADK to discover. Supports both sync and
    ``async def`` callables without blocking the event loop on verification.

    Raises:
        PermissionError: if the grant token does not contain the required scope.
    """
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

    if inspect.iscoroutinefunction(func):
        async def _async_wrapper(**kwargs: Any) -> Any:
            await asyncio.to_thread(_verify_required_scope)
            return await func(**kwargs)

        _async_wrapper.__name__ = name
        _async_wrapper.__doc__ = description
        return _async_wrapper

    def _wrapper(**kwargs: Any) -> Any:
        _verify_required_scope()
        return func(**kwargs)

    _wrapper.__name__ = name
    _wrapper.__doc__ = description
    return _wrapper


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
