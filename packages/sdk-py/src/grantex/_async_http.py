from __future__ import annotations

import asyncio
import random
from typing import Any

import httpx

from ._errors import GrantexApiError, GrantexAuthError, GrantexNetworkError
from ._http import (
    _DEFAULT_MAX_RETRIES,
    _DEFAULT_TIMEOUT,
    _RETRY_AFTER_MAX_DELAY,
    _RETRY_BASE_DELAY,
    _RETRY_MAX_DELAY,
    _RETRYABLE_STATUS_CODES,
    _SDK_VERSION,
    _extract_error_code,
    _extract_error_message,
    _extract_request_id,
    _parse_rate_limit_headers,
    _parse_retry_after,
)
from ._types import RateLimit


class AsyncHttpClient:
    """Native async HTTP client backed by ``httpx.AsyncClient``."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        timeout: float = _DEFAULT_TIMEOUT,
        max_retries: int = _DEFAULT_MAX_RETRIES,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._last_rate_limit: RateLimit | None = None
        self._max_retries = max_retries
        self._client = httpx.AsyncClient(
            headers={
                "Authorization": f"Bearer {api_key.strip()}",
                "User-Agent": f"grantex-python/{_SDK_VERSION}",
                "Accept": "application/json",
            },
            timeout=timeout,
            follow_redirects=False,
            transport=transport,
        )

    @property
    def last_rate_limit(self) -> RateLimit | None:
        return self._last_rate_limit

    async def get(self, path: str, headers: dict[str, str] | None = None) -> Any:
        return await self._request("GET", path, headers=headers)

    async def post(
        self,
        path: str,
        body: Any = None,
        headers: dict[str, str] | None = None,
        *,
        retry: bool = True,
    ) -> Any:
        return await self._request("POST", path, body=body, headers=headers, retry=retry)

    async def put(self, path: str, body: Any = None, headers: dict[str, str] | None = None) -> Any:
        return await self._request("PUT", path, body=body, headers=headers)

    async def patch(
        self,
        path: str,
        body: Any = None,
        headers: dict[str, str] | None = None,
        *,
        retry: bool = True,
    ) -> Any:
        return await self._request("PATCH", path, body=body, headers=headers, retry=retry)

    async def delete(self, path: str, headers: dict[str, str] | None = None) -> Any:
        return await self._request("DELETE", path, headers=headers)

    async def _request(
        self,
        method: str,
        path: str,
        body: Any = None,
        headers: dict[str, str] | None = None,
        retry: bool = True,
    ) -> Any:
        url = f"{self._base_url}{path}"
        max_retries = self._max_retries if retry else 0
        kwargs: dict[str, Any] = {}
        if body is not None:
            kwargs["json"] = body
        if headers:
            kwargs["headers"] = headers

        last_error: Exception | None = None
        pending_retry_after: float | None = None

        for attempt in range(max_retries + 1):
            if attempt > 0:
                delay = self._retry_delay(attempt - 1, retry_after=pending_retry_after)
                pending_retry_after = None
                await asyncio.sleep(delay)

            try:
                response = await self._client.request(method, url, **kwargs)
            except httpx.TimeoutException as exc:
                last_error = GrantexNetworkError(f"Request timed out: {exc}", cause=exc)
                if attempt < max_retries:
                    continue
                raise last_error from exc
            except httpx.RequestError as exc:
                last_error = GrantexNetworkError(f"Network error: {exc}", cause=exc)
                if attempt < max_retries:
                    continue
                raise last_error from exc

            request_id: str | None = response.headers.get("x-request-id")
            rate_limit = _parse_rate_limit_headers(response.headers)
            self._last_rate_limit = rate_limit

            if not response.is_success:
                body_data: Any = None
                try:
                    body_data = response.json()
                except Exception:
                    body_data = response.text or None

                if response.status_code in _RETRYABLE_STATUS_CODES and attempt < max_retries:
                    pending_retry_after = _parse_retry_after(response.headers)
                    continue

                message = _extract_error_message(body_data, response.status_code)
                error_code = _extract_error_code(body_data)
                if request_id is None:
                    request_id = _extract_request_id(body_data)

                if response.status_code in (401, 403):
                    raise GrantexAuthError(
                        message, response.status_code, body_data, request_id, error_code,
                        rate_limit,
                    )
                raise GrantexApiError(
                    message, response.status_code, body_data, request_id, error_code,
                    rate_limit,
                )

            if response.status_code == 204:
                return None

            return response.json()

        if last_error is not None:
            raise last_error
        return None  # pragma: no cover

    def _retry_delay(self, attempt: int, *, retry_after: float | None = None) -> float:
        if retry_after is not None:
            return min(max(0.0, retry_after), _RETRY_AFTER_MAX_DELAY)
        exponential = _RETRY_BASE_DELAY * (2 ** attempt)
        jitter = random.random() * _RETRY_BASE_DELAY
        return float(min(exponential + jitter, _RETRY_MAX_DELAY))

    async def aclose(self) -> None:
        await self._client.aclose()

    async def __aenter__(self) -> AsyncHttpClient:
        return self

    async def __aexit__(self, *args: object) -> None:
        await self.aclose()
