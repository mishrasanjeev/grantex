package grantex

import (
	"context"
	"strconv"
)

// RevocationsService queries the revocation feed and per-credential status endpoints.
type RevocationsService struct {
	http *httpClient
}

// RevocationEntry is one entry in GET /v1/revocations.
type RevocationEntry struct {
	Seq       int64   `json:"seq"`
	Kind      string  `json:"kind"`
	ID        string  `json:"id"`
	Action    string  `json:"action"`
	ExpiresAt *string `json:"expiresAt,omitempty"`
	RevokedAt string  `json:"revokedAt,omitempty"`
}

// ListRevocationsParams configures GET /v1/revocations.
type ListRevocationsParams struct {
	Since     *int64
	PageToken string
	Limit     int
	Wait      int
}

// ListRevocationsResponse is the response from GET /v1/revocations.
type ListRevocationsResponse struct {
	Entries       []RevocationEntry `json:"entries"`
	NextPageToken *string           `json:"nextPageToken,omitempty"`
	Cursor        int64             `json:"cursor"`
	Snapshot      bool              `json:"snapshot"`
	ServerTime    string            `json:"serverTime"`
}

// RevocationStatusParams identifies the credential to check on GET /v1/revocations/status.
type RevocationStatusParams struct {
	GrantID string
	JTI     string
}

// RevocationStatusResponse is the response from GET /v1/revocations/status.
type RevocationStatusResponse struct {
	Status    string  `json:"status"`
	Revoked   bool    `json:"revoked"`
	ExpiresAt *string `json:"expiresAt,omitempty"`
	CheckedAt string  `json:"checkedAt,omitempty"`
}

// List fetches a revocation snapshot (when Since is nil) or incremental updates since a cursor.
func (s *RevocationsService) List(ctx context.Context, params *ListRevocationsParams) (*ListRevocationsResponse, error) {
	path := "/v1/revocations"
	if params != nil {
		q := make(map[string]string)
		if params.Since != nil {
			q["since"] = strconv.FormatInt(*params.Since, 10)
		}
		if params.PageToken != "" {
			q["pageToken"] = params.PageToken
		}
		if params.Limit > 0 {
			q["limit"] = strconv.Itoa(params.Limit)
		}
		if params.Wait > 0 {
			q["wait"] = strconv.Itoa(params.Wait)
		}
		path += buildQueryString(q)
	}
	return unmarshal[ListRevocationsResponse](s.http.get(ctx, path))
}

// Status checks the current revocation status of one credential (GET /v1/revocations/status).
func (s *RevocationsService) Status(ctx context.Context, params RevocationStatusParams) (*RevocationStatusResponse, error) {
	q := make(map[string]string)
	if params.GrantID != "" {
		q["grantId"] = params.GrantID
	}
	if params.JTI != "" {
		q["jti"] = params.JTI
	}
	return unmarshal[RevocationStatusResponse](s.http.get(ctx, "/v1/revocations/status"+buildQueryString(q)))
}
