package grantex

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// DefaultRevocationFeedStaleAfter is how long a synced feed remains trusted
	// without a fresh response from the auth service.
	DefaultRevocationFeedStaleAfter = 5 * time.Second
	// DefaultRevocationFeedReconnectDelay is the initial retry backoff on errors.
	DefaultRevocationFeedReconnectDelay = 500 * time.Millisecond
	revocationFeedMaxReconnectDelay     = 30 * time.Second
	revocationFeedPruneInterval         = 60 * time.Second
	revocationFeedDefaultWaitSeconds    = 20
	revocationFeedRequestTimeout        = 30 * time.Second
)

// RevocationFeedOptions configures NewRevocationFeed.
type RevocationFeedOptions struct {
	// StaleAfter is the maximum monotonic age since the last healthy sync
	// before IsFresh() returns false (fail-closed). Defaults to 5s.
	StaleAfter time.Duration
	// ReconnectDelay is the initial delay before retrying after a network
	// error or stream close. Defaults to 500ms.
	ReconnectDelay time.Duration
	// WaitSeconds configures long-poll wait duration (1..30) on incremental
	// GET /v1/revocations requests. Defaults to 20s (or 0 to disable wait).
	WaitSeconds *int
	// HTTPClient overrides the HTTP client used for feed polling.
	HTTPClient *http.Client
}

// RevocationFeedState captures a point-in-time snapshot of feed health.
type RevocationFeedState struct {
	Synced      bool
	FreshAt     time.Time
	Cursor      int64
	Known       int
	Unavailable string // "", "disabled", "not_ready", "unauthorized", "network"
}

// RevocationMatch describes why a credential matched the local revocation set.
type RevocationMatch struct {
	Kind string // "grant" or "token"
	ID   string
}

type revokedRecord struct {
	expiresAt time.Time
	hasExpiry bool
}

// RevocationFeed follows GET /v1/revocations in a background goroutine so
// callers can verify revocation state in O(1) without a network round trip per
// tool invocation, while failing closed when the feed is stale or unavailable.
type RevocationFeed struct {
	baseURL        string
	apiKey         string
	staleAfter     time.Duration
	reconnectDelay time.Duration
	waitSeconds    int
	client         *http.Client

	mu          sync.RWMutex
	grants      map[string]revokedRecord
	tokens      map[string]revokedRecord
	synced      bool
	freshAt     time.Time
	cursor      int64
	unavailable string
	prunedAt    time.Time

	lifecycleMu sync.Mutex
	cancel      context.CancelFunc
	wg          sync.WaitGroup
	notifyCh    chan struct{}
}

// NewRevocationFeed creates a fail-closed revocation feed client bound to
// baseURL and apiKey. Call Start(ctx) or Ready(ctx) to begin syncing.
func NewRevocationFeed(baseURL, apiKey string, opts *RevocationFeedOptions) *RevocationFeed {
	staleAfter := DefaultRevocationFeedStaleAfter
	reconnectDelay := DefaultRevocationFeedReconnectDelay
	waitSeconds := revocationFeedDefaultWaitSeconds
	var httpClient *http.Client
	if opts != nil {
		if opts.StaleAfter > 0 {
			staleAfter = opts.StaleAfter
		}
		if opts.ReconnectDelay > 0 {
			reconnectDelay = opts.ReconnectDelay
		}
		if opts.WaitSeconds != nil {
			waitSeconds = *opts.WaitSeconds
		}
		httpClient = opts.HTTPClient
	}
	if httpClient == nil {
		httpClient = &http.Client{
			Timeout: revocationFeedRequestTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}
	return &RevocationFeed{
		baseURL:        strings.TrimRight(baseURL, "/"),
		apiKey:         strings.TrimSpace(apiKey),
		staleAfter:     staleAfter,
		reconnectDelay: reconnectDelay,
		waitSeconds:    waitSeconds,
		client:         httpClient,
		grants:         make(map[string]revokedRecord),
		tokens:         make(map[string]revokedRecord),
		notifyCh:       make(chan struct{}),
	}
}

// State returns a snapshot of the feed's synchronization state.
func (f *RevocationFeed) State() RevocationFeedState {
	f.mu.RLock()
	defer f.mu.RUnlock()
	return RevocationFeedState{
		Synced:      f.synced,
		FreshAt:     f.freshAt,
		Cursor:      f.cursor,
		Known:       len(f.grants) + len(f.tokens),
		Unavailable: f.unavailable,
	}
}

// IsFresh reports whether the feed is synced, healthy, and within StaleAfter.
func (f *RevocationFeed) IsFresh() bool {
	f.mu.RLock()
	defer f.mu.RUnlock()
	if !f.synced || f.unavailable != "" || f.freshAt.IsZero() {
		return false
	}
	return time.Since(f.freshAt) <= f.staleAfter
}

// Match returns whether any of the supplied identifiers is revoked in the
// locally synchronized set.
func (f *RevocationFeed) Match(grantID, tokenID, parentGrantID string) (RevocationMatch, bool) {
	now := time.Now()
	f.mu.RLock()
	defer f.mu.RUnlock()
	if grantID != "" {
		if rec, ok := f.grants[grantID]; ok && (!rec.hasExpiry || rec.expiresAt.After(now)) {
			return RevocationMatch{Kind: "grant", ID: grantID}, true
		}
	}
	if parentGrantID != "" {
		if rec, ok := f.grants[parentGrantID]; ok && (!rec.hasExpiry || rec.expiresAt.After(now)) {
			return RevocationMatch{Kind: "grant", ID: parentGrantID}, true
		}
	}
	if tokenID != "" {
		if rec, ok := f.tokens[tokenID]; ok && (!rec.hasExpiry || rec.expiresAt.After(now)) {
			return RevocationMatch{Kind: "token", ID: tokenID}, true
		}
	}
	return RevocationMatch{}, false
}

// Start begins synchronizing in a background goroutine. Calling Start on an
// already-running feed is a no-op.
func (f *RevocationFeed) Start(ctx context.Context) {
	if ctx == nil {
		ctx = context.Background()
	}
	f.lifecycleMu.Lock()
	defer f.lifecycleMu.Unlock()
	if f.cancel != nil {
		return
	}
	runCtx, cancel := context.WithCancel(ctx)
	f.cancel = cancel
	f.wg.Add(1)
	go func() {
		defer f.wg.Done()
		f.run(runCtx)
	}()
}

// Stop halts background polling, waits for the goroutine to exit, and clears
// cached revocation state so subsequent calls fail closed.
func (f *RevocationFeed) Stop() {
	f.lifecycleMu.Lock()
	cancel := f.cancel
	f.cancel = nil
	f.lifecycleMu.Unlock()
	if cancel != nil {
		cancel()
		f.wg.Wait()
	}
	f.mu.Lock()
	f.grants = make(map[string]revokedRecord)
	f.tokens = make(map[string]revokedRecord)
	f.synced = false
	f.freshAt = time.Time{}
	f.cursor = 0
	f.signalLocked()
	f.mu.Unlock()
}

// Ready starts the feed if needed and blocks until it is fresh, reports a
// terminal unavailability reason, or ctx is cancelled.
func (f *RevocationFeed) Ready(ctx context.Context) bool {
	if ctx == nil {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(context.Background(), f.staleAfter)
		defer cancel()
	}
	f.Start(context.Background())
	for {
		f.mu.RLock()
		fresh := f.synced && f.unavailable == "" && !f.freshAt.IsZero() && time.Since(f.freshAt) <= f.staleAfter
		unavail := f.unavailable
		ch := f.notifyCh
		f.mu.RUnlock()
		if fresh {
			return true
		}
		if unavail != "" && unavail != "network" {
			return false
		}
		select {
		case <-ch:
		case <-ctx.Done():
			return f.IsFresh()
		}
	}
}

func (f *RevocationFeed) signalLocked() {
	close(f.notifyCh)
	f.notifyCh = make(chan struct{})
}

func (f *RevocationFeed) run(ctx context.Context) {
	delay := f.reconnectDelay
	for {
		if ctx.Err() != nil {
			return
		}
		if err := f.syncSnapshot(ctx); err != nil {
			f.recordFailure(err)
			if !sleepCtx(ctx, delay) {
				return
			}
			delay = minDuration(delay*2, revocationFeedMaxReconnectDelay)
			continue
		}
		delay = f.reconnectDelay
		for ctx.Err() == nil {
			if err := f.pollIncremental(ctx); err != nil {
				f.recordFailure(err)
				if !sleepCtx(ctx, delay) {
					return
				}
				delay = minDuration(delay*2, revocationFeedMaxReconnectDelay)
				break
			}
			delay = f.reconnectDelay
		}
	}
}

type feedHTTPError struct {
	status int
}

func (e feedHTTPError) Error() string {
	return fmt.Sprintf("revocation feed HTTP %d", e.status)
}

func (f *RevocationFeed) recordFailure(err error) {
	reason := "network"
	var httpErr feedHTTPError
	if errors.As(err, &httpErr) {
		switch httpErr.status {
		case http.StatusNotFound:
			reason = "disabled"
		case http.StatusUnauthorized, http.StatusForbidden:
			reason = "unauthorized"
		case http.StatusServiceUnavailable:
			reason = "not_ready"
		}
	}
	f.mu.Lock()
	f.unavailable = reason
	f.synced = false
	f.signalLocked()
	f.mu.Unlock()
}

func (f *RevocationFeed) fetchPage(ctx context.Context, since *int64, pageToken string, wait int) (*ListRevocationsResponse, error) {
	q := url.Values{}
	if since != nil {
		q.Set("since", strconv.FormatInt(*since, 10))
	}
	if pageToken != "" {
		q.Set("pageToken", pageToken)
	}
	if wait > 0 {
		q.Set("wait", strconv.Itoa(wait))
	}
	target := f.baseURL + "/v1/revocations"
	if encoded := q.Encode(); encoded != "" {
		target += "?" + encoded
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+f.apiKey)
	req.Header.Set("Accept", "application/json")
	resp, err := f.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil, feedHTTPError{status: resp.StatusCode}
	}
	var out ListRevocationsResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8*1024*1024)).Decode(&out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (f *RevocationFeed) syncSnapshot(ctx context.Context) error {
	nextGrants := make(map[string]revokedRecord)
	nextTokens := make(map[string]revokedRecord)
	pageToken := ""
	var cursor int64
	for {
		page, err := f.fetchPage(ctx, nil, pageToken, 0)
		if err != nil {
			return err
		}
		applyRevocationEntries(nextGrants, nextTokens, page.Entries)
		if page.Cursor > cursor {
			cursor = page.Cursor
		}
		if page.NextPageToken == nil || *page.NextPageToken == "" {
			break
		}
		pageToken = *page.NextPageToken
	}
	now := time.Now()
	f.mu.Lock()
	f.grants = nextGrants
	f.tokens = nextTokens
	f.cursor = cursor
	f.synced = true
	f.freshAt = now
	f.unavailable = ""
	f.prunedAt = now
	f.signalLocked()
	f.mu.Unlock()
	return nil
}

func (f *RevocationFeed) pollIncremental(ctx context.Context) error {
	f.mu.RLock()
	since := f.cursor
	f.mu.RUnlock()
	page, err := f.fetchPage(ctx, &since, "", f.waitSeconds)
	if err != nil {
		return err
	}
	if page.Snapshot {
		return f.syncSnapshot(ctx)
	}
	now := time.Now()
	f.mu.Lock()
	applyRevocationEntries(f.grants, f.tokens, page.Entries)
	if page.Cursor > f.cursor {
		f.cursor = page.Cursor
	}
	f.synced = true
	f.freshAt = now
	f.unavailable = ""
	if now.Sub(f.prunedAt) > revocationFeedPruneInterval {
		pruneExpiredRecords(f.grants, now)
		pruneExpiredRecords(f.tokens, now)
		f.prunedAt = now
	}
	f.signalLocked()
	f.mu.Unlock()
	return nil
}

func applyRevocationEntries(grants, tokens map[string]revokedRecord, entries []RevocationEntry) {
	for _, entry := range entries {
		rec := revokedRecord{}
		if entry.ExpiresAt != nil && *entry.ExpiresAt != "" {
			if t, err := time.Parse(time.RFC3339, *entry.ExpiresAt); err == nil {
				rec.expiresAt = t
				rec.hasExpiry = true
			}
		}
		switch entry.Kind {
		case "grant":
			if entry.Action == "unrevoke" || entry.Action == "remove" {
				delete(grants, entry.ID)
			} else {
				grants[entry.ID] = rec
			}
		case "token":
			if entry.Action == "unrevoke" || entry.Action == "remove" {
				delete(tokens, entry.ID)
			} else {
				tokens[entry.ID] = rec
			}
		}
	}
}

func pruneExpiredRecords(m map[string]revokedRecord, now time.Time) {
	for k, rec := range m {
		if rec.hasExpiry && !rec.expiresAt.After(now) {
			delete(m, k)
		}
	}
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func minDuration(a, b time.Duration) time.Duration {
	if a < b {
		return a
	}
	return b
}
