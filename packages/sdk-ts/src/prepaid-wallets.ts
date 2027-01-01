import type { OAuthAgentClient } from './oauth-agent.js';

export type PrepaidCustodyMode = 'sandbox_ledger' | 'external';
export type PrepaidWalletStatus = 'active' | 'blocked' | 'closed';
export type WalletAssignmentStatus = 'active' | 'blocked' | 'revoked';
export type WalletSpendPolicyScope = 'assignment' | 'wallet' | 'agent' | 'group' | 'principal' | 'developer';
export type WalletSpendPolicyEffect = 'limit' | 'deny' | 'require_approval';
export type WalletSpendPolicyWindow = 'per_authorization' | 'rolling' | 'calendar_day' | 'calendar_week' | 'calendar_month' | 'lifetime';
export type WalletSpendPolicyStatus = 'active' | 'disabled' | 'revoked';

export interface PrepaidWallet {
  walletId: string;
  principalId: string;
  name: string;
  custodyMode: PrepaidCustodyMode;
  provider: string | null;
  providerWalletId: string | null;
  walletAddress: string | null;
  network: string;
  asset: string;
  decimals: number;
  availableAmount: string;
  reservedAmount: string;
  lowBalanceThreshold: string;
  maxBalance: string | null;
  maxReloadAmount: string | null;
  reloadCumulativeLimit: string | null;
  reloadPeriodSeconds: number | null;
  reloadCountLimit: number | null;
  status: PrepaidWalletStatus;
  blockedAt: string | null;
  blockedReason: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/** Agent-visible wallet projection. Custody provider identifiers and metadata are never exposed. */
export interface AssignedPrepaidWallet {
  walletId: string;
  name: string;
  network: string;
  asset: string;
  decimals: number;
  availableAmount: string;
  reservedAmount: string;
  lowBalanceThreshold: string;
  status: PrepaidWalletStatus;
  blockedAt: string | null;
  blockedReason: string | null;
  assignmentId: string;
  assignmentStatus: WalletAssignmentStatus;
  perTransactionLimit: string;
  cumulativeLimit: string;
  cumulativePeriodSeconds: number;
  allowedRecipients: string[];
  allowedScopes: string[];
  allowedResourceOrigins: string[];
  allowAnyRecipient: boolean;
  allowAnyScope: boolean;
  allowAnyResource: boolean;
  budgetGroup: string | null;
  validFrom: string;
  validUntil: string | null;
  allWalletsBlocked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WalletAssignment {
  assignmentId: string;
  walletId: string;
  agentId: string;
  principalId: string;
  status: WalletAssignmentStatus;
  perTransactionLimit: string;
  cumulativeLimit: string;
  cumulativePeriodSeconds: number;
  allowedRecipients: string[];
  allowedScopes: string[];
  allowedResourceOrigins: string[];
  allowAnyRecipient: boolean;
  allowAnyScope: boolean;
  allowAnyResource: boolean;
  budgetGroup: string | null;
  validFrom: string;
  validUntil: string | null;
  blockedAt: string | null;
  blockedReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePrepaidWalletParams {
  name: string;
  custodyMode: PrepaidCustodyMode;
  provider?: string;
  providerWalletId?: string;
  walletAddress?: string;
  network: string;
  asset: string;
  decimals?: number;
  lowBalanceThreshold?: string;
  maxBalance?: string;
  maxReloadAmount?: string;
  reloadCumulativeLimit?: string;
  reloadPeriodSeconds?: number;
  reloadCountLimit?: number;
  metadata?: Record<string, unknown>;
}

export interface AssignPrepaidWalletParams {
  agentId: string;
  perTransactionLimit: string;
  cumulativeLimit: string;
  cumulativePeriodSeconds: number;
  allowedRecipients?: string[];
  allowedScopes?: string[];
  allowedResourceOrigins?: string[];
  allowAnyRecipient?: boolean;
  allowAnyScope?: boolean;
  allowAnyResource?: boolean;
  budgetGroup?: string;
  validUntil?: string;
}

export interface PrepaidAuthorizationRequest {
  walletId?: string;
  amount: string;
  asset: string;
  network: string;
  recipient: string;
  resource: string;
  scope: string;
  maxTimeoutSeconds: number;
  idempotencyKey: string;
  approvalRequestId?: string;
  merchantId?: string;
  purpose?: string;
  projectId?: string;
  costCenter?: string;
}

export interface PrepaidAuthorization {
  evmPayment?: {
    signature: string;
    authorization: { from: string; to: string; value: string; validAfter: string; validBefore: string; nonce: string };
  };
  authorization: string;
  reservationId: string;
  walletId: string;
  assignmentId: string;
  amount: string;
  asset: string;
  network: string;
  recipient: string;
  expiresAt: string;
  remainingAvailable: string;
  remainingCumulative: string;
  policyDecisionId: string | null;
}

export interface PrepaidApprovalRequired {
  status: 'approval_required';
  approvalRequestId: string;
  walletId: string;
  assignmentId: string;
  policyIds: string[];
  expiresAt: string;
}

export type PrepaidAuthorizationResponse = PrepaidAuthorization | PrepaidApprovalRequired;

export interface WalletSpendPolicyInput {
  name: string;
  description?: string;
  scopeType: WalletSpendPolicyScope;
  scopeId?: string;
  effect: WalletSpendPolicyEffect;
  onExceed?: 'deny' | 'require_approval';
  maxAmount?: string;
  maxCount?: number;
  windowType?: WalletSpendPolicyWindow;
  windowSeconds?: number;
  recipients?: string[];
  resourceOrigins?: string[];
  actionScopes?: string[];
  assets?: string[];
  networks?: string[];
  merchantIds?: string[];
  purposes?: string[];
  projectIds?: string[];
  costCenters?: string[];
  requireVerifiedMerchant?: boolean;
  priority?: number;
  validFrom?: string;
  validUntil?: string;
}

export interface WalletSpendPolicy {
  policyId: string;
  developerId: string;
  principalId: string | null;
  name: string;
  description: string | null;
  scopeType: WalletSpendPolicyScope;
  scopeId: string | null;
  effect: WalletSpendPolicyEffect;
  onExceed: 'deny' | 'require_approval';
  maxAmount: string | null;
  maxCount: number | null;
  windowType: WalletSpendPolicyWindow;
  windowSeconds: number | null;
  recipients: string[];
  resourceOrigins: string[];
  actionScopes: string[];
  assets: string[];
  networks: string[];
  merchantIds: string[];
  purposes: string[];
  projectIds: string[];
  costCenters: string[];
  requireVerifiedMerchant: boolean;
  priority: number;
  status: WalletSpendPolicyStatus;
  version: number;
  validFrom: string;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WalletPaymentApproval {
  approvalRequestId: string;
  walletId: string;
  assignmentId: string;
  agentId: string;
  amount: string;
  asset: string;
  network: string;
  recipient: string;
  resource: string;
  scope: string;
  merchantId: string | null;
  purpose: string | null;
  projectId: string | null;
  costCenter: string | null;
  policyIds: string[];
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired';
  reason: string | null;
  expiresAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
  reservationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WalletReloadRequest {
  reloadRequestId: string;
  walletId: string;
  assignmentId: string | null;
  agentId: string | null;
  amount: string;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'funded';
  requestedBy: 'agent' | 'principal';
  externalReference: string | null;
  createdAt: string;
  decidedAt: string | null;
  fundedAt: string | null;
}

export interface PrepaidWalletActivity {
  assignments: WalletAssignment[];
  reservations: Array<Record<string, unknown>>;
  reloadRequests: WalletReloadRequest[];
  ledger: Array<Record<string, unknown>>;
  policyDecisions: Array<Record<string, unknown>>;
  paymentApprovals: WalletPaymentApproval[];
}

export const BASE_USDC_NETWORK = 'eip155:8453' as const;
export const BASE_USDC_ASSET = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' as const;
export const BASE_USDC_DECIMALS = 6 as const;

export type BaseUsdcReloadQuoteReason =
  | 'covered'
  | 'underfunded'
  | 'unsupported_network'
  | 'unsupported_asset'
  | 'quote_expired'
  | 'invalid_amount';

export interface BaseUsdcReloadQuoteCheckInput {
  /** Required reload amount in integer USDC base units (6 decimals), e.g. '250000000'. */
  requiredBaseUnits: string;
  /** Quoted net amount delivered on Base in integer base units, e.g. '248758832'. */
  quotedNetBaseUnits?: string;
  /** Quoted net amount delivered on Base in decimal USDC (up to 6 decimal places), e.g. '248.758832'. */
  quotedNetUsdc?: string;
  /** Destination CAIP-2 network returned by the quote provider; must be 'eip155:8453'. */
  destinationNetwork: string;
  /** Destination token contract returned by the quote provider; must be native Base USDC. */
  destinationAsset: string;
  /** Optional quote expiry timestamp. Expired quotes fail closed. */
  quoteExpiresAt?: string | Date;
  /** Optional clock override for deterministic tests. */
  now?: Date;
}

export interface BaseUsdcReloadQuoteCheckResult {
  /** True only when destination network/asset match Base USDC, the quote is unexpired, and quoted >= required. */
  covered: boolean;
  reason: BaseUsdcReloadQuoteReason;
  requiredBaseUnits: string;
  quotedBaseUnits: string | null;
  shortfallBaseUnits: string;
  surplusBaseUnits: string;
}

const UINT_BASE_UNITS_RE = /^(0|[1-9][0-9]*)$/;
const DECIMAL_USDC_RE = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,6}))?$/;

/**
 * Convert an exact non-negative decimal USDC string (up to 6 fractional digits)
 * into an integer base-unit string without floating-point arithmetic.
 */
export function parseBaseUsdcAmountToBaseUnits(amount: string): string {
  const trimmed = amount.trim();
  const match = DECIMAL_USDC_RE.exec(trimmed);
  if (!match) {
    throw new Error('USDC amount must be a non-negative decimal string with at most 6 fractional digits');
  }
  const whole = match[1]!;
  const frac = (match[2] ?? '').padEnd(BASE_USDC_DECIMALS, '0');
  return (BigInt(whole) * 1_000_000n + BigInt(frac)).toString();
}

/**
 * Pure, credential-free pre-funding comparison for operators bridging treasury
 * funds from another network before funding a Base USDC Grantex reload.
 *
 * Neither a bridge quote nor a source-chain receipt qualifies as Grantex
 * reload funding proof; only the finalized native Base USDC transfer from the
 * operator's treasury wallet to the provisioned custody wallet qualifies.
 */
export function evaluateBaseUsdcReloadQuote(
  input: BaseUsdcReloadQuoteCheckInput,
): BaseUsdcReloadQuoteCheckResult {
  const requiredRaw = typeof input.requiredBaseUnits === 'string' ? input.requiredBaseUnits.trim() : '';
  if (!UINT_BASE_UNITS_RE.test(requiredRaw) || BigInt(requiredRaw) <= 0n) {
    return {
      covered: false,
      reason: 'invalid_amount',
      requiredBaseUnits: requiredRaw,
      quotedBaseUnits: null,
      shortfallBaseUnits: '0',
      surplusBaseUnits: '0',
    };
  }
  const required = BigInt(requiredRaw);

  if (input.destinationNetwork.trim() !== BASE_USDC_NETWORK) {
    return {
      covered: false,
      reason: 'unsupported_network',
      requiredBaseUnits: required.toString(),
      quotedBaseUnits: null,
      shortfallBaseUnits: required.toString(),
      surplusBaseUnits: '0',
    };
  }

  if (input.destinationAsset.trim().toLowerCase() !== BASE_USDC_ASSET) {
    return {
      covered: false,
      reason: 'unsupported_asset',
      requiredBaseUnits: required.toString(),
      quotedBaseUnits: null,
      shortfallBaseUnits: required.toString(),
      surplusBaseUnits: '0',
    };
  }

  if (input.quoteExpiresAt !== undefined) {
    const expiresMs = input.quoteExpiresAt instanceof Date
      ? input.quoteExpiresAt.getTime()
      : Date.parse(input.quoteExpiresAt);
    const nowMs = (input.now ?? new Date()).getTime();
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      return {
        covered: false,
        reason: 'quote_expired',
        requiredBaseUnits: required.toString(),
        quotedBaseUnits: null,
        shortfallBaseUnits: required.toString(),
        surplusBaseUnits: '0',
      };
    }
  }

  let quoted: bigint;
  try {
    if (input.quotedNetBaseUnits !== undefined && input.quotedNetUsdc !== undefined) {
      return {
        covered: false,
        reason: 'invalid_amount',
        requiredBaseUnits: required.toString(),
        quotedBaseUnits: null,
        shortfallBaseUnits: required.toString(),
        surplusBaseUnits: '0',
      };
    }
    if (input.quotedNetBaseUnits !== undefined) {
      const qRaw = input.quotedNetBaseUnits.trim();
      if (!UINT_BASE_UNITS_RE.test(qRaw)) {
        throw new Error('Invalid quotedNetBaseUnits');
      }
      quoted = BigInt(qRaw);
    } else if (input.quotedNetUsdc !== undefined) {
      quoted = BigInt(parseBaseUsdcAmountToBaseUnits(input.quotedNetUsdc));
    } else {
      throw new Error('Missing quoted amount');
    }
  } catch {
    return {
      covered: false,
      reason: 'invalid_amount',
      requiredBaseUnits: required.toString(),
      quotedBaseUnits: null,
      shortfallBaseUnits: required.toString(),
      surplusBaseUnits: '0',
    };
  }

  if (quoted < required) {
    return {
      covered: false,
      reason: 'underfunded',
      requiredBaseUnits: required.toString(),
      quotedBaseUnits: quoted.toString(),
      shortfallBaseUnits: (required - quoted).toString(),
      surplusBaseUnits: '0',
    };
  }

  return {
    covered: true,
    reason: 'covered',
    requiredBaseUnits: required.toString(),
    quotedBaseUnits: quoted.toString(),
    shortfallBaseUnits: '0',
    surplusBaseUnits: (quoted - required).toString(),
  };
}

interface DpopResourceClient {
  fetch(input: string | URL, accessToken: string, init?: RequestInit): Promise<Response>;
}

export class PrepaidWalletAgentClient {
  readonly #oauthClient: DpopResourceClient;
  readonly #resourceUrl: string;
  #accessToken: string;

  constructor(options: {
    oauthClient: OAuthAgentClient | DpopResourceClient;
    accessToken: string;
    resourceUrl?: string;
  }) {
    if (!options.accessToken) throw new Error('accessToken is required');
    this.#oauthClient = options.oauthClient;
    const inferred = 'resource' in options.oauthClient
      ? String(options.oauthClient.resource)
      : undefined;
    this.#resourceUrl = normalizeUrl(options.resourceUrl ?? inferred ?? '');
    if (!this.#resourceUrl.endsWith('/v1/prepaid-wallets')) {
      throw new Error('resourceUrl must end with /v1/prepaid-wallets and match the OAuth resource audience');
    }
    this.#accessToken = options.accessToken;
  }

  setAccessToken(accessToken: string): void {
    if (!accessToken) throw new Error('accessToken is required');
    this.#accessToken = accessToken;
  }

  async list(): Promise<AssignedPrepaidWallet[]> {
    const response = await this.#oauthClient.fetch(this.#resourceUrl, this.#accessToken, {
      headers: { Accept: 'application/json' },
    });
    return (await walletJson<{ wallets: AssignedPrepaidWallet[] }>(response)).wallets;
  }

  async authorizePayment(params: PrepaidAuthorizationRequest): Promise<PrepaidAuthorizationResponse> {
    const response = await this.#oauthClient.fetch(
      `${this.#resourceUrl}/authorizations`,
      this.#accessToken,
      jsonRequest(params),
    );
    return walletJson<PrepaidAuthorizationResponse>(response);
  }

  async reconcileReservation(reservationId: string): Promise<{ reservationId: string; status: string; transaction: string | null }> {
    return walletJson(await this.#oauthClient.fetch(`${this.#resourceUrl}/reservations/${encodeURIComponent(reservationId)}/reconcile`,
      this.#accessToken, { method: 'POST' }));
  }

  async requestReload(
    walletId: string,
    amount: string,
    idempotencyKey: string,
    reason?: string,
  ): Promise<WalletReloadRequest> {
    const response = await this.#oauthClient.fetch(
      `${this.#resourceUrl}/${encodeURIComponent(walletId)}/reload-requests`,
      this.#accessToken,
      jsonRequest({ amount, idempotencyKey, ...(reason !== undefined ? { reason } : {}) }),
    );
    return walletJson<WalletReloadRequest>(response);
  }

  /** Callback passed directly to @grantex/x402 createX402Agent(). */
  readonly x402Authorizer = (params: PrepaidAuthorizationRequest) => this.authorizePayment(params);
}

const DEFAULT_WALLET_TIMEOUT_MS = 30_000;

export class PrincipalPrepaidWalletClient {
  readonly #baseUrl: string;
  #sessionToken: string;
  readonly #timeoutMs: number;

  constructor(options: { baseUrl: string; sessionToken: string; timeoutMs?: number }) {
    this.#baseUrl = normalizeUrl(options.baseUrl);
    if (!options.sessionToken) throw new Error('sessionToken is required');
    this.#sessionToken = options.sessionToken;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_WALLET_TIMEOUT_MS;
  }

  setSessionToken(sessionToken: string): void {
    if (!sessionToken) throw new Error('sessionToken is required');
    this.#sessionToken = sessionToken;
  }

  create(params: CreatePrepaidWalletParams): Promise<PrepaidWallet> {
    return this.#request('/v1/principal/prepaid-wallets', jsonRequest(params));
  }

  async list(): Promise<PrepaidWallet[]> {
    return (await this.#request<{ wallets: PrepaidWallet[] }>('/v1/principal/prepaid-wallets')).wallets;
  }

  activity(walletId: string): Promise<PrepaidWalletActivity> {
    return this.#request(`/v1/principal/prepaid-wallets/${encodeURIComponent(walletId)}/activity`);
  }

  assign(walletId: string, params: AssignPrepaidWalletParams): Promise<WalletAssignment> {
    return this.#request(
      `/v1/principal/prepaid-wallets/${encodeURIComponent(walletId)}/assignments`,
      jsonRequest(params),
    );
  }

  setAssignmentStatus(assignmentId: string, status: WalletAssignmentStatus, reason?: string): Promise<WalletAssignment> {
    return this.#request(
      `/v1/principal/prepaid-wallet-assignments/${encodeURIComponent(assignmentId)}`,
      jsonRequest({ status, ...(reason !== undefined ? { reason } : {}) }, 'PATCH'),
    );
  }

  setWalletStatus(walletId: string, status: PrepaidWalletStatus, reason?: string): Promise<PrepaidWallet> {
    return this.#request(
      `/v1/principal/prepaid-wallets/${encodeURIComponent(walletId)}/status`,
      jsonRequest({ status, ...(reason !== undefined ? { reason } : {}) }, 'PATCH'),
    );
  }

  setAgentBlocked(agentId: string, blocked: boolean, reason?: string): Promise<{ agentId: string; allWalletsBlocked: boolean; reason: string | null }> {
    return this.#request(
      `/v1/principal/prepaid-wallet-agents/${encodeURIComponent(agentId)}/block`,
      jsonRequest({ blocked, ...(reason !== undefined ? { reason } : {}) }, 'PUT'),
    );
  }

  reload(walletId: string, amount: string, idempotencyKey: string, externalReference?: string): Promise<WalletReloadRequest> {
    return this.#request(
      `/v1/principal/prepaid-wallets/${encodeURIComponent(walletId)}/reloads`,
      jsonRequest({ amount, idempotencyKey, ...(externalReference !== undefined ? { externalReference } : {}) }),
    );
  }

  decideReload(requestId: string, decision: 'approved' | 'rejected'): Promise<WalletReloadRequest> {
    return this.#request(
      `/v1/principal/prepaid-wallet-reload-requests/${encodeURIComponent(requestId)}/decision`,
      jsonRequest({ decision }),
    );
  }

  fundReload(requestId: string, externalReference?: string): Promise<WalletReloadRequest> {
    return this.#request(
      `/v1/principal/prepaid-wallet-reload-requests/${encodeURIComponent(requestId)}/fund`,
      jsonRequest({ ...(externalReference !== undefined ? { externalReference } : {}) }),
    );
  }

  releaseReservation(reservationId: string, reason: string): Promise<{ reservationId: string; status: 'released' }> {
    return this.#request(
      `/v1/principal/prepaid-wallet-reservations/${encodeURIComponent(reservationId)}/release`,
      jsonRequest({ reason }),
    );
  }

  reconcileReservation(reservationId: string): Promise<{ reservationId: string; status: string; transaction: string | null }> {
    return this.#request(`/v1/principal/prepaid-wallets/reservations/${encodeURIComponent(reservationId)}/reconcile`, { method: 'POST' });
  }

  createSpendPolicy(params: WalletSpendPolicyInput): Promise<WalletSpendPolicy> {
    return this.#request('/v1/principal/prepaid-wallet-spend-policies', jsonRequest(params));
  }

  async listSpendPolicies(): Promise<WalletSpendPolicy[]> {
    return (await this.#request<{ policies: WalletSpendPolicy[] }>('/v1/principal/prepaid-wallet-spend-policies')).policies;
  }

  setSpendPolicyStatus(policyId: string, status: WalletSpendPolicyStatus): Promise<WalletSpendPolicy> {
    return this.#request(
      `/v1/principal/prepaid-wallet-spend-policies/${encodeURIComponent(policyId)}/status`,
      jsonRequest({ status }, 'PATCH'),
    );
  }

  async listPaymentApprovals(): Promise<WalletPaymentApproval[]> {
    return (await this.#request<{ approvals: WalletPaymentApproval[] }>('/v1/principal/prepaid-wallet-payment-approvals')).approvals;
  }

  decidePaymentApproval(
    approvalRequestId: string,
    decision: 'approved' | 'rejected',
    reason?: string,
  ): Promise<WalletPaymentApproval> {
    return this.#request(
      `/v1/principal/prepaid-wallet-payment-approvals/${encodeURIComponent(approvalRequestId)}/decision`,
      jsonRequest({ decision, ...(reason !== undefined ? { reason } : {}) }),
    );
  }

  async #request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.#sessionToken}`);
    headers.set('Accept', 'application/json');
    const timeoutSignal = AbortSignal.timeout(this.#timeoutMs);
    const signal = init.signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([init.signal, timeoutSignal])
      : (init.signal ?? timeoutSignal);
    const response = await fetch(`${this.#baseUrl}${path}`, {
      ...init,
      headers,
      signal,
      redirect: 'error',
    });
    return walletJson<T>(response);
  }
}

/** Developer API-key client for organization-wide and cross-principal wallet policy. */
export class DeveloperPrepaidWalletPolicyClient {
  readonly #baseUrl: string;
  #apiKey: string;
  readonly #timeoutMs: number;

  constructor(options: { baseUrl: string; apiKey: string; timeoutMs?: number }) {
    this.#baseUrl = normalizeUrl(options.baseUrl);
    if (!options.apiKey) throw new Error('apiKey is required');
    this.#apiKey = options.apiKey;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_WALLET_TIMEOUT_MS;
  }

  setApiKey(apiKey: string): void {
    if (!apiKey) throw new Error('apiKey is required');
    this.#apiKey = apiKey;
  }

  create(params: WalletSpendPolicyInput): Promise<WalletSpendPolicy> {
    return this.#request('/v1/prepaid-wallet-spend-policies', jsonRequest(params));
  }

  async list(): Promise<WalletSpendPolicy[]> {
    return (await this.#request<{ policies: WalletSpendPolicy[] }>('/v1/prepaid-wallet-spend-policies')).policies;
  }

  setStatus(policyId: string, status: WalletSpendPolicyStatus): Promise<WalletSpendPolicy> {
    return this.#request(
      `/v1/prepaid-wallet-spend-policies/${encodeURIComponent(policyId)}/status`,
      jsonRequest({ status }, 'PATCH'),
    );
  }

  async #request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.#apiKey}`);
    headers.set('Accept', 'application/json');
    const timeoutSignal = AbortSignal.timeout(this.#timeoutMs);
    const signal = init.signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([init.signal, timeoutSignal])
      : (init.signal ?? timeoutSignal);
    return walletJson<T>(await fetch(`${this.#baseUrl}${path}`, {
      ...init,
      headers,
      signal,
      redirect: 'error',
    }));
  }
}

function normalizeUrl(value: string): string {
  if (!value) throw new Error('A base URL is required');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Base URLs must use HTTP or HTTPS');
  }
  if (url.protocol === 'http:' && !isLoopback(url.hostname)) {
    throw new Error('Remote wallet endpoints must use HTTPS');
  }
  if (url.username || url.password) throw new Error('Base URLs must not contain credentials');
  if (url.search || url.hash) throw new Error('Base URLs must not contain a query or fragment');
  return url.toString().replace(/\/$/, '');
}

function isLoopback(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1';
}

function jsonRequest(body: unknown, method = 'POST'): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  };
}

async function walletJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => undefined) as unknown;
  if (!response.ok) {
    const object = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const error = new Error(typeof object['message'] === 'string'
      ? object['message']
      : `Prepaid wallet request failed with HTTP ${response.status}`);
    Object.assign(error, {
      name: 'PrepaidWalletApiError',
      status: response.status,
      code: object['code'],
      requestId: object['requestId'],
    });
    throw error;
  }
  return body as T;
}
