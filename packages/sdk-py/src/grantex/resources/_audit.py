from __future__ import annotations

from urllib.parse import quote

from urllib.parse import urlencode

from .._http import HttpClient
from .._types import AuditCheckpoint, AuditEntry, ListAuditParams, ListAuditResponse, LogAuditParams
from typing import Any


class AuditClient:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def log(
        self,
        *,
        agent_id: str,
        agent_did: str,
        grant_id: str,
        principal_id: str,
        action: str,
        metadata: dict[str, Any] | None = None,
        status: str = "success",
    ) -> AuditEntry:
        params = LogAuditParams(
            agent_id=agent_id,
            agent_did=agent_did,
            grant_id=grant_id,
            principal_id=principal_id,
            action=action,
            metadata=metadata,
            status=status,
        )
        data = self._http.post("/v1/audit/log", params.to_dict(), retry=False)
        return AuditEntry.from_dict(data)

    def list(self, params: ListAuditParams | None = None) -> ListAuditResponse:
        qs = _build_query(params.to_dict() if params else {})
        path = f"/v1/audit/entries?{qs}" if qs else "/v1/audit/entries"
        data = self._http.get(path)
        return ListAuditResponse.from_dict(data)

    def get(self, entry_id: str) -> AuditEntry:
        data = self._http.get(f"/v1/audit/{quote(entry_id, safe='')}")
        return AuditEntry.from_dict(data)

    def checkpoint(self) -> AuditCheckpoint:
        data = self._http.post("/v1/audit/checkpoints", retry=False)
        return AuditCheckpoint.from_dict(data)


def _build_query(params: dict[str, object]) -> str:
    filtered = {k: v for k, v in params.items() if v is not None}
    if not filtered:
        return ""
    return urlencode(filtered)
