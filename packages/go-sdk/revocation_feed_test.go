package grantex

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestRevocationFeedSnapshotAndIncrementalUpdates(t *testing.T) {
	var calls atomic.Int32
	future := time.Now().Add(time.Hour).UTC().Format(time.RFC3339)
	past := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/revocations" {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Authorization") != "Bearer test-key" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		q := r.URL.Query()
		since := q.Get("since")
		pageToken := q.Get("pageToken")

		if since == "" && pageToken == "" {
			next := "page-2"
			_ = json.NewEncoder(w).Encode(ListRevocationsResponse{
				Entries: []RevocationEntry{
					{Seq: 1, Kind: "grant", ID: "grnt_1", Action: "revoke", ExpiresAt: &future},
					{Seq: 2, Kind: "token", ID: "tok_expired", Action: "revoke", ExpiresAt: &past},
				},
				NextPageToken: &next,
				Cursor:        2,
				Snapshot:      true,
			})
			return
		}
		if since == "" && pageToken == "page-2" {
			_ = json.NewEncoder(w).Encode(ListRevocationsResponse{
				Entries: []RevocationEntry{
					{Seq: 3, Kind: "token", ID: "tok_2", Action: "revoke", ExpiresAt: &future},
				},
				Cursor:   3,
				Snapshot: true,
			})
			return
		}

		n := calls.Add(1)
		if n == 1 {
			_ = json.NewEncoder(w).Encode(ListRevocationsResponse{
				Entries: []RevocationEntry{
					{Seq: 4, Kind: "grant", ID: "grnt_parent", Action: "revoke", ExpiresAt: &future},
					{Seq: 5, Kind: "token", ID: "tok_2", Action: "unrevoke"},
				},
				Cursor:   5,
				Snapshot: false,
			})
			return
		}
		// Keep feed fresh on subsequent polls until cancelled.
		select {
		case <-r.Context().Done():
			return
		case <-time.After(30 * time.Millisecond):
			_ = json.NewEncoder(w).Encode(ListRevocationsResponse{
				Entries:  []RevocationEntry{},
				Cursor:   5,
				Snapshot: false,
			})
		}
	}))
	defer srv.Close()

	waitZero := 0
	feed := NewRevocationFeed(srv.URL, "test-key", &RevocationFeedOptions{
		StaleAfter:     2 * time.Second,
		ReconnectDelay: 20 * time.Millisecond,
		WaitSeconds:    &waitZero,
	})
	defer feed.Stop()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if !feed.Ready(ctx) {
		t.Fatalf("expected revocation feed to become ready, state=%+v", feed.State())
	}

	// Wait until incremental update cursor >= 5 arrives.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if feed.State().Cursor >= 5 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if state := feed.State(); state.Cursor != 5 || !state.Synced {
		t.Fatalf("expected synced cursor=5, got %+v", state)
	}
	if !feed.IsFresh() {
		t.Fatal("expected feed to be fresh")
	}

	if match, ok := feed.Match("grnt_1", "", ""); !ok || match.Kind != "grant" || match.ID != "grnt_1" {
		t.Fatalf("expected grnt_1 match, got ok=%v match=%+v", ok, match)
	}
	if match, ok := feed.Match("", "", "grnt_parent"); !ok || match.Kind != "grant" || match.ID != "grnt_parent" {
		t.Fatalf("expected parent grant match, got ok=%v match=%+v", ok, match)
	}
	if _, ok := feed.Match("", "tok_2", ""); ok {
		t.Fatal("expected unrevoked tok_2 to no longer match")
	}
	if _, ok := feed.Match("", "tok_expired", ""); ok {
		t.Fatal("expected expired tok_expired entry to be ignored")
	}

	feed.Stop()
	if feed.IsFresh() {
		t.Fatal("expected stopped feed to fail closed (not fresh)")
	}
}

func TestRevocationFeedFailClosedOnStaleAndTerminalStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.NotFound(w, r)
	}))
	defer srv.Close()

	waitZero := 0
	feed := NewRevocationFeed(srv.URL, "test-key", &RevocationFeedOptions{
		StaleAfter:     100 * time.Millisecond,
		ReconnectDelay: 20 * time.Millisecond,
		WaitSeconds:    &waitZero,
	})
	defer feed.Stop()

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if feed.Ready(ctx) {
		t.Fatal("expected Ready() to return false when feed endpoint returns 404")
	}
	if state := feed.State(); state.Unavailable != "disabled" || state.Synced {
		t.Fatalf("expected unavailable=disabled, got %+v", state)
	}
	if feed.IsFresh() {
		t.Fatal("expected IsFresh() to return false on disabled feed")
	}

	// Verify monotonic staleness fails closed once StaleAfter elapses.
	feed.mu.Lock()
	feed.synced = true
	feed.unavailable = ""
	feed.freshAt = time.Now().Add(-500 * time.Millisecond)
	feed.mu.Unlock()
	if feed.IsFresh() {
		t.Fatal("expected IsFresh() to fail closed after StaleAfter expires")
	}
}
