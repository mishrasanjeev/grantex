from __future__ import annotations

from typing import Any
from urllib.parse import quote, unquote, urlencode

from .._http import HttpClient


class RegistryClient:
    """Trust registry and organization lookup operations."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def lookup_org(self, org_did: str) -> dict[str, Any]:
        """Look up an organization trust record by DID (GET /v1/trust-registry/:orgDID)."""
        return dict(self._http.get(f"/v1/trust-registry/{quote(org_did, safe='')}"))

    def list_trust_records(self) -> dict[str, Any]:
        """List legacy trust registry records (GET /v1/trust-registry)."""
        return dict(self._http.get("/v1/trust-registry"))

    def list_orgs(
        self,
        *,
        q: str | None = None,
        verified: bool | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> dict[str, Any]:
        """Search or list public registry organizations (GET /v1/registry/orgs)."""
        params: dict[str, str] = {}
        if q is not None:
            params["q"] = q
        if verified is not None:
            params["verified"] = str(verified).lower()
        if limit is not None:
            params["limit"] = str(limit)
        if offset is not None:
            params["offset"] = str(offset)
        qs = f"?{urlencode(params)}" if params else ""
        return dict(self._http.get(f"/v1/registry/orgs{qs}"))

    def get_org(self, did: str) -> dict[str, Any]:
        """Get full public registry detail for an organization DID (GET /v1/registry/orgs/:did)."""
        return dict(self._http.get(f"/v1/registry/orgs/{quote(did, safe='')}"))

    def register_org(self, params: dict[str, Any]) -> dict[str, Any]:
        """Register an organization in the public registry (POST /v1/registry/orgs)."""
        return dict(self._http.post("/v1/registry/orgs", params, retry=False))

    def verify_dns(self, domain_or_did: str) -> dict[str, Any]:
        """Trigger DNS TXT verification for a domain or did:web:<domain>."""
        domain = (
            unquote(domain_or_did[len("did:web:") :].split(":", 1)[0])
            if domain_or_did.startswith("did:web:")
            else domain_or_did
        )
        return dict(self._http.post("/v1/trust-registry/verify-dns", {"domain": domain}, retry=False))

    def verify_org_dns(self, org_id: str) -> dict[str, Any]:
        """Trigger DNS TXT verification for a registered organization ID."""
        return dict(
            self._http.post(
                f"/v1/registry/orgs/{quote(org_id, safe='')}/verify-dns",
                {},
                retry=False,
            )
        )
