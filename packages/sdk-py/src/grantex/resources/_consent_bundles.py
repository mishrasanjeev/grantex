from __future__ import annotations

from typing import Any
from urllib.parse import quote, urlencode

from .._http import HttpClient


class ConsentBundlesClient:
    """Offline consent bundles and signed offline audit sync."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def create(self, params: dict[str, Any]) -> dict[str, Any]:
        """Issue an offline consent bundle (POST /v1/consent-bundles)."""
        return dict(self._http.post("/v1/consent-bundles", params, retry=False))

    def list(
        self,
        *,
        agent_id: str | None = None,
        user_id: str | None = None,
        status: str | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        """List consent bundles (GET /v1/consent-bundles)."""
        params: dict[str, str] = {}
        if agent_id is not None:
            params["agentId"] = agent_id
        if user_id is not None:
            params["userId"] = user_id
        if status is not None:
            params["status"] = status
        if limit is not None:
            params["limit"] = str(limit)
        qs = f"?{urlencode(params)}" if params else ""
        return dict(self._http.get(f"/v1/consent-bundles{qs}"))

    def get(self, bundle_id: str) -> dict[str, Any]:
        """Get a consent bundle by ID (GET /v1/consent-bundles/:bundleId)."""
        return dict(self._http.get(f"/v1/consent-bundles/{quote(bundle_id, safe='')}"))

    def get_audit(self, bundle_id: str) -> dict[str, Any]:
        """Read synced offline audit entries for a consent bundle."""
        return dict(self._http.get(f"/v1/consent-bundles/{quote(bundle_id, safe='')}/audit"))

    def get_revocation_status(self, bundle_id: str) -> dict[str, Any]:
        """Check revocation status for a consent bundle."""
        return dict(
            self._http.get(f"/v1/consent-bundles/{quote(bundle_id, safe='')}/revocation-status")
        )

    def refresh(self, bundle_id: str) -> dict[str, Any]:
        """Refresh a consent bundle checkpoint."""
        return dict(
            self._http.post(
                f"/v1/consent-bundles/{quote(bundle_id, safe='')}/refresh",
                {},
                retry=False,
            )
        )

    def revoke(self, bundle_id: str) -> dict[str, Any]:
        """Revoke a consent bundle."""
        return dict(
            self._http.post(
                f"/v1/consent-bundles/{quote(bundle_id, safe='')}/revoke",
                {},
                retry=False,
            )
        )

    def offline_audit_sync(self, params: dict[str, Any]) -> dict[str, Any]:
        """Upload signed offline audit entries (POST /v1/audit/offline-sync)."""
        return dict(self._http.post("/v1/audit/offline-sync", params, retry=False))
