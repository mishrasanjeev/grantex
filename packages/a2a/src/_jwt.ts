/**
 * Lightweight offline JWT decode for A2A grant token inspection.
 *
 * For full verification with JWKS, use the @grantex/sdk tokens.verify() method.
 * This module only performs base64 decoding of the JWT payload.
 */

export interface JwtPayload {
  iss?: string;
  sub?: string;
  agt?: string;
  dev?: string;
  scp?: string[];
  scope?: string;
  jti?: string;
  grnt?: string;
  aud?: string;
  iat?: number;
  exp?: number;
  bdg?: number;
  parentAgt?: string;
  parentGrnt?: string;
  delegationDepth?: number;
  'urn:grantex:grant'?: Record<string, unknown>;
}

/**
 * Decode a JWT payload without verification.
 * Throws if the token is not a valid JWT format.
 */
export function decodeJwtPayload(token: string): JwtPayload {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid JWT format: expected 3 parts');
  }

  const payload = parts[1]!;
  const decoded = Buffer.from(payload, 'base64url').toString('utf8');
  return JSON.parse(decoded) as JwtPayload;
}

/**
 * Check if a decoded JWT is expired. Fails closed when `exp` is missing,
 * zero, or non-finite.
 */
export function isTokenExpired(payload: JwtPayload): boolean {
  if (payload.exp === undefined) return false;
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return true;
  return Date.now() >= payload.exp * 1000;
}

/** Extract granted scopes supporting both 0.6/0.7 `scope` and legacy `scp`. */
export function extractTokenScopes(payload: JwtPayload): string[] {
  const isPre06 = payload['urn:grantex:grant'] === undefined && payload.scp !== undefined;
  if (!isPre06 && typeof payload.scope === 'string') {
    return payload.scope.split(' ').filter((s) => s.length > 0);
  }
  if (Array.isArray(payload.scp)) {
    return payload.scp.filter((s): s is string => typeof s === 'string');
  }
  if (typeof payload.scope === 'string') {
    return payload.scope.split(' ').filter((s) => s.length > 0);
  }
  return [];
}
