from __future__ import annotations

from typing import Any, Callable, Optional, Type

from grantex import GrantexTokenError, VerifiedGrant, VerifyGrantTokenOptions, verify_grant_token

from ._jwt import decode_jwt_payload

DEFAULT_JWKS_URI = "https://api.grantex.dev/.well-known/jwks.json"


def create_grantex_tool(
    *,
    name: str,
    description: str,
    grant_token: str,
    required_scope: str,
    func: Callable[..., str],
    args_schema: Optional[Any] = None,
    jwks_uri: str = DEFAULT_JWKS_URI,
    issuer: str | None = None,
    issuer_did: str | None = None,
    audience: str | None = None,
    clock_tolerance: int = 0,
    current_authority: Callable[[str], VerifiedGrant] | None = None,
    expected_principal_id: str | None = None,
    expected_agent_did: str | None = None,
) -> Any:
    """Create a CrewAI-compatible tool with Grantex scope enforcement.

    The tool performs an **offline** scope check against the JWT ``scp``
    claim before invoking ``func``.  Pass ``args_schema`` as a Pydantic
    ``BaseModel`` subclass to describe the tool's input; if omitted a
    schema-less tool is created.

    Example::

        from pydantic import BaseModel

        class FetchParams(BaseModel):
            url: str

        tool = create_grantex_tool(
            name="fetch_data",
            description="Fetches data from the given URL.",
            grant_token=token,
            required_scope="data:read",
            func=lambda url: requests.get(url).text,
            args_schema=FetchParams,
        )

    Raises:
        PermissionError: if the grant token does not contain the required scope.
        ImportError: if ``crewai`` is not installed.
    """
    # Lazy import so the package can be imported without crewai installed
    # (useful for testing and environments that only need the type stubs).
    from crewai.tools import BaseTool  # type: ignore[import-not-found]
    from pydantic import BaseModel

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

    # Determine the schema to attach
    effective_schema: Type[BaseModel]
    if args_schema is not None:
        effective_schema = args_schema
    else:
        # Minimal schema that accepts any keyword arguments
        class _EmptySchema(BaseModel):
            pass

        effective_schema = _EmptySchema

    # Capture locals for the dynamic class
    _func = func
    _schema = effective_schema
    _name = name
    _description = description

    class _GrantexTool(BaseTool):  # type: ignore[misc]
        name: str = _name
        description: str = _description
        args_schema: Type[BaseModel] = _schema

        def _run(self, **kwargs: Any) -> Any:
            _verify_required_scope()
            return _func(**kwargs)

        async def _arun(self, **kwargs: Any) -> Any:
            import asyncio
            import inspect

            await asyncio.to_thread(_verify_required_scope)
            if inspect.iscoroutinefunction(_func):
                return await _func(**kwargs)
            return await asyncio.to_thread(_func, **kwargs)

    return _GrantexTool()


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
