import * as jose from 'jose';
import { PassportVerificationError } from './errors.js';
import type {
  AgentPassportCredential,
  VerifiedPassport,
  VerifyPassportOptions,
} from './types.js';

const DEFAULT_JWKS_URI = 'https://api.grantex.dev/.well-known/jwks.json';
const DEFAULT_TRUSTED_ISSUERS = ['did:web:grantex.dev'];
/** Tolerance for issuer/verifier clock drift when applying validFrom. */
const CLOCK_SKEW_TOLERANCE_MS = 60 * 1000;

/**
 * JWKS caching mirrors JOSE's `createRemoteJWKSet` semantics (see
 * `@grantex/sdk` verify.ts) — the resolver itself is not used here because
 * jose 5 fetches with node:http and the package's tests stub global fetch:
 *   - a fetched set is reused for `JWKS_CACHE_MAX_AGE_MS`;
 *   - a kid the cached set does not know triggers one re-fetch, but no more
 *     often than `JWKS_COOLDOWN_MS`, so a flood of unknown kids cannot turn
 *     into a flood of requests against the issuer;
 *   - a failed fetch is remembered for `JWKS_FAILURE_CACHE_MS` (negative
 *     caching) so an outage does not become a retry storm;
 *   - the resolver map is bounded, so caller-supplied JWKS URLs cannot grow
 *     process memory without limit.
 */
const JWKS_CACHE_MAX_AGE_MS = 10 * 60 * 1000;
const JWKS_COOLDOWN_MS = 30 * 1000;
const JWKS_FAILURE_CACHE_MS = 30 * 1000;
const MAX_JWKS_RESOLVERS = 64;

type LocalKeySet = ReturnType<typeof jose.createLocalJWKSet>;

class JwksResolver {
  #keySet: LocalKeySet | null = null;
  #fetchedAt = 0;
  #failure: { at: number; error: PassportVerificationError } | null = null;
  #inflight: Promise<LocalKeySet> | null = null;

  constructor(private readonly jwksUri: string) {}

  /** jose `JWTVerifyGetKey`: resolve the signing key for a protected header. */
  readonly getKey: jose.JWTVerifyGetKey = async (protectedHeader, token) => {
    const keySet = await this.#load(false);
    try {
      return await keySet(protectedHeader, token);
    } catch (err) {
      if (!(err instanceof jose.errors.JWKSNoMatchingKey)) throw err;
      // Key rotation: the kid may simply be newer than the cached set.
      if (Date.now() - this.#fetchedAt < JWKS_COOLDOWN_MS) throw err;
      const refreshed = await this.#load(true);
      return refreshed(protectedHeader, token);
    }
  };

  async #load(force: boolean): Promise<LocalKeySet> {
    const now = Date.now();
    if (!force && this.#keySet !== null && now - this.#fetchedAt < JWKS_CACHE_MAX_AGE_MS) {
      return this.#keySet;
    }
    if (this.#failure !== null && now - this.#failure.at < JWKS_FAILURE_CACHE_MS) {
      throw this.#failure.error;
    }
    if (this.#inflight === null) {
      this.#inflight = this.#fetch().finally(() => {
        this.#inflight = null;
      });
    }
    return this.#inflight;
  }

  async #fetch(): Promise<LocalKeySet> {
    try {
      const response = await fetch(this.jwksUri, {
        headers: { 'Accept': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new PassportVerificationError(
          'INVALID_SIGNATURE',
          `Failed to fetch JWKS from ${this.jwksUri}: ${response.status}`,
        );
      }
      const jwks = (await response.json()) as jose.JSONWebKeySet;
      const keySet = jose.createLocalJWKSet(jwks);
      this.#keySet = keySet;
      this.#fetchedAt = Date.now();
      this.#failure = null;
      return keySet;
    } catch (err) {
      const error = err instanceof PassportVerificationError
        ? err
        : new PassportVerificationError(
            'INVALID_SIGNATURE',
            `Failed to fetch JWKS from ${this.jwksUri}: ${err instanceof Error ? err.message : String(err)}`,
          );
      this.#failure = { at: Date.now(), error };
      throw error;
    }
  }
}

const jwksResolvers = new Map<string, JwksResolver>();

function getJwksResolver(jwksUri: string): JwksResolver {
  const cached = jwksResolvers.get(jwksUri);
  if (cached !== undefined) {
    // Refresh LRU position.
    jwksResolvers.delete(jwksUri);
    jwksResolvers.set(jwksUri, cached);
    return cached;
  }
  const resolver = new JwksResolver(jwksUri);
  if (jwksResolvers.size >= MAX_JWKS_RESOLVERS) {
    const oldest = jwksResolvers.keys().next().value as string | undefined;
    if (oldest !== undefined) jwksResolvers.delete(oldest);
  }
  jwksResolvers.set(jwksUri, resolver);
  return resolver;
}

function decodePassport(encodedCredential: string): AgentPassportCredential {
  try {
    const json = Buffer.from(encodedCredential, 'base64url').toString('utf-8');
    return JSON.parse(json) as AgentPassportCredential;
  } catch {
    throw new PassportVerificationError(
      'MALFORMED_CREDENTIAL',
      'Failed to decode passport: invalid base64url or JSON',
    );
  }
}

function validateStructure(credential: AgentPassportCredential): void {
  if (
    !credential['@context'] ||
    !credential.type?.includes('AgentPassportCredential') ||
    !credential.credentialSubject ||
    !credential.proof ||
    !credential.id ||
    !credential.issuer ||
    !credential.validFrom ||
    !credential.validUntil
  ) {
    throw new PassportVerificationError(
      'MALFORMED_CREDENTIAL',
      'Credential is missing required W3C VC 2.0 fields',
    );
  }
}

/**
 * Claims read out of the *verified* JWS. Everything an authorization decision
 * depends on has to come from here — the surrounding credential envelope is
 * attacker-supplied and is only ever used to cross-check these values.
 */
interface SignedClaims {
  issuer: string;
  passportId: string;
  vcTypes: string[] | null;
  subject: AgentPassportCredential['credentialSubject'];
  expiresAt: Date;
  notBefore: Date | null;
}

/** Stable stringify so key ordering cannot make two equal objects compare unequal. */
function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`;
}

/**
 * Verify `proof.proofValue` against the trusted keyset and extract the claims it
 * actually attests to.
 *
 * The proof is a VC-JWT: `vc.credentialSubject` carries the subject, and the
 * registered claims (`iss`, `jti`, `exp`, `nbf`/`iat`) carry the envelope. Both
 * the issuer's `vc` claim shapes — subject-only and full-credential — expose the
 * same fields, so one extraction covers both.
 */
async function verifyProof(
  proofValue: string,
  getKey: jose.JWTVerifyGetKey,
): Promise<SignedClaims> {
  if (typeof proofValue !== 'string' || proofValue.length === 0) {
    throw new PassportVerificationError(
      'INVALID_SIGNATURE',
      'Credential proof is missing a proofValue',
    );
  }

  let payload: jose.JWTPayload;
  try {
    // jwtVerify enforces the signature *and* the signed exp/nbf window.
    // Accept asymmetric families issued by Grantex (RS256, EdDSA); never ES*, HS*, or none.
    ({ payload } = await jose.jwtVerify(proofValue, getKey, { algorithms: ['RS256', 'EdDSA'] }));
  } catch (err) {
    // A JWKS fetch failure already carries its own code (INVALID_SIGNATURE).
    if (err instanceof PassportVerificationError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof jose.errors.JWTExpired) {
      throw new PassportVerificationError(
        'PASSPORT_EXPIRED',
        `Passport proof has expired: ${message}`,
      );
    }
    if (err instanceof jose.errors.JWTClaimValidationFailed && err.claim === 'nbf') {
      throw new PassportVerificationError(
        'PASSPORT_NOT_YET_VALID',
        `Passport proof is not yet valid: ${message}`,
      );
    }
    throw new PassportVerificationError(
      'INVALID_SIGNATURE',
      `Signature verification failed: ${message}`,
    );
  }

  const vc = payload['vc'] as { type?: unknown; credentialSubject?: unknown } | undefined;
  const subject = vc?.credentialSubject as
    | AgentPassportCredential['credentialSubject']
    | undefined;

  if (!subject || typeof subject !== 'object') {
    throw new PassportVerificationError(
      'MALFORMED_CREDENTIAL',
      'Signed proof does not carry a vc.credentialSubject claim',
    );
  }
  const vcTypes = Array.isArray(vc?.type) && vc.type.every((t) => typeof t === 'string')
    ? vc.type as string[]
    : null;
  if (vc?.type !== undefined && vcTypes === null) {
    throw new PassportVerificationError(
      'MALFORMED_CREDENTIAL',
      'Signed proof carries a malformed vc.type claim',
    );
  }
  if (vcTypes !== null && (!vcTypes.includes('VerifiableCredential') || !vcTypes.includes('AgentPassportCredential'))) {
    throw new PassportVerificationError(
      'CREDENTIAL_MISMATCH',
      'Signed proof vc.type does not assert AgentPassportCredential',
    );
  }
  if (typeof payload.iss !== 'string' || typeof payload.jti !== 'string') {
    throw new PassportVerificationError(
      'MALFORMED_CREDENTIAL',
      'Signed proof is missing the iss or jti claim',
    );
  }
  if (typeof payload.exp !== 'number') {
    throw new PassportVerificationError(
      'MALFORMED_CREDENTIAL',
      'Signed proof is missing the exp claim',
    );
  }

  const notBeforeSeconds = typeof payload.nbf === 'number' ? payload.nbf : null;

  return {
    issuer: payload.iss,
    passportId: payload.jti,
    vcTypes,
    subject,
    expiresAt: new Date(payload.exp * 1000),
    notBefore: notBeforeSeconds !== null ? new Date(notBeforeSeconds * 1000) : null,
  };
}

/**
 * Reject any envelope that disagrees with what was signed. Without this the
 * envelope is free-form attacker input: a holder of one valid passport could
 * paste its proof next to a self-written subject and mint arbitrary authority.
 */
function assertEnvelopeMatchesProof(
  credential: AgentPassportCredential,
  signed: SignedClaims,
): void {
  if (credential.id !== signed.passportId) {
    throw new PassportVerificationError(
      'CREDENTIAL_MISMATCH',
      `Credential id (${credential.id}) does not match the signed passport id (${signed.passportId})`,
    );
  }
  if (credential.issuer !== signed.issuer) {
    throw new PassportVerificationError(
      'CREDENTIAL_MISMATCH',
      `Credential issuer (${credential.issuer}) does not match the signed issuer (${signed.issuer})`,
    );
  }
  if (signed.vcTypes !== null && canonicalize(credential.type) !== canonicalize(signed.vcTypes)) {
    throw new PassportVerificationError(
      'CREDENTIAL_MISMATCH',
      'Credential type does not match the signed vc.type claim',
    );
  }
  if (canonicalize(credential.credentialSubject) !== canonicalize(signed.subject)) {
    throw new PassportVerificationError(
      'CREDENTIAL_MISMATCH',
      'Credential subject does not match the signed credentialSubject claim',
    );
  }
}

export async function verifyPassport(
  encodedCredential: string,
  options?: VerifyPassportOptions,
): Promise<VerifiedPassport> {
  if (!encodedCredential) {
    throw new PassportVerificationError(
      'MISSING_PASSPORT',
      'No passport credential provided',
    );
  }

  const credential = decodePassport(encodedCredential);
  validateStructure(credential);

  // Reject an untrusted claimed issuer before doing any network work.
  const trustedIssuers = options?.trustedIssuers ?? DEFAULT_TRUSTED_ISSUERS;
  if (!trustedIssuers.includes(credential.issuer)) {
    throw new PassportVerificationError(
      'UNTRUSTED_ISSUER',
      `Issuer ${credential.issuer} is not in the trusted issuers list`,
    );
  }

  // Verify the proof, then pin the envelope to what was actually signed.
  // Every check from here on runs on signed data.
  const jwksUri = options?.jwksUri ?? DEFAULT_JWKS_URI;
  const signed = await verifyProof(
    credential.proof.proofValue,
    getJwksResolver(jwksUri).getKey,
  );
  assertEnvelopeMatchesProof(credential, signed);

  // The signed issuer must independently clear the trust list — the envelope
  // check above was on attacker-supplied data.
  if (!trustedIssuers.includes(signed.issuer)) {
    throw new PassportVerificationError(
      'UNTRUSTED_ISSUER',
      `Signed issuer ${signed.issuer} is not in the trusted issuers list`,
    );
  }

  // Check the validity window. The envelope carries validFrom/validUntil in
  // ISO form and the proof carries nbf/exp; neither may be treated as more
  // permissive than the other, so the narrower of the two bounds wins.
  const now = Date.now();
  const envelopeExpiry = new Date(credential.validUntil);
  if (Number.isNaN(envelopeExpiry.getTime())) {
    throw new PassportVerificationError(
      'MALFORMED_CREDENTIAL',
      `Credential validUntil is not a valid date: ${credential.validUntil}`,
    );
  }
  const expiresAt = new Date(Math.min(envelopeExpiry.getTime(), signed.expiresAt.getTime()));
  if (expiresAt.getTime() <= now) {
    throw new PassportVerificationError(
      'PASSPORT_EXPIRED',
      `Passport expired at ${expiresAt.toISOString()}`,
    );
  }

  const envelopeValidFrom = new Date(credential.validFrom);
  if (Number.isNaN(envelopeValidFrom.getTime())) {
    throw new PassportVerificationError(
      'MALFORMED_CREDENTIAL',
      `Credential validFrom is not a valid date: ${credential.validFrom}`,
    );
  }
  const validFrom = signed.notBefore !== null
    ? new Date(Math.max(envelopeValidFrom.getTime(), signed.notBefore.getTime()))
    : envelopeValidFrom;
  if (validFrom.getTime() > now + CLOCK_SKEW_TOLERANCE_MS) {
    throw new PassportVerificationError(
      'PASSPORT_NOT_YET_VALID',
      `Passport is not valid until ${validFrom.toISOString()}`,
    );
  }

  // Check revocation if requested
  if (options?.checkRevocation) {
    const revocationEndpoint = options.revocationEndpoint;
    if (!revocationEndpoint) {
      throw new Error('revocationEndpoint is required when checkRevocation is true');
    }

    // An unreachable or erroring revocation service must fail closed. Treating
    // it as "not revoked" turns an outage into a window where every revoked
    // passport is accepted again.
    let result: { valid?: boolean };
    try {
      const response = await fetch(revocationEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: credential.proof.proofValue }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new Error(`revocation endpoint returned ${response.status}`);
      }
      result = (await response.json()) as { valid?: boolean };
    } catch (err) {
      throw new PassportVerificationError(
        'REVOCATION_CHECK_FAILED',
        `Could not determine revocation status: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (result.valid !== true) {
      throw new PassportVerificationError(
        'PASSPORT_REVOKED',
        'Passport has been revoked',
      );
    }
  }

  // Check required categories
  const subject = signed.subject;
  const allowedCategories = Array.isArray(subject.allowedMPPCategories)
    ? subject.allowedMPPCategories
    : [];
  if (options?.requiredCategories) {
    const missing = options.requiredCategories.filter(
      (c) => !allowedCategories.includes(c),
    );
    if (missing.length > 0) {
      throw new PassportVerificationError(
        'CATEGORY_MISMATCH',
        `Passport does not cover required categories: ${missing.join(', ')}`,
      );
    }
  }

  // Check max amount and optional currency match
  if (options?.maxAmount !== undefined) {
    const permitted = subject.maxTransactionAmount?.amount;
    if (typeof permitted !== 'number' || !Number.isFinite(permitted)) {
      throw new PassportVerificationError(
        'MALFORMED_CREDENTIAL',
        'Signed credentialSubject has no numeric maxTransactionAmount.amount',
      );
    }
    if (options.currency !== undefined && subject.maxTransactionAmount?.currency !== options.currency) {
      throw new PassportVerificationError(
        'AMOUNT_EXCEEDED',
        `Passport currency (${subject.maxTransactionAmount?.currency ?? 'unknown'}) does not match required currency (${options.currency})`,
      );
    }
    if (permitted < options.maxAmount) {
      throw new PassportVerificationError(
        'AMOUNT_EXCEEDED',
        `Passport max amount (${permitted}) is less than required (${options.maxAmount})`,
      );
    }
  }

  // A KYA tier claim, when present, is read from the signed subject and must
  // have its shape; a malformed one refuses the passport rather than being
  // dropped silently.
  const kyaTier = subject.kyaTier;
  if (kyaTier !== undefined) {
    const ok = typeof kyaTier === 'object' && kyaTier !== null
      && typeof kyaTier.tier === 'string' && kyaTier.tier.length > 0
      && typeof kyaTier.mappingVersion === 'string'
      && Array.isArray(kyaTier.trustMarks) && kyaTier.trustMarks.every((m) => typeof m === 'string');
    if (!ok) {
      throw new PassportVerificationError('MALFORMED_CREDENTIAL', 'Signed credentialSubject has a malformed kyaTier');
    }
  }

  return {
    valid: true,
    passportId: signed.passportId,
    agentDID: subject.id,
    humanDID: subject.humanPrincipal,
    organizationDID: subject.organizationDID,
    grantId: subject.grantId,
    allowedCategories,
    maxTransactionAmount: subject.maxTransactionAmount,
    delegationDepth: subject.delegationDepth,
    expiresAt,
    issuer: signed.issuer,
    ...(kyaTier !== undefined ? { kyaTier } : {}),
  };
}

// ─── Express middleware ──────────────────────────────────────────────────────

import type { Request, Response, NextFunction, RequestHandler } from 'express';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      agentPassport?: VerifiedPassport;
    }
  }
}

export function requireAgentPassport(
  options?: VerifyPassportOptions,
): RequestHandler {
  return (async (req: Request, res: Response, next: NextFunction) => {
    const encoded = req.headers['x-grantex-passport'] as string | undefined;
    if (!encoded) {
      res.status(403).json({
        error: 'MISSING_PASSPORT',
        message: 'X-Grantex-Passport header is required',
      });
      return;
    }

    try {
      const verified = await verifyPassport(encoded, options);
      req.agentPassport = verified;
      next();
    } catch (err) {
      if (err instanceof PassportVerificationError) {
        res.status(403).json({
          error: err.code,
          message: err.message,
        });
        return;
      }
      next(err);
    }
  }) as RequestHandler;
}

/** Clear the in-memory JWKS cache. Useful for testing. */
export function clearJwksCache(): void {
  jwksResolvers.clear();
}
