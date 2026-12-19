package grantex

import (
	"net/http"
	"time"
)

type clientConfig struct {
	baseURL         string
	timeout         time.Duration
	httpClient      *http.Client
	maxRetries      int
	maxRetriesSet   bool
	jwksURI         string
	issuer          string
	audience        string
	revocationCheck RevocationCheckMode
}

// Option configures a Grantex client.
type Option func(*clientConfig)

// WithBaseURL sets the API base URL. Defaults to "https://api.grantex.dev".
func WithBaseURL(url string) Option {
	return func(c *clientConfig) {
		c.baseURL = url
	}
}

// WithTimeout sets the HTTP request timeout. Defaults to 30 seconds.
func WithTimeout(d time.Duration) Option {
	return func(c *clientConfig) {
		c.timeout = d
	}
}

// WithHTTPClient sets a custom http.Client for requests.
func WithHTTPClient(client *http.Client) Option {
	return func(c *clientConfig) {
		c.httpClient = client
	}
}

// WithMaxRetries sets the maximum number of retry attempts for transient failures
// (HTTP 429, 502, 503, 504, and network errors). Defaults to 3. Set to 0 to disable retries.
func WithMaxRetries(n int) Option {
	return func(c *clientConfig) {
		c.maxRetries = n
		c.maxRetriesSet = true
	}
}

// WithJwksURI overrides the JWKS URL used by Client.Enforce for local JWT verification.
func WithJwksURI(uri string) Option {
	return func(c *clientConfig) {
		c.jwksURI = uri
	}
}

// WithIssuer sets the expected JWT issuer for Client.Enforce.
func WithIssuer(issuer string) Option {
	return func(c *clientConfig) {
		c.issuer = issuer
	}
}

// WithAudience sets the expected JWT audience for Client.Enforce.
func WithAudience(audience string) Option {
	return func(c *clientConfig) {
		c.audience = audience
	}
}

// WithRevocationCheck sets the revocation check mode for Client.Enforce.
// Defaults to RevocationCheckOnline.
func WithRevocationCheck(mode RevocationCheckMode) Option {
	return func(c *clientConfig) {
		c.revocationCheck = mode
	}
}
