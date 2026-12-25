package grantex

import (
	"context"
	"net/url"
)

// DecisionsService handles auth-service decision grant endpoints (/v1/decisions/*).
type DecisionsService struct {
	http *httpClient
}

// DecisionMemo is the memo reviewed by a human approver.
type DecisionMemo struct {
	Content string `json:"content"`
	Ref     string `json:"ref,omitempty"`
}

// DecisionPolicyScore is the structured policy score reviewed by a human approver.
type DecisionPolicyScore struct {
	Content map[string]interface{} `json:"content"`
	Ref     string                 `json:"ref,omitempty"`
}

// CreateDecisionRequestParams are the parameters for POST /v1/decisions/requests.
type CreateDecisionRequestParams struct {
	Action            map[string]interface{} `json:"action"`
	Connector         string                 `json:"connector"`
	CaseVersion       string                 `json:"caseVersion"`
	Memo              DecisionMemo           `json:"memo"`
	PolicyScore       DecisionPolicyScore    `json:"policyScore"`
	FourEyesOn        []string               `json:"fourEyesOn,omitempty"`
	ApprovalsRequired int                    `json:"approvalsRequired,omitempty"`
	ExpiresInSeconds  int                    `json:"expiresInSeconds,omitempty"`
	AgentID           string                 `json:"agentId,omitempty"`
	GrantID           string                 `json:"grantId,omitempty"`
}

// ConsumeDecisionParams are the parameters for POST /v1/decisions/consume.
type ConsumeDecisionParams struct {
	DecisionGrants []string               `json:"decisionGrants"`
	Action         map[string]interface{} `json:"action"`
	CaseVersion    string                 `json:"caseVersion"`
	AgentID        string                 `json:"agentId,omitempty"`
	AgentDID       string                 `json:"agentDid,omitempty"`
	GrantID        string                 `json:"grantId,omitempty"`
	GrantToken     string                 `json:"grantToken,omitempty"`
}

// ConsumeDecisionRequestParams are the parameters for POST /v1/decisions/requests/:requestId/consume.
type ConsumeDecisionRequestParams struct {
	Action      map[string]interface{} `json:"action"`
	CaseVersion string                 `json:"caseVersion"`
}

// ConsumedDecision is the issuer's confirmation that decision grants were consumed.
type ConsumedDecision struct {
	Consumed   bool                     `json:"consumed"`
	RequestID  string                   `json:"requestId"`
	JTIs       []string                 `json:"jtis"`
	ActionHash string                   `json:"actionHash"`
	Approvers  []map[string]interface{} `json:"approvers"`
}

// SetCaseVersion updates a case's current version (PUT /v1/decisions/cases/:caseId).
func (s *DecisionsService) SetCaseVersion(ctx context.Context, caseID, caseVersion string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.put(ctx, "/v1/decisions/cases/"+url.PathEscape(caseID), map[string]string{
		"caseVersion": caseVersion,
	}))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// CreateRequest creates a decision request for human approval (POST /v1/decisions/requests).
func (s *DecisionsService) CreateRequest(ctx context.Context, params CreateDecisionRequestParams) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/decisions/requests", params))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// GetRequest reads a decision request's status and approvals (GET /v1/decisions/requests/:requestId).
func (s *DecisionsService) GetRequest(ctx context.Context, requestID string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.get(ctx, "/v1/decisions/requests/"+url.PathEscape(requestID)))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// GetGrants retrieves approved decision grants using the requesting agent's grant token
// (POST /v1/decisions/requests/:requestId/grants).
func (s *DecisionsService) GetGrants(ctx context.Context, requestID, grantToken string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/decisions/requests/"+url.PathEscape(requestID)+"/grants", map[string]string{
		"grantToken": grantToken,
	}))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// CancelRequest cancels an open decision request (POST /v1/decisions/requests/:requestId/cancel).
func (s *DecisionsService) CancelRequest(ctx context.Context, requestID string) (map[string]interface{}, error) {
	res, err := unmarshal[map[string]interface{}](s.http.postNoRetry(ctx, "/v1/decisions/requests/"+url.PathEscape(requestID)+"/cancel", nil))
	if err != nil || res == nil {
		return nil, err
	}
	return *res, nil
}

// Consume atomically consumes decision grant tokens (POST /v1/decisions/consume).
// Never retried because consumption is single-use.
func (s *DecisionsService) Consume(ctx context.Context, params ConsumeDecisionParams) (*ConsumedDecision, error) {
	return unmarshal[ConsumedDecision](s.http.postNoRetry(ctx, "/v1/decisions/consume", params))
}

// ConsumeRequest consumes a platform-owned decision request by ID
// (POST /v1/decisions/requests/:requestId/consume). Never retried.
func (s *DecisionsService) ConsumeRequest(ctx context.Context, requestID string, params ConsumeDecisionRequestParams) (*ConsumedDecision, error) {
	return unmarshal[ConsumedDecision](s.http.postNoRetry(ctx, "/v1/decisions/requests/"+url.PathEscape(requestID)+"/consume", params))
}
