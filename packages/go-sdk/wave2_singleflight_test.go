package grantex

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestWave2OacpJWKSFetcherSingleFlightAndSWR(t *testing.T) {
	var calls atomic.Int32
	started := make(chan struct{}, 1)
	release := make(chan struct{})

	var clockMu sync.Mutex
	clock := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)
	nowFn := func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return clock
	}

	jwks, err := newOacpJWKSFetcher("https://issuer.example/", OacpJWKSFetcherOptions{
		HTTPClient: oacpClient(func(*http.Request) (*http.Response, error) {
			n := calls.Add(1)
			if n == 1 {
				select {
				case started <- struct{}{}:
				default:
				}
				<-release
			}
			body := fmt.Sprintf(`{"keys":[{"kty":"RSA","kid":"k%d"}]}`, n)
			return oacpResponse(200, "application/jwk-set+json", body), nil
		}),
	}, nowFn)
	if err != nil {
		t.Fatalf("newOacpJWKSFetcher: %v", err)
	}

	const workers = 8
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			raw, err := jwks(context.Background(), false)
			if err != nil {
				errs <- err
				return
			}
			var doc map[string]any
			if err := json.Unmarshal(raw, &doc); err != nil {
				errs <- err
			}
		}()
	}

	<-started
	time.Sleep(30 * time.Millisecond)
	close(release)
	wg.Wait()
	close(errs)

	for err := range errs {
		t.Fatalf("concurrent jwks error: %v", err)
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("expected 1 coalesced JWKS HTTP request, got %d", got)
	}

	// Advance clock to 85% of OacpJWKSCacheDuration to trigger background SWR refresh.
	clockMu.Lock()
	clock = clock.Add((OacpJWKSCacheDuration * 85) / 100)
	clockMu.Unlock()

	if _, err := jwks(context.Background(), false); err != nil {
		t.Fatalf("swr hit failed: %v", err)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && calls.Load() < 2 {
		time.Sleep(10 * time.Millisecond)
	}
	if got := calls.Load(); got != 2 {
		t.Fatalf("expected proactive background SWR refresh (2 calls total), got %d", got)
	}
}

func TestWave2OacpStatusListFetcherSingleFlight(t *testing.T) {
	var calls atomic.Int32
	started := make(chan struct{}, 1)
	release := make(chan struct{})

	exp := time.Now().Add(10 * time.Minute).Unix()
	payload, _ := json.Marshal(map[string]any{"ttl": 300, "exp": exp})
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"ES256","typ":"statuslist+jwt"}`))
	body := base64.RawURLEncoding.EncodeToString(payload)
	token := header + "." + body + ".sig"

	fetcher, err := NewOacpStatusListFetcher(OacpStatusListFetcherOptions{
		AllowedPrefixes: []string{"https://issuer.example/status/"},
		HTTPClient: oacpClient(func(*http.Request) (*http.Response, error) {
			calls.Add(1)
			select {
			case started <- struct{}{}:
			default:
			}
			<-release
			return oacpResponse(200, OacpStatusListTokenMediaType, token), nil
		}),
	})
	if err != nil {
		t.Fatalf("NewOacpStatusListFetcher: %v", err)
	}

	const workers = 8
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			got, err := fetcher.Fetch(context.Background(), "https://issuer.example/status/list-1")
			if err != nil {
				errs <- err
				return
			}
			if got != token {
				errs <- fmt.Errorf("unexpected token %q", got)
			}
		}()
	}

	<-started
	time.Sleep(30 * time.Millisecond)
	close(release)
	wg.Wait()
	close(errs)

	for err := range errs {
		t.Fatalf("concurrent status list fetch error: %v", err)
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("expected 1 coalesced status list HTTP request, got %d", got)
	}
}
