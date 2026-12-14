import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { buildTestApp, authHeader, seedAuth, sqlMock, mockRedis, TEST_AGENT, TEST_DEVELOPER } from './helpers.js';
import type { FastifyInstance } from 'fastify';
import { signGrantToken, initKeys } from '../src/lib/crypto.js';
import { decodeJwt } from 'jose';

let app: FastifyInstance;
let parentToken: string;

const ACTIVE_PARENT_ROW = {
  is_revoked: false,
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
  grant_status: 'active',
};

const SUB_AGENT = {
  id: 'ag_SUBAGENT01',
  did: 'did:grantex:ag_SUBAGENT01',
  developer_id: TEST_DEVELOPER.id,
  name: 'Sub Agent',
  description: 'A sub agent',
  scopes: ['read'],
  status: 'active',
};

beforeAll(async () => {
  app = await buildTestApp();
  const exp = Math.floor(Date.now() / 1000) + 3600;
  parentToken = await signGrantToken({
    sub: 'user_123',
    agt: TEST_AGENT.did,
    dev: TEST_DEVELOPER.id,
    scp: ['read', 'write'],
    jti: 'tok_PARENT01',
    grnt: 'grnt_PARENT01',
    exp,
  });
});

describe('POST /v1/grants/delegate', () => {
  it('refuses to delegate a signed passkey reference without matching stored evidence', async () => {
    const signedParent = await signGrantToken({
      sub: 'user_123', agt: TEST_AGENT.did, dev: TEST_DEVELOPER.id,
      scp: ['read'], jti: 'tok_EVIDENCE_PARENT', grnt: 'grnt_PARENT01',
      exp: Math.floor(Date.now() / 1000) + 3600,
      webauthnEvidence: {
        type: 'GrantexWebAuthnAssertion', version: 1, authRequestId: 'areq_parent',
        rpId: 'example.com', origin: 'https://example.com', userVerified: true,
        assertedAt: new Date().toISOString(), digest: 'a'.repeat(64),
      },
    });
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    sqlMock.mockResolvedValueOnce([{ fido_evidence: null }]);

    const res = await app.inject({
      method: 'POST', url: '/v1/grants/delegate', headers: authHeader(),
      payload: { parentGrantToken: signedParent, subAgentId: SUB_AGENT.id, scopes: ['read'] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('passkey evidence');
    expect(sqlMock.mock.calls.some(([parts]) =>
      (Array.isArray(parts) ? parts.join('') : String(parts)).includes('INSERT INTO grants'))).toBe(false);
  });

  it('creates a delegated grant token for a sub-agent', async () => {
    seedAuth();
    // Redis: parent token not revoked
    mockRedis.get.mockResolvedValue(null);
    // Parent token DB check
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    // Sub-agent lookup
    sqlMock.mockResolvedValueOnce([SUB_AGENT]);
    // Policy evaluation lookup
    sqlMock.mockResolvedValueOnce([]);
    // Shared delegate/revoke advisory lock
    sqlMock.mockResolvedValueOnce([]);
    // Parent grant lock/re-check inside child insert transaction
    sqlMock.mockResolvedValueOnce([{ id: 'grnt_PARENT01' }]);
    // INSERT grants
    sqlMock.mockResolvedValueOnce([]);
    // INSERT grant_tokens
    sqlMock.mockResolvedValueOnce([]);
    // INSERT refresh_tokens
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
        expiresIn: '1h',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json<{
      grantToken: string;
      expiresAt: string;
      scopes: string[];
      grantId: string;
    }>();
    expect(typeof body.grantToken).toBe('string');
    expect(body.scopes).toEqual(['read']);
    expect(typeof body.grantId).toBe('string');
    expect(typeof (body as { refreshToken?: string }).refreshToken).toBe('string');
    expect(sqlMock.begin).toHaveBeenCalledTimes(1);

    // Verify delegation claims
    const claims = decodeJwt(body.grantToken);
    expect(claims['agt']).toBe(SUB_AGENT.did);
    expect(claims['parentAgt']).toBe(TEST_AGENT.did);
    expect(claims['parentGrnt']).toBe('grnt_PARENT01');
    expect(claims['delegationDepth']).toBe(1);
  });

  it('does not create a child when the parent is revoked before the insert transaction', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    sqlMock.mockResolvedValueOnce([SUB_AGENT]);
    sqlMock.mockResolvedValueOnce([]); // policy evaluation
    sqlMock.mockResolvedValueOnce([]); // shared delegate/revoke advisory lock
    sqlMock.mockResolvedValueOnce([]); // locked parent re-check no longer active

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
        expiresIn: '1h',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('no longer active');
    expect(sqlMock).toHaveBeenCalledTimes(6);
  });

  it('does not delegate after the sub-agent is suspended during the request', async () => {
    process.env['AGENT_LIFECYCLE_STATES_ENABLED'] = 'true';
    try {
      seedAuth();
      sqlMock.mockResolvedValueOnce([{ ...ACTIVE_PARENT_ROW, agent_status: 'active' }]);
      sqlMock.mockResolvedValueOnce([SUB_AGENT]);
      sqlMock.mockResolvedValueOnce([]); // policy evaluation
      sqlMock.mockResolvedValueOnce([]); // shared grant lock
      sqlMock.mockResolvedValueOnce([]); // sub-agent is no longer active

      const res = await app.inject({
        method: 'POST', url: '/v1/grants/delegate', headers: authHeader(),
        payload: { parentGrantToken: parentToken, subAgentId: SUB_AGENT.id, scopes: ['read'], expiresIn: '1h' },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'AGENT_INACTIVE' });
      expect(sqlMock.mock.calls.some(([parts]) => String(parts).includes('INSERT INTO grants'))).toBe(false);
    } finally {
      delete process.env['AGENT_LIFECYCLE_STATES_ENABLED'];
    }
  });

  it('returns 400 when requested scopes exceed parent scopes', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['admin'],  // not in parent's scp
        expiresIn: '1h',
      },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json<{ message: string }>();
    expect(body.message).toMatch(/exceed parent/);
  });

  it('returns 400 when parent grant is revoked in Redis', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValueOnce('1'); // parent token revoked

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json<{ message: string }>();
    expect(body.message).toMatch(/revoked/);
  });

  it('returns 404 when sub-agent is not found', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    // Sub-agent lookup returns empty
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: 'ag_NONEXISTENT',
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(404);
  });

  it('returns 400 when parentGrantToken is not a valid JWT', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: 'not-a-valid-jwt',
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json<{ message: string; code: string }>();
    expect(body.message).toBe('Invalid parentGrantToken');
    expect(body.code).toBe('BAD_REQUEST');
  });

  it('returns 400 when parentGrantToken is missing required claims (jti)', async () => {
    seedAuth();

    // Create a JWT that passes signature/issuer validation but omits jti.
    const { SignJWT: JoseSignJWT } = await import('jose');
    const { getKeyPair } = await import('../src/lib/crypto.js');
    const { config } = await import('../src/config.js');
    const { privateKey } = getKeyPair();
    const invalidToken = await new JoseSignJWT({
      agt: TEST_AGENT.did,
      dev: TEST_DEVELOPER.id,
      scp: ['read'],
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(config.jwtIssuer)
      .setSubject('user_123')
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
      .sign(privateKey);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: invalidToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json<{ message: string; code: string }>();
    expect(body.message).toBe('Invalid parentGrantToken claims');
    expect(body.code).toBe('BAD_REQUEST');
  });

  it('returns 400 when required fields are missing', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: { subAgentId: SUB_AGENT.id }, // missing parentGrantToken + scopes
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 (not 500) when scopes is a string instead of an array', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      // A non-empty string has `.length` so it passed the old truthiness
      // check and then crashed on `scopes.some(...)`.
      payload: { parentGrantToken: parentToken, subAgentId: SUB_AGENT.id, scopes: 'read' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json<{ code: string }>().code).toBe('BAD_REQUEST');
  });

  it('returns 400 (not 500) when expiresIn is not a string', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: { parentGrantToken: parentToken, subAgentId: SUB_AGENT.id, scopes: ['read'], expiresIn: 3600 },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 for an invalid expiresIn instead of leaking a 500', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    sqlMock.mockResolvedValueOnce([SUB_AGENT]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
        expiresIn: 'later',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
    expect(sqlMock.begin).not.toHaveBeenCalled();
  });

  it('includes verifiableCredential when credentialFormat is vc-jwt', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    // Sub-agent lookup
    sqlMock.mockResolvedValueOnce([SUB_AGENT]);
    // Policy evaluation lookup
    sqlMock.mockResolvedValueOnce([]);
    // Shared delegate/revoke advisory lock
    sqlMock.mockResolvedValueOnce([]);
    // Parent grant lock/re-check
    sqlMock.mockResolvedValueOnce([{ id: 'grnt_PARENT01' }]);
    // INSERT grants
    sqlMock.mockResolvedValueOnce([]);
    // INSERT grant_tokens
    sqlMock.mockResolvedValueOnce([]);
    // INSERT refresh_tokens
    sqlMock.mockResolvedValueOnce([]);
    // VC issuance: SELECT vc_status_lists (existing list)
    sqlMock.mockResolvedValueOnce([{ id: 'vcsl_TEST', next_index: 0 }]);
    // VC issuance: UPDATE vc_status_lists next_index
    sqlMock.mockResolvedValueOnce([]);
    // VC issuance: INSERT verifiable_credentials
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
        expiresIn: '1h',
        credentialFormat: 'vc-jwt',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json<{
      grantToken: string;
      expiresAt: string;
      scopes: string[];
      grantId: string;
      verifiableCredential: string;
    }>();
    expect(typeof body.grantToken).toBe('string');
    expect(body.scopes).toEqual(['read']);
    expect(typeof body.grantId).toBe('string');
    expect(typeof body.verifiableCredential).toBe('string');

    // Verify the VC-JWT is a valid JWT with vc claim
    const vcClaims = decodeJwt(body.verifiableCredential);
    expect(vcClaims['vc']).toBeDefined();
    const vc = vcClaims['vc'] as Record<string, unknown>;
    expect((vc['type'] as string[])).toContain('AgentGrantCredential');
    const subject = vc['credentialSubject'] as Record<string, unknown>;
    expect(subject['id']).toBe(SUB_AGENT.did);
    expect(subject['scopes']).toEqual(['read']);
  });

  it('includes verifiableCredential when credentialFormat is both', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    // Sub-agent lookup
    sqlMock.mockResolvedValueOnce([SUB_AGENT]);
    // Policy evaluation lookup
    sqlMock.mockResolvedValueOnce([]);
    // Shared delegate/revoke advisory lock
    sqlMock.mockResolvedValueOnce([]);
    // Parent grant lock/re-check
    sqlMock.mockResolvedValueOnce([{ id: 'grnt_PARENT01' }]);
    // INSERT grants
    sqlMock.mockResolvedValueOnce([]);
    // INSERT grant_tokens
    sqlMock.mockResolvedValueOnce([]);
    // INSERT refresh_tokens
    sqlMock.mockResolvedValueOnce([]);
    // VC issuance: SELECT vc_status_lists (existing list)
    sqlMock.mockResolvedValueOnce([{ id: 'vcsl_TEST', next_index: 0 }]);
    // VC issuance: UPDATE vc_status_lists next_index
    sqlMock.mockResolvedValueOnce([]);
    // VC issuance: INSERT verifiable_credentials
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
        expiresIn: '1h',
        credentialFormat: 'both',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json<{
      grantToken: string;
      expiresAt: string;
      scopes: string[];
      grantId: string;
      verifiableCredential: string;
    }>();
    expect(typeof body.grantToken).toBe('string');
    expect(typeof body.verifiableCredential).toBe('string');

    // Both the grant JWT and the VC-JWT should be present and different
    expect(body.grantToken).not.toBe(body.verifiableCredential);

    // Verify grant JWT has delegation claims
    const grantClaims = decodeJwt(body.grantToken);
    expect(grantClaims['delegationDepth']).toBe(1);

    // Verify VC-JWT has vc claim
    const vcClaims = decodeJwt(body.verifiableCredential);
    expect(vcClaims['vc']).toBeDefined();
  });

  it('fails delegation when a requested VC cannot be issued', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    // Sub-agent lookup
    sqlMock.mockResolvedValueOnce([SUB_AGENT]);
    // Policy evaluation lookup
    sqlMock.mockResolvedValueOnce([]);
    // Shared delegate/revoke advisory lock
    sqlMock.mockResolvedValueOnce([]);
    // Parent grant lock/re-check
    sqlMock.mockResolvedValueOnce([{ id: 'grnt_PARENT01' }]);
    // INSERT grants
    sqlMock.mockResolvedValueOnce([]);
    // INSERT grant_tokens
    sqlMock.mockResolvedValueOnce([]);
    // INSERT refresh_tokens
    sqlMock.mockResolvedValueOnce([]);
    // VC issuance: SELECT vc_status_lists — reject to simulate DB failure
    sqlMock.mockRejectedValueOnce(new Error('status list query failed'));

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
        expiresIn: '1h',
        credentialFormat: 'vc-jwt',
      },
    });

    expect(res.statusCode).toBe(500);
  });

  it('denies delegation when a tenant policy matches with deny effect (H-02)', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    sqlMock.mockResolvedValueOnce([SUB_AGENT]);
    sqlMock.mockResolvedValueOnce([{
      id: 'pol_DENY01',
      name: 'block-delegation-read',
      effect: 'deny',
      priority: 100,
      agent_id: SUB_AGENT.id,
      principal_id: null,
      scopes: ['read'],
      time_of_day_start: null,
      time_of_day_end: null,
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: parentToken,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'POLICY_DENIED' });
  });

  it('rejects delegation when parent audience is not in sub-agent resource_servers (H-02)', async () => {
    const audParent = await signGrantToken({
      sub: 'user_123',
      agt: TEST_AGENT.did,
      dev: TEST_DEVELOPER.id,
      scp: ['read'],
      aud: 'https://api-a.example.com',
      jti: 'tok_AUD_PARENT',
      grnt: 'grnt_AUD_PARENT',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    sqlMock.mockResolvedValueOnce([{ ...SUB_AGENT, resource_servers: ['https://api-b.example.com'] }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: {
        parentGrantToken: audParent,
        subAgentId: SUB_AGENT.id,
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'INVALID_AUDIENCE' });
  });
});

// SPEC §9 requires a developer-configurable delegation depth limit (default 3,
// hard cap 10). Depth was previously computed and signed but never compared
// against anything, so chains could grow without bound.
describe('POST /v1/grants/delegate — delegation depth limit', () => {
  async function tokenAtDepth(depth: number): Promise<string> {
    return signGrantToken({
      sub: 'user_123',
      agt: TEST_AGENT.did,
      dev: TEST_DEVELOPER.id,
      scp: ['read', 'write'],
      jti: `tok_DEPTH${depth}`,
      grnt: `grnt_DEPTH${depth}`,
      exp: Math.floor(Date.now() / 1000) + 3600,
      delegationDepth: depth,
    });
  }

  function seedSuccessfulDelegation(): void {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);       // parent token check
    sqlMock.mockResolvedValueOnce([SUB_AGENT]);               // sub-agent lookup
    sqlMock.mockResolvedValueOnce([]);                        // policy evaluation
    sqlMock.mockResolvedValueOnce([]);                        // advisory lock
    sqlMock.mockResolvedValueOnce([{ id: 'grnt_DEPTH' }]);    // parent re-check
    sqlMock.mockResolvedValueOnce([]);                        // INSERT grants
    sqlMock.mockResolvedValueOnce([]);                        // INSERT grant_tokens
    sqlMock.mockResolvedValueOnce([]);                        // INSERT refresh_tokens
  }

  async function delegateFrom(token: string) {
    return app.inject({
      method: 'POST',
      url: '/v1/grants/delegate',
      headers: authHeader(),
      payload: { parentGrantToken: token, subAgentId: SUB_AGENT.id, scopes: ['read'] },
    });
  }

  it('allows delegation up to the configured depth', async () => {
    // Default limit is 3, so a depth-2 parent may still produce a depth-3 child.
    seedSuccessfulDelegation();
    const res = await delegateFrom(await tokenAtDepth(2));

    expect(res.statusCode).toBe(201);
    const claims = decodeJwt(res.json<{ grantToken: string }>().grantToken);
    expect(claims['delegationDepth']).toBe(3);
  });

  it('refuses to delegate past the configured depth', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);

    const res = await delegateFrom(await tokenAtDepth(3));

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('DELEGATION_DEPTH_EXCEEDED');
  });

  it('refuses a parent already beyond the limit', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);

    const res = await delegateFrom(await tokenAtDepth(9));

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('DELEGATION_DEPTH_EXCEEDED');
  });

  it('rejects before creating any grant rows', async () => {
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    sqlMock.begin.mockClear();

    await delegateFrom(await tokenAtDepth(5));

    expect(sqlMock.begin).not.toHaveBeenCalled();
  });
});

describe('POST /v1/grants/delegate of a passport-bound grant', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  const bindingQueries = () => sqlMock.mock.calls.filter(([parts]) =>
    (Array.isArray(parts) ? parts.join('') : String(parts)).includes('grant_passport_bindings'));

  it('is refused with the flag on, before anything is written', async () => {
    vi.stubEnv('PASSPORT_BOUND_GRANTS_ENABLED', 'true');
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    // The parent grant has a passport binding.
    sqlMock.mockResolvedValueOnce([{ '?column?': 1 }]);

    const res = await app.inject({
      method: 'POST', url: '/v1/grants/delegate', headers: authHeader(),
      payload: { parentGrantToken: parentToken, subAgentId: SUB_AGENT.id, scopes: ['read'] },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('PASSPORT_BOUND_DELEGATION_UNSUPPORTED');
    expect(bindingQueries().length).toBeGreaterThan(0);
    expect(sqlMock.mock.calls.some(([parts]) =>
      (Array.isArray(parts) ? parts.join('') : String(parts)).includes('INSERT INTO grants'))).toBe(false);
  });

  it('does not read bindings with the flag off', async () => {
    sqlMock.mockClear();
    seedAuth();
    mockRedis.get.mockResolvedValue(null);
    sqlMock.mockResolvedValueOnce([ACTIVE_PARENT_ROW]);
    // Sub-agent not found: the request ends before any write.
    sqlMock.mockResolvedValueOnce([]);

    await app.inject({
      method: 'POST', url: '/v1/grants/delegate', headers: authHeader(),
      payload: { parentGrantToken: parentToken, subAgentId: 'ag_MISSING', scopes: ['read'] },
    });
    expect(bindingQueries()).toHaveLength(0);
  });
});
