import { HttpClient } from './http.js';
import { AgentsClient } from './resources/agents.js';
import { AuditClient } from './resources/audit.js';
import { GrantsClient } from './resources/grants.js';
import { TokensClient } from './resources/tokens.js';
import { WebhooksClient } from './resources/webhooks.js';
import { BillingClient } from './resources/billing.js';
import { PoliciesClient } from './resources/policies.js';
import { ComplianceClient } from './resources/compliance.js';
import { AnomaliesClient } from './resources/anomalies.js';
import { ScimClient } from './resources/scim.js';
import { SsoClient } from './resources/sso.js';
import { PrincipalSessionsClient } from './resources/principal-sessions.js';
import { VaultClient } from './resources/vault.js';
import { BudgetsClient } from './resources/budgets.js';
import { EventsClient } from './resources/events.js';
import { UsageClient } from './resources/usage.js';
import { DomainsClient } from './resources/domains.js';
import { WebAuthnClient } from './resources/webauthn.js';
import { CredentialsClient } from './resources/credentials.js';
import { PassportsClient } from './resources/passports.js';
import { DpdpClient } from './resources/dpdp.js';
import { CommerceClient } from './resources/commerce.js';
import { RegistryClient } from './resources/registry.js';
import { ConsentBundlesClient } from './resources/consent-bundles.js';
import { EmergencyStopClient } from './resources/emergency-stop.js';
import { DeveloperPrepaidWalletPolicyClient } from './prepaid-wallets.js';
import {
  CapSubReason,
  DenialReason,
  RevocationSubReason,
  ManifestSubReason,
  PurposeSubReason,
  RegionSubReason, TokenSubReason,
  ToolSubReason,
} from './denials.js';
import {
  AuthorizationDetailsError,
  parseDecisionReferences,
  parseToolsAuthorization,
  toolsAuthorizationAllows,
  type DecisionReference,
  type ToolsAuthorization,
} from './authorization-details.js';
import { isKnownPurpose, matchPurpose } from './purpose.js';
import {
  CAPS_MODES,
  CapExceededError,
  CapsConfigurationError,
  MeterUnavailableError,
  type CapLimit,
  type CapsMeter,
  type CapsMode,
  type Reservation,
} from './caps/meter.js';
import { MALFORMED_GRANT_CAPS, buildCapLimits, type BuildCapLimitsOptions } from './caps/limits.js';
import { ToolManifest, parseManifestJson, permissionCovers, type WouldDeny, type ToolSpec, type EnforceOptions, type EnforceResult, type WrapToolOptions, type EnforceMiddlewareOptions } from './manifest.js';
import { verifyGrantToken } from './verify.js';
import {
  DEFAULT_REVOCATION_CHECK,
  REVOCATION_CHECK_STRENGTH,
  RevocationFeed,
  isRevocationCheckMode,
  type CredentialRef,
  type RevocationCheckMode,
  type RevocationFeedOptions,
  type RevocationFeedState,
} from './revocations/index.js';
import { DecisionSubReason } from './denials.js';
import { ActionValidationError, computeActionHash, decisionActionFromToolCall, parseDecisionAction, type DecisionAction } from './decisions/action.js';
import { DecisionGrantError, verifyDecisionGrants, type DecisionGrantSet } from './decisions/verify.js';
import { DecisionsClient, type ConsumedDecision, type DecisionConsumer } from './resources/decisions.js';
import type {
  AuthorizationRequest,
  AuthorizeParams,
  GrantexClientOptions,
  RateLimit,
  RotateKeyResponse,
  SignupParams,
  SignupResponse,
  UpdateDeveloperSettingsParams,
  UpdateDeveloperSettingsResponse,
  VerifiedGrant,
} from './types.js';

const DEFAULT_BASE_URL = 'https://api.grantex.dev';

function checkDecisionsMode(mode: unknown): 'enforce' | 'warn' {
  if (mode !== 'enforce' && mode !== 'warn') {
    throw new Error(`decisionsMode must be one of enforce, warn, not ${JSON.stringify(mode)}`);
  }
  return mode;
}

function checkRevocationCheck(mode: unknown): RevocationCheckMode {
  if (!isRevocationCheckMode(mode)) {
    throw new Error(`revocationCheck must be offline, online or feed, not ${JSON.stringify(mode)}`);
  }
  return mode;
}

/**
 * The mode one `enforce()` call uses: the client's, or a stricter one. A
 * per-call value may tighten the client's mode, never loosen it, so code that
 * reaches `enforce()` cannot switch off what the deployment chose. A weaker
 * value is refused with an error rather than quietly ignored: the caller
 * asked for something it will not get, and must find out.
 */
function perCallRevocationCheck(configured: RevocationCheckMode, requested: unknown): RevocationCheckMode {
  if (requested === undefined) return configured;
  const mode = checkRevocationCheck(requested);
  if (REVOCATION_CHECK_STRENGTH[mode] < REVOCATION_CHECK_STRENGTH[configured]) {
    throw new Error(
      `revocationCheck '${mode}' cannot loosen this client's revocationCheck '${configured}'; `
      + 'a per-call value may only be as strict or stricter (offline < feed < online)',
    );
  }
  return mode;
}

function checkAudienceCheck(mode: unknown): 'on' | 'off' {
  if (mode !== 'on' && mode !== 'off') {
    throw new Error(`audienceCheck must be one of on, off, not ${JSON.stringify(mode)}`);
  }
  return mode;
}

function checkExpectedAudience(audience: unknown, audienceCheck: 'on' | 'off'): string | undefined {
  if (audience === undefined) return undefined;
  if (typeof audience !== 'string' || audience === '') {
    throw new Error(`audience must be a non-empty string, not ${JSON.stringify(audience)}`);
  }
  // The check is off, so the audience would be ignored and tokens for other
  // relying parties accepted: refuse the contradiction instead.
  if (audienceCheck === 'off') throw new Error("audience cannot be set with audienceCheck: 'off'");
  return audience;
}

/**
 * The audience denial for a verified token, if any (RFC 7519 section 4.1.3).
 * `aud` is a string or an array of strings (the verifier refuses anything
 * else); the expected audience matches when it equals one of them exactly.
 */
function audienceDenial(
  tokenAudience: string | string[] | undefined,
  expected: string | undefined,
): { reason: string; subReason: string; details: Record<string, unknown> } | undefined {
  const audiences = tokenAudience === undefined ? [] : typeof tokenAudience === 'string' ? [tokenAudience] : [...tokenAudience];
  if (expected === undefined) {
    if (tokenAudience === undefined) return undefined;
    // A token that names an audience is only for that relying party. A client
    // that does not know its own audience cannot tell whether it is one of
    // them, so it denies rather than accept a token meant elsewhere.
    return {
      reason: "The grant token is for a specific audience and this client has no expected audience; set audience (or audienceCheck: 'off').",
      subReason: TokenSubReason.AUDIENCE_UNCONFIGURED,
      details: { token_audience: audiences },
    };
  }
  if (audiences.includes(expected)) return undefined;
  return {
    reason: `The grant token's audience does not include ${JSON.stringify(expected)}.`,
    subReason: TokenSubReason.AUDIENCE_MISMATCH,
    details: { expected_audience: expected, token_audience: audiences },
  };
}

function checkDataRegionCheck(mode: unknown): 'on' | 'off' {
  if (mode !== 'on' && mode !== 'off') {
    throw new Error(`dataRegionCheck must be one of on, off, not ${JSON.stringify(mode)}`);
  }
  return mode;
}

function normaliseDataRegion(value: string): string {
  return value.trim().toLowerCase();
}

function checkExpectedDataRegion(region: unknown, dataRegionCheck: 'on' | 'off'): string | undefined {
  if (region === undefined) return undefined;
  if (typeof region !== 'string' || normaliseDataRegion(region) === '') {
    throw new Error(`dataRegion must be a non-empty string, not ${JSON.stringify(region)}`);
  }
  // The check is off, so the region would be ignored and grants bound to another
  // region accepted: refuse the contradiction instead.
  if (dataRegionCheck === 'off') throw new Error("dataRegion cannot be set with dataRegionCheck: 'off'");
  return normaliseDataRegion(region);
}

/**
 * The data region denial for a grant's tools entry, if any. An entry without a
 * region is unrestricted; one that names a region must name the expected one
 * (compared after trimming and lowercasing).
 */
function dataRegionDenial(
  tokenRegion: string | undefined,
  expected: string | undefined,
): { reason: string; subReason: string; details: Record<string, unknown> } | undefined {
  if (tokenRegion === undefined) return undefined;
  const region = normaliseDataRegion(tokenRegion);
  if (expected === undefined) {
    return {
      reason: "The grant is bound to a data region and this client has no expected region; set dataRegion (or dataRegionCheck: 'off').",
      subReason: RegionSubReason.REGION_UNCONFIGURED,
      details: { token_data_region: region },
    };
  }
  if (region === expected) return undefined;
  return {
    reason: `The grant's data region ${JSON.stringify(region)} is not ${JSON.stringify(expected)}.`,
    subReason: RegionSubReason.REGION_MISMATCH,
    details: { expected_data_region: expected, token_data_region: region },
  };
}

const SCOPE_LEVELS: Record<string, number> = { read: 0, write: 1, delete: 2, admin: 3 };

/**
 * Read a grant's scopes for one connector honouring the tool segment:
 * `tool:<connector>:<permission>[:<tool>|:*][:capped:<N>]`. The permission for `tool`
 * is the best of the connector-level scopes and the scopes naming that tool.
 * When the connector has scopes but every one names another tool, the call is
 * not covered (`scopeMissing`), whatever permission those scopes carry.
 */
function readToolQualifiedScopes(
  scopes: readonly string[],
  connector: string,
  tool: string,
): { permission: string | undefined; scopeMissing: boolean; namedTools: string[] } {
  let best = -1;
  let anyScope = false;
  let connectorLevel = false;
  let toolNamed = false;
  const named = new Set<string>();
  for (const scope of scopes) {
    const parts = scope.split(':');
    if ((parts[0] !== 'tool' && parts[0] !== 'agenticorg') || parts[1] !== connector || !parts[2]) continue;
    anyScope = true;
    const level = SCOPE_LEVELS[parts[2]] ?? -1;
    const qualifier = parts[3];
    // No qualifier, a `*` qualifier and a cap are all connector-wide.
    if (qualifier === undefined || qualifier === '' || qualifier === '*' || qualifier === 'capped') {
      connectorLevel = true;
      if (level > best) best = level;
      continue;
    }
    named.add(qualifier);
    if (qualifier === tool) {
      toolNamed = true;
      if (level > best) best = level;
    }
  }
  if (!anyScope) return { permission: undefined, scopeMissing: false, namedTools: [] };
  if (!connectorLevel && !toolNamed) return { permission: undefined, scopeMissing: true, namedTools: [...named].sort() };
  const permission = Object.keys(SCOPE_LEVELS).find((name) => SCOPE_LEVELS[name] === best);
  return { permission, scopeMissing: false, namedTools: [...named].sort() };
}

function checkCapsMode(mode: unknown): CapsMode {
  if (!(CAPS_MODES as readonly unknown[]).includes(mode)) {
    throw new Error(`capsMode must be one of ${CAPS_MODES.join(', ')}, not ${JSON.stringify(mode)}`);
  }
  return mode as CapsMode;
}

/**
 * Throw CapExceededError if reserving `limits` now would exceed a cap. A
 * point-in-time check that consumes nothing: a concurrent call can still take
 * the last unit before the reservation is made.
 */
async function checkCaps(meter: CapsMeter, tenantId: string, limits: readonly CapLimit[]): Promise<void> {
  for (const usage of await meter.usage(tenantId, limits)) {
    const limit = usage.limit;
    if (limit.units > 0 && (limit.limit === 0 || usage.used + limit.units > limit.limit)) {
      throw new CapExceededError({
        limit: limit.limit, window: limit.window, used: usage.used, requested: limit.units, scope: limit.scope, kind: limit.kind,
      });
    }
  }
}

export class Grantex {
  readonly #http: HttpClient;
  readonly #manifests: Map<string, ToolManifest> = new Map();
  #jwksUri: string;
  #issuer: string | undefined;
  #legacyClaims: boolean | undefined;
  #enforceMode: 'strict' | 'permissive';
  readonly #capsMeter: CapsMeter | undefined;
  readonly #capsMode: CapsMode;
  readonly #revocationCheck: RevocationCheckMode;
  #revocationFeed: RevocationFeed | undefined;
  readonly #revocationFeedOptions: RevocationFeedOptions;
  readonly #decisionsMode: 'enforce' | 'warn';
  readonly #decisionConsumer: DecisionConsumer;
  readonly #decisionAlgorithms: string[];
  readonly #audienceCheck: 'on' | 'off';
  readonly #audience: string | undefined;
  readonly #dataRegionCheck: 'on' | 'off';
  readonly #dataRegion: string | undefined;
  readonly #toolQualifiedScopes: boolean;

  readonly agents: AgentsClient;
  readonly grants: GrantsClient;
  readonly tokens: TokensClient;
  readonly audit: AuditClient;
  readonly webhooks: WebhooksClient;
  readonly billing: BillingClient;
  readonly policies: PoliciesClient;
  readonly compliance: ComplianceClient;
  readonly anomalies: AnomaliesClient;
  readonly scim: ScimClient;
  readonly sso: SsoClient;
  readonly principalSessions: PrincipalSessionsClient;
  readonly vault: VaultClient;
  readonly budgets: BudgetsClient;
  readonly events: EventsClient;
  readonly usage: UsageClient;
  readonly domains: DomainsClient;
  readonly webauthn: WebAuthnClient;
  readonly credentials: CredentialsClient;
  readonly passports: PassportsClient;
  readonly dpdp: DpdpClient;
  readonly commerce: CommerceClient;
  readonly decisions: DecisionsClient;
  readonly registry: RegistryClient;
  readonly consentBundles: ConsentBundlesClient;
  readonly emergencyStop: EmergencyStopClient;
  readonly walletSpendPolicies: DeveloperPrepaidWalletPolicyClient;

  get lastRateLimit(): RateLimit | undefined {
    return this.#http.lastRateLimit;
  }

  constructor(options: GrantexClientOptions = {}) {
    const apiKey =
      options.apiKey ?? process.env['GRANTEX_API_KEY'] ?? '';
    const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    const normalizedBaseUrl = baseUrl.replace(/\/$/, '');

    if (!apiKey) {
      throw new Error(
        'Grantex API key is required. Pass `apiKey` in options or set the GRANTEX_API_KEY environment variable.',
      );
    }

    this.#http = new HttpClient({
      baseUrl,
      apiKey,
      ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
      ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
      ...(options.rejectRedirects !== undefined ? { rejectRedirects: options.rejectRedirects } : {}),
    });

    this.agents = new AgentsClient(this.#http);
    this.grants = new GrantsClient(this.#http);
    this.tokens = new TokensClient(this.#http);
    this.audit = new AuditClient(this.#http);
    this.webhooks = new WebhooksClient(this.#http);
    this.billing = new BillingClient(this.#http);
    this.policies = new PoliciesClient(this.#http);
    this.compliance = new ComplianceClient(this.#http);
    this.anomalies = new AnomaliesClient(this.#http);
    this.scim = new ScimClient(this.#http);
    this.sso = new SsoClient(this.#http);
    this.principalSessions = new PrincipalSessionsClient(this.#http);
    this.vault = new VaultClient(this.#http, baseUrl);
    this.budgets = new BudgetsClient(this.#http);
    this.events = new EventsClient(this.#http);
    this.usage = new UsageClient(this.#http);
    this.domains = new DomainsClient(this.#http);
    this.webauthn = new WebAuthnClient(this.#http);
    this.credentials = new CredentialsClient(this.#http);
    this.passports = new PassportsClient(this.#http);
    this.dpdp = new DpdpClient(this.#http);
    this.commerce = new CommerceClient(this.#http);
    this.registry = new RegistryClient(this.#http);
    this.consentBundles = new ConsentBundlesClient(this.#http);
    this.emergencyStop = new EmergencyStopClient(this.#http);
    this.walletSpendPolicies = new DeveloperPrepaidWalletPolicyClient({
      baseUrl: normalizedBaseUrl,
      apiKey,
    });
    this.#jwksUri = options.jwksUri ?? `${normalizedBaseUrl}/.well-known/jwks.json`;
    this.#issuer = options.issuer;
    this.#legacyClaims = options.legacyClaims;
    this.#enforceMode = (options as Record<string, unknown>)['enforceMode'] as 'strict' | 'permissive' ?? 'strict';
    this.#capsMeter = options.capsMeter;
    this.#capsMode = checkCapsMode(options.capsMode ?? 'enforce');
    this.#revocationCheck = checkRevocationCheck(options.revocationCheck ?? DEFAULT_REVOCATION_CHECK);
    this.#revocationFeedOptions = options.revocationFeed ?? {};
    if (this.#revocationCheck === 'feed') this.#feed().start();
    this.#decisionsMode = checkDecisionsMode(options.decisionsMode ?? 'enforce');
    const algorithms = [...(options.decisionAlgorithms ?? ['RS256', 'ES256'])];
    if (algorithms.length === 0 || algorithms.some((a) => a !== 'RS256' && a !== 'ES256')) {
      throw new Error('decisionAlgorithms must be a non-empty subset of RS256, ES256');
    }
    this.#decisionAlgorithms = algorithms;
    // The grant token audience enforce() expects (RFC 7519 section 4.1.3). With
    // audienceCheck 'on' (the default) a token that carries aud is denied unless
    // its aud contains this value; 'off' ignores aud, as releases before the
    // audience check did.
    this.#audienceCheck = checkAudienceCheck(options.audienceCheck === undefined ? 'on' : options.audienceCheck);
    this.#audience = checkExpectedAudience(options.audience, this.#audienceCheck);
    // The data region this relying party processes data in. With dataRegionCheck
    // 'on' a grant whose tools entry names another region is denied; 'off' (the
    // default in this release) ignores data_region, as earlier releases did.
    this.#dataRegionCheck = checkDataRegionCheck(options.dataRegionCheck === undefined ? 'off' : options.dataRegionCheck);
    this.#dataRegion = checkExpectedDataRegion(options.dataRegion, this.#dataRegionCheck);
    if (options.toolQualifiedScopes !== undefined && typeof options.toolQualifiedScopes !== 'boolean') {
      throw new Error(`toolQualifiedScopes must be a boolean, not ${JSON.stringify(options.toolQualifiedScopes)}`);
    }
    this.#toolQualifiedScopes = options.toolQualifiedScopes === true;
    this.decisions = new DecisionsClient(this.#http);
    const decisions = this.decisions;
    this.#decisionConsumer = options.decisionConsumer ?? {
      consume: (grants, consumeOptions) => decisions.consume(grants, consumeOptions ?? {}),
    };
  }

  /**
   * Create a new developer account without an API key.
   * Returns the developer ID and a one-time API key.
   */
  static async signup(
    params: SignupParams,
    options: { baseUrl?: string } = {},
  ): Promise<SignupResponse> {
    const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    const response = await fetch(`${baseUrl}/v1/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(params),
    });

    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const message =
        body && typeof body === 'object' && 'message' in body
          ? String((body as Record<string, unknown>)['message'])
          : `HTTP ${response.status}`;
      throw new Error(message);
    }

    return response.json() as Promise<SignupResponse>;
  }

  /**
   * Initiate the delegated authorization flow for a user.
   * `userId` is transparently mapped to `principalId` in the request body.
   */
  authorize(params: AuthorizeParams): Promise<AuthorizationRequest> {
    const { userId, ...rest } = params;
    return this.#http.post<AuthorizationRequest>(
      '/v1/authorize',
      {
        ...rest,
        principalId: userId,
      },
      { retry: false },
    );
  }

  /**
   * Rotate the current API key. Returns a new key; the old key is invalidated.
   */
  rotateKey(): Promise<RotateKeyResponse> {
    return this.#http.post<RotateKeyResponse>('/v1/keys/rotate', undefined, { retry: false });
  }

  /**
   * Read the authenticated developer account profile (GET /v1/me).
   */
  me(): Promise<Record<string, unknown>> {
    return this.#http.get<Record<string, unknown>>('/v1/me');
  }

  /**
   * Update developer settings (e.g. FIDO/WebAuthn requirements).
   */
  updateSettings(params: UpdateDeveloperSettingsParams): Promise<UpdateDeveloperSettingsResponse> {
    return this.#http.patch<UpdateDeveloperSettingsResponse>('/v1/me', params);
  }

  /**
   * Probe process liveness without external DB/Redis I/O (GET /livez).
   */
  livez(): Promise<{ status: string }> {
    return this.#http.get<{ status: string }>('/livez');
  }

  /**
   * Probe service readiness including database and Redis status (GET /health).
   */
  health(): Promise<Record<string, unknown>> {
    return this.#http.get<Record<string, unknown>>('/health');
  }

  /**
   * Load a tool manifest for scope enforcement.
   * Manifests define what permission level each tool requires.
   */
  loadManifest(manifest: ToolManifest): void {
    this.#manifests.set(manifest.connector, manifest);
  }

  /**
   * Load multiple tool manifests at once.
   */
  loadManifests(manifests: ToolManifest[]): void {
    for (const m of manifests) {
      this.#manifests.set(m.connector, m);
    }
  }

  /**
   * Load all JSON manifest files from a directory.
   * Each `.json` file is parsed as a ToolManifest and loaded.
   */
  async loadManifestsFromDir(dirPath: string): Promise<void> {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const files = fs.readdirSync(dirPath).filter((f: string) => f.endsWith('.json'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(dirPath, file), 'utf-8');
      const data = parseManifestJson(content);
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        throw new Error(`ToolManifest: a manifest must be a JSON object (${file})`);
      }
      this.loadManifest(ToolManifest.fromJSON(data as Record<string, unknown>));
    }
  }

  /**
   * Enforce scope for a tool call.
   *
   * 1. Verifies the grant token JWT locally using the issuer's JWKS
   * 2. Looks up the tool's required permission from loaded manifests
   * 3. Checks if the granted scope level covers the required permission
   *
   * Fails closed: unknown connectors/tools are denied by default.
   *
   * @example
   * ```ts
   * const result = await grantex.enforce({
   *   grantToken: token,
   *   connector: 'salesforce',
   *   tool: 'delete_contact',
   * });
   * if (!result.allowed) throw new Error(result.reason);
   * ```
   */
  /**
   * The revocation feed this client uses for `revocationCheck: 'feed'`,
   * started on first use. Call `stopRevocationFeed()` to close it.
   */
  revocationFeed(): RevocationFeed {
    return this.#feed();
  }

  /** What the revocation feed knows, and whether it is fresh enough to be trusted. */
  revocationFeedState(): RevocationFeedState | undefined {
    return this.#revocationFeed?.state();
  }

  /** Stop following the revocation feed and release its connection. */
  async stopRevocationFeed(): Promise<void> {
    await this.#revocationFeed?.stop();
  }

  #feed(): RevocationFeed {
    if (!this.#revocationFeed) {
      this.#revocationFeed = new RevocationFeed(this.#http, this.#revocationFeedOptions);
    }
    return this.#revocationFeed;
  }

  /**
   * Why this grant must not be used, or undefined. `enforce()` calls this
   * before any other check, because a revoked grant is not a question of
   * scopes.
   */
  async #revocationDenial(
    mode: Exclude<RevocationCheckMode, 'offline'>,
    ref: CredentialRef,
  ): Promise<{ reason: string; subReason: string } | undefined> {
    if (mode === 'feed') {
      const feed = this.#feed();
      if (!await feed.ready()) {
        const unavailable = feed.state().unavailable;
        return unavailable === null
          ? {
            reason: `The revocation feed has not been reachable for more than ${feed.staleAfterMs} ms, `
              + 'so revocations may not be known; denying rather than authorising on stale information.',
            subReason: RevocationSubReason.FEED_STALE,
          }
          : {
            reason: `The revocation feed is not usable (${unavailable}); denying rather than authorising `
              + 'without a way to learn about revocations.',
            subReason: RevocationSubReason.FEED_UNAVAILABLE,
          };
      }
      const match = feed.match(ref);
      if (!match) return undefined;
      const subReason = match.kind === 'parent_grant'
        ? RevocationSubReason.PARENT_REVOKED
        : match.action === 'suspended' ? RevocationSubReason.SUSPENDED : RevocationSubReason.REVOKED;
      return { reason: `Grant ${match.id} is ${match.action === 'suspended' ? 'suspended' : 'revoked'}.`, subReason };
    }

    const query = new URLSearchParams();
    if (ref.grantId !== undefined) query.set('grantId', ref.grantId);
    if (ref.tokenId !== undefined) query.set('jti', ref.tokenId);
    let status: { status?: unknown; revoked?: unknown };
    try {
      status = await this.#http.get<{ status?: unknown; revoked?: unknown }>(`/v1/revocations/status?${query.toString()}`);
    } catch (err) {
      return {
        reason: `The revocation status of this grant could not be checked (${err instanceof Error ? err.message : String(err)}); `
          + 'denying rather than authorising without it.',
        subReason: RevocationSubReason.STATUS_UNAVAILABLE,
      };
    }
    if (typeof status !== 'object' || status === null || Array.isArray(status)
      || typeof status.revoked !== 'boolean'
      || (!status.revoked && status.status !== 'active')) {
      return {
        reason: 'The revocation status endpoint returned something this client cannot read; '
          + 'denying rather than assuming the grant is live.',
        subReason: RevocationSubReason.STATUS_UNAVAILABLE,
      };
    }
    if (!status.revoked) return undefined;
    if (status.status === 'suspended') {
      return { reason: 'This grant is suspended.', subReason: RevocationSubReason.SUSPENDED };
    }
    if (status.status === 'unknown') {
      return {
        reason: 'The auth service does not recognise this grant; denying rather than assuming it is live.',
        subReason: RevocationSubReason.STATUS_UNAVAILABLE,
      };
    }
    return { reason: `This grant is ${status.status}.`, subReason: RevocationSubReason.REVOKED };
  }

  async enforce(options: EnforceOptions): Promise<EnforceResult> {
    const { grantToken, connector, tool, amount, caseId, costComponents, reserve = true, capsTenantId } = options;
    const capsMode = options.capsMode === undefined ? this.#capsMode : checkCapsMode(options.capsMode);
    const decisionsMode = options.decisionsMode === undefined ? this.#decisionsMode : checkDecisionsMode(options.decisionsMode);
    // A per-call revocation check may only tighten the client's. Checked
    // before anything else so a refused override has no side effects.
    const revocationCheck = perCallRevocationCheck(this.#revocationCheck, options.revocationCheck);
    const expectedAudience = options.audience === undefined
      ? this.#audience
      : checkExpectedAudience(options.audience, this.#audienceCheck);
    const expectedDataRegion = options.dataRegion === undefined
      ? this.#dataRegion
      : checkExpectedDataRegion(options.dataRegion, this.#dataRegionCheck);
    const base: Omit<EnforceResult, 'allowed' | 'reason'> = {
      grantId: '',
      agentDid: '',
      scopes: [],
      permission: '',
      connector,
      tool,
    };
    let resultPurpose: string | undefined;
    const denied = (
      reason: string,
      reasonCode: DenialReason,
      subReason?: string,
      details?: Record<string, unknown>,
    ): EnforceResult =>
      this.#applyEnforceMode({
        ...base,
        allowed: false,
        reason,
        reasonCode,
        ...(subReason !== undefined ? { subReason } : {}),
        ...(details !== undefined ? { details } : {}),
        ...(resultPurpose !== undefined ? { purpose: resultPurpose } : {}),
      });

    // 1. Verify the token locally using JWKS retrieved from the configured URI
    let grant: VerifiedGrant;
    try {
      grant = await verifyGrantToken(grantToken, {
        jwksUri: this.#jwksUri,
        ...(this.#issuer !== undefined ? { issuer: this.#issuer } : {}),
        ...(this.#legacyClaims !== undefined ? { legacyClaims: this.#legacyClaims } : {}),
      });
    } catch (err) {
      return denied(
        `Token verification failed: ${err instanceof Error ? err.message : String(err)}`,
        DenialReason.TOKEN_INVALID,
      );
    }

    base.grantId = grant.grantId;
    base.agentDid = grant.agentDid;
    base.scopes = grant.scopes;

    // 1a. Audience. Checked before revocation: a token meant for another
    //     relying party is refused without asking the auth service about it.
    //     The denial fails closed in every enforce mode: permissive mode does
    //     not turn it into an allow, since the token was issued for another
    //     relying party (or this client does not know its own audience).
    if (this.#audienceCheck === 'on') {
      const denial = audienceDenial(grant.audience, expectedAudience);
      if (denial) {
        return {
          ...base,
          allowed: false,
          reason: denial.reason,
          reasonCode: DenialReason.TOKEN_INVALID,
          subReason: denial.subReason,
          details: denial.details,
        };
      }
    }

    // 1b. Revocation. The token verifies offline whether or not the grant
    //     still stands, so this is the only place a revocation can be seen.
    if (revocationCheck !== 'offline') {
      const denial = await this.#revocationDenial(revocationCheck, {
        grantId: grant.grantId,
        tokenId: grant.tokenId,
        parentGrantId: grant.parentGrantId,
      });
      if (denial) return denied(denial.reason, DenialReason.GRANT_REVOKED, denial.subReason);
    }

    // 2. Read the grant's tools authorization for this connector. A claim that
    //    cannot be read unambiguously denies every call.
    let entry: ToolsAuthorization | undefined;
    let decisionReference: DecisionReference | undefined;
    try {
      entry = parseToolsAuthorization(grant.authorizationDetails).get(connector);
      decisionReference = parseDecisionReferences(grant.authorizationDetails).get(connector);
    } catch (err) {
      if (!(err instanceof AuthorizationDetailsError)) throw err;
      return denied(
        `Grant token authorization_details cannot be used: ${err.message}.`,
        DenialReason.TOKEN_INVALID,
        TokenSubReason.MALFORMED_AUTHORIZATION_DETAILS,
      );
    }
    const purpose = entry?.purpose;
    resultPurpose = purpose;

    // 2b. Data region. A grant bound to a region may only be used by a relying
    //     party in that region. The denial fails closed in every enforce mode,
    //     like the audience check: the data must not be processed here.
    if (this.#dataRegionCheck === 'on') {
      const denial = dataRegionDenial(entry?.dataRegion, expectedDataRegion);
      if (denial) {
        return {
          ...base,
          allowed: false,
          reason: denial.reason,
          reasonCode: DenialReason.REGION_MISMATCH,
          subReason: denial.subReason,
          details: denial.details,
          ...(resultPurpose !== undefined ? { purpose: resultPurpose } : {}),
        };
      }
    }

    // 3. Look up manifest for the connector
    const manifest = this.#manifests.get(connector);
    if (!manifest) {
      return denied(
        `No manifest loaded for connector '${connector}'. Load a manifest first.`,
        DenialReason.MANIFEST_UNKNOWN_TOOL,
        ManifestSubReason.UNKNOWN_CONNECTOR,
      );
    }

    // 4. Look up tool permission from manifest
    const requiredPermission = manifest.getPermission(tool);
    if (!requiredPermission) {
      return denied(
        `Unknown tool '${tool}' on connector '${connector}'. Tool not found in manifest.`,
        DenialReason.MANIFEST_UNKNOWN_TOOL,
        ManifestSubReason.UNKNOWN_TOOL,
      );
    }
    base.permission = requiredPermission;
    let spec: ToolSpec | undefined;
    try {
      spec = manifest.getToolSpec(tool);
    } catch (err) {
      return denied(
        `Tool '${tool}' on connector '${connector}' has an invalid declaration: ${err instanceof Error ? err.message : String(err)}`,
        DenialReason.MANIFEST_UNKNOWN_TOOL,
        ManifestSubReason.INVALID_DECLARATION,
      );
    }
    if (spec === undefined) {
      return denied(
        `Unknown tool '${tool}' on connector '${connector}'. Tool not found in manifest.`,
        DenialReason.MANIFEST_UNKNOWN_TOOL,
        ManifestSubReason.UNKNOWN_TOOL,
      );
    }

    // 5. Find the best matching scope for this connector. With toolQualifiedScopes
    //    the tool segment of a scope is honoured: only connector-level scopes and
    //    scopes naming this tool count, and a connector whose scopes all name
    //    other tools does not cover this one (FINDINGS G-144).
    let grantedPermission: string | undefined;
    if (this.#toolQualifiedScopes) {
      const reading = readToolQualifiedScopes(grant.scopes, connector, tool);
      if (reading.scopeMissing) {
        return denied(
          `Grant scopes on connector '${connector}' name other tools, not '${tool}'.`,
          DenialReason.TOOL_NOT_GRANTED,
          ToolSubReason.TOOL_SCOPE_MISSING,
          { tool_scopes: reading.namedTools },
        );
      }
      grantedPermission = reading.permission;
    } else {
      grantedPermission = this.#resolveGrantedPermission(grant.scopes, connector);
    }
    if (!grantedPermission) {
      return denied(`No scope grants access to connector '${connector}'.`, DenialReason.TOOL_NOT_GRANTED);
    }

    // 6. Check permission hierarchy
    if (!permissionCovers(grantedPermission, requiredPermission)) {
      return denied(
        `${grantedPermission} scope does not permit ${requiredPermission} operations on ${connector}.`,
        DenialReason.PERMISSION_INSUFFICIENT,
      );
    }

    // 7. The grant's tools list, when it has one, must name the tool.
    if (entry !== undefined && !toolsAuthorizationAllows(entry, tool)) {
      return denied(
        `Grant does not list tool '${tool}' on connector '${connector}'.`,
        DenialReason.TOOL_NOT_GRANTED,
        ToolSubReason.NOT_IN_AUTHORIZATION_DETAILS,
      );
    }

    // 8. Purpose. A tool that declares allowed_purposes needs a grant whose
    //    purpose is known and matches one of them.
    if (spec.allowedPurposes !== undefined) {
      const allowedPurposes = [...spec.allowedPurposes];
      if (purpose === undefined) {
        return denied(
          `Tool '${tool}' on ${connector} is restricted to purposes ${allowedPurposes.join(', ')}; the grant carries no purpose.`,
          DenialReason.PURPOSE_NOT_ALLOWED,
          PurposeSubReason.MISSING,
          { allowed_purposes: allowedPurposes },
        );
      }
      if (!isKnownPurpose(purpose)) {
        return denied(
          `Grant purpose ${JSON.stringify(purpose)} is not in the purpose vocabulary.`,
          DenialReason.PURPOSE_NOT_ALLOWED,
          PurposeSubReason.UNKNOWN_PURPOSE,
          { allowed_purposes: allowedPurposes, purpose },
        );
      }
      if (matchPurpose(allowedPurposes, purpose) === undefined) {
        return denied(
          `Grant purpose '${purpose}' is not allowed for tool '${tool}' on ${connector}; allowed purposes: ${allowedPurposes.join(', ')}.`,
          DenialReason.PURPOSE_NOT_ALLOWED,
          PurposeSubReason.NOT_MATCHED,
          { allowed_purposes: allowedPurposes, purpose },
        );
      }
    }

    // 9. Decision. A tool that requires a decision, in the manifest or in the
    //    grant's decision references, needs decision grants that verify
    //    offline for this exact action; they are consumed at the issuer as the
    //    last step, after caps are reserved. A decision needs two approvers if
    //    either the manifest or the grant says so.
    let decisionSet: DecisionGrantSet | undefined;
    // Every denial warn mode lets through, in step order; wouldDeny is the
    // first of them.
    const wouldDenyAll: WouldDeny[] = [];
    // A high-risk tool needs a decision grant on every call, whether or not the
    // manifest also declares requires_decision.
    if (spec.requiresDecision || spec.riskTier === 'high' || decisionReference?.tools.includes(tool)) {
      const fourEyesOn = [...new Set([...spec.fourEyesOn, ...(decisionReference?.fourEyesOn[tool] ?? [])])];
      const requirement = { decision_required: `${connector}:${tool}` };
      let decisionDenial: WouldDeny | undefined;
      try {
        decisionSet = await this.#verifyDecision(grant, connector, tool, fourEyesOn, spec.decisionFields ?? [], options);
      } catch (err) {
        if (!(err instanceof DecisionGrantError)) throw err;
        decisionDenial = err.subReason === DecisionSubReason.ABSENT
          ? { reason_code: DenialReason.DECISION_REQUIRED, sub_reason: '', reason: `Tool '${tool}' on ${connector} requires a decision grant.`, details: requirement }
          : { reason_code: DenialReason.DECISION_INVALID, sub_reason: err.subReason, reason: `The decision grant for tool '${tool}' on ${connector} is not valid: ${err.message}`, details: requirement };
      }
      if (decisionDenial !== undefined) {
        if (decisionsMode !== 'warn') {
          return denied(
            decisionDenial.reason,
            decisionDenial.reason_code as DenialReason,
            decisionDenial.sub_reason === '' ? undefined : decisionDenial.sub_reason,
            decisionDenial.details,
          );
        }
        wouldDenyAll.push(decisionDenial);
      }
    }

    // 10. Amount caps. A `capped:N` scope on the connector bounds every call's
    //     amount, so a call with no amount is denied: it used to pass, and a
    //     caller that never reported an amount was never capped. Caps mode
    //     "warn" allows it and reports the denial in wouldDeny; "off" skips it.
    //     The cap is connector-wide: the tightest `capped:N` on the connector
    //     applies to every tool on it, read tools included. A malformed cap
    //     with no amount follows the same modes (it used to pass too); a
    //     malformed amount, a malformed cap with an amount, or an amount above
    //     the cap is denied in every mode.
    if (amount !== undefined && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0)) {
      return denied(
        `Amount must be a non-negative finite number to enforce a budget cap on ${connector}.`,
        DenialReason.CAP_EXCEEDED,
        CapSubReason.INVALID_AMOUNT,
      );
    }
    const cap = this.#extractCap(grant.scopes, connector);
    if (cap === 'invalid') {
      // The cap cannot be read, so no amount (or its absence) can be judged
      // against it: deny rather than guess. Without an amount the call used
      // to pass, so caps mode "warn" reports the denial and "off" skips it,
      // the same opt-out as amount_missing below.
      const message = `A capped scope on ${connector} carries a malformed cap; refusing to authorize ${amount === undefined ? 'the call' : `amount ${amount}`}.`;
      if (amount !== undefined || capsMode === 'enforce') {
        return denied(message, DenialReason.CAP_EXCEEDED, CapSubReason.MALFORMED_CAP);
      }
      if (capsMode === 'warn') {
        wouldDenyAll.push({
          reason_code: DenialReason.CAP_EXCEEDED,
          sub_reason: CapSubReason.MALFORMED_CAP,
          reason: message,
          details: {},
        });
      }
    }
    if (cap !== undefined && cap !== 'invalid' && amount === undefined && capsMode !== 'off') {
      const message = `A capped scope on ${connector} limits the amount to ${cap} and the call gave no amount; `
        + 'pass amount to enforce() or an amount extractor to the wrapper.';
      if (capsMode !== 'warn') {
        return denied(message, DenialReason.CAP_EXCEEDED, CapSubReason.AMOUNT_MISSING, { limit: cap });
      }
      wouldDenyAll.push({
        reason_code: DenialReason.CAP_EXCEEDED,
        sub_reason: CapSubReason.AMOUNT_MISSING,
        reason: message,
        details: { limit: cap },
      });
    }
    if (cap !== undefined && cap !== 'invalid' && amount !== undefined && amount > cap) {
      return denied(
        `Amount ${amount} exceeds budget cap of ${cap} on ${connector}.`,
        DenialReason.CAP_EXCEEDED,
        CapSubReason.AMOUNT_CAP,
        { limit: cap, amount },
      );
    }

    // 11. Call caps and cost units (declared by the manifest or by the grant).
    //     Reserving is the last step, so a denied call never consumes a cap;
    //     without a meter the call is denied.
    const grantCaps = entry?.caps;
    const grantCapsApply = grantCaps !== undefined
      && (Object.prototype.hasOwnProperty.call(grantCaps, tool)
        || (spec.costUnits !== undefined && Object.prototype.hasOwnProperty.call(grantCaps, 'cost_units')));
    let reservation: Reservation | undefined;
    let capLimits: CapLimit[] = [];
    const capsTenant = capsTenantId ?? grant.developerId;
    if ((spec.caps !== undefined || spec.costUnits !== undefined || grantCapsApply) && capsMode !== 'off') {
      let capDenial: WouldDeny | undefined;
      const meter = this.#capsMeter;
      if (meter === undefined) {
        capDenial = {
          reason_code: DenialReason.CAP_EXCEEDED,
          sub_reason: CapSubReason.METER_UNAVAILABLE,
          reason: `Tool '${tool}' on ${connector} declares caps or cost units and no caps meter is configured.`,
          details: {},
        };
      } else {
        try {
          const buildOptions: BuildCapLimitsOptions = {
            connector,
            tool,
            spec,
            grantId: grant.grantId,
            ...(grantCaps !== undefined ? { grantCaps } : {}),
            ...(caseId !== undefined ? { caseId } : {}),
            ...(costComponents !== undefined ? { costComponents } : {}),
          };
          capLimits = buildCapLimits(buildOptions);
        } catch (err) {
          if (!(err instanceof CapsConfigurationError)) throw err;
          if (err.subReason === MALFORMED_GRANT_CAPS) {
            // A token problem, not a cap decision: denied in every mode.
            return denied(
              `Grant token authorization_details cannot be used: ${err.message}.`,
              DenialReason.TOKEN_INVALID,
              TokenSubReason.MALFORMED_AUTHORIZATION_DETAILS,
            );
          }
          capDenial = {
            reason_code: DenialReason.CAP_EXCEEDED,
            sub_reason: err.subReason,
            reason: `Cannot meter tool '${tool}' on ${connector}: ${err.message}.`,
            details: {},
          };
        }
        if (capDenial === undefined) {
          try {
            if (reserve) {
              reservation = await meter.reserve(capsTenant, capLimits);
            } else {
              await checkCaps(meter, capsTenant, capLimits);
            }
          } catch (err) {
            if (err instanceof CapExceededError) {
              capDenial = {
                reason_code: DenialReason.CAP_EXCEEDED,
                sub_reason: CapSubReason.LIMIT_REACHED,
                reason: `${err.message} on ${connector}.${tool}.`,
                details: {
                  code: err.code,
                  limit: err.limit,
                  window: err.window,
                  used: err.used,
                  requested: err.requested,
                  scope: err.scope,
                  kind: err.kind,
                },
              };
            } else {
              // Any other failure, including an invalid tenant, leaves the call unmetered.
              const message = err instanceof MeterUnavailableError || err instanceof CapsConfigurationError
                ? err.message
                : 'caps meter failed';
              capDenial = {
                reason_code: DenialReason.CAP_EXCEEDED,
                sub_reason: CapSubReason.METER_UNAVAILABLE,
                reason: `Caps meter could not evaluate tool '${tool}' on ${connector}: ${message}.`,
                details: {},
              };
            }
          }
        }
      }
      if (capDenial !== undefined) {
        if (capsMode !== 'warn') {
          return denied(capDenial.reason, capDenial.reason_code as DenialReason, capDenial.sub_reason, capDenial.details);
        }
        wouldDenyAll.push(capDenial);
      }
    }

    // 12. Consume the decision grants at the issuer. Offline verification
    //     alone never allows a call: one grant authorises one call. The
    //     grant token verified in step 1 goes with them (`grantToken`), with
    //     the agent (its DID) and grant it carries: an issuer that binds
    //     decision grants to the requesting agent verifies that token itself,
    //     takes the agent from it and refuses a decision requested for another
    //     agent or grant (`wrong_agent`); one that does not ignores
    //     `grantToken` and `agentDid`.
    let decision: ConsumedDecision | undefined;
    if (decisionSet !== undefined) {
      try {
        decision = await this.#decisionConsumer.consume(decisionSet, {
          ...(grant.agentDid ? { agentDid: grant.agentDid } : {}),
          ...(grant.grantId ? { grantId: grant.grantId } : {}),
          grantToken,
        });
      } catch (err) {
        const subReason = err instanceof DecisionGrantError ? err.subReason : DecisionSubReason.CONSUME_UNAVAILABLE;
        if (reservation !== undefined && this.#capsMeter !== undefined) {
          await this.#capsMeter.refundUnsent(reservation).catch(() => undefined);
          reservation = undefined;
        }
        const message = `The decision grant for tool '${tool}' on ${connector} was not consumed: ${err instanceof Error ? err.message : 'consumption failed'}`;
        const details = { decision_required: `${connector}:${tool}` };
        if (decisionsMode !== 'warn') return denied(message, DenialReason.DECISION_INVALID, subReason, details);
        wouldDenyAll.push({ reason_code: DenialReason.DECISION_INVALID, sub_reason: subReason, reason: message, details });
      }
    }

    return {
      ...base,
      allowed: true,
      reason: '',
      ...(purpose !== undefined ? { purpose } : {}),
      ...(reservation !== undefined ? { reservation } : {}),
      ...(capLimits.length > 0 ? { capLimits, capsTenantId: capsTenant } : {}),
      ...(wouldDenyAll.length > 0 ? { wouldDeny: wouldDenyAll[0], wouldDenyAll } : {}),
      ...(decision !== undefined ? { decision } : {}),
    };
  }

  /** Offline checks of the decision grants for one call (see `enforce`). */
  async #verifyDecision(
    grant: VerifiedGrant,
    connector: string,
    tool: string,
    fourEyesOn: readonly string[],
    decisionFields: readonly string[],
    options: EnforceOptions,
  ): Promise<DecisionGrantSet> {
    const tokens = options.decisionGrants;
    if (tokens === undefined || tokens.length === 0) {
      throw new DecisionGrantError(DecisionSubReason.ABSENT, 'no decision grant was presented');
    }
    let given: DecisionAction | undefined;
    let fromArguments: DecisionAction | undefined;
    try {
      if (options.decisionAction !== undefined) given = parseDecisionAction(options.decisionAction);
      if (options.arguments !== undefined) fromArguments = decisionActionFromToolCall(tool, options.arguments, decisionFields);
    } catch (err) {
      if (err instanceof ActionValidationError) {
        throw new DecisionGrantError(DecisionSubReason.MALFORMED, `the call's action is invalid: ${err.message}`);
      }
      throw err;
    }
    if (given !== undefined && fromArguments !== undefined && computeActionHash(given) !== computeActionHash(fromArguments)) {
      // The call would do something other than what the caller says it approves.
      throw new DecisionGrantError(DecisionSubReason.ACTION_MISMATCH, 'decisionAction does not match the action derived from the call arguments');
    }
    const action = given ?? fromArguments;
    if (action === undefined) {
      throw new DecisionGrantError(DecisionSubReason.MALFORMED, 'enforce() needs decisionAction or arguments to compare the decision grant with');
    }
    const missingFields = decisionFields.filter((name) => action.extra === undefined || !Object.prototype.hasOwnProperty.call(action.extra, name));
    if (missingFields.length > 0) {
      throw new DecisionGrantError(DecisionSubReason.MALFORMED, `the action does not bind the declared decision fields: ${missingFields.join(', ')}`);
    }
    if (action.action !== tool) {
      throw new DecisionGrantError(DecisionSubReason.ACTION_MISMATCH, 'the decision action names another tool');
    }
    if (typeof options.caseVersion !== 'string' || options.caseVersion.length === 0) {
      throw new DecisionGrantError(DecisionSubReason.MALFORMED, 'enforce() needs caseVersion for a decision');
    }
    return verifyDecisionGrants(tokens, action, options.caseVersion, {
      issuer: this.#decisionIssuer(),
      jwksUri: this.#jwksUri,
      developerId: grant.developerId,
      connector,
      approvalsRequired: fourEyesOn.includes(action.decision) ? 2 : 1,
      algorithms: this.#decisionAlgorithms,
    });
  }

  #decisionIssuer(): string {
    if (this.#issuer !== undefined) return this.#issuer;
    const url = new URL(this.#jwksUri);
    if (url.href.replace(/\/$/, '') === 'https://api.grantex.dev/.well-known/jwks.json') return 'https://grantex.dev';
    return url.pathname.endsWith('/.well-known/jwks.json')
      ? `${url.origin}${url.pathname.slice(0, -'/.well-known/jwks.json'.length)}`
      : `${url.origin}${url.pathname.replace(/\/$/, '')}`;
  }

  /**
   * Resolve the highest granted permission level for a connector from scope strings.
   * Scope format: `tool:{connector}:{permission}[:{resource}][:capped:{N}]`
   */
  #resolveGrantedPermission(scopes: string[], connector: string): string | undefined {
    let best: string | undefined;
    let bestLevel = -1;

    const levels: Record<string, number> = { read: 0, write: 1, delete: 2, admin: 3 };

    for (const scope of scopes) {
      const parts = scope.split(':');
      // Match: tool:{connector}:{permission}:...
      if (parts[0] === 'tool' && parts[1] === connector && parts[2]) {
        const level = levels[parts[2]] ?? -1;
        if (level > bestLevel) {
          bestLevel = level;
          best = parts[2];
        }
      }
      // Also match agenticorg:{connector}:{permission}
      if (parts[0] === 'agenticorg' && parts[1] === connector && parts[2]) {
        const level = levels[parts[2]] ?? -1;
        if (level > bestLevel) {
          bestLevel = level;
          best = parts[2];
        }
      }
    }

    return best;
  }

  /**
   * Extract the budget cap from capped scopes for a connector.
   * Scope format: `tool:{connector}:{permission}:{resource}:capped:{N}`
   */
  #extractCap(scopes: string[], connector: string): number | 'invalid' | undefined {
    // The tightest cap on the connector wins. Returning the first capped scope
    // encountered let `tool:x:read:capped:1000` shadow `tool:x:write:capped:10`
    // purely by ordering, and a malformed cap (`capped:abc` → NaN) disabled the
    // check entirely because `amount > NaN` is always false.
    let cap: number | undefined;
    for (const scope of scopes) {
      const parts = scope.split(':');
      if ((parts[0] !== 'tool' && parts[0] !== 'agenticorg') || parts[1] !== connector) continue;
      const cappedIdx = parts.indexOf('capped');
      if (cappedIdx === -1) continue;
      const raw = parts[cappedIdx + 1];
      const value = raw !== undefined && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN;
      if (!Number.isFinite(value) || value < 0) return 'invalid';
      cap = cap === undefined ? value : Math.min(cap, value);
    }
    return cap;
  }

  #applyEnforceMode(result: EnforceResult): EnforceResult {
    if (!result.allowed && this.#enforceMode === 'permissive') {
      if (process.env['NODE_ENV'] !== 'production') {
        console.warn(`[grantex] PERMISSIVE MODE — would deny: ${result.reason} (connector=${result.connector}, tool=${result.tool})`);
      }
      return { ...result, allowed: true };
    }
    return result;
  }

  /**
   * Wrap a LangChain StructuredTool with automatic Grantex scope enforcement.
   * Before each tool invocation, the grant token is verified and scopes are checked.
   *
   * @param tool - The LangChain StructuredTool to wrap
   * @param options - Connector name, tool name, and grant token (string or getter function)
   * @returns A new StructuredTool that enforces scopes before calling the original
   *
   * @example
   * ```ts
   * const protectedTool = grantex.wrapTool(myTool, {
   *   connector: 'salesforce',
   *   tool: 'create_lead',
   *   grantToken: () => currentState.grant_token,
   * });
   * ```
   */
  wrapTool<T extends { name: string; description: string; invoke: (...args: unknown[]) => Promise<unknown> }>(
    tool: T,
    options: WrapToolOptions,
  ): T {
    const self = this;
    const originalInvoke = tool.invoke.bind(tool);

    const wrapped = Object.create(tool);
    wrapped.invoke = async function (...args: unknown[]): Promise<unknown> {
      const getToken = () => typeof options.grantToken === 'function' ? options.grantToken() : options.grantToken;
      const caseId = typeof options.caseId === 'function' ? options.caseId() : options.caseId;
      const costComponents = typeof options.costComponents === 'function' ? options.costComponents() : options.costComponents;
      const decisionGrants = typeof options.decisionGrants === 'function' ? options.decisionGrants() : options.decisionGrants;
      const caseVersion = typeof options.caseVersion === 'function' ? options.caseVersion() : options.caseVersion;
      const input = args[0];
      let amount: unknown;
      if (options.extractAmount !== undefined) {
        try {
          amount = await options.extractAmount(input);
        } catch (err) {
          // An amount the application cannot work out is not "no amount":
          // refuse the call rather than let it through uncapped.
          throw new Error(
            `Grantex scope denied: the amount extractor for ${options.connector}.${options.tool} threw `
              + `${err instanceof Error ? err.name : typeof err}; refusing the call without an amount.`,
            { cause: err },
          );
        }
      }
      const callOptions = {
        connector: options.connector,
        tool: options.tool,
        // A non-number is passed on so that enforce() denies it (invalid_amount).
        ...(amount !== undefined && amount !== null ? { amount: amount as number } : {}),
        ...(caseId !== undefined ? { caseId } : {}),
        ...(costComponents !== undefined ? { costComponents } : {}),
        ...(decisionGrants !== undefined ? { decisionGrants } : {}),
        ...(caseVersion !== undefined ? { caseVersion } : {}),
        ...(typeof input === 'object' && input !== null && !Array.isArray(input) ? { arguments: input as Record<string, unknown> } : {}),
      };

      let result = await self.enforce({ grantToken: getToken(), ...callOptions });

      // Retry once with refreshed token if expired and grantToken is a getter. An
      // expired token is denied before caps are reserved, so this cannot reserve twice.
      if (!result.allowed && result.reason.includes('expired') && typeof options.grantToken === 'function') {
        result = await self.enforce({ grantToken: getToken(), ...callOptions });
      }

      if (!result.allowed) {
        throw new Error(`Grantex scope denied: ${result.reason}`);
      }

      return originalInvoke(...args);
    };

    return wrapped as T;
  }

  /**
   * Create Express/Fastify middleware that enforces Grantex scopes on every request.
   *
   * @example
   * ```ts
   * app.use('/api/tools/*', grantex.enforceMiddleware({
   *   extractToken: (req) => req.headers.authorization?.replace('Bearer ', ''),
   *   extractConnector: (req) => req.params.connector,
   *   extractTool: (req) => req.params.tool,
   * }));
   * ```
   */
  enforceMiddleware(options: EnforceMiddlewareOptions): (req: unknown, res: unknown, next: unknown) => void {
    const self = this;
    return function grantexEnforce(req: unknown, res: unknown, next: unknown) {
      const request = req as Record<string, unknown>;
      const response = res as Record<string, unknown>;
      const nextFn = next as (err?: unknown) => void;

      const token = options.extractToken(request);
      const connector = options.extractConnector(request);
      const tool = options.extractTool(request);

      if (!token) {
        const statusFn = response['status'] as (code: number) => Record<string, unknown>;
        const jsonFn = statusFn.call(response, 401)['json'] as (body: unknown) => void;
        jsonFn.call(statusFn.call(response, 401), { error: { code: 'UNAUTHORIZED', message: 'Missing grant token' } });
        return;
      }

      const caseId = options.extractCaseId?.(request);
      const costComponents = options.extractCostComponents?.(request);
      const decisionGrants = options.extractDecisionGrants?.(request);
      const callArguments = options.extractArguments?.(request);
      const caseVersion = options.extractCaseVersion?.(request);
      const deny = (message: string, reasonCode?: string, subReason?: string) => {
        const statusFn = response['status'] as (code: number) => Record<string, unknown>;
        const jsonFn = statusFn.call(response, 403)['json'] as (body: unknown) => void;
        jsonFn.call(statusFn.call(response, 403), {
          error: {
            code: 'SCOPE_DENIED',
            message,
            connector,
            tool,
            ...(reasonCode !== undefined ? { reason: reasonCode } : {}),
            ...(subReason !== undefined ? { subReason } : {}),
          },
        });
      };
      const run = async (): Promise<void> => {
        let amount: number | undefined | null;
        if (options.extractAmount !== undefined) {
          try {
            amount = await options.extractAmount(request);
          } catch (err) {
            // An amount the application cannot work out is not "no amount":
            // refuse the request rather than let it through uncapped.
            deny(
              `Could not read the amount for ${connector}.${tool}: the amount extractor threw `
                + `${err instanceof Error ? err.name : typeof err}; refusing the request without an amount.`,
              DenialReason.CAP_EXCEEDED,
              CapSubReason.INVALID_AMOUNT,
            );
            return;
          }
        }
        const result = await self.enforce({
          grantToken: token,
          connector,
          tool,
          // A non-number is passed on so that enforce() denies it (invalid_amount).
          ...(amount !== undefined && amount !== null ? { amount } : {}),
          ...(caseId !== undefined ? { caseId } : {}),
          ...(costComponents !== undefined ? { costComponents } : {}),
          ...(decisionGrants !== undefined ? { decisionGrants } : {}),
          ...(callArguments !== undefined ? { arguments: callArguments } : {}),
          ...(caseVersion !== undefined ? { caseVersion } : {}),
        });
        if (!result.allowed) {
          deny(result.reason, result.reasonCode, result.subReason);
          return;
        }
        // Attach enforce result to request for downstream use
        (request as Record<string, unknown>)['grantexEnforce'] = result;
        nextFn();
      };
      run().catch((err: unknown) => nextFn(err));
    };
  }
}
