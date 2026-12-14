"""FastAPI dependency-injection helpers for Grantex grant token verification."""

from typing import Any, Callable, Optional

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from grantex import GrantexTokenError, VerifiedGrant, VerifyGrantTokenOptions, verify_grant_token

from ._errors import ErrorCode, GrantexFastAPIError


def _extract_bearer_token(request: Request) -> Optional[str]:
    """Extract a Bearer token from the Authorization header."""
    header = request.headers.get("authorization")
    if not header:
        return None
    parts = header.split(" ", 1)
    if len(parts) != 2 or parts[0] != "Bearer":
        return None
    return parts[1]


class GrantexAuth:
    """Factory that produces FastAPI dependencies for Grantex token verification.

    Usage::

        from grantex_fastapi import GrantexAuth

        grantex = GrantexAuth(
            jwks_uri="https://api.grantex.dev/.well-known/jwks.json",
        )

        @app.get("/api/calendar")
        async def calendar(grant: VerifiedGrant = Depends(grantex)):
            return {"principalId": grant.principal_id, "scopes": grant.scopes}

    The instance is callable, so you can use ``Depends(grantex)`` directly.
    It can also produce scope-checking sub-dependencies via
    ``Depends(grantex.scopes("calendar:read"))``.
    """

    def __init__(
        self,
        jwks_uri: str,
        *,
        clock_tolerance: int = 0,
        audience: Optional[str] = None,
        issuer: Optional[str] = None,
        issuer_did: Optional[str] = None,
        bounded_jwks_fetch: bool = False,
        legacy_claims: bool = True,
        algorithms: Optional[list[str]] = None,
        proof_jkt: Optional[str] = None,
        require_proof_of_possession: bool = False,
        token_extractor: Optional[Callable[[Request], Optional[str]]] = None,
        current_authority: Optional[Callable[[str], VerifiedGrant]] = None,
        expected_principal_id: Optional[str] = None,
        expected_agent_did: Optional[str] = None,
    ) -> None:
        self._jwks_uri = jwks_uri
        self._clock_tolerance = clock_tolerance
        self._audience = audience
        self._issuer = issuer
        self._issuer_did = issuer_did
        self._bounded_jwks_fetch = bounded_jwks_fetch
        self._legacy_claims = legacy_claims
        self._algorithms = algorithms
        self._proof_jkt = proof_jkt
        self._require_proof_of_possession = require_proof_of_possession
        self._token_extractor = token_extractor
        self._current_authority = current_authority
        self._expected_principal_id = expected_principal_id
        self._expected_agent_did = expected_agent_did

    async def __call__(self, request: Request) -> VerifiedGrant:
        """FastAPI dependency that verifies the grant token and returns a VerifiedGrant."""
        return await self._verify_async(request)

    async def _verify_async(self, request: Request) -> VerifiedGrant:
        """Run the synchronous verifier in a worker thread.

        ``verify_grant_token`` uses a blocking ``httpx`` JWKS fetch (cached,
        but a miss still blocks); running it inline would stall the event
        loop for every request on the app.
        """
        return await run_in_threadpool(self._verify, request)

    def _verify(self, request: Request) -> VerifiedGrant:
        """Core verification logic shared by __call__ and scopes()."""
        if self._token_extractor is not None:
            token = self._token_extractor(request)
        else:
            token = _extract_bearer_token(request)

        if not token:
            raise GrantexFastAPIError(
                "TOKEN_MISSING",
                'No grant token found. Send a Grantex JWT in the Authorization header as "Bearer <token>".',
                401,
            )

        opts = VerifyGrantTokenOptions(
            jwks_uri=self._jwks_uri,
            clock_tolerance=self._clock_tolerance,
            audience=self._audience,
            issuer=self._issuer,
            issuer_did=self._issuer_did,
            bounded_jwks_fetch=self._bounded_jwks_fetch,
            legacy_claims=self._legacy_claims,
            algorithms=self._algorithms,
            proof_jkt=self._proof_jkt,
            require_proof_of_possession=self._require_proof_of_possession,
            current_authority=self._current_authority,
            expected_principal_id=self._expected_principal_id,
            expected_agent_did=self._expected_agent_did,
        )

        try:
            return verify_grant_token(token, opts)
        except GrantexTokenError as exc:
            msg = str(exc)
            is_expired = "expired" in msg.lower() or "expiration" in msg.lower() or '"exp" claim' in msg.lower()
            code: ErrorCode = "TOKEN_EXPIRED" if is_expired else "TOKEN_INVALID"
            raise GrantexFastAPIError(code, msg, 401) from exc

    def scopes(self, *required_scopes: str) -> Callable[..., Any]:
        """Return a dependency that verifies the token AND checks scopes.

        Usage::

            @app.get("/api/calendar")
            async def calendar(grant: VerifiedGrant = Depends(grantex.scopes("calendar:read"))):
                ...

            # Multiple scopes — all required
            @app.post("/api/email/send")
            async def send(grant: VerifiedGrant = Depends(grantex.scopes("email:read", "email:send"))):
                ...
        """
        parent = self

        async def _dependency(request: Request) -> VerifiedGrant:
            grant = await parent._verify_async(request)
            missing = [s for s in required_scopes if s not in grant.scopes]
            if missing:
                raise GrantexFastAPIError(
                    "SCOPE_INSUFFICIENT",
                    f"Grant token is missing required scopes: {', '.join(missing)}",
                    403,
                )
            return grant

        return _dependency


def require_scopes(grant: VerifiedGrant, *scopes: str) -> None:
    """Standalone scope check — call inside a route handler.

    Usage::

        @app.get("/api/data")
        async def data(grant: VerifiedGrant = Depends(grantex)):
            require_scopes(grant, "data:read")
            ...
    """
    missing = [s for s in scopes if s not in grant.scopes]
    if missing:
        raise GrantexFastAPIError(
            "SCOPE_INSUFFICIENT",
            f"Grant token is missing required scopes: {', '.join(missing)}",
            403,
        )


def grantex_exception_handler(request: Request, exc: GrantexFastAPIError) -> JSONResponse:
    """Default exception handler for GrantexFastAPIError.

    Register with::

        app.add_exception_handler(GrantexFastAPIError, grantex_exception_handler)
    """
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": exc.code, "message": str(exc)},
    )
