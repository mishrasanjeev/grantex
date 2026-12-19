package grantex

import (
	"context"
	"net/url"
	"strconv"
)

// ConsentBundlesService manages offline consent bundles and offline audit synchronization.
type ConsentBundlesService struct {
	http *httpClient
}

// CreateConsentBundleParams are the parameters for POST /v1/consent-bundles.
type CreateConsentBundleParams struct {
	AgentID                  string   `json:"agentId"`
	UserID                   string   `json:"userId"`
	Scopes                   []string `json:"scopes"`
	GrantID                  string   `json:"grantId,omitempty"`
	Audience                 string   `json:"audience,omitempty"`
	OfflineTTL               string   `json:"offlineTTL,omitempty"`
	OfflineAuditKeyAlgorithm string   `json:"offlineAuditKeyAlgorithm,omitempty"`
	DeviceID                 string   `json:"deviceId,omitempty"`
	DevicePlatform           string   `json:"devicePlatform,omitempty"`
}

// ListConsentBundlesParams filters GET /v1/consent-bundles.
type ListConsentBundlesParams struct {
	AgentID string
	UserID  string
	Status  string
	Limit   int
}

// OfflineAuditSyncEntry is a single signed entry submitted to POST /v1/audit/offline-sync.
type OfflineAuditSyncEntry struct {
	Seq       int                    `json:"seq"`
	Timestamp string                 `json:"timestamp"`
	Action    string                 `json:"action"`
	AgentDID  string                 `json:"agentDID"`
	GrantID   string                 `json:"grantId"`
	Scopes    []string               `json:"scopes"`
	Result    string                 `json:"result"`
	Metadata  map[string]interface{} `json:"metadata,omitempty"`
	PrevHash  string                 `json:"prevHash"`
	Hash      string                 `json:"hash"`
	Signature string                 `json:"signature"`
}

// OfflineAuditSyncParams are the parameters for POST /v1/audit/offline-sync.
type OfflineAuditSyncParams struct {
	BundleID string                  `json:"bundleId"`
	DeviceID string                  `json:"deviceId,omitempty"`
	Entries  []OfflineAuditSyncEntry `json:"entries"`
}

// Create issues an offline consent bundle (POST /v1/consent-bundles).
func (s *ConsentBundlesService) Create(ctx context.Context, params CreateConsentBundleParams) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/consent-bundles", params))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// List lists offline consent bundles (GET /v1/consent-bundles).
func (s *ConsentBundlesService) List(ctx context.Context, params *ListConsentBundlesParams) (map[string]interface{}, error) {
	path := "/v1/consent-bundles"
	if params != nil {
		q := make(map[string]string)
		if params.AgentID != "" {
			q["agentId"] = params.AgentID
		}
		if params.UserID != "" {
			q["userId"] = params.UserID
		}
		if params.Status != "" {
			q["status"] = params.Status
		}
		if params.Limit > 0 {
			q["limit"] = strconv.Itoa(params.Limit)
		}
		path += buildQueryString(q)
	}
	res, err := unmarshal[map[string]interface{}](s.http.get(ctx, path))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// Get fetches a single consent bundle by ID (GET /v1/consent-bundles/:bundleId).
func (s *ConsentBundlesService) Get(ctx context.Context, bundleID string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.get(ctx, "/v1/consent-bundles/"+url.PathEscape(bundleID)))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// GetAudit fetches synced offline audit entries for a consent bundle.
func (s *ConsentBundlesService) GetAudit(ctx context.Context, bundleID string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.get(ctx, "/v1/consent-bundles/"+url.PathEscape(bundleID)+"/audit"))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// GetRevocationStatus checks the current revocation status of a consent bundle.
func (s *ConsentBundlesService) GetRevocationStatus(ctx context.Context, bundleID string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.get(ctx, "/v1/consent-bundles/"+url.PathEscape(bundleID)+"/revocation-status"))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// Refresh refreshes a consent bundle checkpoint (POST /v1/consent-bundles/:bundleId/refresh).
func (s *ConsentBundlesService) Refresh(ctx context.Context, bundleID string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/consent-bundles/"+url.PathEscape(bundleID)+"/refresh", map[string]interface{}{}))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// Revoke revokes a consent bundle (POST /v1/consent-bundles/:bundleId/revoke).
func (s *ConsentBundlesService) Revoke(ctx context.Context, bundleID string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/consent-bundles/"+url.PathEscape(bundleID)+"/revoke", map[string]interface{}{}))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// OfflineAuditSync uploads signed offline audit entries (POST /v1/audit/offline-sync).
func (s *ConsentBundlesService) OfflineAuditSync(ctx context.Context, params OfflineAuditSyncParams) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/audit/offline-sync", params))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}
