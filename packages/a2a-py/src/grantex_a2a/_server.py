"""A2A server middleware for validating incoming Grantex grant tokens."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Awaitable, Callable, Dict, Mapping

from grantex import GrantexTokenError, VerifyGrantTokenOptions, verify_grant_token
from ._types import A2AAuthMiddlewareOptions, VerifiedGrant


class A2AAuthError(Exception):
    """Error raised when A2A authentication fails."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


def _extract_bearer_token(headers: Mapping[str, str]) -> str:
    auth_header = next(
        (value for name, value in headers.items() if name.lower() == "authorization"),
        None,
    )
    if not auth_header:
        raise A2AAuthError(401, "Missing or invalid Authorization header")
    parts = auth_header.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise A2AAuthError(401, "Missing or invalid Authorization header")
    return parts[1].strip()


def create_a2a_auth_middleware(
    options: A2AAuthMiddlewareOptions,
) -> Callable[[Dict[str, str]], VerifiedGrant]:
    """Create middleware that validates Grantex grant tokens.

    Returns a callable that takes a request headers dict and returns
    a VerifiedGrant, or raises A2AAuthError.

    For async ASGI frameworks (FastAPI/Starlette), prefer
    :func:`create_async_a2a_auth_middleware` so JWKS I/O runs off the event loop.
    """
    required_scopes = options.required_scopes

    def validate(headers: Dict[str, str]) -> VerifiedGrant:
        token = _extract_bearer_token(headers)

        try:
            grant = verify_grant_token(
                token,
                VerifyGrantTokenOptions(
                    jwks_uri=options.jwks_uri,
                    issuer=options.issuer,
                    issuer_did=options.issuer_did,
                    audience=options.audience,
                    clock_tolerance=options.clock_tolerance,
                    required_scopes=required_scopes,
                    current_authority=options.current_authority,
                    expected_principal_id=options.expected_principal_id,
                    expected_agent_did=options.expected_agent_did,
                ),
            )
        except GrantexTokenError as exc:
            if "missing required scopes" in str(exc).lower():
                raise A2AAuthError(403, str(exc)) from exc
            raise A2AAuthError(401, f"Grant token verification failed: {exc}") from exc

        expires_at = datetime.fromtimestamp(
            grant.expires_at,
            tz=timezone.utc,
        ).isoformat()

        return VerifiedGrant(
            grant_id=grant.grant_id,
            agent_did=grant.agent_did,
            principal_id=grant.principal_id,
            developer_id=grant.developer_id,
            scopes=list(grant.scopes),
            expires_at=expires_at,
            delegation_depth=grant.delegation_depth,
        )

    return validate


def create_async_a2a_auth_middleware(
    options: A2AAuthMiddlewareOptions,
) -> Callable[[Mapping[str, str]], Awaitable[VerifiedGrant]]:
    """Create an async ASGI-safe A2A auth validator that offloads JWKS I/O to a worker thread."""
    sync_validate = create_a2a_auth_middleware(options)

    async def validate_async(headers: Mapping[str, str]) -> VerifiedGrant:
        return await asyncio.to_thread(sync_validate, dict(headers))

    return validate_async
