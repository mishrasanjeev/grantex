package grantex

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Permission represents a tool permission level in the Grantex scope hierarchy.
type Permission string

const (
	PermissionRead   Permission = "read"
	PermissionWrite  Permission = "write"
	PermissionDelete Permission = "delete"
	PermissionAdmin  Permission = "admin"
)

var permissionLevels = map[Permission]int{
	PermissionRead:   0,
	PermissionWrite:  1,
	PermissionDelete: 2,
	PermissionAdmin:  3,
}

// PermissionCovers reports whether granted satisfies required under the hierarchy
// admin > delete > write > read. Unknown values fail closed (return false).
func PermissionCovers(granted, required Permission) bool {
	g, okG := permissionLevels[granted]
	r, okR := permissionLevels[required]
	if !okG || !okR {
		return false
	}
	return g >= r
}

// RevocationCheckMode controls how Client.Enforce checks whether a grant has been revoked.
type RevocationCheckMode string

const (
	// RevocationCheckOnline queries GET /v1/revocations/status on every Enforce call (default).
	RevocationCheckOnline RevocationCheckMode = "online"
	// RevocationCheckOffline skips remote revocation checks (explicit opt-out).
	RevocationCheckOffline RevocationCheckMode = "offline"
)

// ToolManifest declares the required permission level for each tool on a connector.
type ToolManifest struct {
	Connector   string
	Version     string
	Description string
	Tools       map[string]Permission
}

// NewToolManifest validates and constructs a ToolManifest.
func NewToolManifest(connector string, tools map[string]Permission) (*ToolManifest, error) {
	if strings.TrimSpace(connector) == "" {
		return nil, errors.New("grantex: ToolManifest connector is required")
	}
	if len(tools) == 0 {
		return nil, errors.New("grantex: ToolManifest requires at least one tool")
	}
	copied := make(map[string]Permission, len(tools))
	for name, perm := range tools {
		if strings.TrimSpace(name) == "" {
			return nil, errors.New("grantex: ToolManifest tool name must not be empty")
		}
		if _, ok := permissionLevels[perm]; !ok {
			return nil, fmt.Errorf("grantex: invalid permission %q for tool %q", perm, name)
		}
		copied[name] = perm
	}
	return &ToolManifest{
		Connector: connector,
		Version:   "1.0.0",
		Tools:     copied,
	}, nil
}

// GetPermission returns the declared permission for a tool and whether it exists.
func (m *ToolManifest) GetPermission(tool string) (Permission, bool) {
	if m == nil {
		return "", false
	}
	perm, ok := m.Tools[tool]
	return perm, ok
}

// EnforceOptions configures one Client.Enforce call.
type EnforceOptions struct {
	GrantToken          string
	Connector           string
	Tool                string
	Amount              *float64
	Audience            string
	RevocationCheck     RevocationCheckMode
	ToolQualifiedScopes bool
	StandardClaimsOnly  bool
}

// EnforceResult is the fail-closed decision returned by Client.Enforce.
type EnforceResult struct {
	Allowed    bool                   `json:"allowed"`
	Reason     string                 `json:"reason"`
	ReasonCode string                 `json:"reasonCode,omitempty"`
	SubReason  string                 `json:"subReason,omitempty"`
	GrantID    string                 `json:"grantId"`
	AgentDID   string                 `json:"agentDid"`
	Scopes     []string               `json:"scopes"`
	Permission string                 `json:"permission"`
	Connector  string                 `json:"connector"`
	Tool       string                 `json:"tool"`
	Details    map[string]interface{} `json:"details,omitempty"`
}

// LoadManifest registers a tool manifest for use by Client.Enforce.
func (c *Client) LoadManifest(manifest *ToolManifest) {
	if manifest == nil || manifest.Connector == "" {
		return
	}
	c.manifestsMu.Lock()
	c.manifests[manifest.Connector] = manifest
	c.manifestsMu.Unlock()
}

// LoadManifests registers multiple tool manifests for use by Client.Enforce.
func (c *Client) LoadManifests(manifests []*ToolManifest) {
	c.manifestsMu.Lock()
	for _, m := range manifests {
		if m != nil && m.Connector != "" {
			c.manifests[m.Connector] = m
		}
	}
	c.manifestsMu.Unlock()
}

// Enforce verifies a grant token and evaluates whether it permits calling opts.Tool
// on opts.Connector against the loaded ToolManifest. Always fails closed.
func (c *Client) Enforce(ctx context.Context, opts EnforceOptions) (*EnforceResult, error) {
	res := &EnforceResult{
		Allowed:   false,
		Connector: opts.Connector,
		Tool:      opts.Tool,
		Scopes:    []string{},
	}

	revCheck := c.revocationCheck
	if opts.RevocationCheck != "" {
		if opts.RevocationCheck != RevocationCheckOnline && opts.RevocationCheck != RevocationCheckOffline {
			return nil, fmt.Errorf("grantex: invalid RevocationCheck %q", opts.RevocationCheck)
		}
		if revCheck == RevocationCheckOnline && opts.RevocationCheck == RevocationCheckOffline {
			return nil, errors.New("grantex: per-call RevocationCheck cannot loosen client online revocation check to offline")
		}
		revCheck = opts.RevocationCheck
	}

	verifyOpts := VerifyOptions{
		JwksURI:            c.jwksURI,
		Issuer:             c.issuer,
		StandardClaimsOnly: opts.StandardClaimsOnly,
	}
	expectedAudience := c.audience
	if opts.Audience != "" {
		expectedAudience = opts.Audience
	}

	grant, err := VerifyGrantToken(ctx, opts.GrantToken, verifyOpts)
	if err != nil {
		res.Reason = fmt.Sprintf("Token verification failed: %v", err)
		res.ReasonCode = "token_invalid"
		return res, nil
	}

	res.GrantID = grant.GrantID
	res.AgentDID = grant.AgentDID
	res.Scopes = append([]string(nil), grant.Scopes...)

	// 1a. Fail-closed audience check (RFC 7519 section 4.1.3).
	if expectedAudience == "" && len(grant.Audience) > 0 {
		res.Reason = "The grant token is for a specific audience and this client has no expected audience configured."
		res.ReasonCode = "token_invalid"
		res.SubReason = "audience_unconfigured"
		res.Details = map[string]interface{}{"token_audience": grant.Audience}
		return res, nil
	}
	if expectedAudience != "" {
		matched := false
		for _, aud := range grant.Audience {
			if aud == expectedAudience {
				matched = true
				break
			}
		}
		if !matched {
			res.Reason = fmt.Sprintf("The grant token audience does not include %q.", expectedAudience)
			res.ReasonCode = "token_invalid"
			res.SubReason = "audience_mismatch"
			res.Details = map[string]interface{}{
				"expected_audience": expectedAudience,
				"token_audience":    grant.Audience,
			}
			return res, nil
		}
	}

	// 1b. Revocation check (default: online, fail closed on transport/decode error).
	if revCheck == RevocationCheckOnline {
		status, statusErr := c.Revocations.Status(ctx, RevocationStatusParams{
			GrantID: grant.GrantID,
			JTI:     grant.TokenID,
		})
		if statusErr != nil || status == nil || (!status.Revoked && status.Status != "active") {
			res.Reason = "The revocation status of this grant could not be verified; denying fail-closed."
			res.ReasonCode = "grant_revoked"
			res.SubReason = "status_unavailable"
			return res, nil
		}
		if status.Revoked {
			res.Reason = fmt.Sprintf("This grant is %s.", status.Status)
			res.ReasonCode = "grant_revoked"
			if status.Status == "suspended" {
				res.SubReason = "suspended"
			} else if status.Status == "unknown" {
				res.SubReason = "status_unavailable"
			} else {
				res.SubReason = "revoked"
			}
			return res, nil
		}
	}

	// 2. Manifest & tool lookup (fail closed on unknown connector or tool).
	c.manifestsMu.RLock()
	manifest := c.manifests[opts.Connector]
	c.manifestsMu.RUnlock()
	if manifest == nil {
		res.Reason = fmt.Sprintf("No manifest loaded for connector %q. Load a manifest first.", opts.Connector)
		res.ReasonCode = "manifest_unknown_tool"
		res.SubReason = "unknown_connector"
		return res, nil
	}
	requiredPerm, ok := manifest.GetPermission(opts.Tool)
	if !ok {
		res.Reason = fmt.Sprintf("Unknown tool %q on connector %q. Tool not found in manifest.", opts.Tool, opts.Connector)
		res.ReasonCode = "manifest_unknown_tool"
		res.SubReason = "unknown_tool"
		return res, nil
	}
	res.Permission = string(requiredPerm)

	// 3. Resolve best granted permission for the connector/tool.
	grantedPerm, scopeMissing, namedTools := resolveGrantedPermission(grant.Scopes, opts.Connector, opts.Tool, opts.ToolQualifiedScopes)
	if scopeMissing {
		res.Reason = fmt.Sprintf("Grant scopes on connector %q name other tools, not %q.", opts.Connector, opts.Tool)
		res.ReasonCode = "tool_not_granted"
		res.SubReason = "tool_scope_missing"
		res.Details = map[string]interface{}{"tool_scopes": namedTools}
		return res, nil
	}
	if grantedPerm == "" {
		res.Reason = fmt.Sprintf("No scope grants access to connector %q.", opts.Connector)
		res.ReasonCode = "tool_not_granted"
		return res, nil
	}
	if !PermissionCovers(grantedPerm, requiredPerm) {
		res.Reason = fmt.Sprintf("%s scope does not permit %s operations on %s.", grantedPerm, requiredPerm, opts.Connector)
		res.ReasonCode = "permission_insufficient"
		return res, nil
	}

	// 4. Amount cap enforcement for tool:<connector>:<perm>[:<tool>]:capped:<N>.
	if opts.Amount != nil && (math.IsNaN(*opts.Amount) || math.IsInf(*opts.Amount, 0) || *opts.Amount < 0) {
		res.Reason = fmt.Sprintf("Amount must be a non-negative finite number to enforce a budget cap on %s.", opts.Connector)
		res.ReasonCode = "cap_exceeded"
		res.SubReason = "invalid_amount"
		return res, nil
	}
	capVal, hasCap, malformedCap := extractScopeCap(grant.Scopes, opts.Connector)
	if malformedCap {
		res.Reason = fmt.Sprintf("A capped scope on %s carries a malformed cap; refusing to authorize.", opts.Connector)
		res.ReasonCode = "cap_exceeded"
		res.SubReason = "malformed_cap"
		return res, nil
	}
	if hasCap {
		if opts.Amount == nil {
			res.Reason = fmt.Sprintf("A capped scope on %s limits the amount to %v and no amount was provided.", opts.Connector, capVal)
			res.ReasonCode = "cap_exceeded"
			res.SubReason = "amount_missing"
			res.Details = map[string]interface{}{"limit": capVal}
			return res, nil
		}
		if *opts.Amount > capVal {
			res.Reason = fmt.Sprintf("Amount %v exceeds budget cap of %v on %s.", *opts.Amount, capVal, opts.Connector)
			res.ReasonCode = "cap_exceeded"
			res.SubReason = "amount_cap"
			res.Details = map[string]interface{}{"limit": capVal, "amount": *opts.Amount}
			return res, nil
		}
	}

	res.Allowed = true
	res.Reason = ""
	return res, nil
}

func resolveGrantedPermission(scopes []string, connector, tool string, toolQualified bool) (Permission, bool, []string) {
	bestLevel := -1
	var bestPerm Permission
	anyScope := false
	connectorLevel := false
	toolNamed := false
	namedSet := map[string]struct{}{}

	for _, scope := range scopes {
		parts := strings.Split(scope, ":")
		if len(parts) < 3 || (parts[0] != "tool" && parts[0] != "agenticorg") || parts[1] != connector {
			continue
		}
		perm := Permission(parts[2])
		level, ok := permissionLevels[perm]
		if !ok {
			continue
		}
		anyScope = true
		if !toolQualified {
			if level > bestLevel {
				bestLevel = level
				bestPerm = perm
			}
			continue
		}
		qualifier := ""
		if len(parts) >= 4 {
			qualifier = parts[3]
		}
		if qualifier == "" || qualifier == "*" || qualifier == "capped" {
			connectorLevel = true
			if level > bestLevel {
				bestLevel = level
				bestPerm = perm
			}
			continue
		}
		namedSet[qualifier] = struct{}{}
		if qualifier == tool {
			toolNamed = true
			if level > bestLevel {
				bestLevel = level
				bestPerm = perm
			}
		}
	}

	if !anyScope {
		return "", false, nil
	}
	if toolQualified && !connectorLevel && !toolNamed {
		named := make([]string, 0, len(namedSet))
		for n := range namedSet {
			named = append(named, n)
		}
		return "", true, named
	}
	return bestPerm, false, nil
}

func extractScopeCap(scopes []string, connector string) (float64, bool, bool) {
	var minCap float64
	hasCap := false
	for _, scope := range scopes {
		parts := strings.Split(scope, ":")
		if len(parts) < 3 || (parts[0] != "tool" && parts[0] != "agenticorg") || parts[1] != connector {
			continue
		}
		for i := 3; i < len(parts); i++ {
			if parts[i] == "capped" {
				if i+1 >= len(parts) {
					return 0, false, true
				}
				v, err := strconv.ParseFloat(parts[i+1], 64)
				if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
					return 0, false, true
				}
				if !hasCap || v < minCap {
					minCap = v
					hasCap = true
				}
				break
			}
		}
	}
	return minCap, hasCap, false
}
