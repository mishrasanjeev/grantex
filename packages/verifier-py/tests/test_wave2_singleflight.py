# SPDX-License-Identifier: Apache-2.0
"""Wave 2 single-flight coalescing tests for verifier-py registry, manifest, and status list fetches."""

from __future__ import annotations

import threading
import time
from typing import Any

from conftest import ISSUER_LIST_URI, JWKS_URL, MANIFEST_URL, World, tx
from grantex_verifier import verify


def test_concurrent_verifications_coalesce_registry_manifest_and_status_list_fetches(
    world: World,
) -> None:
    orig_fetch = world.fetcher

    def slow_fetch(url: str) -> bytes:
        time.sleep(0.04)
        return orig_fetch(url)

    config = world.config(fetch=slow_fetch)

    results: list[Any] = []
    errors: list[BaseException] = []
    lock = threading.Lock()
    barrier = threading.Barrier(6)

    def worker() -> None:
        try:
            req, passport, grant = world.signed_request()
            barrier.wait(timeout=2.0)
            res = verify(passport, grant, req, tx(), config=config)
            with lock:
                results.append(res)
        except BaseException as exc:  # pragma: no cover - defensive
            with lock:
                errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=5.0)

    assert not errors
    assert len(results) == 6
    assert all(r.ok for r in results)
    assert world.fetcher.calls.count(JWKS_URL) == 1
    assert world.fetcher.calls.count(MANIFEST_URL) == 1
    assert world.fetcher.calls.count(ISSUER_LIST_URI) == 1
