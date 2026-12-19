package grantex

import (
	"context"
	"strconv"
)

// EmergencyStopService handles operator override / emergency stop endpoints.
type EmergencyStopService struct {
	http *httpClient
}

// EmergencyStopScope identifies the blast radius of an operator override.
type EmergencyStopScope struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

// EmergencyStopParams are the parameters for POST /v1/emergency-stop.
type EmergencyStopParams struct {
	Scope   EmergencyStopScope `json:"scope"`
	Reason  string             `json:"reason"`
	Confirm string             `json:"confirm"`
	DryRun  *bool              `json:"dryRun,omitempty"`
	Lockout *bool              `json:"lockout,omitempty"`
}

// EmergencyUnfreezeParams are the parameters for POST /v1/emergency-stop/unfreeze.
type EmergencyUnfreezeParams struct {
	Scope   EmergencyStopScope `json:"scope"`
	Reason  string             `json:"reason"`
	Confirm string             `json:"confirm"`
}

// ListEmergencyStopsParams configures pagination for GET /v1/emergency-stops.
type ListEmergencyStopsParams struct {
	Page     int
	PageSize int
}

// Stop halts grants under a scope (or simulates blast radius when DryRun is true).
func (s *EmergencyStopService) Stop(ctx context.Context, params EmergencyStopParams) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/emergency-stop", params))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// Unfreeze lifts an issuance lockout on a scope (POST /v1/emergency-stop/unfreeze).
func (s *EmergencyStopService) Unfreeze(ctx context.Context, params EmergencyUnfreezeParams) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/emergency-stop/unfreeze", params))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// List lists recorded operator override / emergency stops and active issuance lockouts.
func (s *EmergencyStopService) List(ctx context.Context, params *ListEmergencyStopsParams) (map[string]interface{}, error) {
	path := "/v1/emergency-stops"
	if params != nil {
		q := make(map[string]string)
		if params.Page > 0 {
			q["page"] = strconv.Itoa(params.Page)
		}
		if params.PageSize > 0 {
			q["pageSize"] = strconv.Itoa(params.PageSize)
		}
		path += buildQueryString(q)
	}
	res, err := unmarshal[map[string]interface{}](s.http.get(ctx, path))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}
