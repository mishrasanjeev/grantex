/**
 * @grantex/x402 — Agent Spend Authorization for x402 Payment Flows
 *
 * Official x402 v2 prepaid-wallet authorization plus legacy standalone GDT
 * authorization-context utilities.
 *
 * @packageDocumentation
 */

// Core GDT operations
export { issueGDT, parseExpiry } from './gdt.js';
export {
  verifyGDT,
  decodeGDT,
  scopeMatches,
  parseScope,
  InMemorySpendLedger,
  type ParsedScope,
} from './verify.js';

// Cryptographic utilities
export { generateKeyPair, derivePublicKey } from './crypto.js';

// DID utilities
export { publicKeyToDID, didToPublicKey, isValidDID } from './did.js';

// x402 adapter
export {
  createX402Agent,
  x402AgentFetch,
  HEADERS,
  GRANTEX_PREPAID_NETWORK,
  GRANTEX_PREPAID_SCHEME,
  BASE_USDC_NETWORK,
  BASE_USDC_ASSET,
  PrepaidPaymentApprovalRequiredError,
} from './agent.js';
export type {
  PrepaidAuthorizationRequest,
  PrepaidAuthorizationResponse,
  PrepaidAuthorization,
  PrepaidApprovalRequired,
  PrepaidPolicyContext,
  EvmPayment,
  BaseUsdcConfig,
} from './agent.js';

// Settlement receipts (PAYMENT-RESPONSE) for OACP commitment evidence
export { readSettlementResponse, settlementReceiptEvidence, X402_V1_PAYMENT_RESPONSE_HEADER } from './receipt.js';
export type { X402SettlementReceipt } from './receipt.js';

// Middleware
export { x402Middleware } from './middleware.js';
export type { GDTRequestInfo } from './middleware.js';

// Revocation
export {
  InMemoryRevocationRegistry,
  getRevocationRegistry,
  setRevocationRegistry,
} from './revocation.js';

// Audit
export { InMemoryAuditLog, getAuditLog, setAuditLog } from './audit.js';

// Types
export type {
  Currency,
  SpendPeriod,
  SpendLimit,
  SpendLedger,
  IssueGDTParams,
  GDTToken,
  VerifyContext,
  VerifyResult,
  GDTCredentialSubject,
  VCPayload,
  GDTJWTPayload,
  X402PaymentDetails,
  X402AgentConfig,
  X402FetchOptions,
  X402MiddlewareOptions,
  RevocationRegistry,
  RevokedEntry,
  AuditEventType,
  AuditEntry,
  AuditLog,
  Ed25519KeyPair,
} from './types.js';
