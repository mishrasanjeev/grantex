/**
 * GDT (Grantex Delegation Token) verification.
 *
 * Validates a GDT JWT against a request context: signature, expiry, scope match,
 * spend limit, and revocation status.
 */

import { jwtVerify, decodeJwt, decodeProtectedHeader } from 'jose';
import { importPublicKeyFromDID } from './crypto.js';
import { isValidDID } from './did.js';
import { getRevocationRegistry } from './revocation.js';
import { getAuditLog } from './audit.js';
import type {
  Currency,
  GDTJWTPayload,
  SpendLedger,
  SpendPeriod,
  VCPayload,
  VerifyContext,
  VerifyResult,
} from './types.js';

const ALLOWED_GDT_TYPS = new Set(['JWT', 'vc+jwt', 'gdt+jwt']);
const PERIOD_MS: Record<SpendPeriod, number> = {
  '1h': 3600_000,
  '24h': 86_400_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
};

/**
 * Bounded in-memory cumulative spend ledger for GDTs, preventing stateless
 * replay of a token's per-period spend limit across requests.
 */
export class InMemorySpendLedger implements SpendLedger {
  readonly #entries = new Map<string, { spent: number; windowStart: number; periodMs: number }>();
  readonly #maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.#maxEntries = maxEntries;
  }

  reserve(params: {
    tokenId: string;
    amount: number;
    limit: number;
    currency: Currency;
    period: SpendPeriod;
  }): { allowed: boolean; remaining: number } {
    const now = Date.now();
    const periodMs = PERIOD_MS[params.period];
    const key = `${params.tokenId}:${params.currency}:${params.period}`;
    let entry = this.#entries.get(key);
    if (entry && now - entry.windowStart >= entry.periodMs) {
      this.#entries.delete(key);
      entry = undefined;
    }
    const currentSpent = entry?.spent ?? 0;
    const nextSpent = currentSpent + params.amount;
    if (nextSpent > params.limit + 1e-12) {
      return { allowed: false, remaining: Math.max(0, params.limit - currentSpent) };
    }
    if (!entry && this.#entries.size >= this.#maxEntries) {
      const oldest = this.#entries.keys().next().value as string | undefined;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
    this.#entries.set(key, {
      spent: nextSpent,
      windowStart: entry?.windowStart ?? now,
      periodMs,
    });
    return { allowed: true, remaining: Math.max(0, params.limit - nextSpent) };
  }
}

/** Construct a failed VerifyResult. */
function fail(error: string, partial?: Partial<VerifyResult>): VerifyResult {
  return {
    valid: false,
    agentDID: partial?.agentDID ?? '',
    principalDID: partial?.principalDID ?? '',
    remainingLimit: 0,
    error,
    tokenId: partial?.tokenId ?? '',
    scopes: partial?.scopes ?? [],
    expiresAt: partial?.expiresAt ?? '',
  };
}

/**
 * Verify a Grantex Delegation Token (GDT) against a request context.
 *
 * Checks:
 * 1. JWT header `typ` & issuer trust anchor (`trustedIssuers` / `X402_REQUIRE_TRUSTED_ISSUERS`)
 * 2. JWT signature (Ed25519 / EdDSA), expiry, and optional `aud`
 * 3. Revocation status
 * 4. Scope match — requested resource must be in the granted scopes
 * 5. Spend limit — request amount (and optional cumulative `spendLedger`) must not exceed limit
 * 6. VC structure — W3C VC 2.0 credential format & delegationChain linkage
 *
 * @param token   The GDT JWT string.
 * @param context The request context to verify against.
 * @returns       VerifyResult with valid=true on success or error details on failure.
 */
export async function verifyGDT(token: string, context: VerifyContext): Promise<VerifyResult> {
  let decoded: Record<string, unknown>;
  let header: Record<string, unknown>;

  // Step 0: Decode header and payload without verification to extract issuer DID
  try {
    header = decodeProtectedHeader(token) as Record<string, unknown>;
    decoded = decodeJwt(token) as Record<string, unknown>;
  } catch {
    return fail('Invalid JWT: unable to decode token');
  }

  if (header['typ'] !== undefined && (typeof header['typ'] !== 'string' || !ALLOWED_GDT_TYPS.has(header['typ']))) {
    return fail(`Invalid GDT: unexpected JWT typ "${String(header['typ'])}"`);
  }

  const iss = decoded['iss'] as string | undefined;
  const sub = decoded['sub'] as string | undefined;
  const jti = decoded['jti'] as string | undefined;
  const exp = decoded['exp'] as number | undefined;
  const vc = decoded['vc'] as VCPayload | undefined;

  if (
    typeof iss !== 'string' ||
    iss.length === 0 ||
    typeof sub !== 'string' ||
    sub.length === 0 ||
    typeof jti !== 'string' ||
    jti.length === 0
  ) {
    return fail('Invalid GDT: missing required claims (iss, sub, jti)');
  }

  const partial: Partial<VerifyResult> = {
    agentDID: sub,
    principalDID: iss,
    tokenId: jti,
    expiresAt: formatEpochSeconds(exp),
  };

  // Step 1: Validate issuer DID format & trust anchor allowlist
  if (!isValidDID(iss)) {
    return fail('Invalid issuer DID format', partial);
  }

  const requireTrusted = process.env['X402_REQUIRE_TRUSTED_ISSUERS'] === 'true'
    && context?.allowUntrustedDidKey !== true;
  if (context?.trustedIssuers !== undefined) {
    if (!context.trustedIssuers.includes(iss)) {
      await logEvent('rejection', sub, iss, [], jti, { reason: 'untrusted_issuer' });
      return fail(`Untrusted issuer DID: ${iss}`, partial);
    }
  } else if (requireTrusted) {
    await logEvent('rejection', sub, iss, [], jti, { reason: 'trusted_issuers_required' });
    return fail('trustedIssuers allowlist is required when X402_REQUIRE_TRUSTED_ISSUERS=true', partial);
  }

  // Step 2: Verify JWT signature using issuer's public key (and optional audience)
  try {
    const publicKey = await importPublicKeyFromDID(iss);
    await jwtVerify(token, publicKey, {
      algorithms: ['EdDSA'],
      ...(context?.audience !== undefined ? { audience: context.audience } : {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown error';
    if (msg.includes('expired') || msg.includes('"exp" claim')) {
      return fail('Token has expired', partial);
    }
    if (msg.includes('"aud" claim')) {
      return fail(`Audience mismatch: ${msg}`, partial);
    }
    return fail(`Signature verification failed: ${msg}`, partial);
  }

  const iat = decoded['iat'];
  if (
    !Number.isSafeInteger(exp) ||
    !Number.isSafeInteger(iat) ||
    (iat as number) < 0 ||
    (iat as number) > Math.floor(Date.now() / 1000) + 30
  ) {
    return fail('Invalid GDT: exp and iat must be valid integer timestamps', partial);
  }

  // Step 3: Check revocation
  const registry = getRevocationRegistry();
  if (await registry.isRevoked(jti)) {
    await logEvent('rejection', sub, iss, [], jti, { reason: 'revoked' });
    return fail('Token has been revoked', partial);
  }

  // Step 4: Validate VC structure
  if (!vc || typeof vc !== 'object' || !vc.credentialSubject) {
    return fail('Invalid GDT: missing vc.credentialSubject', partial);
  }

  const credSub = vc.credentialSubject;
  if (credSub.id !== sub) {
    return fail('Invalid GDT: credentialSubject.id must match the JWT subject', partial);
  }
  if (
    typeof credSub.paymentChain !== 'string' ||
    credSub.paymentChain.length === 0 ||
    !Array.isArray(credSub.delegationChain) ||
    credSub.delegationChain.some(
      (did) => typeof did !== 'string' || !did.startsWith('did:'),
    )
  ) {
    return fail('Invalid GDT: malformed paymentChain or delegationChain', partial);
  }
  if (credSub.delegationChain.length > 0 && !credSub.delegationChain.includes(iss)) {
    return fail('Invalid GDT: delegationChain must include the issuer DID', partial);
  }
  const grantedScopes = credSub.scope;
  if (
    !Array.isArray(grantedScopes) ||
    grantedScopes.length === 0 ||
    grantedScopes.some((scope) => typeof scope !== 'string' || scope.length === 0)
  ) {
    return fail('Invalid GDT: credentialSubject.scope must be a non-empty array', partial);
  }

  partial.scopes = grantedScopes;

  if (!context || !Number.isFinite(context.amount) || context.amount < 0) {
    return fail('Invalid request amount: must be a finite non-negative number', partial);
  }
  if (typeof context.resource !== 'string' || context.resource.length === 0) {
    return fail('Invalid request resource: must be a non-empty string', partial);
  }
  if (context.currency !== 'USDC' && context.currency !== 'USDT') {
    return fail('Invalid request currency: must be USDC or USDT', partial);
  }

  // Step 5: Check scope match
  if (!scopeMatches(context.resource, grantedScopes)) {
    await logEvent('rejection', sub, iss, grantedScopes, jti, {
      reason: 'scope_mismatch',
      requested: context.resource,
    });
    return fail(
      `Scope mismatch: requested "${context.resource}" is not covered by granted scopes [${grantedScopes.join(', ')}]`,
      partial,
    );
  }

  // Step 6: Check spend limit
  const spendLimit = credSub.spendLimit;
  if (
    !spendLimit ||
    !Number.isFinite(spendLimit.amount) ||
    spendLimit.amount <= 0 ||
    (spendLimit.currency !== 'USDC' && spendLimit.currency !== 'USDT') ||
    !['1h', '24h', '7d', '30d'].includes(spendLimit.period)
  ) {
    return fail('Invalid GDT: malformed spendLimit in credentialSubject', partial);
  }

  if (context.currency !== spendLimit.currency) {
    return fail(
      `Currency mismatch: request uses ${context.currency} but GDT authorises ${spendLimit.currency}`,
      partial,
    );
  }

  // Step 7: Verify VC types before reserving cumulative spend
  const types = vc.type;
  if (
    !Array.isArray(types) ||
    !types.includes('VerifiableCredential') ||
    !types.includes('GrantexDelegationToken')
  ) {
    return fail('Invalid GDT: VC type must include VerifiableCredential and GrantexDelegationToken', partial);
  }

  let remainingLimit: number;
  if (context.spendLedger) {
    const reservation = await context.spendLedger.reserve({
      tokenId: jti,
      amount: context.amount,
      limit: spendLimit.amount,
      currency: spendLimit.currency,
      period: spendLimit.period,
    });
    if (!reservation.allowed) {
      await logEvent('rejection', sub, iss, grantedScopes, jti, {
        reason: 'spend_limit_exceeded',
        requested: context.amount,
        limit: spendLimit.amount,
        remaining: reservation.remaining,
      });
      return fail(
        `Spend limit exceeded: request amount ${context.amount} ${context.currency} exceeds remaining limit of ${reservation.remaining} ${spendLimit.currency}`,
        partial,
      );
    }
    remainingLimit = reservation.remaining;
  } else {
    if (context.amount > spendLimit.amount) {
      await logEvent('rejection', sub, iss, grantedScopes, jti, {
        reason: 'spend_limit_exceeded',
        requested: context.amount,
        limit: spendLimit.amount,
      });
      return fail(
        `Spend limit exceeded: request amount ${context.amount} ${context.currency} exceeds limit of ${spendLimit.amount} ${spendLimit.currency}`,
        partial,
      );
    }
    remainingLimit = spendLimit.amount - context.amount;
  }

  // Success — log verification
  await logEvent('verification', sub, iss, grantedScopes, jti, {
    resource: context.resource,
    amount: context.amount,
    currency: context.currency,
    remainingLimit,
  });

  return {
    valid: true,
    agentDID: sub,
    principalDID: iss,
    remainingLimit,
    tokenId: jti,
    scopes: grantedScopes,
    expiresAt: new Date(exp! * 1000).toISOString(),
  };
}

/**
 * Decode a GDT JWT without verification (for inspection only).
 */
export function decodeGDT(token: string): GDTJWTPayload {
  return decodeJwt(token) as unknown as GDTJWTPayload;
}

// ---------------------------------------------------------------------------
// Scope matching
// ---------------------------------------------------------------------------

/**
 * Check whether a requested scope matches any of the granted scopes.
 *
 * Non-wildcard scopes follow the core SDK's canonical semantics
 * (`@grantex/sdk` `scopeMatches`): exact string equality, where a constraint
 * (`weather:read:max_5`) is part of the permission and is never satisfied by
 * a broader or differently-constrained grant.
 *
 * GDT wildcard sugar is structural, not a string prefix:
 * - "*" matches any unconstrained `resource:action`
 * - "weather:*" matches any unconstrained `weather:<action>`
 * A wildcard never covers a constrained scope such as `weather:read:max_5`
 * — that scope must be granted verbatim, exactly as elsewhere in Grantex.
 */
export function scopeMatches(requested: string, granted: string[]): boolean {
  const requestedParsed = parseScope(requested);
  for (const scope of granted) {
    // Canonical exact match (core SDK semantics).
    if (scope === requested) return true;
    if (!requestedParsed || requestedParsed.constraint !== undefined) continue;

    if (scope === '*') return true;
    if (scope.endsWith(':*')) {
      const wildcardParsed = parseScope(scope);
      if (wildcardParsed && wildcardParsed.constraint === undefined
          && wildcardParsed.resource === requestedParsed.resource) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Port of `parseScope` from `@grantex/sdk/scopes` (kept identical so the two
 * packages never drift; see tests/scope-parity.test.ts).
 */
export interface ParsedScope {
  resource: string;
  action: string;
  constraint?: string;
}

export function parseScope(scope: string): ParsedScope | undefined {
  if (typeof scope !== 'string') return undefined;
  const parts = scope.split(':');
  if (parts.length < 2 || parts.length > 3) return undefined;
  if (parts.some((part) => part.length === 0)) return undefined;
  const [resource, action, constraint] = parts as [string, string, string?];
  return constraint !== undefined ? { resource, action, constraint } : { resource, action };
}

function formatEpochSeconds(value: unknown): string {
  if (!Number.isSafeInteger(value) || (value as number) < 0) return '';
  const date = new Date((value as number) * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

// ---------------------------------------------------------------------------
// Internal audit helper
// ---------------------------------------------------------------------------

async function logEvent(
  eventType: 'verification' | 'rejection',
  agentDID: string,
  principalDID: string,
  scope: string[],
  tokenId: string,
  details: Record<string, unknown>,
): Promise<void> {
  try {
    const auditLog = getAuditLog();
    await auditLog.log({ eventType, agentDID, principalDID, scope, tokenId, details });
  } catch {
    // Audit logging should never break the verification flow
  }
}
