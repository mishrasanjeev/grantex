// Package grantex provides a Go SDK for the Grantex delegated authorization protocol.
//
// Create a client with NewClient and use its resource services (Agents, Tokens, Grants, etc.)
// to interact with the Grantex API.
//
//	client := grantex.NewClient("your-api-key")
//	agent, err := client.Agents.Register(ctx, grantex.RegisterAgentParams{
//	    Name:        "My Agent",
//	    Description: "An AI assistant",
//	    Scopes:      []string{"read:email", "send:email"},
//	})
//
// # License
//
// Apache-2.0 (see LICENSE): open source and free for any use, including
// commercial use. The Grantex auth service, portal and hosted services are
// licensed separately; see
// https://github.com/mishrasanjeev/grantex/blob/main/LICENSING.md.
package grantex

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"
)

const defaultBaseURL = "https://api.grantex.dev"
const defaultTimeout = 30 * time.Second

// Client is the main entry point for the Grantex SDK.
type Client struct {
	Agents              *AgentsService
	Tokens              *TokensService
	Grants              *GrantsService
	Audit               *AuditService
	Webhooks            *WebhooksService
	Billing             *BillingService
	Policies            *PoliciesService
	Compliance          *ComplianceService
	Anomalies           *AnomaliesService
	SCIM                *SCIMService
	SSO                 *SSOService
	PrincipalSessions   *PrincipalSessionsService
	Budgets             *BudgetsService
	Events              *EventsService
	Usage               *UsageService
	Domains             *DomainsService
	WebAuthn            *WebAuthnService
	Credentials         *CredentialsService
	Passports           *PassportsService
	Vault               *VaultService
	DPDP                *DPDPService
	Commerce            *CommerceService
	WalletSpendPolicies *WalletSpendPoliciesService
	Registry            *RegistryService
	ConsentBundles      *ConsentBundlesService
	EmergencyStop       *EmergencyStopService
	Revocations         *RevocationsService
	Decisions           *DecisionsService

	http            *httpClient
	manifestsMu     sync.RWMutex
	manifests       map[string]*ToolManifest
	jwksURI         string
	issuer          string
	audience        string
	revocationCheck RevocationCheckMode
}

// NewClient creates a new Grantex API client.
func NewClient(apiKey string, opts ...Option) *Client {
	cfg := &clientConfig{
		baseURL:         defaultBaseURL,
		timeout:         defaultTimeout,
		revocationCheck: RevocationCheckOnline,
	}
	for _, opt := range opts {
		opt(cfg)
	}

	hc := cfg.httpClient
	if hc == nil {
		hc = &http.Client{
			Timeout: cfg.timeout,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}

	h := &httpClient{
		baseURL:       cfg.baseURL,
		apiKey:        strings.TrimSpace(apiKey),
		client:        hc,
		maxRetries:    cfg.maxRetries,
		maxRetriesSet: cfg.maxRetriesSet,
	}

	jwksURI := cfg.jwksURI
	if jwksURI == "" {
		jwksURI = strings.TrimRight(cfg.baseURL, "/") + "/.well-known/jwks.json"
	}

	c := &Client{
		http:            h,
		manifests:       make(map[string]*ToolManifest),
		jwksURI:         jwksURI,
		issuer:          cfg.issuer,
		audience:        cfg.audience,
		revocationCheck: cfg.revocationCheck,
	}
	c.Agents = &AgentsService{http: h}
	c.Tokens = &TokensService{http: h}
	c.Grants = &GrantsService{http: h}
	c.Audit = &AuditService{http: h}
	c.Webhooks = &WebhooksService{http: h}
	c.Billing = &BillingService{http: h}
	c.Policies = &PoliciesService{http: h}
	c.Compliance = &ComplianceService{http: h}
	c.Anomalies = &AnomaliesService{http: h}
	c.SCIM = &SCIMService{http: h}
	c.SSO = &SSOService{http: h}
	c.PrincipalSessions = &PrincipalSessionsService{http: h}
	c.Budgets = &BudgetsService{http: h}
	c.Events = &EventsService{http: h}
	c.Usage = &UsageService{http: h}
	c.Domains = &DomainsService{http: h}
	c.WebAuthn = &WebAuthnService{http: h}
	c.Credentials = &CredentialsService{http: h}
	c.Passports = &PassportsService{http: h}
	c.Vault = &VaultService{http: h}
	c.DPDP = &DPDPService{http: h}
	c.Commerce = &CommerceService{http: h}
	c.WalletSpendPolicies = &WalletSpendPoliciesService{http: h}
	c.Registry = &RegistryService{http: h}
	c.ConsentBundles = &ConsentBundlesService{http: h}
	c.EmergencyStop = &EmergencyStopService{http: h}
	c.Revocations = &RevocationsService{http: h}
	c.Decisions = &DecisionsService{http: h}

	return c
}

// Signup registers a new developer account. This is a static operation that does not require an API key.
func Signup(ctx context.Context, params SignupParams, opts ...Option) (*SignupResponse, error) {
	cfg := &clientConfig{
		baseURL: defaultBaseURL,
		timeout: defaultTimeout,
	}
	for _, opt := range opts {
		opt(cfg)
	}

	hc := cfg.httpClient
	if hc == nil {
		hc = &http.Client{
			Timeout: cfg.timeout,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}

	h := &httpClient{
		baseURL:       cfg.baseURL,
		apiKey:        "",
		client:        hc,
		maxRetries:    cfg.maxRetries,
		maxRetriesSet: cfg.maxRetriesSet,
	}

	return unmarshal[SignupResponse](h.postNoRetry(ctx, "/v1/signup", params))
}

// LastRateLimit returns the rate limit metadata from the most recent API response, or nil if unavailable.
func (c *Client) LastRateLimit() *RateLimit {
	return c.http.getLastRateLimit()
}

// Authorize creates an authorization request for a user to grant permissions to an agent.
func (c *Client) Authorize(ctx context.Context, params AuthorizeParams) (*AuthorizationRequest, error) {
	return unmarshal[AuthorizationRequest](c.http.postNoRetry(ctx, "/v1/authorize", params))
}

// RotateKey rotates the developer API key.
func (c *Client) RotateKey(ctx context.Context) (*RotateKeyResponse, error) {
	return unmarshal[RotateKeyResponse](c.http.postNoRetry(ctx, "/v1/keys/rotate", nil))
}

// Me retrieves the authenticated developer account profile (GET /v1/me).
func (c *Client) Me(ctx context.Context) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](c.http.get(ctx, "/v1/me"))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// UpdateSettings updates developer settings such as FIDO/WebAuthn requirements (PATCH /v1/me).
func (c *Client) UpdateSettings(ctx context.Context, params UpdateDeveloperSettingsParams) (*UpdateDeveloperSettingsResponse, error) {
	return unmarshal[UpdateDeveloperSettingsResponse](c.http.patch(ctx, "/v1/me", params))
}

// Livez probes process liveness without DB/Redis I/O (GET /livez).
func (c *Client) Livez(ctx context.Context) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](c.http.get(ctx, "/livez"))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// Health probes service readiness including database and Redis status (GET /health).
func (c *Client) Health(ctx context.Context) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](c.http.get(ctx, "/health"))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}
