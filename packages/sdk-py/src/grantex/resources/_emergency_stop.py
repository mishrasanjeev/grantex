from __future__ import annotations

from typing import Any
from urllib.parse import urlencode

from .._http import HttpClient


class EmergencyStopClient:
    """Operator override / emergency stop endpoints."""

    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def stop(
        self,
        *,
        scope_type: str,
        scope_id: str,
        reason: str,
        confirm: str,
        dry_run: bool = False,
        lockout: bool = False,
    ) -> dict[str, Any]:
        """Halt grants under a scope (or simulate blast radius with dry_run=True)."""
        body: dict[str, Any] = {
            "scope": {"type": scope_type, "id": scope_id},
            "reason": reason,
            "confirm": confirm,
            "dryRun": dry_run,
            "lockout": lockout,
        }
        return dict(self._http.post("/v1/emergency-stop", body, retry=False))

    def unfreeze(
        self,
        *,
        scope_type: str,
        scope_id: str,
        reason: str,
        confirm: str,
    ) -> dict[str, Any]:
        """Lift a developer-placed issuance lockout on a scope."""
        body: dict[str, Any] = {
            "scope": {"type": scope_type, "id": scope_id},
            "reason": reason,
            "confirm": confirm,
        }
        return dict(self._http.post("/v1/emergency-stop/unfreeze", body, retry=False))

    def list(
        self,
        *,
        page: int | None = None,
        page_size: int | None = None,
    ) -> dict[str, Any]:
        """List recorded emergency stops and active issuance lockouts."""
        params: dict[str, str] = {}
        if page is not None:
            params["page"] = str(page)
        if page_size is not None:
            params["pageSize"] = str(page_size)
        qs = f"?{urlencode(params)}" if params else ""
        return dict(self._http.get(f"/v1/emergency-stops{qs}"))
