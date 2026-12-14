import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { VerifiedGrant, VerifyGrantTokenOptions } from '@grantex/sdk';

// ─── Configuration ───────────────────────────────────────────────────────────

export interface GrantexMiddlewareOptions {
  /**
   * JWKS endpoint URL used to retrieve keys for local token verification.
   * For the hosted Grantex service this is:
   * `https://api.grantex.dev/.well-known/jwks.json`
   */
  jwksUri: string;

  /**
   * How to extract the grant token from the incoming request.
   * Defaults to reading the `Authorization: Bearer <token>` header.
   *
   * Return `undefined` or `null` to indicate no token was found.
   */
  tokenExtractor?: (req: Request) => string | undefined | null;

  /**
   * Clock tolerance in seconds for JWT expiry checks.
   * Useful when server clocks are slightly out of sync.
   * @default 0
   */
  clockTolerance?: number;

  /**
   * Expected JWT audience claim. Leave undefined to skip audience check.
   */
  audience?: string;
  /** Expected JWT issuer claim. Defaults to the issuer derived from jwksUri/issuerDid. */
  issuer?: string;
  /** Optional did:web issuer identifier used to resolve the JWKS endpoint and issuer. */
  issuerDid?: string;
  /** Fetch the issuer JWK Set with bounded timeout, size, and key-count limits. */
  boundedJwksFetch?: boolean;
  /** Read legacy pre-0.6 claim aliases when standard claims are absent. */
  legacyClaims?: boolean;
  /** Restrict accepted JWT signature algorithms (subset of RS256, ES256). */
  algorithms?: VerifyGrantTokenOptions['algorithms'];
  /** Expected RFC 7638 JWK thumbprint for DPoP / proof-of-possession binding. */
  proofJkt?: string;
  /** Fail closed unless the token carries a matching cnf.jkt proof of possession. */
  requireProofOfPossession?: boolean;
  /** Opt-in current issuer authority and trusted host identity binding. Requires audience. */
  currentAuthority?: (token: string) => Promise<VerifiedGrant>;
  expectedPrincipalId?: string;
  expectedAgentDid?: string;

  /**
   * Custom error handler. Called when token verification fails.
   * If not provided, the middleware sends a JSON error response automatically.
   */
  onError?: (err: GrantexExpressError, req: Request, res: Response, next: NextFunction) => void;
}

// ─── Request augmentation ────────────────────────────────────────────────────

/**
 * After `requireGrantToken()` succeeds, `req.grant` is populated
 * with the verified grant information.
 */
export interface GrantexRequest extends Request {
  grant: VerifiedGrant;
}

// ─── Error types ─────────────────────────────────────────────────────────────

export type GrantexExpressErrorCode =
  | 'TOKEN_MISSING'
  | 'TOKEN_INVALID'
  | 'TOKEN_EXPIRED'
  | 'SCOPE_INSUFFICIENT';

export interface GrantexExpressError extends Error {
  code: GrantexExpressErrorCode;
  statusCode: number;
}
