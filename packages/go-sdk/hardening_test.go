package grantex

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestVerifyHardeningRSAKeySizeDuplicateKidTypDepthAndDidWeb(t *testing.T) {
	weakKey, err := rsa.GenerateKey(rand.Reader, 1024)
	if err != nil {
		t.Fatalf("generate 1024-bit RSA key: %v", err)
	}
	strongKeyA, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate 2048-bit RSA key A: %v", err)
	}
	strongKeyB, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("generate 2048-bit RSA key B: %v", err)
	}

	jwkEntry := func(pub *rsa.PublicKey, kid string) map[string]interface{} {
		return map[string]interface{}{
			"kty": "RSA",
			"kid": kid,
			"use": "sig",
			"alg": "RS256",
			"n":   base64urlEncode(pub.N.Bytes()),
			"e":   base64urlEncode(big.NewInt(int64(pub.E)).Bytes()),
		}
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"keys": []map[string]interface{}{
				jwkEntry(&weakKey.PublicKey, "k-weak"),
				jwkEntry(&strongKeyA.PublicKey, "k-good"),
				jwkEntry(&strongKeyA.PublicKey, "k-dup"),
				jwkEntry(&strongKeyB.PublicKey, "k-dup"),
			},
		})
	}))
	defer server.Close()
	forgetJwksOnCleanup(t, server.URL)

	sign := func(key *rsa.PrivateKey, kid, typ string, claims jwt.MapClaims) string {
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
		tok.Header["kid"] = kid
		if typ != "" {
			tok.Header["typ"] = typ
		}
		signed, err := tok.SignedString(key)
		if err != nil {
			t.Fatalf("sign: %v", err)
		}
		return signed
	}
	base := func() jwt.MapClaims {
		now := time.Now()
		return jwt.MapClaims{
			"iss": server.URL, "sub": "user-1", "jti": "tok-1",
			"iat": now.Unix(), "exp": now.Add(time.Hour).Unix(),
			"scope": "read:email",
			GrantClaim: map[string]interface{}{
				"agent_did":    "did:grantex:ag_1",
				"developer_id": "dev_1",
				"grant_id":     "grnt_1",
			},
		}
	}

	// 1024-bit RSA key must be refused.
	if _, err := VerifyGrantToken(context.Background(), sign(weakKey, "k-weak", "at+jwt", base()), VerifyOptions{JwksURI: server.URL}); err == nil {
		t.Fatal("expected error for 1024-bit RSA key")
	}

	// Duplicate kid must be refused.
	if _, err := VerifyGrantToken(context.Background(), sign(strongKeyA, "k-dup", "at+jwt", base()), VerifyOptions{JwksURI: server.URL}); err == nil {
		t.Fatal("expected error for duplicate kid in JWKS")
	}

	// Cross-token typ must be refused even in legacy mode.
	if _, err := VerifyGrantToken(context.Background(), sign(strongKeyA, "k-good", "decision+jwt", base()), VerifyOptions{JwksURI: server.URL}); err == nil {
		t.Fatal("expected error for decision+jwt typ")
	}

	// delegation_depth > 10 must be refused.
	deep := base()
	deep[GrantClaim].(map[string]interface{})["delegation_depth"] = float64(11)
	if _, err := normalizeGrantClaims(deep, true); err == nil {
		t.Fatal("expected error for delegation_depth > 10")
	}

	// null legacy aliases must be refused.
	for _, alias := range []string{"agt", "dev", "grnt", "parentAgt", "parentGrnt", "delegationDepth"} {
		c := base()
		c[alias] = nil
		if _, err := normalizeGrantClaims(c, true); err == nil {
			t.Fatalf("expected error for null legacy alias %s", alias)
		}
	}

	// Unsafe did:web identifiers must be refused.
	for _, badDID := range []string{
		"did:web:user@attacker.example",
		"did:web:issuer.example:..:secret",
		"did:web:localhost",
		"did:web:127.0.0.1",
		"did:web:service.internal",
		"did:web:exämple.com",
	} {
		if _, _, err := resolveVerificationEndpoints(VerifyOptions{IssuerDID: badDID}); err == nil {
			t.Fatalf("expected error for unsafe did:web %q", badDID)
		}
	}
}

func TestHTTPClientHardeningConcurrencyRedirectsAndNoRetryPosts(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		switch r.URL.Path {
		case "/v1/redirect":
			http.Redirect(w, r, "/v1/target", http.StatusTemporaryRedirect)
		case "/v1/ratelimit":
			w.Header().Set("X-RateLimit-Limit", "100")
			w.Header().Set("X-RateLimit-Remaining", "99")
			w.Header().Set("X-RateLimit-Reset", "1700000000")
			w.Header().Set("Retry-After", time.Now().Add(30*time.Second).UTC().Format(http.TimeFormat))
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"agents":[]}`))
		default:
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"message":"busy"}`))
		}
	}))
	defer server.Close()

	// Default client must refuse redirects and not follow Authorization.
	client := NewClient("gx_test", WithBaseURL(server.URL), WithMaxRetries(0))
	if _, err := client.http.get(context.Background(), "/v1/redirect"); err == nil {
		t.Fatal("expected error on 307 redirect")
	}

	// Concurrent LastRateLimit reads/writes must be race-free under -race.
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = client.http.get(context.Background(), "/v1/ratelimit")
			rl := client.LastRateLimit()
			if rl != nil && rl.Limit != 100 {
				t.Errorf("unexpected limit %d", rl.Limit)
			}
		}()
	}
	wg.Wait()

	// Non-idempotent POST mutations must not retry on 503.
	retryClient := NewClient("gx_test", WithBaseURL(server.URL), WithMaxRetries(2))
	actions := []func() error{
		func() error { _, err := retryClient.RotateKey(context.Background()); return err },
		func() error {
			_, err := retryClient.Grants.Delegate(context.Background(), DelegateParams{
				ParentGrantToken: "tok", SubAgentID: "ag_1", Scopes: []string{"a:read"},
			})
			return err
		},
		func() error {
			_, err := retryClient.Webhooks.Create(context.Background(), CreateWebhookParams{
				URL: "https://merchant.example/hook", Events: []string{"grant.created"},
			})
			return err
		},
		func() error {
			_, err := retryClient.Audit.Log(context.Background(), LogAuditParams{
				AgentID: "ag_1", AgentDID: "did:grantex:ag_1", GrantID: "g_1", PrincipalID: "u_1", Action: "x.y",
			})
			return err
		},
		func() error {
			_, err := retryClient.Budgets.Allocate(context.Background(), AllocateBudgetParams{
				GrantID: "g_1", InitialBudget: 100,
			})
			return err
		},
	}
	for i, fn := range actions {
		calls.Store(0)
		if err := fn(); err == nil {
			t.Fatalf("action %d: expected error", i)
		}
		if got := calls.Load(); got != 1 {
			t.Fatalf("action %d: expected 1 call without retry, got %d", i, got)
		}
	}
}

func TestOacpStatusListFetcherPrefixBoundaryEncodedSeparatorsAndInvalidate(t *testing.T) {
	var calls atomic.Int32
	payload := base64.RawURLEncoding.EncodeToString([]byte(`{"ttl":300,"exp":4102444800}`))
	token := "hdr." + payload + ".sig"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", OacpStatusListTokenMediaType)
		_, _ = w.Write([]byte(token))
	}))
	defer srv.Close()

	fetcher, err := NewOacpStatusListFetcher(OacpStatusListFetcherOptions{
		AllowedPrefixes:   []string{srv.URL + "/status/oacp"},
		AllowLoopbackHTTP: true,
		HTTPClient:        srv.Client(),
	})
	if err != nil {
		t.Fatalf("NewOacpStatusListFetcher: %v", err)
	}

	if _, err := fetcher.Fetch(context.Background(), srv.URL+"/status/oacp-evil/lst_1"); err == nil || !strings.Contains(err.Error(), "outside") {
		t.Fatalf("expected prefix boundary rejection, got %v", err)
	}
	if _, err := fetcher.Fetch(context.Background(), srv.URL+"/status/oacp/a%2fb"); err == nil {
		t.Fatal("expected encoded path separator rejection")
	}

	uri := srv.URL + "/status/oacp/lst_1"
	if _, err := fetcher.Fetch(context.Background(), uri); err != nil {
		t.Fatalf("Fetch 1: %v", err)
	}
	if _, err := fetcher.Fetch(context.Background(), uri); err != nil {
		t.Fatalf("Fetch 2: %v", err)
	}
	if calls.Load() != 1 {
		t.Fatalf("expected cached hit (1 fetch), got %d", calls.Load())
	}
	fetcher.Invalidate(uri)
	if _, err := fetcher.Fetch(context.Background(), uri); err != nil {
		t.Fatalf("Fetch 3 after invalidate: %v", err)
	}
	if calls.Load() != 2 {
		t.Fatalf("expected refetch after Invalidate (2 fetches), got %d", calls.Load())
	}
}
