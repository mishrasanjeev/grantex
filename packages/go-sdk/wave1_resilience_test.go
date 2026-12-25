package grantex

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestWave1NonIdempotentPostsDoNotRetryOn503(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"message":"unavailable"}`))
	}))
	defer srv.Close()

	client := NewClient("gx_test", WithBaseURL(srv.URL), WithMaxRetries(2))
	ctx := context.Background()

	cases := []struct {
		name string
		run  func() error
	}{
		{
			name: "authorize",
			run: func() error {
				_, err := client.Authorize(ctx, AuthorizeParams{AgentID: "ag_1", PrincipalID: "usr_1", Scopes: []string{"read"}})
				return err
			},
		},
		{
			name: "decisions.create_request",
			run: func() error {
				_, err := client.Decisions.CreateRequest(ctx, CreateDecisionRequestParams{
					Action:      map[string]interface{}{"case_id": "case_1", "action": "pay", "decision": "approve", "subject": "inv:1"},
					Connector:   "erp",
					CaseVersion: "v1",
					Memo:        DecisionMemo{Content: "approve"},
					PolicyScore: DecisionPolicyScore{Content: map[string]interface{}{"score": 1}},
				})
				return err
			},
		},
		{
			name: "commerce.exchange_consent",
			run: func() error {
				_, err := client.Commerce.ExchangeConsentForPassport(ctx, CommerceRecord{"code": "c1"})
				return err
			},
		},
		{
			name: "commerce.rotate_secret",
			run: func() error {
				_, err := client.Commerce.RotateWebhookSourceSecret(ctx, "src_1")
				return err
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			calls.Store(0)
			if err := tc.run(); err == nil {
				t.Fatalf("expected error on 503")
			}
			if got := calls.Load(); got != 1 {
				t.Fatalf("expected 1 attempt without retry, got %d", got)
			}
		})
	}
}

func TestWave1JwksHTTPClientHasBoundedTimeoutAndNoRedirects(t *testing.T) {
	if jwksHTTPClient.Timeout <= 0 {
		t.Fatalf("expected positive JWKS HTTP client timeout, got %v", jwksHTTPClient.Timeout)
	}
	if jwksHTTPClient.CheckRedirect == nil {
		t.Fatalf("expected JWKS HTTP client CheckRedirect to refuse redirects")
	}
	if err := jwksHTTPClient.CheckRedirect(nil, nil); err != http.ErrUseLastResponse {
		t.Fatalf("expected ErrUseLastResponse, got %v", err)
	}
}
