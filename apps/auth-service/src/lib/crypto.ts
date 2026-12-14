import {
  generateKeyPair,
  importPKCS8,
  importSPKI,
  exportJWK,
  calculateJwkThumbprint,
  SignJWT,
  jwtVerify,
  decodeJwt,
  type CryptoKey as KeyLike,
} from 'jose';
import { config } from '../config.js';
import { newTokenId } from './ids.js';
import { logger } from './logger.js';
import {
  buildGrantTokenClaims,
  hasUnrepresentableScope,
  normalizeGrantTokenClaims,
} from './grant-token-claims.js';
import type { GrantWebAuthnEvidence } from './webauthn-evidence.js';
import {
  getSigningKeyRing,
  loadEnvKeys,
  loadEnvSigningKeyRing,
  publishedSigningJwks,
  setLegacyKidPolicy,
  signingKid,
  loadPostgresSigningKeyRing,
  reloadPostgresSigningKeyRing,
  reloadSigningKeyRing,
  resolvePlatformVerificationKey,
  setSigningKeyRing,
  SIGNING_ALGORITHMS,
  type SigningAlgorithm,
} from './signing-keys.js';

export interface KeyPair {
  privateKey: KeyLike;
  publicKey: KeyLike;
  kid: string;
  alg: SigningAlgorithm;
}

export interface GrantTokenPayload {
  sub: string;
  agt: string;
  dev: string;
  clientId?: string;
  scp: string[];
  jti: string;
  grnt?: string;
  aud?: string;
  exp: number;
  iat?: number;
  cnf?: { jkt: string };
  act?: Record<string, unknown>;
  authorizationDetails?: Array<Record<string, unknown>>;
  parentAgt?: string;
  parentGrnt?: string;
  delegationDepth?: number;
  bdg?: number;
  webauthnEvidence?: GrantWebAuthnEvidence;
  /** A child grant's subject token jti (spec/passport-binding.md §8). */
  parentJti?: string;
}

export interface VerifiedGrantTokenClaims {
  sub: string;
  agt: string;
  dev: string;
  clientId?: string;
  scp: string[];
  jti: string;
  grnt: string;
  iat: number;
  exp: number;
  aud?: string | string[];
  iss?: string;
  parentAgt?: string;
  parentGrnt?: string;
  delegationDepth?: number;
  bdg?: number;
  webauthnEvidence?: GrantWebAuthnEvidence;
  scope?: string;
  cnf?: { jkt: string };
  act?: Record<string, unknown>;
  authorizationDetails?: Array<Record<string, unknown>>;
  parentJti?: string;
}

export interface OAuthAccessTokenPayload {
  sub: string;
  clientId: string;
  scopes: string[];
  jti: string;
  aud: string;
  exp: number;
  iat?: number;
  cnf: { jkt: string };
  act?: Record<string, unknown>;
  authorizationDetails?: Array<Record<string, unknown>>;
}

export interface VerifiedOAuthAccessTokenClaims {
  sub: string;
  clientId: string;
  scopes: string[];
  scope: string;
  jti: string;
  iat: number;
  exp: number;
  aud: string;
  iss: string;
  cnf: { jkt: string };
  act?: Record<string, unknown>;
  authorizationDetails?: Array<Record<string, unknown>>;
}

let _reloadTimer: ReturnType<typeof setInterval> | null = null;
export const SIGNING_KEY_RELOAD_INTERVAL_MS = 60_000;

/**
 * Load the platform signing keys (lib/signing-keys.ts) for the configured
 * store. The postgres store reloads every minute so a rotation made by another
 * instance is picked up; `stopKeyReload()` stops that timer.
 */
export async function initKeys(): Promise<void> {
  stopKeyReload();
  setLegacyKidPolicy({
    months: config.jwtLegacyKidMonths,
    transitionSeconds: config.signingKeyActivationDelaySeconds,
  });
  const envOptions = {
    alg: config.jwtSigningAlg,
    rsaPrivateKey: config.rsaPrivateKey,
    ecPrivateKey: config.ecPrivateKey,
    verificationPublicKeys: config.jwtVerificationPublicKeys,
    legacyKidKey: config.jwtLegacyKidKey,
  };
  if (config.signingKeyStore === 'postgres') {
    const { getSql } = await import('../db/client.js');
    const sql = getSql();
    const storeOptions = {
      alg: config.jwtSigningAlg,
      retiredGraceSeconds: config.signingKeyRetiredGraceSeconds,
      // The legacy kid key stays published as long as its kid aliases are.
      legacyRetentionSeconds: config.jwtLegacyKidMonths * 31 * 86_400,
    };
    // Keys still configured in the environment are imported, never generated.
    const envKeys = await loadEnvKeys({ ...envOptions, autoGenerate: false });
    const ring = await loadPostgresSigningKeyRing(sql, storeOptions, envKeys);
    setSigningKeyRing(ring, () => reloadPostgresSigningKeyRing(sql, storeOptions));
    _reloadTimer = setInterval(() => {
      // A failed reload keeps the last good key set; verification of an
      // unknown kid still fails closed.
      reloadSigningKeyRing().catch((err: unknown) => {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err), code: (err as { code?: unknown }).code },
          'platform signing key reload failed; keeping the previous key set',
        );
      });
    }, SIGNING_KEY_RELOAD_INTERVAL_MS);
    _reloadTimer.unref();
    return;
  }

  setSigningKeyRing(await loadEnvSigningKeyRing({ ...envOptions, autoGenerate: config.autoGenerateKeys }));
}

export function stopKeyReload(): void {
  if (_reloadTimer !== null) {
    clearInterval(_reloadTimer);
    _reloadTimer = null;
  }
}

/** The active signing key, with the kid to put in the header of a token signed now. */
export function getKeyPair(): KeyPair {
  const { active } = getSigningKeyRing();
  return { privateKey: active.privateKey, publicKey: active.publicKey, kid: signingKid(), alg: active.alg };
}

/** The `algorithms` allowlist for every platform-token verification. */
const PLATFORM_ALGORITHMS: string[] = [...SIGNING_ALGORITHMS];

/**
 * Sign a `grantex-v1` grant token: standard claims always, legacy aliases
 * while `GRANT_TOKEN_LEGACY_CLAIMS` is on (lib/grant-token-claims.ts).
 */
export async function signGrantToken(
  payload: GrantTokenPayload,
  options: { legacyClaims?: boolean } = {},
): Promise<string> {
  // A scope containing whitespace cannot be put in the space-delimited
  // `scope`; such grants predate 0.6 and keep working through `scp`
  // (buildGrantTokenClaims). New authorization requests refuse them.
  if (hasUnrepresentableScope(payload.scp)) {
    logger.warn({ jti: payload.jti }, 'grant token issued without scope: a granted scope contains whitespace');
  }
  const { privateKey, kid, alg } = getKeyPair();
  const builder = new SignJWT(buildGrantTokenClaims(payload, {
    legacyClaims: options.legacyClaims ?? config.grantTokenLegacyClaims,
  }))
    .setProtectedHeader({ alg, kid, typ: 'at+jwt' })
    .setIssuer(config.jwtIssuer)
    .setSubject(payload.sub)
    .setJti(payload.jti)
    .setIssuedAt(payload.iat)
    .setExpirationTime(payload.exp);

  if (payload.aud !== undefined) {
    builder.setAudience(payload.aud);
  }

  return builder.sign(privateKey);
}

export async function signOAuthAccessToken(
  payload: OAuthAccessTokenPayload,
): Promise<string> {
  const { privateKey, kid, alg } = getKeyPair();
  const builder = new SignJWT({
    client_id: payload.clientId,
    scope: payload.scopes.join(' '),
    cnf: payload.cnf,
    ...(payload.act !== undefined ? { act: payload.act } : {}),
    ...(payload.authorizationDetails !== undefined
      ? { authorization_details: payload.authorizationDetails }
      : {}),
  })
    .setProtectedHeader({ alg, kid, typ: 'at+jwt' })
    .setIssuer(config.jwtIssuer)
    .setSubject(payload.sub)
    .setAudience(payload.aud)
    .setJti(payload.jti)
    .setIssuedAt(payload.iat)
    .setExpirationTime(payload.exp);

  return builder.sign(privateKey);
}

export async function verifyOAuthAccessToken(
  token: string,
): Promise<VerifiedOAuthAccessTokenClaims> {
  const { payload, protectedHeader } = await jwtVerify(token, resolvePlatformVerificationKey, {
    issuer: config.jwtIssuer,
    algorithms: PLATFORM_ALGORITHMS,
  });
  if (protectedHeader.typ !== 'at+jwt') {
    throw new Error('OAuth access token typ must be at+jwt');
  }

  const clientId = payload['client_id'];
  const scope = payload['scope'];
  const cnf = payload['cnf'];
  const scopes = typeof scope === 'string' ? scope.split(' ') : [];
  if (!payload.sub || typeof clientId !== 'string' || clientId.length === 0
      || typeof scope !== 'string' || scopes.length === 0
      || scopes.some((value) => value.length === 0)
      || new Set(scopes).size !== scopes.length
      || typeof payload.jti !== 'string'
      || typeof payload.iat !== 'number'
      || typeof payload.exp !== 'number'
      || typeof payload.iss !== 'string'
      || typeof payload.aud !== 'string'
      || !cnf || typeof cnf !== 'object' || Array.isArray(cnf)
      || typeof (cnf as Record<string, unknown>)['jkt'] !== 'string') {
    throw new Error('Missing or invalid OAuth access token claims');
  }

  const act = payload['act'];
  if (act !== undefined && (!act || typeof act !== 'object' || Array.isArray(act))) {
    throw new Error('OAuth access token act claim is invalid');
  }
  const authorizationDetails = payload['authorization_details'];
  if (authorizationDetails !== undefined && !Array.isArray(authorizationDetails)) {
    throw new Error('OAuth access token authorization_details claim is invalid');
  }

  return {
    sub: payload.sub,
    clientId,
    scopes,
    scope,
    jti: payload.jti,
    iat: payload.iat,
    exp: payload.exp,
    aud: payload.aud,
    iss: payload.iss,
    cnf: cnf as { jkt: string },
    ...(act !== undefined ? { act: act as Record<string, unknown> } : {}),
    ...(authorizationDetails !== undefined
      ? { authorizationDetails: authorizationDetails as Array<Record<string, unknown>> }
      : {}),
  };
}

export async function signAuditCheckpoint(payload: {
  developerId: string;
  headEntryId: string;
  headHash: string;
  entryCount: number;
  checkpointId: string;
}): Promise<string> {
  const { privateKey, kid, alg } = getKeyPair();
  return new SignJWT({
    typ: 'grantex-audit-checkpoint+jwt',
    developer_id: payload.developerId,
    head_entry_id: payload.headEntryId,
    head_hash: payload.headHash,
    entry_count: payload.entryCount,
  })
    .setProtectedHeader({ alg, kid, typ: 'JWT' })
    .setIssuer(config.jwtIssuer)
    .setJti(payload.checkpointId)
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(privateKey);
}

const GRANT_TOKEN_ALLOWED_TYPS = new Set(['at+jwt', 'JWT', 'application/at+jwt']);

export async function verifyGrantToken(
  token: string,
): Promise<VerifiedGrantTokenClaims> {
  const { payload, protectedHeader } = await jwtVerify(token, resolvePlatformVerificationKey, {
    issuer: config.jwtIssuer,
    algorithms: PLATFORM_ALGORITHMS,
  });

  // Explicit JWT typing (RFC 8725 §3.11): reject tokens explicitly typed for
  // other Grantex surfaces (principal sessions, wallet auth, VCs, DPoP).
  if (protectedHeader.typ !== undefined && !GRANT_TOKEN_ALLOWED_TYPS.has(protectedHeader.typ)) {
    throw new Error('Invalid grant token type');
  }

  // Standard claims and legacy aliases are both read; they must agree.
  const grant = normalizeGrantTokenClaims(payload);
  const sub = payload.sub;
  const jti = payload.jti;
  const iat = payload.iat;
  const exp = payload.exp;
  if (!grant || !sub || !jti || typeof iat !== 'number' || typeof exp !== 'number') {
    throw new Error('Missing required grant token claims');
  }

  return {
    sub,
    agt: grant.agt,
    dev: grant.dev,
    ...(typeof payload['client_id'] === 'string' ? { clientId: payload['client_id'] } : {}),
    scp: grant.scp,
    jti,
    grnt: grant.grnt ?? jti,
    iat,
    exp,
    ...(payload.aud !== undefined ? { aud: payload.aud as string | string[] } : {}),
    ...(payload.iss !== undefined ? { iss: payload.iss } : {}),
    ...(grant.parentAgt !== undefined ? { parentAgt: grant.parentAgt } : {}),
    ...(grant.parentGrnt !== undefined ? { parentGrnt: grant.parentGrnt } : {}),
    ...(grant.delegationDepth !== undefined ? { delegationDepth: grant.delegationDepth } : {}),
    ...(payload['bdg'] !== undefined ? { bdg: payload['bdg'] as number } : {}),
    ...(typeof payload['scope'] === 'string' ? { scope: payload['scope'] } : {}),
    ...(payload['cnf'] && typeof payload['cnf'] === 'object'
      ? { cnf: payload['cnf'] as { jkt: string } }
      : {}),
    ...(grant.act !== undefined ? { act: grant.act as Record<string, unknown> } : {}),
    ...(grant.webauthnEvidence !== undefined ? { webauthnEvidence: grant.webauthnEvidence } : {}),
    ...(grant.parentJti !== undefined ? { parentJti: grant.parentJti } : {}),
    ...(Array.isArray(payload['authorization_details'])
      ? { authorizationDetails: payload['authorization_details'] as Array<Record<string, unknown>> }
      : {}),
  };
}

// ─── Ed25519 key support (optional — for VC Data Integrity proofs) ────────────

export interface EdKeyPair {
  privateKey: KeyLike;
  publicKey: KeyLike;
  kid: string;
}

let _edKeyPair: EdKeyPair | null = null;
/** Whether the Ed25519 key came from ED25519_PRIVATE_KEY (persistent) or was generated at boot (ephemeral). */
let _edKeyPersistence: 'persistent' | 'ephemeral' | null = null;
/** Other key ids the Ed25519 key is published under (ED25519_STABLE_KID), newest month first. */
let _edKidAliases: string[] = [];

function monthEdKid(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `grantex-ed25519-${year}-${month}`;
}

function buildEdKid(): string {
  return monthEdKid(new Date());
}

/**
 * The month key ids a persistent key signed under before it had a stable kid:
 * this month and the `months` before it, so a proof whose header names one of
 * them still finds the key.
 */
function monthEdKidAliases(months: number): string[] {
  const now = new Date();
  const aliases: string[] = [];
  for (let i = 0; i <= months; i++) {
    aliases.push(monthEdKid(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  }
  return aliases;
}

export async function initEdKey(): Promise<void> {
  if (config.ed25519PrivateKey) {
    const pem = config.ed25519PrivateKey.replace(/\\n/g, '\n');
    const privateKey = await importPKCS8(pem, 'EdDSA', { extractable: true });
    const jwk = await exportJWK(privateKey);
    if (!jwk.crv || !jwk.x) throw new Error('Cannot extract Ed25519 public key components');
    const { createPublicKey } = await import('node:crypto');
    const nodePk = createPublicKey({
      key: { kty: jwk.kty as string, crv: jwk.crv, x: jwk.x },
      format: 'jwk',
    });
    const spkiPem = nodePk.export({ type: 'spki', format: 'pem' }) as string;
    const publicKey = await importSPKI(spkiPem, 'EdDSA');
    if (config.ed25519StableKid) {
      const thumbprint = await calculateJwkThumbprint({ kty: 'OKP', crv: jwk.crv, x: jwk.x }, 'sha256');
      _edKeyPair = { privateKey, publicKey, kid: `grantex-ed25519-${thumbprint}` };
      _edKidAliases = monthEdKidAliases(config.jwtLegacyKidMonths);
    } else {
      _edKeyPair = { privateKey, publicKey, kid: buildEdKid() };
      _edKidAliases = [];
    }
    _edKeyPersistence = 'persistent';
    return;
  }

  // Auto-generate Ed25519 key pair
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', {
    crv: 'Ed25519',
    extractable: true,
  });
  _edKeyPair = { privateKey, publicKey, kid: buildEdKid() };
  _edKidAliases = [];
  _edKeyPersistence = 'ephemeral';
}

export function getEdKeyPair(): EdKeyPair | null {
  return _edKeyPair;
}

/**
 * Key ids the Ed25519 key is published under besides its own kid: the
 * grantex-ed25519-YYYY-MM ids of recent months when ED25519_STABLE_KID gave a
 * configured key a stable kid, otherwise none.
 */
export function getEdKidAliases(): readonly string[] {
  return _edKidAliases;
}

/**
 * 'persistent' when the Ed25519 key was imported from ED25519_PRIVATE_KEY,
 * 'ephemeral' when this process generated it at boot, null before initEdKey().
 * A signature by an ephemeral key verifies only against the JWKS of the
 * process that made it, and only until that process restarts.
 */
export function getEdKeyPersistence(): 'persistent' | 'ephemeral' | null {
  return _edKeyPersistence;
}

export interface Ed25519SignOptions {
  /**
   * Lifetime in seconds; null signs without an `exp` claim. Default one hour.
   * Evidence that must stay verifiable for as long as it is retained (a DPDP
   * consent proof, DPDP Act s.6(10)) is signed without one.
   */
  expiresInSeconds?: number | null;
}

/** A compact JWS (RFC 7515 §7.1) over the payload, EdDSA with the Ed25519 key, `kid` in the header. */
export async function signWithEd25519(
  payload: Record<string, unknown>,
  options: Ed25519SignOptions = {},
): Promise<string> {
  if (!_edKeyPair) throw new Error('Ed25519 key not initialized — call initEdKey() first');
  const { privateKey, kid } = _edKeyPair;
  const expiresInSeconds = options.expiresInSeconds === undefined ? 3600 : options.expiresInSeconds;
  const jwt = new SignJWT(payload)
    .setProtectedHeader({ alg: 'EdDSA', kid })
    .setIssuer(config.jwtIssuer)
    .setIssuedAt();
  if (expiresInSeconds !== null) jwt.setExpirationTime(Math.floor(Date.now() / 1000) + expiresInSeconds);
  return jwt.sign(privateKey);
}

// ─── End Ed25519 ─────────────────────────────────────────────────────────────

export async function buildJwks(): Promise<{ keys: Record<string, unknown>[] }> {
  // Every platform signing key (active, pending, kept for verification), each
  // with kid, alg and use=sig, then the legacy key's grantex-YYYY-MM aliases.
  const keys: Record<string, unknown>[] = publishedSigningJwks();

  // Include Ed25519 key if initialized
  if (_edKeyPair) {
    const edJwk = await exportJWK(_edKeyPair.publicKey);
    keys.push({
      ...edJwk,
      alg: 'EdDSA',
      use: 'sig',
      kid: _edKeyPair.kid,
    });
    for (const alias of _edKidAliases) {
      if (alias !== _edKeyPair.kid) keys.push({ ...edJwk, alg: 'EdDSA', use: 'sig', kid: alias });
    }
  }

  // Commerce Passport ES256 keys (M2). Include both active and retired so
  // passports signed with a recently-rotated key keep verifying through
  // the rotation grace window. Lazy-imported to avoid pulling the
  // commerce module surface into pure-platform call sites that may run
  // before commerce config is wired.
  try {
    const { getSql } = await import('../db/client.js');
    const { listCommercePassportKeysForJwks } = await import('./commerce/passport-keys.js');
    const commerceKeys = await listCommercePassportKeysForJwks(getSql());
    for (const k of commerceKeys) {
      // public_key_jwk in DB already carries kid + alg + use=sig; emit as-is.
      keys.push(k.publicKeyJwk);
    }
  } catch {
    // Commerce keys are optional in the JWKS — if the DB is unavailable
    // here we still serve the platform signing and EdDSA keys. Log via the
    // route layer (this lib should not depend on pino directly).
  }

  // OACP issuer keys (migration 133): the active key, and retired keys until
  // every artifact they signed has expired. Revoked keys are never listed.
  // Optional like the commerce keys: without the database the platform keys
  // are still served, and OACP verification fails closed (issuer_key_untrusted).
  try {
    const { getSql } = await import('../db/client.js');
    const { listOacpIssuerJwksKeys } = await import('./commerce/oacp-issuer-keys.js');
    for (const jwk of await listOacpIssuerJwksKeys(getSql())) keys.push(jwk);
  } catch {
    // See the commerce passport keys above.
  }

  return { keys };
}

export function decodeTokenClaims(jwt: string): Record<string, unknown> {
  return decodeJwt(jwt) as Record<string, unknown>;
}

export function parseExpiresIn(expiresIn: string): number {
  const match = /^(\d+)([smhd])$/.exec(expiresIn);
  if (!match) throw new Error(`Invalid expiresIn format: ${expiresIn}`);
  const [, amount, unit] = match;
  const n = parseInt(amount!, 10);
  let multiplier: number;
  switch (unit) {
    case 's': multiplier = 1; break;
    case 'm': multiplier = 60; break;
    case 'h': multiplier = 3600; break;
    case 'd': multiplier = 86400; break;
    default: throw new Error(`Unknown unit: ${unit}`);
  }
  const seconds = n * multiplier;
  if (seconds <= 0 || !Number.isSafeInteger(seconds)) {
    throw new Error(`Invalid expiresIn duration: ${expiresIn}`);
  }
  return seconds;
}

// ─── Principal session tokens ────────────────────────────────────────────────

const PRINCIPAL_SESSION_JWT_TYP = 'grantex-principal-session+jwt';

export interface PrincipalSessionPayload {
  principalId: string;
  developerId: string;
}

export async function signPrincipalSessionToken(
  payload: PrincipalSessionPayload,
  expiresInSeconds: number,
): Promise<string> {
  const { privateKey, kid, alg } = getKeyPair();
  return new SignJWT({
    dev: payload.developerId,
    purpose: 'principal_dashboard',
  })
    .setProtectedHeader({ alg, kid, typ: PRINCIPAL_SESSION_JWT_TYP })
    .setIssuer(config.jwtIssuer)
    .setSubject(payload.principalId)
    .setJti(newTokenId())
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + expiresInSeconds)
    .sign(privateKey);
}

export async function verifyPrincipalSessionToken(
  token: string,
): Promise<PrincipalSessionPayload> {
  const { payload, protectedHeader } = await jwtVerify(token, resolvePlatformVerificationKey, {
    issuer: config.jwtIssuer,
    algorithms: PLATFORM_ALGORITHMS,
  });

  if (payload['purpose'] !== 'principal_dashboard') {
    throw new Error('Invalid token purpose');
  }

  // Explicit JWT typing (RFC 8725 §3.11). Legacy tokens issued before rollout
  // omitted `typ` and remain valid until expiry; any explicit `typ` other than
  // `grantex-principal-session+jwt` is rejected to prevent cross-token reuse.
  if (protectedHeader.typ !== undefined && protectedHeader.typ !== PRINCIPAL_SESSION_JWT_TYP) {
    throw new Error('Invalid token type');
  }

  const principalId = payload.sub;
  const developerId = payload['dev'] as string | undefined;
  if (!principalId || !developerId) {
    throw new Error('Missing required claims');
  }

  return { principalId, developerId };
}

// ─── Prepaid-wallet payment authorizations ─────────────────────────────────

const PREPAID_WALLET_AUDIENCE = 'urn:grantex:x402:prepaid-wallet';

export interface WalletAuthorizationPayload {
  authorizationId: string;
  reservationId: string;
  walletId: string;
  assignmentId: string;
  agentId: string;
  principalId: string;
  developerId: string;
  grantId: string;
  amount: string;
  asset: string;
  network: string;
  recipient: string;
  resource: string;
  scope: string;
  merchantId?: string | null;
  purpose?: string | null;
  projectId?: string | null;
  costCenter?: string | null;
  requestHash: string;
  expiresAt: number;
}

export async function signWalletAuthorizationToken(
  authorization: WalletAuthorizationPayload,
): Promise<string> {
  const { privateKey, kid, alg } = getKeyPair();
  return new SignJWT({
    purpose: 'prepaid_wallet_payment',
    reservation_id: authorization.reservationId,
    wallet_id: authorization.walletId,
    assignment_id: authorization.assignmentId,
    agent_id: authorization.agentId,
    principal_id: authorization.principalId,
    developer_id: authorization.developerId,
    grant_id: authorization.grantId,
    amount: authorization.amount,
    asset: authorization.asset,
    network: authorization.network,
    recipient: authorization.recipient,
    resource: authorization.resource,
    scope: authorization.scope,
    merchant_id: authorization.merchantId ?? null,
    payment_purpose: authorization.purpose ?? null,
    project_id: authorization.projectId ?? null,
    cost_center: authorization.costCenter ?? null,
    request_hash: authorization.requestHash,
  })
    .setProtectedHeader({ alg, kid, typ: 'wallet-auth+jwt' })
    .setIssuer(config.jwtIssuer)
    .setAudience(PREPAID_WALLET_AUDIENCE)
    .setSubject(authorization.agentId)
    .setJti(authorization.authorizationId)
    .setIssuedAt()
    .setExpirationTime(authorization.expiresAt)
    .sign(privateKey);
}

export async function verifyWalletAuthorizationToken(
  token: string,
): Promise<WalletAuthorizationPayload> {
  const { payload, protectedHeader } = await jwtVerify(token, resolvePlatformVerificationKey, {
    issuer: config.jwtIssuer,
    audience: PREPAID_WALLET_AUDIENCE,
    algorithms: PLATFORM_ALGORITHMS,
  });

  if (protectedHeader.typ !== 'wallet-auth+jwt'
      || payload['purpose'] !== 'prepaid_wallet_payment') {
    throw new Error('Invalid wallet authorization token type');
  }

  const claims = {
    authorizationId: payload.jti,
    reservationId: payload['reservation_id'],
    walletId: payload['wallet_id'],
    assignmentId: payload['assignment_id'],
    agentId: payload['agent_id'],
    principalId: payload['principal_id'],
    developerId: payload['developer_id'],
    grantId: payload['grant_id'],
    amount: payload['amount'],
    asset: payload['asset'],
    network: payload['network'],
    recipient: payload['recipient'],
    resource: payload['resource'],
    scope: payload['scope'],
    requestHash: payload['request_hash'],
  };
  if (Object.values(claims).some((value) => typeof value !== 'string' || value.length === 0)
      || typeof payload.exp !== 'number' || !Number.isSafeInteger(payload.exp)) {
    throw new Error('Wallet authorization token is missing required claims');
  }
  const optionalClaims = {
    merchantId: payload['merchant_id'] ?? null,
    purpose: payload['payment_purpose'] ?? null,
    projectId: payload['project_id'] ?? null,
    costCenter: payload['cost_center'] ?? null,
  };
  if (Object.values(optionalClaims).some((value) => value !== null
      && (typeof value !== 'string' || value.length === 0))) {
    throw new Error('Wallet authorization token contains invalid optional claims');
  }

  return {
    authorizationId: claims.authorizationId as string,
    reservationId: claims.reservationId as string,
    walletId: claims.walletId as string,
    assignmentId: claims.assignmentId as string,
    agentId: claims.agentId as string,
    principalId: claims.principalId as string,
    developerId: claims.developerId as string,
    grantId: claims.grantId as string,
    amount: claims.amount as string,
    asset: claims.asset as string,
    network: claims.network as string,
    recipient: claims.recipient as string,
    resource: claims.resource as string,
    scope: claims.scope as string,
    merchantId: optionalClaims.merchantId as string | null,
    purpose: optionalClaims.purpose as string | null,
    projectId: optionalClaims.projectId as string | null,
    costCenter: optionalClaims.costCenter as string | null,
    requestHash: claims.requestHash as string,
    expiresAt: payload.exp,
  };
}
