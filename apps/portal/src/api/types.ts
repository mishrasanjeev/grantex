// ── Developer ────────────────────────────────────────────────────────────
export interface Developer {
  developerId: string;
  name: string;
  email: string | null;
  mode: 'live' | 'sandbox';
  plan: string;
  fidoRequired: boolean;
  ssoEnforced?: boolean;
  humanSession?: boolean;
  fidoRpName: string | null;
  createdAt: string;
}

export interface SignupRequest {
  name: string;
  email?: string;
}

export interface SignupResponse extends Developer {
  apiKey: string;
}

export interface RotateKeyResponse {
  apiKey: string;
  rotatedAt: string;
}

// ── Agents ───────────────────────────────────────────────────────────────
export interface Agent {
  agentId: string;
  did: string;
  developerId: string;
  name: string;
  description: string | null;
  scopes: string[];
  status: 'active' | 'suspended' | 'draft' | 'retired';
  redirectUris?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateAgentRequest {
  name: string;
  description?: string | null;
  scopes: string[];
  redirectUris?: string[];
}

// ── Grants ───────────────────────────────────────────────────────────────
export interface Grant {
  grantId: string;
  agentId: string;
  principalId: string;
  developerId: string;
  scopes: string[];
  status: 'active' | 'revoked' | 'expired';
  issuedAt: string;
  expiresAt: string;
  revokedAt?: string;
  parentGrantId?: string;
  delegationDepth: number;
}

// ── Audit ────────────────────────────────────────────────────────────────
export interface AuditEntry {
  entryId: string;
  agentId: string;
  agentDid: string;
  grantId: string;
  principalId: string;
  developerId: string;
  action: string;
  metadata: Record<string, unknown>;
  hash: string;
  prevHash: string | null;
  timestamp: string;
  status: 'success' | 'failure' | 'blocked';
}

// ── Policies ─────────────────────────────────────────────────────────────
export interface Policy {
  id: string;
  name: string;
  effect: 'allow' | 'deny';
  priority: number;
  agentId: string | null;
  principalId: string | null;
  scopes: string[] | null;
  timeOfDayStart: string | null;
  timeOfDayEnd: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePolicyRequest {
  name: string;
  effect: 'allow' | 'deny';
  priority?: number;
  agentId?: string | null;
  principalId?: string | null;
  scopes?: string[] | null;
  timeOfDayStart?: string | null;
  timeOfDayEnd?: string | null;
}

// ── Anomalies ────────────────────────────────────────────────────────────
export interface Anomaly {
  id: string;
  type: 'rate_spike' | 'high_failure_rate' | 'new_principal' | 'off_hours_activity';
  severity: 'low' | 'medium' | 'high';
  agentId: string | null;
  principalId: string | null;
  description: string;
  metadata: Record<string, unknown>;
  detectedAt: string;
  acknowledgedAt: string | null;
}

// ── Compliance ───────────────────────────────────────────────────────────
export interface ComplianceSummary {
  generatedAt: string;
  agents: { total: number; active: number; suspended: number; revoked: number };
  grants: { total: number; active: number; revoked: number; expired: number };
  auditEntries: { total: number; success: number; failure: number; blocked: number };
  policies: { total: number };
  plan: string;
}

// ── Billing ──────────────────────────────────────────────────────────────
export interface Subscription {
  plan: string;
  status: string;
  currentPeriodEnd: string | null;
}

// ── List response wrapper ────────────────────────────────────────────────
export interface ListResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

// ── Budgets ──────────────────────────────────────────────────────────────
export interface BudgetAllocation {
  id: string;
  grantId: string;
  developerId: string;
  initialBudget: string;
  remainingBudget: string;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetTransaction {
  id: string;
  grantId: string;
  allocationId: string;
  amount: string;
  description: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

// ── Usage ────────────────────────────────────────────────────────────────
export interface UsageResponse {
  developerId: string;
  period: string;
  tokenExchanges: number;
  authorizations: number;
  verifications: number;
  totalRequests: number;
}

export interface UsageHistoryEntry {
  date: string;
  tokenExchanges: number;
  authorizations: number;
  verifications: number;
  totalRequests: number;
}

export interface UsageHistoryResponse {
  entries: UsageHistoryEntry[];
}

// ── Stats ────────────────────────────────────────────────────────────────
export interface DashboardStats {
  agents: number;
  activeGrants: number;
  auditEntries: number;
  anomalies: number;
}

// ── Domains ──────────────────────────────────────────────────────────────
export interface Domain {
  id: string;
  domain: string;
  verified: boolean;
  verificationToken?: string;
  instructions?: string;
  verifiedAt?: string | null;
  createdAt: string;
}
