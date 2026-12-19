package grantex

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestAuthorizePurposeAndUpdatePolicyClearFields(t *testing.T) {
	p := AuthorizeParams{
		AgentID:     "ag_1",
		PrincipalID: "user_1",
		Scopes:      []string{"read"},
		Purpose:     "order_fulfillment",
	}
	raw, err := json.Marshal(p)
	if err != nil {
		t.Fatalf("marshal AuthorizeParams: %v", err)
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if decoded["purpose"] != "order_fulfillment" {
		t.Fatalf("expected purpose=order_fulfillment, got %v", decoded["purpose"])
	}

	name := "updated"
	upd := UpdatePolicyParams{
		Name:        &name,
		ClearFields: []string{"agentId", "timeOfDayEnd"},
	}
	updRaw, err := json.Marshal(upd)
	if err != nil {
		t.Fatalf("marshal UpdatePolicyParams: %v", err)
	}
	var updDecoded map[string]interface{}
	if err := json.Unmarshal(updRaw, &updDecoded); err != nil {
		t.Fatalf("unmarshal update: %v", err)
	}
	if updDecoded["name"] != "updated" {
		t.Fatalf("expected name=updated, got %v", updDecoded["name"])
	}
	if val, exists := updDecoded["agentId"]; !exists || val != nil {
		t.Fatalf("expected explicit agentId: null, got exists=%v val=%v", exists, val)
	}
	if val, exists := updDecoded["timeOfDayEnd"]; !exists || val != nil {
		t.Fatalf("expected explicit timeOfDayEnd: null, got exists=%v val=%v", exists, val)
	}
	if _, exists := updDecoded["principalId"]; exists {
		t.Fatalf("expected omitted principalId, got %v", updDecoded["principalId"])
	}
}

func TestParityServicesAndSystemEndpoints(t *testing.T) {
	var requests []string
	var lastVerifyBody map[string]interface{}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, r.Method+" "+r.URL.RequestURI())
		if r.URL.Path == "/v1/trust-registry/verify-dns" {
			_ = json.NewDecoder(r.Body).Decode(&lastVerifyBody)
		}
		if r.URL.Path == "/v1/sso/sessions/current" && r.Method == http.MethodDelete {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/revocations":
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"entries":    []interface{}{},
				"cursor":     42,
				"snapshot":   true,
				"serverTime": "2026-12-19T00:00:00Z",
			})
		case "/v1/revocations/status":
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"status":  "active",
				"revoked": false,
			})
		case "/v1/decisions/consume", "/v1/decisions/requests/req_1/consume":
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"consumed":   true,
				"requestId":  "req_1",
				"jtis":       []string{"jti_1"},
				"actionHash": "abc123",
				"approvers":  []interface{}{},
			})
		case "/v1/sso/enforce":
			_ = json.NewEncoder(w).Encode(map[string]interface{}{"enforce": true})
		case "/v1/me":
			_ = json.NewEncoder(w).Encode(map[string]interface{}{"id": "dev_1", "updated": true})
		case "/v1/trust-registry":
			_ = json.NewEncoder(w).Encode(map[string]interface{}{"records": []interface{}{}})
		case "/v1/registry/orgs":
			_ = json.NewEncoder(w).Encode(map[string]interface{}{"data": []interface{}{}, "meta": map[string]interface{}{}})
		default:
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"status":          "ok",
				"verified":        true,
				"organizationDID": "did:web:issuer.example",
				"id":              "res_1",
			})
		}
	}))
	defer srv.Close()

	ctx := context.Background()
	client := NewClient("test-key", WithBaseURL(srv.URL), WithMaxRetries(0))

	if _, err := client.Livez(ctx); err != nil {
		t.Fatalf("Livez: %v", err)
	}
	if _, err := client.Health(ctx); err != nil {
		t.Fatalf("Health: %v", err)
	}
	if _, err := client.Me(ctx); err != nil {
		t.Fatalf("Me: %v", err)
	}
	fido := true
	if res, err := client.UpdateSettings(ctx, UpdateDeveloperSettingsParams{FidoRequired: &fido}); err != nil || !res.Updated {
		t.Fatalf("UpdateSettings: res=%v err=%v", res, err)
	}
	if enf, err := client.SSO.GetEnforcement(ctx); err != nil || !enf.Enforce {
		t.Fatalf("SSO.GetEnforcement: enf=%v err=%v", enf, err)
	}
	if err := client.SSO.LogoutCurrentSession(ctx); err != nil {
		t.Fatalf("SSO.LogoutCurrentSession: %v", err)
	}
	if _, err := client.DPDP.RecordBreach(ctx, map[string]interface{}{"description": "Synthetic breach"}); err != nil {
		t.Fatalf("DPDP.RecordBreach: %v", err)
	}
	if _, err := client.DPDP.ListBreaches(ctx, ListBreachesParams{Status: "open", Limit: 10}); err != nil {
		t.Fatalf("DPDP.ListBreaches: %v", err)
	}
	if _, err := client.DPDP.GetBreach(ctx, "br_1"); err != nil {
		t.Fatalf("DPDP.GetBreach: %v", err)
	}
	if _, err := client.DPDP.UpdateBreach(ctx, "br_1", map[string]interface{}{"status": "initial_intimated"}); err != nil {
		t.Fatalf("DPDP.UpdateBreach: %v", err)
	}
	if _, err := client.DPDP.RecordBreachIntimations(ctx, "br_1", map[string]interface{}{"channel": "email"}); err != nil {
		t.Fatalf("DPDP.RecordBreachIntimations: %v", err)
	}
	if _, err := client.Registry.LookupOrg(ctx, "did:web:issuer.example"); err != nil {
		t.Fatalf("Registry.LookupOrg: %v", err)
	}
	if _, err := client.Registry.ListTrustRecords(ctx); err != nil {
		t.Fatalf("Registry.ListTrustRecords: %v", err)
	}
	verified := true
	if _, err := client.Registry.ListOrgs(ctx, &ListRegistryOrgsParams{Q: "issuer", Verified: &verified, Limit: 5}); err != nil {
		t.Fatalf("Registry.ListOrgs: %v", err)
	}
	if _, err := client.Registry.GetOrg(ctx, "did:web:issuer.example"); err != nil {
		t.Fatalf("Registry.GetOrg: %v", err)
	}
	if _, err := client.Registry.RegisterOrg(ctx, RegisterRegistryOrgParams{DID: "did:web:issuer.example", Name: "Issuer Example"}); err != nil {
		t.Fatalf("Registry.RegisterOrg: %v", err)
	}
	if _, err := client.Registry.VerifyDNS(ctx, "did:web:issuer.example"); err != nil {
		t.Fatalf("Registry.VerifyDNS: %v", err)
	}
	if lastVerifyBody["domain"] != "issuer.example" {
		t.Fatalf("expected domain=issuer.example, got %v", lastVerifyBody["domain"])
	}
	if _, err := client.Registry.VerifyOrgDNS(ctx, "org_1"); err != nil {
		t.Fatalf("Registry.VerifyOrgDNS: %v", err)
	}
	if _, err := client.ConsentBundles.Create(ctx, CreateConsentBundleParams{AgentID: "ag_1", UserID: "u_1", Scopes: []string{"read"}}); err != nil {
		t.Fatalf("ConsentBundles.Create: %v", err)
	}
	if _, err := client.ConsentBundles.List(ctx, &ListConsentBundlesParams{AgentID: "ag_1"}); err != nil {
		t.Fatalf("ConsentBundles.List: %v", err)
	}
	if _, err := client.ConsentBundles.Get(ctx, "bnd_1"); err != nil {
		t.Fatalf("ConsentBundles.Get: %v", err)
	}
	if _, err := client.ConsentBundles.GetAudit(ctx, "bnd_1"); err != nil {
		t.Fatalf("ConsentBundles.GetAudit: %v", err)
	}
	if _, err := client.ConsentBundles.GetRevocationStatus(ctx, "bnd_1"); err != nil {
		t.Fatalf("ConsentBundles.GetRevocationStatus: %v", err)
	}
	if _, err := client.ConsentBundles.Refresh(ctx, "bnd_1"); err != nil {
		t.Fatalf("ConsentBundles.Refresh: %v", err)
	}
	if _, err := client.ConsentBundles.Revoke(ctx, "bnd_1"); err != nil {
		t.Fatalf("ConsentBundles.Revoke: %v", err)
	}
	if _, err := client.ConsentBundles.OfflineAuditSync(ctx, OfflineAuditSyncParams{BundleID: "bnd_1", Entries: []OfflineAuditSyncEntry{}}); err != nil {
		t.Fatalf("ConsentBundles.OfflineAuditSync: %v", err)
	}
	dryRun := true
	if _, err := client.EmergencyStop.Stop(ctx, EmergencyStopParams{
		Scope:   EmergencyStopScope{Type: "agent", ID: "ag_1"},
		Reason:  "Containment test",
		Confirm: "stop agent:ag_1",
		DryRun:  &dryRun,
	}); err != nil {
		t.Fatalf("EmergencyStop.Stop: %v", err)
	}
	if _, err := client.EmergencyStop.Unfreeze(ctx, EmergencyUnfreezeParams{
		Scope:   EmergencyStopScope{Type: "agent", ID: "ag_1"},
		Reason:  "Cleared",
		Confirm: "unfreeze agent:ag_1",
	}); err != nil {
		t.Fatalf("EmergencyStop.Unfreeze: %v", err)
	}
	if _, err := client.EmergencyStop.List(ctx, &ListEmergencyStopsParams{Page: 1, PageSize: 20}); err != nil {
		t.Fatalf("EmergencyStop.List: %v", err)
	}
	if rev, err := client.Revocations.List(ctx, &ListRevocationsParams{Limit: 50}); err != nil || rev.Cursor != 42 {
		t.Fatalf("Revocations.List: rev=%v err=%v", rev, err)
	}
	if st, err := client.Revocations.Status(ctx, RevocationStatusParams{GrantID: "grnt_1"}); err != nil || st.Revoked {
		t.Fatalf("Revocations.Status: st=%v err=%v", st, err)
	}
	if _, err := client.Decisions.SetCaseVersion(ctx, "case_1", "v2"); err != nil {
		t.Fatalf("Decisions.SetCaseVersion: %v", err)
	}
	if _, err := client.Decisions.CreateRequest(ctx, CreateDecisionRequestParams{
		Action:      map[string]interface{}{"case_id": "case_1", "action": "approve"},
		Connector:   "acme_kyb",
		CaseVersion: "v2",
		Memo:        DecisionMemo{Content: "Approved"},
		PolicyScore: DecisionPolicyScore{Content: map[string]interface{}{"risk": 0.1}},
	}); err != nil {
		t.Fatalf("Decisions.CreateRequest: %v", err)
	}
	if _, err := client.Decisions.GetRequest(ctx, "req_1"); err != nil {
		t.Fatalf("Decisions.GetRequest: %v", err)
	}
	if _, err := client.Decisions.GetGrants(ctx, "req_1", "tok_1"); err != nil {
		t.Fatalf("Decisions.GetGrants: %v", err)
	}
	if _, err := client.Decisions.CancelRequest(ctx, "req_1"); err != nil {
		t.Fatalf("Decisions.CancelRequest: %v", err)
	}
	if consumed, err := client.Decisions.Consume(ctx, ConsumeDecisionParams{
		DecisionGrants: []string{"dg_1"},
		Action:         map[string]interface{}{"case_id": "case_1"},
		CaseVersion:    "v2",
	}); err != nil || !consumed.Consumed {
		t.Fatalf("Decisions.Consume: consumed=%v err=%v", consumed, err)
	}
	if consumed, err := client.Decisions.ConsumeRequest(ctx, "req_1", ConsumeDecisionRequestParams{
		Action:      map[string]interface{}{"case_id": "case_1"},
		CaseVersion: "v2",
	}); err != nil || !consumed.Consumed {
		t.Fatalf("Decisions.ConsumeRequest: consumed=%v err=%v", consumed, err)
	}

	if len(requests) < 35 {
		t.Fatalf("expected at least 35 parity HTTP requests, got %d (%s)", len(requests), strings.Join(requests, ", "))
	}
}

func TestClientEnforceAllowAndFailClosedDenyPaths(t *testing.T) {
	key := generateTestKey(t)
	jwksSrv := startJWKSServer(t, key)
	defer jwksSrv.Close()

	revokedFlag := false
	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1/revocations/status" {
			if revokedFlag {
				_ = json.NewEncoder(w).Encode(map[string]interface{}{"status": "revoked", "revoked": true})
			} else {
				_ = json.NewEncoder(w).Encode(map[string]interface{}{"status": "active", "revoked": false})
			}
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer apiSrv.Close()

	sign := func(scopes string, aud string) string {
		now := time.Now()
		claims := jwt.MapClaims{
			"iss":   jwksSrv.URL,
			"sub":   "principal_1",
			"jti":   "tok_1",
			"iat":   now.Unix(),
			"exp":   now.Add(10 * time.Minute).Unix(),
			"scope": scopes,
			GrantClaim: map[string]interface{}{
				"grant_id":     "grnt_1",
				"agent_did":    "did:grantex:ag_1",
				"developer_id": "dev_1",
			},
		}
		if aud != "" {
			claims["aud"] = aud
		}
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
		tok.Header["kid"] = "test-kid-1"
		tok.Header["typ"] = "at+jwt"
		signed, err := tok.SignedString(key)
		if err != nil {
			t.Fatalf("sign token: %v", err)
		}
		return signed
	}

	manifest, err := NewToolManifest("acme_kyb", map[string]Permission{
		"get_status":   PermissionRead,
		"submit_check": PermissionWrite,
		"delete_case":  PermissionDelete,
	})
	if err != nil {
		t.Fatalf("NewToolManifest: %v", err)
	}

	client := NewClient(
		"test-key",
		WithBaseURL(apiSrv.URL),
		WithJwksURI(jwksSrv.URL),
		WithIssuer(jwksSrv.URL),
		WithAudience("https://merchant.example"),
		WithMaxRetries(0),
	)
	client.LoadManifest(manifest)

	ctx := context.Background()
	tok := sign("tool:acme_kyb:write:capped:500", "https://merchant.example")

	// Allow when permission covers and amount within cap
	amt := 250.0
	res, err := client.Enforce(ctx, EnforceOptions{
		GrantToken: tok,
		Connector:  "acme_kyb",
		Tool:       "submit_check",
		Amount:     &amt,
	})
	if err != nil || !res.Allowed {
		t.Fatalf("expected allow, got res=%+v err=%v", res, err)
	}

	// Deny when amount exceeds cap
	over := 600.0
	res, err = client.Enforce(ctx, EnforceOptions{
		GrantToken: tok,
		Connector:  "acme_kyb",
		Tool:       "submit_check",
		Amount:     &over,
	})
	if err != nil || res.Allowed || res.SubReason != "amount_cap" {
		t.Fatalf("expected amount_cap denial, got res=%+v err=%v", res, err)
	}

	// Deny when amount omitted on capped scope
	res, err = client.Enforce(ctx, EnforceOptions{
		GrantToken: tok,
		Connector:  "acme_kyb",
		Tool:       "get_status",
	})
	if err != nil || res.Allowed || res.SubReason != "amount_missing" {
		t.Fatalf("expected amount_missing denial, got res=%+v err=%v", res, err)
	}

	// Deny when permission insufficient (write cannot call delete)
	res, err = client.Enforce(ctx, EnforceOptions{
		GrantToken: tok,
		Connector:  "acme_kyb",
		Tool:       "delete_case",
		Amount:     &amt,
	})
	if err != nil || res.Allowed || res.ReasonCode != "permission_insufficient" {
		t.Fatalf("expected permission_insufficient denial, got res=%+v err=%v", res, err)
	}

	// Deny unknown tool fail-closed
	res, err = client.Enforce(ctx, EnforceOptions{
		GrantToken: tok,
		Connector:  "acme_kyb",
		Tool:       "unknown_tool",
		Amount:     &amt,
	})
	if err != nil || res.Allowed || res.SubReason != "unknown_tool" {
		t.Fatalf("expected unknown_tool denial, got res=%+v err=%v", res, err)
	}

	// Deny audience mismatch fail-closed
	wrongAudTok := sign("tool:acme_kyb:read", "https://other.example")
	res, err = client.Enforce(ctx, EnforceOptions{
		GrantToken: wrongAudTok,
		Connector:  "acme_kyb",
		Tool:       "get_status",
	})
	if err != nil || res.Allowed || res.SubReason != "audience_mismatch" {
		t.Fatalf("expected audience_mismatch denial, got res=%+v err=%v", res, err)
	}

	// Deny when revoked online
	revokedFlag = true
	res, err = client.Enforce(ctx, EnforceOptions{
		GrantToken: tok,
		Connector:  "acme_kyb",
		Tool:       "submit_check",
		Amount:     &amt,
	})
	if err != nil || res.Allowed || res.ReasonCode != "grant_revoked" {
		t.Fatalf("expected grant_revoked denial, got res=%+v err=%v", res, err)
	}

	// Refuse loosening online -> offline per-call
	if _, err := client.Enforce(ctx, EnforceOptions{
		GrantToken:      tok,
		Connector:       "acme_kyb",
		Tool:            "submit_check",
		RevocationCheck: RevocationCheckOffline,
	}); err == nil {
		t.Fatalf("expected error when attempting to loosen online revocation check to offline")
	}
}
