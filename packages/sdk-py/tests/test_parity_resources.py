from __future__ import annotations

import json
import httpx
import respx

from grantex import Grantex, UpdatePolicyParams


@respx.mock
def test_update_policy_params_distinguishes_omitted_vs_explicit_null() -> None:
    omitted = UpdatePolicyParams(name="Renamed")
    assert omitted.to_dict() == {"name": "Renamed"}

    cleared = UpdatePolicyParams(name="Wide", agent_id=None, scopes=None)
    assert cleared.to_dict() == {"name": "Wide", "agentId": None, "scopes": None}


@respx.mock
def test_parity_resources_and_system_endpoints() -> None:
    base = "https://api.example.test"
    client = Grantex(api_key="test-key", base_url=base)

    respx.get(f"{base}/livez").mock(return_value=httpx.Response(200, json={"status": "ok"}))
    respx.get(f"{base}/health").mock(
        return_value=httpx.Response(200, json={"status": "healthy", "database": "ok", "redis": "ok"})
    )
    respx.get(f"{base}/v1/me").mock(return_value=httpx.Response(200, json={"id": "dev_01"}))
    respx.get(f"{base}/v1/sso/enforce").mock(
        return_value=httpx.Response(200, json={"enforce": True, "gracePeriodHours": 24})
    )
    respx.delete(f"{base}/v1/sso/sessions/current").mock(return_value=httpx.Response(204))
    respx.post(f"{base}/v1/dpdp/breaches").mock(return_value=httpx.Response(201, json={"breachId": "br_1"}))
    respx.get(f"{base}/v1/dpdp/breaches/br_1").mock(return_value=httpx.Response(200, json={"breachId": "br_1"}))
    respx.patch(f"{base}/v1/dpdp/breaches/br_1").mock(
        return_value=httpx.Response(200, json={"breachId": "br_1", "status": "initial_intimated"})
    )
    respx.post(f"{base}/v1/dpdp/breaches/br_1/principal-intimations").mock(
        return_value=httpx.Response(201, json={"intimationId": "int_1"})
    )
    respx.get(f"{base}/v1/trust-registry/did%3Aweb%3Aissuer.example").mock(
        return_value=httpx.Response(200, json={"organizationDID": "did:web:issuer.example"})
    )
    verify_route = respx.post(f"{base}/v1/trust-registry/verify-dns").mock(
        return_value=httpx.Response(200, json={"verified": True})
    )
    respx.get(f"{base}/v1/registry/orgs").mock(return_value=httpx.Response(200, json={"data": [], "meta": {}}))
    respx.get(f"{base}/v1/registry/orgs/did%3Aweb%3Aissuer.example").mock(
        return_value=httpx.Response(200, json={"did": "did:web:issuer.example"})
    )
    respx.post(f"{base}/v1/registry/orgs").mock(return_value=httpx.Response(201, json={"id": "org_1"}))
    respx.post(f"{base}/v1/registry/orgs/org_1/verify-dns").mock(
        return_value=httpx.Response(200, json={"verified": True})
    )
    respx.post(f"{base}/v1/consent-bundles").mock(return_value=httpx.Response(201, json={"id": "bnd_1"}))
    respx.get(f"{base}/v1/consent-bundles").mock(return_value=httpx.Response(200, json={"bundles": []}))
    respx.get(f"{base}/v1/consent-bundles/bnd_1").mock(return_value=httpx.Response(200, json={"id": "bnd_1"}))
    respx.get(f"{base}/v1/consent-bundles/bnd_1/audit").mock(return_value=httpx.Response(200, json={"entries": []}))
    respx.get(f"{base}/v1/consent-bundles/bnd_1/revocation-status").mock(
        return_value=httpx.Response(200, json={"revoked": False})
    )
    respx.post(f"{base}/v1/consent-bundles/bnd_1/refresh").mock(return_value=httpx.Response(200, json={"id": "bnd_1"}))
    respx.post(f"{base}/v1/consent-bundles/bnd_1/revoke").mock(
        return_value=httpx.Response(200, json={"id": "bnd_1", "status": "revoked"})
    )
    respx.post(f"{base}/v1/audit/offline-sync").mock(return_value=httpx.Response(200, json={"accepted": 0}))
    respx.post(f"{base}/v1/emergency-stop").mock(return_value=httpx.Response(200, json={"dryRun": True}))
    respx.post(f"{base}/v1/emergency-stop/unfreeze").mock(return_value=httpx.Response(200, json={"lifted": True}))
    respx.get(f"{base}/v1/emergency-stops").mock(return_value=httpx.Response(200, json={"stops": []}))
    respx.get(f"{base}/v1/budget/allocations").mock(
        return_value=httpx.Response(
            200,
            json={
                "allocations": [
                    {
                        "id": "alloc_1",
                        "grantId": "grnt_1",
                        "developerId": "dev_1",
                        "initialBudget": "100.00",
                        "remainingBudget": "80.00",
                        "currency": "USD",
                        "createdAt": "2026-12-19T00:00:00Z",
                        "updatedAt": "2026-12-19T00:00:00Z",
                    }
                ]
            },
        )
    )

    assert client.livez()["status"] == "ok"
    assert client.health()["status"] == "healthy"
    assert client.me()["id"] == "dev_01"
    assert client.sso.get_enforcement().enforce is True
    client.sso.logout_current_session()
    assert client.dpdp.record_breach({"summary": "test"})["breachId"] == "br_1"
    assert client.dpdp.get_breach("br_1")["breachId"] == "br_1"
    assert client.dpdp.update_breach("br_1", {"status": "initial_intimated"})["status"] == "initial_intimated"
    assert client.dpdp.record_breach_intimations("br_1", {"channel": "email"})["intimationId"] == "int_1"
    assert client.registry.lookup_org("did:web:issuer.example")["organizationDID"] == "did:web:issuer.example"
    assert client.registry.verify_dns("did:web:issuer.example")["verified"] is True
    assert json.loads(verify_route.calls.last.request.content) == {"domain": "issuer.example"}
    assert client.registry.list_orgs(q="issuer")["data"] == []
    assert client.registry.get_org("did:web:issuer.example")["did"] == "did:web:issuer.example"
    assert client.registry.register_org({"did": "did:web:issuer.example", "name": "Issuer"})["id"] == "org_1"
    assert client.registry.verify_org_dns("org_1")["verified"] is True
    assert client.consent_bundles.create({"agentId": "ag_1", "userId": "u_1", "scopes": ["read"]})["id"] == "bnd_1"
    assert client.consent_bundles.list(agent_id="ag_1")["bundles"] == []
    assert client.consent_bundles.get("bnd_1")["id"] == "bnd_1"
    assert client.consent_bundles.get_audit("bnd_1")["entries"] == []
    assert client.consent_bundles.get_revocation_status("bnd_1")["revoked"] is False
    assert client.consent_bundles.refresh("bnd_1")["id"] == "bnd_1"
    assert client.consent_bundles.revoke("bnd_1")["status"] == "revoked"
    assert client.consent_bundles.offline_audit_sync({"bundleId": "bnd_1", "entries": []})["accepted"] == 0
    assert (
        client.emergency_stop.stop(
            scope_type="agent",
            scope_id="ag_1",
            reason="test",
            confirm="stop agent:ag_1",
            dry_run=True,
        )["dryRun"]
        is True
    )
    assert (
        client.emergency_stop.unfreeze(
            scope_type="agent",
            scope_id="ag_1",
            reason="clear",
            confirm="unfreeze agent:ag_1",
        )["lifted"]
        is True
    )
    assert client.emergency_stop.list()["stops"] == []
    allocs = client.budgets.allocations()
    assert len(allocs) == 1 and allocs[0].id == "alloc_1"
    client.close()
