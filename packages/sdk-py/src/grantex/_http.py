from __future__ import annotations

import random
import time
from typing import Any

import httpx

from ._errors import GrantexApiError, GrantexAuthError, GrantexNetworkError
from ._types import RateLimit

_SDK_VERSION = "0.10.0"
_DEFAULT_TIMEOUT = 30.0
_DEFAULT_MAX_RETRIES = 3
_RETRY_BASE_DELAY = 0.5  # seconds
_RETRY_MAX_DELAY = 10.0  # seconds
_RETRY_AFTER_MAX_DELAY = 120.0  # seconds
_RETRYABLE_STATUS_CODES = frozenset({429, 502, 503, 504})


def _parse_rate_limit_headers(headers: httpx.Headers) -> RateLimit | None:
    limit = headers.get("x-ratelimit-limit")
    remaining = headers.get("x-ratelimit-remaining")
    reset = headers.get("x-ratelimit-reset")

    if limit is None or remaining is None or reset is None:
        return None

    try:
        limit_val = int(limit)
        remaining_val = int(remaining)
        reset_val = int(reset)
    except ValueError:
        return None

    retry_after_val: int | None = None
    retry_after_raw = headers.get("retry-after")
    if retry_after_raw is not None:
        parsed_ra = _parse_retry_after(headers)
        if parsed_ra is not None:
            retry_after_val = int(parsed_ra)

    return RateLimit(
        limit=limit_val,
        remaining=remaining_val,
        reset=reset_val,
        retry_after=retry_after_val,
    )


class HttpClient:
    """Thin wrapper around httpx.Client with Grantex authentication."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        timeout: float = _DEFAULT_TIMEOUT,
        max_retries: int = _DEFAULT_MAX_RETRIES,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._last_rate_limit: RateLimit | None = None
        self._max_retries = max_retries
        self._client = httpx.Client(
            headers={
                "Authorization": f"Bearer {api_key.strip()}",
                "User-Agent": f"grantex-python/{_SDK_VERSION}",
                "Accept": "application/json",
            },
            timeout=timeout,
            follow_redirects=False,
        )

    @property
    def last_rate_limit(self) -> RateLimit | None:
        return self._last_rate_limit

    def get(self, path: str, headers: dict[str, str] | None = None) -> Any:
        return self._request("GET", path, headers=headers)

    def post(
        self,
        path: str,
        body: Any = None,
        headers: dict[str, str] | None = None,
        *,
        retry: bool = True,
    ) -> Any:
        """POST ``body`` to ``path``.

        ``retry=False`` disables transient retries for non-idempotent requests
        that must never be replayed (an authorization-code exchange: a retry
        after a timeout/5xx can burn a single-use code whose first request
        actually committed).
        """
        return self._request("POST", path, body=body, headers=headers, retry=retry)

    def put(self, path: str, body: Any = None, headers: dict[str, str] | None = None) -> Any:
        return self._request("PUT", path, body=body, headers=headers)

    def patch(
        self,
        path: str,
        body: Any = None,
        headers: dict[str, str] | None = None,
        *,
        retry: bool = True,
    ) -> Any:
        """PATCH ``body`` to ``path``; ``retry=False`` sends it exactly once."""
        return self._request("PATCH", path, body=body, headers=headers, retry=retry)

    def delete(self, path: str, headers: dict[str, str] | None = None) -> Any:
        return self._request("DELETE", path, headers=headers)

    def _request(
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
                time.sleep(delay)

            try:
                response = self._client.request(method, url, **kwargs)
            except httpx.TimeoutException as exc:
                last_error = GrantexNetworkError(
                    f"Request timed out: {exc}", cause=exc
                )
                if attempt < max_retries:
                    continue
                raise last_error from exc
            except httpx.RequestError as exc:
                last_error = GrantexNetworkError(
                    f"Network error: {exc}", cause=exc
                )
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

                # Retry on transient status codes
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

        # Should not reach here, but satisfy type checkers
        if last_error is not None:
            raise last_error
        return None  # pragma: no cover

    _pending_retry_after: float | None = None

    def _retry_delay(self, attempt: int, *, retry_after: float | None = None) -> float:
        """Calculate retry delay with exponential backoff and jitter."""
        if retry_after is not None:
            return min(max(0.0, retry_after), _RETRY_AFTER_MAX_DELAY)
        # Back-compat fallback for tests mutating _pending_retry_after directly.
        if self._pending_retry_after is not None:
            delay = self._pending_retry_after
            self._pending_retry_after = None
            return min(max(0.0, delay), _RETRY_AFTER_MAX_DELAY)
        # Exponential backoff with jitter
        exponential = _RETRY_BASE_DELAY * (2 ** attempt)
        jitter = random.random() * _RETRY_BASE_DELAY
        return float(min(exponential + jitter, _RETRY_MAX_DELAY))

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> HttpClient:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()


def _parse_retry_after(headers: httpx.Headers) -> float | None:
    """Parse Retry-After header value into seconds."""
    value = headers.get("retry-after")
    if value is None:
        return None
    try:
        return float(value)
    except ValueError:
        pass
    # Try parsing as HTTP-date (RFC 7231)
    from email.utils import parsedate_to_datetime
    try:
        dt = parsedate_to_datetime(value)
        delta = dt.timestamp() - time.time()
        return max(0.0, delta)
    except (ValueError, TypeError):
        return None


def _extract_request_id(body: Any) -> str | None:
    """Request id from an error body such as ``{message, code, requestId}``;
    the ``x-request-id`` header wins when both are present."""
    if isinstance(body, dict) and isinstance(body.get("requestId"), str):
        return str(body["requestId"])
    return None


def _extract_error_code(body: Any) -> str | None:
    if isinstance(body, dict) and isinstance(body.get("code"), str):
        return str(body["code"])
    if isinstance(body, dict) and isinstance(body.get("error"), dict):
        error = body["error"]
        if isinstance(error.get("code"), str):
            return str(error["code"])
    return None


def _extract_error_message(body: Any, status: int) -> str:
    if isinstance(body, dict):
        if isinstance(body.get("message"), str):
            return str(body["message"])
        if isinstance(body.get("error"), str):
            return str(body["error"])
        if isinstance(body.get("error"), dict):
            error = body["error"]
            if isinstance(error.get("message"), str):
                return str(error["message"])
    return f"HTTP {status}"
