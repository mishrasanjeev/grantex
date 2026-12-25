from __future__ import annotations

import threading
import time
from typing import Any

import pytest

from grantex import _verify


def test_get_jwks_singleflight_coalesces_concurrent_misses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _verify.clear_jwks_cache()
    calls = 0
    calls_lock = threading.Lock()
    release_download = threading.Event()
    started = threading.Event()

    def slow_download(_uri: str) -> list[dict[str, Any]]:
        nonlocal calls
        with calls_lock:
            calls += 1
        started.set()
        release_download.wait(timeout=2.0)
        return [{"kty": "RSA", "kid": "k1"}]

    monkeypatch.setattr(_verify, "_download_jwks", slow_download)

    results: list[list[dict[str, Any]]] = []
    errors: list[BaseException] = []
    out_lock = threading.Lock()

    def worker() -> None:
        try:
            entry = _verify._get_jwks("https://issuer.example/.well-known/jwks.json")
            with out_lock:
                results.append(entry.keys)
        except BaseException as exc:  # pragma: no cover - defensive
            with out_lock:
                errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for t in threads:
        t.start()
    assert started.wait(timeout=2.0)
    time.sleep(0.05)
    release_download.set()
    for t in threads:
        t.join(timeout=3.0)

    assert not errors
    assert len(results) == 8
    assert calls == 1


def test_get_jwks_swr_refreshes_in_background_after_80_percent_ttl(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _verify.clear_jwks_cache()
    version = 0
    refreshed = threading.Event()

    def download(_uri: str) -> list[dict[str, Any]]:
        nonlocal version
        version += 1
        if version == 2:
            refreshed.set()
        return [{"kty": "RSA", "kid": f"k{version}"}]

    monkeypatch.setattr(_verify, "_download_jwks", download)

    now = [1000.0]
    monkeypatch.setattr(_verify.time, "monotonic", lambda: now[0])

    first = _verify._get_jwks("https://issuer.example/.well-known/jwks.json")
    assert first.keys[0]["kid"] == "k1"

    # Past 80% of 600s TTL (480s), return cached immediately and refresh in background.
    now[0] = 1500.0
    second = _verify._get_jwks("https://issuer.example/.well-known/jwks.json")
    assert second.keys[0]["kid"] == "k1"
    assert refreshed.wait(timeout=2.0)

    # Wait briefly for cache write to complete, then verify updated key is served.
    deadline = time.time() + 1.0
    while time.time() < deadline:
        third = _verify._get_jwks("https://issuer.example/.well-known/jwks.json")
        if third.keys[0]["kid"] == "k2":
            break
        time.sleep(0.01)
    assert third.keys[0]["kid"] == "k2"
