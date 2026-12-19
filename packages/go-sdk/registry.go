package grantex

import (
	"context"
	"net/url"
	"strconv"
	"strings"
)

// RegistryService handles trust registry lookups, public organization listings,
// organization registration, and DNS TXT verification.
type RegistryService struct {
	http *httpClient
}

// RegistryOrgStats contains aggregate activity metrics for a registry organization.
type RegistryOrgStats struct {
	TotalAgents        int     `json:"totalAgents"`
	WeeklyActiveGrants int     `json:"weeklyActiveGrants"`
	AverageRating      float64 `json:"averageRating"`
}

// RegistryOrgSummary summarizes an organization in the public registry.
type RegistryOrgSummary struct {
	DID               string           `json:"did"`
	Name              *string          `json:"name"`
	Description       *string          `json:"description"`
	VerificationLevel string           `json:"verificationLevel"`
	Badges            []string         `json:"badges"`
	Stats             RegistryOrgStats `json:"stats"`
	Website           *string          `json:"website"`
	LogoURL           *string          `json:"logoUrl"`
}

// TrustRegistryRecord represents an organization trust record from /v1/trust-registry.
type TrustRegistryRecord struct {
	OrganizationDID    string                   `json:"organizationDID"`
	VerifiedAt         *string                  `json:"verifiedAt"`
	VerificationMethod *string                  `json:"verificationMethod"`
	TrustLevel         string                   `json:"trustLevel"`
	Domains            []string                 `json:"domains"`
	Name               *string                  `json:"name"`
	Description        *string                  `json:"description"`
	Badges             []string                 `json:"badges"`
	Stats              *RegistryOrgStats        `json:"stats,omitempty"`
	Agents             []map[string]interface{} `json:"agents,omitempty"`
}

// ListTrustRecordsResponse wraps records from GET /v1/trust-registry.
type ListTrustRecordsResponse struct {
	Records []TrustRegistryRecord `json:"records"`
}

// ListRegistryOrgsParams filters public registry organization listings.
type ListRegistryOrgsParams struct {
	Q        string
	Verified *bool
	Limit    int
	Offset   int
}

// ListRegistryOrgsResponse wraps organizations from GET /v1/registry/orgs.
type ListRegistryOrgsResponse struct {
	Data []RegistryOrgSummary   `json:"data"`
	Meta map[string]interface{} `json:"meta"`
}

// RegisterRegistryOrgParams are the parameters for POST /v1/registry/orgs.
type RegisterRegistryOrgParams struct {
	DID          string                 `json:"did"`
	Name         string                 `json:"name"`
	Description  string                 `json:"description,omitempty"`
	Website      string                 `json:"website,omitempty"`
	LogoURL      string                 `json:"logoUrl,omitempty"`
	ContactEmail string                 `json:"contactEmail,omitempty"`
	PublicKey    map[string]interface{} `json:"publicKey,omitempty"`
}

// VerifyDNSResponse is returned by DNS TXT verification endpoints.
type VerifyDNSResponse struct {
	Verified        bool    `json:"verified"`
	OrganizationDID string  `json:"organizationDID,omitempty"`
	Domain          string  `json:"domain,omitempty"`
	VerifiedAt      *string `json:"verifiedAt,omitempty"`
	Instructions    string  `json:"instructions,omitempty"`
}

// LookupOrg looks up an organization trust record by DID (GET /v1/trust-registry/:orgDID).
func (s *RegistryService) LookupOrg(ctx context.Context, orgDID string) (*TrustRegistryRecord, error) {
	return unmarshal[TrustRegistryRecord](s.http.get(ctx, "/v1/trust-registry/"+url.PathEscape(orgDID)))
}

// ListTrustRecords lists all trust registry records (GET /v1/trust-registry).
func (s *RegistryService) ListTrustRecords(ctx context.Context) (*ListTrustRecordsResponse, error) {
	return unmarshal[ListTrustRecordsResponse](s.http.get(ctx, "/v1/trust-registry"))
}

// ListOrgs searches or lists public registry organizations (GET /v1/registry/orgs).
func (s *RegistryService) ListOrgs(ctx context.Context, params *ListRegistryOrgsParams) (*ListRegistryOrgsResponse, error) {
	path := "/v1/registry/orgs"
	if params != nil {
		q := make(map[string]string)
		if params.Q != "" {
			q["q"] = params.Q
		}
		if params.Verified != nil {
			q["verified"] = strconv.FormatBool(*params.Verified)
		}
		if params.Limit > 0 {
			q["limit"] = strconv.Itoa(params.Limit)
		}
		if params.Offset > 0 {
			q["offset"] = strconv.Itoa(params.Offset)
		}
		path += buildQueryString(q)
	}
	return unmarshal[ListRegistryOrgsResponse](s.http.get(ctx, path))
}

// GetOrg fetches full public registry detail for an organization DID (GET /v1/registry/orgs/:did).
func (s *RegistryService) GetOrg(ctx context.Context, did string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.get(ctx, "/v1/registry/orgs/"+url.PathEscape(did)))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// RegisterOrg registers an organization in the public registry (POST /v1/registry/orgs).
func (s *RegistryService) RegisterOrg(ctx context.Context, params RegisterRegistryOrgParams) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/registry/orgs", params))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// VerifyDNS triggers DNS TXT verification for a domain or did:web:<domain>
// (POST /v1/trust-registry/verify-dns).
func (s *RegistryService) VerifyDNS(ctx context.Context, domainOrDID string) (*VerifyDNSResponse, error) {
	domain := domainOrDID
	if strings.HasPrefix(domainOrDID, "did:web:") {
		raw := strings.SplitN(strings.TrimPrefix(domainOrDID, "did:web:"), ":", 2)[0]
		if decoded, err := url.PathUnescape(raw); err == nil {
			domain = decoded
		} else {
			domain = raw
		}
	}
	return unmarshal[VerifyDNSResponse](s.http.postNoRetry(ctx, "/v1/trust-registry/verify-dns", map[string]string{
		"domain": domain,
	}))
}

// VerifyOrgDNS triggers DNS TXT verification for a registered org ID
// (POST /v1/registry/orgs/:orgId/verify-dns).
func (s *RegistryService) VerifyOrgDNS(ctx context.Context, orgID string) (*VerifyDNSResponse, error) {
	return unmarshal[VerifyDNSResponse](s.http.postNoRetry(ctx, "/v1/registry/orgs/"+url.PathEscape(orgID)+"/verify-dns", map[string]interface{}{}))
}
