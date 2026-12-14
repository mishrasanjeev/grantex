import { api } from './client';

export type CommercePaymentStatus =
  | 'created'
  | 'authorized'
  | 'checkout_created'
  | 'payment_pending'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'expired';

export type CommerceEnvironment = 'sandbox' | 'live';
export type CommerceProviderKey = 'mock' | 'plural';
export type SandboxOnboardingState =
  | 'draft_created'
  | 'profile_incomplete'
  | 'sandbox_ready'
  | 'submitted_for_review'
  | 'blocked'
  | 'not_approved'
  | 'rollout_not_requested';

export interface CommercePaymentIntent {
  id: string;
  payment_intent_id?: string;
  tenant_id: string;
  merchant_id: string;
  agent_id: string;
  cart_id: string;
  passport_jti: string;
  amount: number | string;
  amount_minor_units?: number | string;
  currency: string;
  provider: CommerceProviderKey;
  provider_environment: CommerceEnvironment;
  provider_payment_id: string | null;
  provider_order_id: string | null;
  checkout_url: string | null;
  checkout_expires_at: string | null;
  status: CommercePaymentStatus;
  policy_version: string | null;
  decision_id: string | null;
  provider_raw_status: string | null;
  idempotency_key_hash?: string | null;
  reconciled_at: string | null;
  last_reconciliation_attempt_at: string | null;
  last_reconciliation_error: string | null;
  last_reconciliation_retryable: boolean | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface CommerceAuditEvent {
  id: string;
  tenant_id: string;
  merchant_id: string | null;
  agent_id: string | null;
  user_principal_id: string | null;
  event_type: string;
  resource_type: string | null;
  resource_id: string | null;
  passport_jti: string | null;
  policy_version: string | null;
  decision_id: string | null;
  idempotency_key_hash: string | null;
  request_id: string | null;
  occurred_at: string;
  metadata: Record<string, unknown>;
}

export interface CommercePassport {
  jti: string;
  tenant_id: string;
  merchant_id: string;
  agent_id: string;
  passport_type: 'browse' | 'checkout';
  subject: string;
  scopes: string[];
  max_amount: number | string | null;
  currency: string | null;
  environment: CommerceEnvironment;
  issued_at: string;
  expires_at: string;
  revoked: boolean;
  revocation_reason: string | null;
}

export interface CommerceMerchant {
  id: string;
  tenant_id: string;
  legal_name: string;
  display_name: string;
  category_preset: string;
  verification_status: string;
  environment: CommerceEnvironment;
  agentic_commerce_enabled: boolean;
  default_currency: string;
  country_code: string;
  support_email: string | null;
  support_url?: string | null;
  public_discovery_description_draft?: string | null;
  agentic_commerce_requested?: boolean;
  sandbox_onboarding_state?: SandboxOnboardingState;
  sandbox_onboarding_blocker?: string | null;
  sandbox_onboarding_updated_at?: string | null;
  disabled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CommerceSandboxOnboardingCheck {
  key:
    | 'merchant_profile_present'
    | 'category_preset_selected'
    | 'public_safe_description_present'
    | 'private_artifacts_not_stored'
    | 'no_production_allowlist_config_values'
    | 'no_live_provider_path'
    | 'no_checkout_payment_enablement';
  label: string;
  status: 'pass' | 'blocked';
  detail: string;
}

export interface CommerceCategoryReadinessItem {
  key:
    | 'category_preset_recognized'
    | 'public_display_name_present'
    | 'country_currency_present'
    | 'public_safe_description_present'
    | 'support_contact_present'
    | 'product_data_readiness'
    | 'warranty_summary'
    | 'return_policy_summary'
    | 'tax_gst_metadata'
    | 'inventory_freshness'
    | 'private_artifacts_not_stored'
    | 'no_production_allowlist_config_values'
    | 'no_live_provider_path'
    | 'no_checkout_payment_enablement';
  label: string;
  description: string;
  severity: 'required' | 'recommended' | 'blocked';
  status: 'pass' | 'fail' | 'blocked' | 'not_applicable';
  remediation: string;
}

export interface CommerceCategoryReadiness {
  preset_key: string | null;
  label: string;
  status: 'pass' | 'fail' | 'blocked';
  required_passed: boolean;
  score_percent: number;
  score: {
    passed: number;
    total: number;
    percentage: number;
    required_passed: number;
    required_total: number;
    blocked: number;
  };
  items: CommerceCategoryReadinessItem[];
  summary: string;
}

export interface CommerceCatalogReadinessItem {
  key:
    | 'catalog_products_present'
    | 'catalog_variants_present'
    | 'products_public_safe_title'
    | 'products_public_safe_description'
    | 'products_category_mapping'
    | 'variants_sku_present'
    | 'variants_price_currency_present'
    | 'products_image_media'
    | 'variants_availability_freshness'
    | 'variants_warranty_summary'
    | 'variants_return_policy_summary'
    | 'variants_tax_gst_metadata'
    | 'no_unsafe_catalog_text';
  label: string;
  description: string;
  severity: 'required' | 'recommended' | 'blocked';
  status: 'pass' | 'fail' | 'blocked' | 'not_applicable';
  count?: number;
  total?: number;
  remediation: string;
}

export interface CommerceCatalogReadiness {
  status: 'pass' | 'fail' | 'blocked';
  required_passed: boolean;
  score_percent: number;
  recommended_completion_percent: number;
  blocker_count: number;
  product_count: number;
  variant_count: number;
  score: {
    passed: number;
    total: number;
    percentage: number;
    required_passed: boolean;
    required_passed_count: number;
    required_total: number;
    recommended_passed: number;
    recommended_total: number;
    recommended_completion_percentage: number;
    blocker_count: number;
  };
  items: CommerceCatalogReadinessItem[];
  summary: string;
  intake: {
    manual_entry_supported: true;
    csv_dry_run_supported: true;
    bulk_api_dry_run_supported: true;
    async_import_job_supported: false;
    external_connector_supported: false;
  };
}

export type CommerceConnectorDryRunType = 'manual' | 'csv';
export type CommerceConnectorDryRunStatus = 'passed' | 'blocked';
export type CommerceConnectorDryRunReviewStatus =
  | 'pending_operator_review'
  | 'accepted_for_sandbox_followup'
  | 'needs_changes'
  | 'blocked';
export type CommerceConnectorDryRunReviewDecision =
  | 'accepted_for_sandbox_followup'
  | 'needs_changes'
  | 'blocked';
export type CommerceConnectorDryRunRemediationStatus =
  | 'remediation_requested'
  | 'waiting_for_corrected_dry_run'
  | 'corrected_dry_run_attached'
  | 'followup_review_requested'
  | 'followup_ready'
  | 'blocked_again'
  | 'closed_no_action';
export type CommerceConnectorDryRunRemediationTriageStatus =
  | 'triage_in_progress'
  | 'waiting_on_merchant'
  | 'ready_for_followup_review'
  | 'blocked_for_sandbox_followup'
  | 'closed_no_action';

export interface CommerceConnectorDryRunPreviewVariant {
  sku: string;
  variant_title: string | null;
  price_amount: number | string;
  currency: string;
  availability_status: 'in_stock' | 'out_of_stock' | 'pre_order' | 'back_order' | 'unknown';
  warranty_summary: string | null;
  return_policy_summary: string | null;
}

export interface CommerceConnectorDryRunPreviewProduct {
  source_product_ref: string;
  title: string;
  brand: string | null;
  description: string | null;
  image_url: string | null;
  category_preset: string;
  variants: CommerceConnectorDryRunPreviewVariant[];
}

export interface CommerceConnectorDryRunBlocker {
  code: string;
  message: string;
  row_index: number | null;
  field: string | null;
  remediation: string;
}

export interface CommerceConnectorDryRunWarning {
  code: string;
  message: string;
  row_index: number | null;
  field: string | null;
}

export interface CommerceConnectorDryRunResult {
  dry_run_id: string;
  tenant_id: string;
  merchant_id: string;
  connector_type: CommerceConnectorDryRunType;
  source_label: string;
  status: CommerceConnectorDryRunStatus;
  sandbox_only: true;
  not_live: true;
  not_approved: true;
  public_discovery_enabled: false;
  checkout_payment_enabled: false;
  live_provider_enabled: false;
  live_plural_enabled: false;
  rows_received: number;
  products_detected: number;
  variants_detected: number;
  would_create_count: number;
  would_update_count: number;
  would_archive_count: number;
  blocked_count: number;
  warning_count: number;
  normalized_preview: CommerceConnectorDryRunPreviewProduct[];
  blockers: CommerceConnectorDryRunBlocker[];
  warnings: CommerceConnectorDryRunWarning[];
  requested_audit_event_id: string;
  audit_event_id: string;
  generated_at: string;
  created_at: string;
}

export interface CommerceConnectorDryRunReview {
  review_id: string;
  tenant_id: string;
  merchant_id: string;
  dry_run_id: string;
  status: CommerceConnectorDryRunReviewStatus;
  decision: CommerceConnectorDryRunReviewDecision | null;
  decision_note: string | null;
  requested_by: {
    kind: 'operator' | 'merchant';
    id: string;
  };
  decided_by_operator_id: string | null;
  dry_run_status: CommerceConnectorDryRunStatus;
  dry_run_generated_at: string | null;
  evidence_summary: Record<string, unknown>;
  requested_audit_event_id: string;
  audit_event_id: string | null;
  controls: {
    sandbox_only: true;
    not_live: true;
    not_approved: true;
    public_discovery_enabled: false;
    checkout_payment_enabled: false;
    live_provider_enabled: false;
    live_plural_enabled: false;
    production_allowlist_written: false;
    review_is_production_approval: false;
    review_enables_connector_execution: false;
  };
  created_at: string | null;
  updated_at: string | null;
  decided_at: string | null;
}

export interface CommerceConnectorDryRunRemediation {
  remediation_id: string;
  tenant_id: string;
  merchant_id: string;
  original_dry_run_id: string;
  original_review_id: string;
  original_decision: 'needs_changes' | 'blocked';
  status: CommerceConnectorDryRunRemediationStatus;
  public_safe_note: string | null;
  blocker_summary: unknown[];
  warning_summary: unknown[];
  corrected_dry_run_id: string | null;
  followup_review_id: string | null;
  requested_by: {
    kind: 'operator' | 'merchant';
    id: string;
  };
  audit_references: {
    requested_audit_event_id: string;
    corrected_audit_event_id: string | null;
    followup_audit_event_id: string | null;
    closed_or_blocked_audit_event_id: string | null;
    triage_audit_event_id?: string | null;
  };
  triage?: {
    triage_status: CommerceConnectorDryRunRemediationTriageStatus | null;
    assigned_operator_id: string | null;
    triage_note: string | null;
    merchant_followup_summary: string | null;
    next_step: string | null;
    triaged_by_operator_id: string | null;
    triaged_at: string | null;
    triage_audit_event_id: string | null;
    triage_is_production_approval: false;
    triage_enables_connector_execution: false;
  };
  controls: {
    sandbox_only: true;
    not_live: true;
    not_approved: true;
    public_discovery_enabled: false;
    checkout_payment_enabled: false;
    live_provider_enabled: false;
    live_plural_enabled: false;
    production_allowlist_written: false;
    remediation_is_production_approval: false;
    remediation_enables_connector_execution: false;
    followup_ready_is_launch_approval: false;
    triage_is_production_approval?: false;
    triage_enables_connector_execution?: false;
  };
  created_at: string | null;
  updated_at: string | null;
}

export interface CommerceConnectorDryRunRemediationQueueItem extends CommerceConnectorDryRunRemediation {
  queue: {
    operator_queue_status: CommerceConnectorDryRunRemediationStatus;
    merchant_visible_status: CommerceConnectorDryRunRemediationStatus;
    requires_corrected_dry_run: boolean;
    requires_operator_followup: boolean;
    timeline_available: true;
    evidence_redacted: true;
  };
  summary: {
    blocker_count: number;
    warning_count: number;
    corrected_dry_run_attached: boolean;
    followup_review_requested: boolean;
    last_audit_event_id: string | null;
  };
}

export interface CommerceConnectorDryRunRemediationTimelineEntry {
  sequence: number;
  key: string;
  label: string;
  status: 'complete' | 'pending' | 'blocked';
  event_type: string;
  occurred_at: string | null;
  audit_event_id: string | null;
  actor: {
    kind: 'operator' | 'merchant' | null;
    id: string | null;
  };
  resource_references: Record<string, string | null>;
  evidence_summary: Record<string, unknown>;
  redaction: {
    raw_connector_rows_included: false;
    credentials_included: false;
    provider_metadata_included: false;
    merchant_private_api_payload_included: false;
    production_config_values_included: false;
  };
}

export interface CommerceConnectorDryRunRemediationTimeline {
  remediation: CommerceConnectorDryRunRemediation;
  timeline: CommerceConnectorDryRunRemediationTimelineEntry[];
  operator_queue: {
    queue_status: CommerceConnectorDryRunRemediationStatus;
    visible_to_operator: true;
    evidence_redacted: true;
    requires_corrected_dry_run: boolean;
    requires_operator_followup: boolean;
  };
  merchant_status: {
    visible_to_merchant: true;
    status: CommerceConnectorDryRunRemediationStatus;
    triage_status?: CommerceConnectorDryRunRemediationTriageStatus | null;
    merchant_followup_summary?: string | null;
    triage_next_step?: string | null;
    corrected_dry_run_id: string | null;
    followup_review_id: string | null;
    next_step: string;
  };
  redaction_summary: {
    blocker_summary_count: number;
    warning_summary_count: number;
    raw_connector_rows_included: false;
    credentials_included: false;
    provider_metadata_included: false;
    merchant_private_api_payload_included: false;
    production_config_values_included: false;
  };
  controls: {
    sandbox_only: true;
    not_live: true;
    not_approved: true;
    public_discovery_enabled: false;
    checkout_payment_enabled: false;
    live_provider_enabled: false;
    live_plural_enabled: false;
    production_allowlist_written: false;
    credential_entry_enabled: false;
    outbound_sync_enabled: false;
    production_connector_setup_enabled: false;
    provider_call_enabled: false;
    merchant_private_api_calls_enabled: false;
    remediation_is_production_approval: false;
    remediation_enables_connector_execution: false;
    followup_ready_is_launch_approval: false;
  };
}

export interface CommerceConnectorDryRunResponse {
  data: CommerceConnectorDryRunResult;
  audit_events: Array<{
    event_type: 'connector_dry_run_requested' | 'connector_dry_run_completed' | 'connector_dry_run_blocked';
    audit_event_id: string;
  }>;
}

export interface CommerceConnectorDryRunReviewResponse {
  data: CommerceConnectorDryRunReview;
  dry_run: CommerceConnectorDryRunResult;
  audit_event_id: string | null;
}

export interface CommerceConnectorDryRunRemediationResponse {
  data: CommerceConnectorDryRunRemediation;
  original_dry_run: CommerceConnectorDryRunResult;
  original_review: CommerceConnectorDryRunReview;
  audit_event_id: string | null;
}

export interface CommerceConnectorDryRunCorrectedResponse {
  data: CommerceConnectorDryRunRemediation;
  corrected_dry_run: CommerceConnectorDryRunResult;
  audit_event_id: string | null;
}

export interface CommerceConnectorDryRunFollowUpReviewResponse {
  data: CommerceConnectorDryRunRemediation;
  corrected_dry_run: CommerceConnectorDryRunResult;
  followup_review: CommerceConnectorDryRunReview;
  audit_event_id: string | null;
}

export interface CommerceConnectorDryRunRemediationTriageResponse {
  data: CommerceConnectorDryRunRemediation;
  audit_event_id: string | null;
  controls: CommerceConnectorDryRunRemediation['controls'] & {
    credential_entry_enabled: false;
    outbound_sync_enabled: false;
    production_connector_setup_enabled: false;
    provider_call_enabled: false;
    merchant_private_api_calls_enabled: false;
    triage_is_production_approval: false;
    triage_enables_connector_execution: false;
  };
}

export interface CommerceAgentFacingPreviewProductVariant {
  sku: string;
  variant_title: string | null;
  price_amount: number | string;
  currency: string;
  availability_status: 'in_stock' | 'out_of_stock' | 'pre_order' | 'back_order' | 'unknown';
  warranty_summary: string | null;
  return_policy_summary: string | null;
}

export interface CommerceAgentFacingPreviewProduct {
  sample_reference: string;
  title: string;
  description: string;
  image_url: string | null;
  category_preset: 'electronics_appliances';
  variants: CommerceAgentFacingPreviewProductVariant[];
}

export interface CommerceAgentFacingPreview {
  preview_status: 'ready' | 'blocked';
  preview_blockers: string[];
  sandbox_only: true;
  live_mode_status: 'not_live';
  production_approval_status: 'not_approved';
  rollout_status: 'rollout_not_requested';
  public_discovery_enabled: false;
  checkout_payment_enabled: false;
  live_provider_enabled: false;
  live_plural_enabled: false;
  merchant: {
    merchant_reference: string;
    display_name: string | null;
    category_preset: 'electronics_appliances' | null;
    country_code: string | null;
    default_currency: string | null;
    public_discovery_description_draft: string | null;
    support_email: string | null;
    support_url: string | null;
  };
  readiness_summary: {
    overall_status: 'pass' | 'fail' | 'blocked';
    overall_score_percent: number;
    category_status: 'pass' | 'fail' | 'blocked';
    category_score_percent: number;
    category_summary: string;
    catalog_status: 'pass' | 'fail' | 'blocked';
    catalog_score_percent: number;
    catalog_summary: string;
  };
  sample_products: CommerceAgentFacingPreviewProduct[];
  allowed_preview_capabilities: [
    'read_only_profile_preview',
    'read_only_catalog_preview',
    'readiness_review_preview',
  ];
  blocked_capabilities: [
    'public_discovery',
    'checkout_payment_creation',
    'live_payment',
    'live_plural',
    'provider_credentials',
    'order_fulfillment',
    'refunds_returns_execution',
    'production_allowlist',
  ];
  generated_at: string;
}

export interface CommerceReadOnlyDiscoveryReview {
  status: 'not_requested' | 'blocked' | 'eligible' | 'requested' | 'withdrawn' | 'rejected';
  eligible: boolean;
  sandbox_only: true;
  request_is_approval: false;
  live_mode_status: 'not_live';
  production_approval_status: 'not_approved';
  rollout_status: 'rollout_not_requested';
  public_discovery_enabled: false;
  checkout_payment_enabled: false;
  live_provider_enabled: false;
  live_plural_enabled: false;
  production_allowlist_written: false;
  requested_at: string | null;
  status_updated_at: string | null;
  blockers: string[];
  remediation: string[];
}

export type CommerceReadOnlyDiscoveryOperatorDecision =
  | 'changes_requested'
  | 'rejected'
  | 'rollout_proposal_ready';

export interface CommerceReadOnlyDiscoveryOperatorReview {
  merchant_id: string;
  tenant_id: string;
  merchant_reference: string;
  display_name: string | null;
  sandbox_onboarding_state: SandboxOnboardingState;
  review_request_status:
    | CommerceReadOnlyDiscoveryReview['status']
    | CommerceReadOnlyDiscoveryOperatorDecision;
  operator_decision: CommerceReadOnlyDiscoveryOperatorDecision | null;
  decision_reason: string | null;
  remediation_items: string[];
  requested_at: string | null;
  request_actor: string | null;
  decision_recorded_at: string | null;
  decision_actor: string | null;
  updated_at: string | null;
  readiness_summary: CommerceAgentFacingPreview['readiness_summary'];
  agent_facing_preview_status: CommerceAgentFacingPreview['preview_status'];
  blockers: string[];
  sandbox_only: true;
  request_is_approval: false;
  operator_decision_is_approval: false;
  rollout_proposal_ready_is_launch: false;
  live_mode_status: 'not_live';
  production_approval_status: 'not_approved';
  rollout_status: 'rollout_not_requested';
  public_discovery_enabled: false;
  checkout_payment_enabled: false;
  live_provider_enabled: false;
  live_plural_enabled: false;
  production_allowlist_written: false;
  audit_event_id: string | null;
}

export type CommerceReadOnlyDiscoveryRolloutProposalStatus =
  | 'not_created'
  | 'draft_created'
  | 'dry_run_passed'
  | 'dry_run_blocked'
  | 'withdrawn';

export interface CommerceReadOnlyDiscoveryRolloutProposal {
  merchant_id: string;
  tenant_id: string;
  merchant_reference: string;
  display_name: string | null;
  proposal_status: CommerceReadOnlyDiscoveryRolloutProposalStatus;
  proposal_note: string | null;
  dry_run_result: 'not_run' | 'passed' | 'blocked';
  created_at: string | null;
  updated_at: string | null;
  dry_run_checked_at: string | null;
  withdrawn_at: string | null;
  operator_review: {
    operator_decision: CommerceReadOnlyDiscoveryOperatorDecision | null;
    decision_reason: string | null;
    decision_recorded_at: string | null;
    decision_actor: string | null;
  };
  evidence: {
    merchant_sandbox_profile_summary: CommerceAgentFacingPreview['merchant'];
    category_readiness_summary: {
      status: CommerceAgentFacingPreview['readiness_summary']['category_status'];
      score_percent: number;
      summary: string;
    };
    catalog_readiness_summary: {
      status: CommerceAgentFacingPreview['readiness_summary']['catalog_status'];
      score_percent: number;
      product_count: number;
      variant_count: number;
      summary: string;
    };
    agent_facing_preview_summary: {
      preview_status: CommerceAgentFacingPreview['preview_status'];
      preview_blockers: string[];
      sample_product_count: number;
      allowed_preview_capabilities: CommerceAgentFacingPreview['allowed_preview_capabilities'];
      blocked_capabilities: CommerceAgentFacingPreview['blocked_capabilities'];
    };
    blocker_remediation_status: {
      blockers: string[];
      remediation_items: string[];
    };
    non_enabling_controls: {
      sandbox_only: true;
      production_approval_status: 'not_approved';
      rollout_status: 'rollout_not_requested';
      public_discovery_enabled: false;
      checkout_payment_enabled: false;
      live_provider_enabled: false;
      live_plural_enabled: false;
      production_allowlist_written: false;
    };
  };
  evidence_checklist: Array<{
    key: string;
    label: string;
    status: 'pass' | 'blocked';
  }>;
  blockers: string[];
  remediation_items: string[];
  sandbox_only: true;
  proposal_is_approval: false;
  dry_run_is_launch: false;
  public_discovery_enabled: false;
  checkout_payment_enabled: false;
  live_provider_enabled: false;
  live_plural_enabled: false;
  production_allowlist_written: false;
  live_mode_status: 'not_live';
  production_approval_status: 'not_approved';
  rollout_status: 'rollout_not_requested';
  audit_event_id: string | null;
}

export type CommerceAgenticOrgBuyerDiscoveryIntegrationStatus =
  | 'not_ready'
  | 'blocked'
  | 'sandbox_handoff_ready'
  | 'sandbox_handoff_requested'
  | 'sandbox_handoff_withdrawn';

export interface CommerceAgenticOrgBuyerDiscoveryPreview {
  merchant_id: string;
  tenant_id: string;
  merchant_reference: string;
  display_name: string | null;
  integration_status: CommerceAgenticOrgBuyerDiscoveryIntegrationStatus;
  handoff_requested_at: string | null;
  handoff_request_actor: string | null;
  handoff_withdrawn_at: string | null;
  handoff_withdraw_actor: string | null;
  audit_event_id: string | null;
  generated_at: string;
  merchant: CommerceAgentFacingPreview['merchant'];
  readiness_summary: CommerceAgentFacingPreview['readiness_summary'];
  agent_facing_preview_summary: {
    preview_status: CommerceAgentFacingPreview['preview_status'];
    preview_blockers: string[];
    sample_product_count: number;
    allowed_preview_capabilities: CommerceAgentFacingPreview['allowed_preview_capabilities'];
    blocked_capabilities: CommerceAgentFacingPreview['blocked_capabilities'];
  };
  rollout_proposal_summary: {
    proposal_status: CommerceReadOnlyDiscoveryRolloutProposalStatus;
    dry_run_result: CommerceReadOnlyDiscoveryRolloutProposal['dry_run_result'];
    dry_run_checked_at: string | null;
    operator_decision: CommerceReadOnlyDiscoveryOperatorDecision | null;
    proposal_audit_event_id: string | null;
  };
  evidence_checklist: Array<{
    key: string;
    label: string;
    status: 'pass' | 'blocked';
  }>;
  sample_products: CommerceAgentFacingPreviewProduct[];
  allowed_buyer_agent_capabilities: [
    'read_only_profile_discovery_preview',
    'read_only_catalog_discovery_preview',
    'buyer_agent_readiness_context',
  ];
  blocked_buyer_agent_capabilities: [
    'public_discovery',
    'checkout_payment_creation',
    'live_payment',
    'live_plural',
    'provider_credentials',
    'order_fulfillment',
    'refunds_returns_execution',
    'production_allowlist',
    'direct_merchant_system_access',
  ];
  blockers: string[];
  remediation_items: string[];
  sandbox_only: true;
  handoff_request_is_approval: false;
  buyer_agent_discovery_is_public: false;
  agenticorg_public_discovery_enabled: false;
  public_discovery_enabled: false;
  checkout_payment_enabled: false;
  live_provider_enabled: false;
  live_plural_enabled: false;
  production_allowlist_written: false;
  live_mode_status: 'not_live';
  production_approval_status: 'not_approved';
  rollout_status: 'rollout_not_requested';
}

export interface CommerceSchemaOrgJsonLdPreview {
  status: 'preview_only' | 'blocked';
  message: string;
  preview_only: true;
  publication_status: 'not_published';
  schemaorg_publication_enabled: false;
  public_discovery_enabled: false;
  checkout_payment_enabled: false;
  live_provider_enabled: false;
  live_plural_enabled: false;
  production_allowlist_written: false;
  live_mode_status: 'not_live';
  production_approval_status: 'not_approved';
  certification_claims: [];
  generated_at: string;
  jsonld: {
    '@context': 'https://schema.org';
    '@graph': Array<{
      '@type': 'Product';
      name: string;
      description?: string;
      image?: string;
      category?: string;
      brand?: { '@type': 'Brand'; name: string };
      offers?: Array<{
        '@type': 'Offer';
        price: string;
        priceCurrency: string;
        availability?: string;
        hasMerchantReturnPolicy?: {
          '@type': 'MerchantReturnPolicy';
          description: string;
          applicableCountry?: string;
        };
      }>;
    }>;
  };
  included_types: Array<'Product' | 'Offer' | 'MerchantReturnPolicy' | 'OfferShippingDetails'>;
  omitted_types: Array<'Product' | 'Offer' | 'MerchantReturnPolicy' | 'OfferShippingDetails'>;
  allowed_capabilities: ['schemaorg_jsonld_preview_read'];
  blocked_capabilities: Array<
    | 'schemaorg_publication'
    | 'public_discovery'
    | 'checkout_payment_creation'
    | 'live_payment'
    | 'live_plural'
    | 'provider_credentials'
    | 'production_allowlist'
  >;
  blockers: string[];
  remediation_items: string[];
  source_reference: {
    system: 'grantex';
    canonical_state: 'merchant_catalog_readiness';
    endpoint_template: '/v1/commerce/merchants/{merchant_id}/schemaorg-jsonld-preview';
    tenant_scoped: true;
  };
  evidence_summary: {
    product_count: number;
    offer_count: number;
    return_policy_count: number;
    shipping_details_count: number;
    omitted_unsafe_field_count: number;
    readiness_state: string;
    read_only: true;
    public_safe: true;
  };
}

export interface CommerceSandboxOnboarding {
  merchant_id: string;
  tenant_id: string;
  display_name: string | null;
  category_preset: string | null;
  country_code: string | null;
  default_currency: string | null;
  support_email: string | null;
  support_url: string | null;
  public_discovery_description_draft: string | null;
  environment: 'sandbox';
  agentic_commerce_requested: boolean;
  agentic_commerce_enabled: boolean;
  sandbox_onboarding_state: SandboxOnboardingState;
  sandbox_onboarding_blocker: string | null;
  sandbox_onboarding_updated_at: string | null;
  readiness: {
    ready: boolean;
    status: 'pass' | 'fail' | 'blocked';
    score_percent: number;
    checks: CommerceSandboxOnboardingCheck[];
    category_readiness: CommerceCategoryReadiness;
    catalog_readiness: CommerceCatalogReadiness;
    live_mode_status: 'not_live';
    production_approval_status: 'not_approved';
    rollout_status: 'rollout_not_requested';
  };
  agent_facing_preview: CommerceAgentFacingPreview;
  read_only_discovery_review: CommerceReadOnlyDiscoveryReview;
}

export interface CommerceAgent {
  id: string;
  tenant_id: string;
  display_name: string;
  agent_type: string;
  public_key_jwk: Record<string, unknown> | null;
  trust_status: 'pending' | 'trusted' | 'suspended' | 'disabled';
  status: 'active' | 'disabled';
  disabled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CommerceCatalogVariantSummary {
  variant_id: string;
  sku: string;
  variant_title: string | null;
  model: string | null;
  price_amount: number | string;
  currency: string;
  availability_status: 'in_stock' | 'out_of_stock' | 'pre_order' | 'back_order' | 'unknown';
  last_synced_at: string | null;
  stale: boolean;
  freshness: 'fresh' | 'stale';
}

export interface CommerceCatalogProductSummary {
  id: string;
  product_id: string;
  merchant_id: string;
  title: string;
  brand: string | null;
  image_url: string | null;
  category_preset: string;
  status?: 'active' | 'archived';
  archived_at?: string | null;
  variants_summary: CommerceCatalogVariantSummary[];
  updated_at: string;
}

export interface CommerceProductVariant {
  id: string;
  sku: string;
  parent_sku: string | null;
  model: string | null;
  variant_title: string | null;
  attributes: Record<string, unknown>;
  price_amount: number | string;
  currency: string;
  tax_inclusive: boolean;
  gst_slab: string | null;
  tax_rate: number | string | null;
  hsn_code: string | null;
  availability_status: 'in_stock' | 'out_of_stock' | 'pre_order' | 'back_order' | 'unknown';
  warranty_summary: string | null;
  return_policy_summary: string | null;
  last_synced_at: string | null;
  archived_at: string | null;
  stale?: boolean;
  freshness?: 'fresh' | 'stale';
}

export interface CommerceProduct {
  id: string;
  tenant_id: string;
  merchant_id: string;
  product_id: string;
  title: string;
  brand: string | null;
  description: string | null;
  image_url: string | null;
  category_preset: string;
  source_system: string;
  manually_maintained: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  variants: CommerceProductVariant[];
}

export type CommerceBulkProductInput = {
  merchant_id?: string;
  product_id: string;
  title: string;
  brand?: string | null;
  description?: string | null;
  image_url?: string | null;
  category_preset: string;
  source_system?: string;
  manually_maintained?: boolean;
  variants: Array<{
    sku: string;
    parent_sku?: string | null;
    model?: string | null;
    variant_title?: string | null;
    attributes?: Record<string, unknown>;
    price_amount: number;
    currency?: string;
    tax_inclusive?: boolean;
    gst_slab?: string | null;
    tax_rate?: number | null;
    hsn_code?: string | null;
    availability_status?: 'in_stock' | 'out_of_stock' | 'pre_order' | 'back_order' | 'unknown';
    warranty_summary?: string | null;
    return_policy_summary?: string | null;
    source_system?: string;
  }>;
};

export interface CommerceBulkProductRowResult {
  index: number;
  product_id: string | null;
  status: 'valid' | 'invalid' | 'upserted';
  variant_count?: number | null;
  field_errors: Record<string, string>;
}

export interface CommerceBulkProductIngestResponse {
  dry_run: boolean;
  summary: Record<string, number | string | boolean>;
  rows: CommerceBulkProductRowResult[];
  audit_event_id?: string | null;
}

export interface CommerceWebhookSource {
  tenant_id: string;
  merchant_id: string;
  source_key: string;
  display_name: string;
  status: 'active' | 'disabled';
  secret_last_rotated_at: string;
  created_at: string;
  updated_at: string;
}

export interface CommerceWebhookSourceWithSecret extends CommerceWebhookSource {
  webhook_secret: string;
}

export interface CommercePolicy {
  id: string;
  tenant_id: string;
  merchant_id: string;
  version: string;
  rules: Record<string, unknown>;
  status: 'draft' | 'active' | 'archived';
  created_by: string;
  activated_by: string | null;
  activated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CommercePolicyDecision {
  decision: 'allow' | 'deny' | 'requires_user_consent';
  reason: string;
  policy_id: string;
  policy_version: string;
  decision_id: string;
  passport_jti?: string | null;
}

export interface CommerceProviderCredential {
  id: string;
  tenant_id: string;
  merchant_id: string;
  provider_key: CommerceProviderKey;
  environment: CommerceEnvironment;
  credential_ref: string;
  secret_version: number;
  status: 'pending' | 'valid' | 'invalid' | 'disabled';
  last_validated_at: string | null;
  last_validation_error: Record<string, unknown> | null;
  capabilities: string[];
  created_at: string;
  updated_at: string;
  rotated_at: string | null;
  validation?: {
    valid: boolean;
    capabilities: string[];
    checked_at: string;
    merchant_account_ref?: string;
    error?: Record<string, unknown>;
  };
}

export interface CommerceOpsHealth {
  status: 'healthy' | 'degraded' | 'down';
  checked_at: string;
  tenant_id: string;
  merchant_id: string | null;
  environment: CommerceEnvironment;
  checks: {
    api: Record<string, unknown>;
    database: Record<string, unknown>;
    provider_adapters: {
      mock: Record<string, unknown>;
      plural: Record<string, unknown>;
    };
    reconciliation_worker: Record<string, unknown>;
    webhook_backlog: {
      backlog_count: number | null;
      recent_failure_count: number | null;
      error_code?: string | null;
    };
  };
  blockers: string[];
}

export interface CommerceProviderWebhookEvent {
  id: string;
  tenant_id: string | null;
  provider_key: CommerceProviderKey;
  merchant_id: string | null;
  payment_intent_id: string | null;
  provider_payment_id: string | null;
  provider_event_id: string;
  provider_event_type: string;
  signature_validation_status: 'valid' | 'invalid' | 'blocked';
  replay_status: 'fresh' | 'duplicate' | 'stale';
  processing_status: 'received' | 'processed' | 'ignored' | 'failed';
  payload_hash: string;
  error_code: string | null;
  error_message: string | null;
  attempt_count: number | string;
  received_at: string;
  processed_at: string | null;
  updated_at: string;
  replay_available: boolean;
  replay_blocker: string | null;
  replay_count: number | string;
  last_replayed_at: string | null;
}

export interface CommerceWellKnownProfile {
  version: string;
  merchant: {
    merchant_id: string;
    display_name: string;
    legal_name: string;
    environment: CommerceEnvironment;
    capabilities: string[];
  };
  environment: CommerceEnvironment;
  supported_tools: string[];
  capabilities: string[];
}

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).length > 0) {
      q.set(key, String(value));
    }
  }
  const text = q.toString();
  return text ? `?${text}` : '';
}

export function listCommercePaymentIntents(params: {
  merchantId?: string;
  status?: string;
  limit?: number;
} = {}): Promise<{ items: CommercePaymentIntent[]; next_cursor: string | null }> {
  return api.get<{ items: CommercePaymentIntent[]; next_cursor: string | null }>(`/v1/commerce/payments/intents${qs({
    merchant_id: params.merchantId,
    status: params.status,
    limit: params.limit,
  })}`);
}

export function reconcileCommercePaymentIntent(id: string): Promise<{
  data: CommercePaymentIntent;
  reconciliation: Record<string, unknown>;
  audit_event_id?: string;
}> {
  return api.post<{
    data: CommercePaymentIntent;
    reconciliation: Record<string, unknown>;
    audit_event_id?: string;
  }>(`/v1/commerce/payments/intents/${encodeURIComponent(id)}/reconcile`);
}

export function listCommerceAuditEvents(params: {
  merchantId?: string;
  agentId?: string;
  eventType?: string;
  passportJti?: string;
  limit?: number;
  cursor?: string;
} = {}): Promise<{ items: CommerceAuditEvent[]; next_cursor: string | null }> {
  return api.get<{ items: CommerceAuditEvent[]; next_cursor: string | null }>(`/v1/commerce/audit/events${qs({
    merchant_id: params.merchantId,
    agent_id: params.agentId,
    event_type: params.eventType,
    passport_jti: params.passportJti,
    limit: params.limit,
    cursor: params.cursor,
  })}`);
}

export function listCommercePassports(): Promise<{ items: CommercePassport[]; next_cursor: string | null }> {
  return api.get<{ items: CommercePassport[]; next_cursor: string | null }>('/v1/commerce/passports');
}

export function revokeCommercePassport(input: {
  jti: string;
  reason: string;
}): Promise<{ data: { jti: string; revoked: boolean; reason: string }; audit_event_id: string }> {
  return api.post<{ data: { jti: string; revoked: boolean; reason: string }; audit_event_id: string }>(
    '/v1/commerce/passports/revoke',
    input,
  );
}

export function getCommerceMerchant(merchantId: string): Promise<{ data: CommerceMerchant }> {
  return api.get<{ data: CommerceMerchant }>(`/v1/commerce/merchants/${encodeURIComponent(merchantId)}`);
}

export function getCommerceMerchantSandboxOnboarding(
  merchantId: string,
): Promise<{ data: CommerceSandboxOnboarding }> {
  return api.get<{ data: CommerceSandboxOnboarding }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/sandbox-onboarding`,
  );
}

export function updateCommerceMerchantSandboxOnboarding(
  merchantId: string,
  patch: Partial<Pick<CommerceSandboxOnboarding,
    'display_name' | 'category_preset' | 'default_currency' | 'country_code' | 'support_email' | 'support_url' | 'public_discovery_description_draft' | 'agentic_commerce_requested'>>,
): Promise<{ data: CommerceSandboxOnboarding; audit_event_id: string }> {
  return api.put<{ data: CommerceSandboxOnboarding; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/sandbox-onboarding`,
    patch,
  );
}

export function transitionCommerceMerchantSandboxOnboarding(
  merchantId: string,
  input: { targetState: SandboxOnboardingState; reason?: string },
): Promise<{ data: CommerceSandboxOnboarding; audit_event_id: string }> {
  return api.post<{ data: CommerceSandboxOnboarding; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/sandbox-onboarding/transition`,
    {
      target_state: input.targetState,
      ...(input.reason ? { reason: input.reason } : {}),
    },
  );
}

export function requestCommerceMerchantReadOnlyDiscoveryReview(
  merchantId: string,
): Promise<{ data: CommerceSandboxOnboarding; audit_event_id: string }> {
  return api.post<{ data: CommerceSandboxOnboarding; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/sandbox-onboarding/read-only-discovery-review-request`,
    {},
  );
}

export function listCommerceReadOnlyDiscoveryReviewRequests(params: {
  limit?: number;
} = {}): Promise<{ items: CommerceReadOnlyDiscoveryOperatorReview[]; next_cursor: string | null }> {
  return api.get<{ items: CommerceReadOnlyDiscoveryOperatorReview[]; next_cursor: string | null }>(
    `/v1/commerce/read-only-discovery-review-requests${qs({ limit: params.limit })}`,
  );
}

export function getCommerceMerchantReadOnlyDiscoveryReview(
  merchantId: string,
): Promise<{ data: CommerceReadOnlyDiscoveryOperatorReview }> {
  return api.get<{ data: CommerceReadOnlyDiscoveryOperatorReview }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/sandbox-onboarding/read-only-discovery-review`,
  );
}

export function recordCommerceReadOnlyDiscoveryReviewDecision(
  merchantId: string,
  input: {
    decision: CommerceReadOnlyDiscoveryOperatorDecision;
    reason: string;
    remediationItems?: string[];
  },
): Promise<{ data: CommerceReadOnlyDiscoveryOperatorReview; audit_event_id: string }> {
  return api.post<{ data: CommerceReadOnlyDiscoveryOperatorReview; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/sandbox-onboarding/read-only-discovery-review/decision`,
    {
      decision: input.decision,
      reason: input.reason,
      remediation_items: input.remediationItems ?? [],
    },
  );
}

export function getCommerceMerchantReadOnlyDiscoveryRolloutProposal(
  merchantId: string,
): Promise<{ data: CommerceReadOnlyDiscoveryRolloutProposal }> {
  return api.get<{ data: CommerceReadOnlyDiscoveryRolloutProposal }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/read-only-discovery-rollout-proposal`,
  );
}

export function createCommerceMerchantReadOnlyDiscoveryRolloutProposal(
  merchantId: string,
  input: { proposalNote?: string } = {},
): Promise<{ data: CommerceReadOnlyDiscoveryRolloutProposal; audit_event_id: string }> {
  return api.post<{ data: CommerceReadOnlyDiscoveryRolloutProposal; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/read-only-discovery-rollout-proposal`,
    input.proposalNote ? { proposal_note: input.proposalNote } : {},
  );
}

export function dryRunCommerceMerchantReadOnlyDiscoveryRolloutProposal(
  merchantId: string,
  input: { proposalNote?: string } = {},
): Promise<{ data: CommerceReadOnlyDiscoveryRolloutProposal; audit_event_id: string }> {
  return api.post<{ data: CommerceReadOnlyDiscoveryRolloutProposal; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/read-only-discovery-rollout-proposal/dry-run`,
    input.proposalNote ? { proposal_note: input.proposalNote } : {},
  );
}

export function withdrawCommerceMerchantReadOnlyDiscoveryRolloutProposal(
  merchantId: string,
  input: { reason?: string } = {},
): Promise<{ data: CommerceReadOnlyDiscoveryRolloutProposal; audit_event_id: string }> {
  return api.post<{ data: CommerceReadOnlyDiscoveryRolloutProposal; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/read-only-discovery-rollout-proposal/withdraw`,
    input.reason ? { reason: input.reason } : {},
  );
}

export function getCommerceMerchantAgenticOrgBuyerDiscoveryPreview(
  merchantId: string,
): Promise<{ data: CommerceAgenticOrgBuyerDiscoveryPreview }> {
  return api.get<{ data: CommerceAgenticOrgBuyerDiscoveryPreview }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/agenticorg-buyer-discovery-preview`,
  );
}

export function getCommerceMerchantSchemaOrgJsonLdPreview(
  merchantId: string,
): Promise<{ data: CommerceSchemaOrgJsonLdPreview }> {
  return api.get<{ data: CommerceSchemaOrgJsonLdPreview }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/schemaorg-jsonld-preview`,
  );
}

export function requestCommerceMerchantAgenticOrgBuyerDiscoveryHandoff(
  merchantId: string,
  input: { handoffNote?: string } = {},
): Promise<{ data: CommerceAgenticOrgBuyerDiscoveryPreview; audit_event_id: string }> {
  return api.post<{ data: CommerceAgenticOrgBuyerDiscoveryPreview; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/agenticorg-buyer-discovery-handoff-request`,
    input.handoffNote ? { handoff_note: input.handoffNote } : {},
  );
}

export function withdrawCommerceMerchantAgenticOrgBuyerDiscoveryHandoff(
  merchantId: string,
  input: { reason?: string } = {},
): Promise<{ data: CommerceAgenticOrgBuyerDiscoveryPreview; audit_event_id: string }> {
  return api.post<{ data: CommerceAgenticOrgBuyerDiscoveryPreview; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/agenticorg-buyer-discovery-handoff-withdraw`,
    input.reason ? { reason: input.reason } : {},
  );
}

export function updateCommerceMerchant(
  merchantId: string,
  patch: Partial<Pick<CommerceMerchant,
    'legal_name' | 'display_name' | 'category_preset' | 'default_currency' | 'country_code' | 'support_email' | 'agentic_commerce_enabled'>>,
): Promise<{ data: CommerceMerchant; audit_event_id: string }> {
  return api.patch<{ data: CommerceMerchant; audit_event_id: string }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}`,
    patch,
  );
}

export function disableMerchantAgenticCommerce(
  merchantId: string,
  reason: string,
): Promise<{ data: { merchant_id: string; agentic_commerce_enabled: boolean; disabled: boolean }; audit_event_id: string }> {
  return api.post<{
    data: { merchant_id: string; agentic_commerce_enabled: boolean; disabled: boolean };
    audit_event_id: string;
  }>(`/v1/commerce/merchants/${encodeURIComponent(merchantId)}/disable-agentic-commerce`, { reason });
}

export function enableMerchantAgenticCommerce(
  merchantId: string,
  input: {
    reason: string;
    reviewedPolicyId: string;
    incidentReference?: string;
    confirmReenable: boolean;
  },
): Promise<{
  data: {
    merchant_id: string;
    agentic_commerce_enabled: boolean;
    disabled: boolean;
    reviewed_policy_id: string;
  };
  audit_event_id: string;
}> {
  return api.post<{
    data: {
      merchant_id: string;
      agentic_commerce_enabled: boolean;
      disabled: boolean;
      reviewed_policy_id: string;
    };
    audit_event_id: string;
  }>(`/v1/commerce/merchants/${encodeURIComponent(merchantId)}/enable-agentic-commerce`, {
    reason: input.reason,
    reviewed_policy_id: input.reviewedPolicyId,
    ...(input.incidentReference ? { incident_reference: input.incidentReference } : {}),
    confirm_reenable: input.confirmReenable,
  });
}

export function listCommerceAgents(params: {
  merchantId?: string;
  status?: 'active' | 'disabled';
  trustStatus?: 'pending' | 'trusted' | 'suspended' | 'disabled';
  limit?: number;
  cursor?: string;
} = {}): Promise<{ items: CommerceAgent[]; next_cursor: string | null }> {
  return api.get<{ items: CommerceAgent[]; next_cursor: string | null }>(`/v1/commerce/agents${qs({
    merchant_id: params.merchantId,
    status: params.status,
    trust_status: params.trustStatus,
    limit: params.limit,
    cursor: params.cursor,
  })}`);
}

export function updateCommerceAgent(
  agentId: string,
  patch: Partial<Pick<CommerceAgent, 'display_name' | 'status' | 'trust_status'>>,
): Promise<{ data: CommerceAgent; audit_event_id: string }> {
  return api.patch<{ data: CommerceAgent; audit_event_id: string }>(
    `/v1/commerce/agents/${encodeURIComponent(agentId)}`,
    patch,
  );
}

export function listCommerceProducts(params: {
  merchantId?: string;
  status?: 'active' | 'archived' | 'all';
  query?: string;
  categoryPreset?: string;
  limit?: number;
  cursor?: string;
} = {}): Promise<{ items: CommerceCatalogProductSummary[]; next_cursor: string | null }> {
  return api.get<{ items: CommerceCatalogProductSummary[]; next_cursor: string | null }>(`/v1/commerce/catalog/products${qs({
    merchant_id: params.merchantId,
    status: params.status,
    query: params.query,
    category_preset: params.categoryPreset,
    limit: params.limit,
    cursor: params.cursor,
  })}`);
}

export function updateCommerceProduct(
  productId: string,
  patch: Record<string, unknown>,
  merchantId?: string,
): Promise<{ data: CommerceProduct; audit_event_id: string }> {
  return api.patch<{ data: CommerceProduct; audit_event_id: string }>(
    `/v1/commerce/catalog/products/${encodeURIComponent(productId)}${qs({ merchant_id: merchantId })}`,
    patch,
  );
}

export function bulkIngestCommerceProducts(input: {
  merchantId: string;
  dryRun?: boolean;
  products: CommerceBulkProductInput[];
}): Promise<CommerceBulkProductIngestResponse> {
  return api.post<CommerceBulkProductIngestResponse>('/v1/commerce/catalog/products/bulk', {
    merchant_id: input.merchantId,
    dry_run: input.dryRun ?? true,
    products: input.products,
  });
}

export function runCommerceConnectorDryRun(input: {
  merchantId: string;
  connectorType: CommerceConnectorDryRunType;
  sourceLabel: string;
  sourceSnapshotAt?: string;
  previewLimit?: number;
  rows: Array<Record<string, unknown>>;
}): Promise<CommerceConnectorDryRunResponse> {
  return api.post<CommerceConnectorDryRunResponse>(
    `/v1/commerce/merchants/${encodeURIComponent(input.merchantId)}/connectors/dry-run`,
    {
      connector_type: input.connectorType,
      source_label: input.sourceLabel,
      ...(input.sourceSnapshotAt ? { source_snapshot_at: input.sourceSnapshotAt } : {}),
      ...(input.previewLimit ? { preview_limit: input.previewLimit } : {}),
      rows: input.rows,
    },
  );
}

export function getCommerceConnectorDryRun(
  merchantId: string,
  dryRunId: string,
): Promise<{ data: CommerceConnectorDryRunResult }> {
  return api.get<{ data: CommerceConnectorDryRunResult }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/dry-runs/${encodeURIComponent(dryRunId)}`,
  );
}

export function requestCommerceConnectorDryRunReview(
  merchantId: string,
  dryRunId: string,
  input: { requestNote?: string } = {},
): Promise<CommerceConnectorDryRunReviewResponse> {
  return api.post<CommerceConnectorDryRunReviewResponse>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/dry-runs/${encodeURIComponent(dryRunId)}/review-request`,
    {
      ...(input.requestNote ? { request_note: input.requestNote } : {}),
    },
  );
}

export function getCommerceConnectorDryRunReview(
  merchantId: string,
  dryRunId: string,
): Promise<CommerceConnectorDryRunReviewResponse> {
  return api.get<CommerceConnectorDryRunReviewResponse>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/dry-runs/${encodeURIComponent(dryRunId)}/review`,
  );
}

export function recordCommerceConnectorDryRunReviewDecision(
  merchantId: string,
  dryRunId: string,
  input: {
    decision: CommerceConnectorDryRunReviewDecision;
    decisionNote?: string;
  },
): Promise<CommerceConnectorDryRunReviewResponse> {
  return api.post<CommerceConnectorDryRunReviewResponse>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/dry-runs/${encodeURIComponent(dryRunId)}/review/decision`,
    {
      decision: input.decision,
      ...(input.decisionNote ? { decision_note: input.decisionNote } : {}),
    },
  );
}

export function createCommerceConnectorDryRunRemediation(
  merchantId: string,
  dryRunId: string,
  input: { publicSafeNote?: string } = {},
): Promise<CommerceConnectorDryRunRemediationResponse> {
  return api.post<CommerceConnectorDryRunRemediationResponse>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/dry-runs/${encodeURIComponent(dryRunId)}/remediation`,
    {
      ...(input.publicSafeNote ? { public_safe_note: input.publicSafeNote } : {}),
    },
  );
}

export function getCommerceConnectorDryRunRemediation(
  merchantId: string,
  remediationId: string,
): Promise<{ data: CommerceConnectorDryRunRemediation }> {
  return api.get<{ data: CommerceConnectorDryRunRemediation }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/remediations/${encodeURIComponent(remediationId)}`,
  );
}

export function listCommerceConnectorDryRunRemediations(params: {
  merchantId?: string;
  status?: CommerceConnectorDryRunRemediationStatus;
  triageStatus?: CommerceConnectorDryRunRemediationTriageStatus;
  originalDecision?: 'needs_changes' | 'blocked';
  hasCorrectedDryRun?: boolean;
  hasFollowupReview?: boolean;
  limit?: number;
} = {}): Promise<{
  items: CommerceConnectorDryRunRemediationQueueItem[];
  next_cursor: string | null;
  filters: Record<string, unknown>;
  controls: Record<string, unknown>;
}> {
  return api.get<{
    items: CommerceConnectorDryRunRemediationQueueItem[];
    next_cursor: string | null;
    filters: Record<string, unknown>;
    controls: Record<string, unknown>;
  }>(`/v1/commerce/connectors/remediations${qs({
    merchant_id: params.merchantId,
    status: params.status,
    triage_status: params.triageStatus,
    original_decision: params.originalDecision,
    has_corrected_dry_run: params.hasCorrectedDryRun,
    has_followup_review: params.hasFollowupReview,
    limit: params.limit,
  })}`);
}

export function getCommerceConnectorDryRunRemediationTimeline(
  merchantId: string,
  remediationId: string,
): Promise<{ data: CommerceConnectorDryRunRemediationTimeline }> {
  return api.get<{ data: CommerceConnectorDryRunRemediationTimeline }>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/remediations/${encodeURIComponent(remediationId)}/timeline`,
  );
}

export function recordCommerceConnectorDryRunRemediationTriage(
  merchantId: string,
  remediationId: string,
  input: {
    triageStatus: CommerceConnectorDryRunRemediationTriageStatus;
    assignedOperatorId?: string;
    triageNote?: string;
    merchantFollowupSummary?: string;
    nextStep?: string;
  },
): Promise<CommerceConnectorDryRunRemediationTriageResponse> {
  return api.post<CommerceConnectorDryRunRemediationTriageResponse>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/remediations/${encodeURIComponent(remediationId)}/triage`,
    {
      triage_status: input.triageStatus,
      ...(input.assignedOperatorId ? { assigned_operator_id: input.assignedOperatorId } : {}),
      ...(input.triageNote ? { triage_note: input.triageNote } : {}),
      ...(input.merchantFollowupSummary ? { merchant_followup_summary: input.merchantFollowupSummary } : {}),
      ...(input.nextStep ? { next_step: input.nextStep } : {}),
    },
  );
}

export function attachCommerceConnectorRemediationCorrectedDryRun(
  merchantId: string,
  remediationId: string,
  input: { correctedDryRunId: string; publicSafeNote?: string },
): Promise<CommerceConnectorDryRunCorrectedResponse> {
  return api.post<CommerceConnectorDryRunCorrectedResponse>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/remediations/${encodeURIComponent(remediationId)}/corrected-dry-run`,
    {
      corrected_dry_run_id: input.correctedDryRunId,
      ...(input.publicSafeNote ? { public_safe_note: input.publicSafeNote } : {}),
    },
  );
}

export function requestCommerceConnectorRemediationFollowUpReview(
  merchantId: string,
  remediationId: string,
  input: { requestNote?: string } = {},
): Promise<CommerceConnectorDryRunFollowUpReviewResponse> {
  return api.post<CommerceConnectorDryRunFollowUpReviewResponse>(
    `/v1/commerce/merchants/${encodeURIComponent(merchantId)}/connectors/remediations/${encodeURIComponent(remediationId)}/follow-up-review`,
    {
      ...(input.requestNote ? { request_note: input.requestNote } : {}),
    },
  );
}

export function listCommerceWebhookSources(params: {
  merchantId?: string;
  status?: 'active' | 'disabled';
} = {}): Promise<{ items: CommerceWebhookSource[] }> {
  return api.get<{ items: CommerceWebhookSource[] }>(`/v1/commerce/webhook-sources${qs({
    merchant_id: params.merchantId,
    status: params.status,
  })}`);
}

export function createCommerceWebhookSource(input: {
  merchantId: string;
  sourceKey: string;
  displayName: string;
}): Promise<{ data: CommerceWebhookSourceWithSecret; audit_event_id: string }> {
  return api.post<{ data: CommerceWebhookSourceWithSecret; audit_event_id: string }>(
    '/v1/commerce/webhook-sources',
    {
      merchant_id: input.merchantId,
      source_key: input.sourceKey,
      display_name: input.displayName,
    },
  );
}

export function updateCommerceWebhookSource(
  sourceKey: string,
  input: { merchantId: string; displayName?: string; status?: 'active' | 'disabled' },
): Promise<{ data: CommerceWebhookSource; audit_event_id: string }> {
  return api.patch<{ data: CommerceWebhookSource; audit_event_id: string }>(
    `/v1/commerce/webhook-sources/${encodeURIComponent(sourceKey)}${qs({ merchant_id: input.merchantId })}`,
    {
      ...(input.displayName !== undefined ? { display_name: input.displayName } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
  );
}

export function rotateCommerceWebhookSourceSecret(
  sourceKey: string,
  merchantId: string,
): Promise<{ data: CommerceWebhookSourceWithSecret; audit_event_id: string }> {
  return api.post<{ data: CommerceWebhookSourceWithSecret; audit_event_id: string }>(
    `/v1/commerce/webhook-sources/${encodeURIComponent(sourceKey)}/rotate-secret`,
    { merchant_id: merchantId },
  );
}

export function listCommercePolicies(params: {
  merchantId?: string;
  status?: 'draft' | 'active' | 'archived';
  limit?: number;
} = {}): Promise<{ items: CommercePolicy[]; next_cursor: string | null }> {
  return api.get<{ items: CommercePolicy[]; next_cursor: string | null }>(`/v1/commerce/policies${qs({
    merchant_id: params.merchantId,
    status: params.status,
    limit: params.limit,
  })}`);
}

export function evaluateCommercePolicy(input: {
  merchantId: string;
  agentId: string;
  actionScope: string;
  passportJwt: string;
  amountMinorUnits?: number;
  currency?: string;
  environment?: CommerceEnvironment;
  resourceType?: string;
  resourceId?: string;
}): Promise<{ data: CommercePolicyDecision; audit_event_id?: string | null }> {
  return api.post<{ data: CommercePolicyDecision; audit_event_id?: string | null }>(
    '/v1/commerce/policies/evaluate',
    {
      merchant_id: input.merchantId,
      agent_id: input.agentId,
      passport_jwt: input.passportJwt,
      action_scope: input.actionScope,
      amount_minor_units: input.amountMinorUnits,
      currency: input.currency,
      environment: input.environment,
      resource_type: input.resourceType,
      resource_id: input.resourceId,
    },
  );
}

export function listCommerceProviderCredentials(params: {
  merchantId?: string;
  providerKey?: CommerceProviderKey;
  environment?: CommerceEnvironment;
} = {}): Promise<{ items: CommerceProviderCredential[]; next_cursor: string | null }> {
  return api.get<{ items: CommerceProviderCredential[]; next_cursor: string | null }>(`/v1/commerce/provider-credentials${qs({
    merchant_id: params.merchantId,
    provider_key: params.providerKey,
    environment: params.environment,
  })}`);
}

export function validateCommerceProviderCredential(
  credentialId: string,
): Promise<{ data: CommerceProviderCredential; audit_event_id: string }> {
  return api.post<{ data: CommerceProviderCredential; audit_event_id: string }>(
    `/v1/commerce/provider-credentials/${encodeURIComponent(credentialId)}/validate`,
  );
}

export function getCommerceOpsHealth(params: {
  merchantId?: string;
  environment?: CommerceEnvironment;
} = {}): Promise<CommerceOpsHealth> {
  return api.get<CommerceOpsHealth>(`/v1/commerce/ops/health${qs({
    merchant_id: params.merchantId,
    environment: params.environment,
  })}`);
}

export function listCommerceProviderWebhookEvents(params: {
  merchantId?: string;
  providerKey?: CommerceProviderKey;
  processingStatus?: 'received' | 'processed' | 'ignored' | 'failed';
  limit?: number;
} = {}): Promise<{
  items: CommerceProviderWebhookEvent[];
  next_cursor: string | null;
  replay_available: boolean;
  replay_blocker: string | null;
}> {
  return api.get<{
    items: CommerceProviderWebhookEvent[];
    next_cursor: string | null;
    replay_available: boolean;
    replay_blocker: string | null;
  }>(`/v1/commerce/ops/provider-webhook-events${qs({
    merchant_id: params.merchantId,
    provider_key: params.providerKey,
    processing_status: params.processingStatus,
    limit: params.limit,
  })}`);
}

export function replayCommerceProviderWebhookEvent(
  eventId: string,
  input: { reason: string; dryRun?: boolean },
): Promise<{
  data: {
    status: 'eligible' | 'processed' | 'duplicate';
    dry_run?: boolean;
    event_id: string;
    provider_key?: CommerceProviderKey;
    provider_event_id: string;
    provider_event_type?: string;
    payment_intent_id: string;
    current_payment_status?: CommercePaymentStatus;
    target_payment_status?: CommercePaymentStatus;
    payment_status?: CommercePaymentStatus;
    replay_count?: number | string;
  };
  requested_audit_event_id?: string;
  audit_event_id?: string;
  payment_audit_event_id?: string;
}> {
  return api.post<{
    data: {
      status: 'eligible' | 'processed' | 'duplicate';
      dry_run?: boolean;
      event_id: string;
      provider_key?: CommerceProviderKey;
      provider_event_id: string;
      provider_event_type?: string;
      payment_intent_id: string;
      current_payment_status?: CommercePaymentStatus;
      target_payment_status?: CommercePaymentStatus;
      payment_status?: CommercePaymentStatus;
      replay_count?: number | string;
    };
    requested_audit_event_id?: string;
    audit_event_id?: string;
    payment_audit_event_id?: string;
  }>(`/v1/commerce/ops/provider-webhook-events/${encodeURIComponent(eventId)}/replay`, {
    reason: input.reason,
    dry_run: input.dryRun ?? false,
  });
}

export function getCommerceWellKnownProfile(
  merchantId?: string,
): Promise<CommerceWellKnownProfile> {
  return api.get<CommerceWellKnownProfile>(`/.well-known/grantex-commerce${qs({ merchant_id: merchantId })}`);
}
