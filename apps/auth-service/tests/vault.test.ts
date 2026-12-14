import { describe, it, expect, beforeAll, vi } from 'vitest';
import { buildTestApp, authHeader, seedAuth, sqlMock, mockRedis } from './helpers.js';
import type { FastifyInstance } from 'fastify';

// Mock vault-crypto module
vi.mock('../src/lib/vault-crypto.js', () => ({
  encrypt: vi.fn((val: string) => `encrypted:${val}`),
  decrypt: vi.fn((val: string) => val.replace('encrypted:', '')),
  encryptWithContext: vi.fn((val: string, ctx: string) => `ctx1:${ctx}:${val}`),
  decryptWithContext: vi.fn((val: string, ctx: string) => {
    const prefix = `ctx1:${ctx}:`;
    if (!val.startsWith(prefix)) throw new Error('Context mismatch');
    return val.slice(prefix.length);
  }),
}));

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

describe('POST /v1/vault/credentials', () => {
  it('stores a credential and returns metadata', async () => {
    seedAuth();
    // INSERT ... ON CONFLICT
    sqlMock.mockResolvedValueOnce([{
      id: 'vault_1',
      principal_id: 'user_123',
      service: 'google',
      credential_type: 'oauth2',
      created_at: '2026-03-01T00:00:00Z',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials',
      headers: authHeader(),
      payload: {
        principalId: 'user_123',
        service: 'google',
        accessToken: 'ya29.access_token',
        refreshToken: 'rt_refresh',
        metadata: { email: 'test@example.com' },
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.principalId).toBe('user_123');
    expect(body.service).toBe('google');
    expect(body.credentialType).toBe('oauth2');
    expect(body.id).toMatch(/^vault_/);
    expect(body).not.toHaveProperty('accessToken');
  });

  it('returns 400 when required fields are missing', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials',
      headers: authHeader(),
      payload: { principalId: 'user_123' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('returns 400 for invalid service identifiers', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials',
      headers: authHeader(),
      payload: {
        principalId: 'user_123',
        service: 'vault:github',
        accessToken: 'token',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('returns the persisted credential id on upsert', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'vault_existing',
      principal_id: 'user_123',
      service: 'google',
      credential_type: 'oauth2',
      created_at: '2026-03-01T00:00:00Z',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials',
      headers: authHeader(),
      payload: {
        principalId: 'user_123',
        service: 'google',
        accessToken: 'ya29.updated',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().id).toBe('vault_existing');
  });
});

describe('GET /v1/vault/credentials', () => {
  it('lists credentials without raw tokens', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([
      {
        id: 'vault_1',
        principal_id: 'user_123',
        service: 'google',
        credential_type: 'oauth2',
        token_expires_at: '2026-04-01T00:00:00Z',
        metadata: { email: 'test@example.com' },
        created_at: '2026-03-01T00:00:00Z',
        updated_at: '2026-03-01T00:00:00Z',
      },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/vault/credentials',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.credentials).toHaveLength(1);
    expect(body.credentials[0].id).toBe('vault_1');
    expect(body.credentials[0].service).toBe('google');
    expect(body.credentials[0]).not.toHaveProperty('accessToken');
    expect(body.credentials[0]).not.toHaveProperty('access_token');
  });

  it('filters by principalId and service', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/vault/credentials?principalId=user_123&service=google',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().credentials).toEqual([]);
  });
});

describe('GET /v1/vault/credentials/:id', () => {
  it('returns credential metadata', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([
      {
        id: 'vault_1',
        principal_id: 'user_123',
        service: 'google',
        credential_type: 'oauth2',
        token_expires_at: null,
        metadata: {},
        created_at: '2026-03-01T00:00:00Z',
        updated_at: '2026-03-01T00:00:00Z',
      },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/vault/credentials/vault_1',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe('vault_1');
  });

  it('returns 404 for non-existent credential', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/vault/credentials/vault_nonexistent',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
  });
});

describe('DELETE /v1/vault/credentials/:id', () => {
  it('deletes a credential', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: 'vault_1' }]);

    const res = await app.inject({
      method: 'DELETE',
      url: '/v1/vault/credentials/vault_1',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(204);
  });

  it('returns 404 for non-existent credential', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'DELETE',
      url: '/v1/vault/credentials/vault_nonexistent',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(404);
  });
});

describe('POST /v1/vault/credentials/exchange', () => {
  it('exchanges grant token for upstream credential', async () => {
    // No seedAuth needed — skipAuth is true
    // Mock the grant token verification
    const { signGrantToken } = await import('../src/lib/crypto.js');
    const token = await signGrantToken({
      sub: 'user_123',
      agt: 'did:grantex:ag_01',
      dev: 'dev_TEST',
      scp: ['vault:google:exchange'],
      jti: 'tok_VAULT01',
      grnt: 'grnt_VAULT01',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    sqlMock.mockResolvedValueOnce([
      {
        is_revoked: false,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        grant_status: 'active',
      },
    ]);
    sqlMock.mockResolvedValueOnce([
      {
        id: 'vault_1',
        access_token: 'encrypted:ya29.real_token',
        refresh_token: null,
        token_expires_at: '2026-04-01T00:00:00Z',
        credential_type: 'oauth2',
        metadata: {},
      },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials/exchange',
      headers: { authorization: `Bearer ${token}` },
      payload: { service: 'google' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.accessToken).toBe('ya29.real_token');
    expect(body.service).toBe('google');
  });

  it('returns 401 without token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials/exchange',
      payload: { service: 'google' },
    });

    expect(res.statusCode).toBe(401);
  });

  it('returns 400 without service', async () => {
    const { signGrantToken } = await import('../src/lib/crypto.js');
    const token = await signGrantToken({
      sub: 'user_123',
      agt: 'did:grantex:ag_01',
      dev: 'dev_TEST',
      scp: ['vault:google:exchange'],
      jti: 'tok_VAULT02',
      grnt: 'grnt_VAULT02',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    sqlMock.mockResolvedValueOnce([
      {
        is_revoked: false,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        grant_status: 'active',
      },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials/exchange',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 403 when grant token lacks a service-matching credential scope', async () => {
    const { signGrantToken } = await import('../src/lib/crypto.js');
    const token = await signGrantToken({
      sub: 'user_123',
      agt: 'did:grantex:ag_01',
      dev: 'dev_TEST',
      scp: ['slack:read'],
      jti: 'tok_VAULT_SCOPE',
      grnt: 'grnt_VAULT_SCOPE',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    sqlMock.mockResolvedValueOnce([
      {
        is_revoked: false,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        grant_status: 'active',
      },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials/exchange',
      headers: { authorization: `Bearer ${token}` },
      payload: { service: 'google' },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('FORBIDDEN');
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });

  it('returns 404 when no credential found', async () => {
    const { signGrantToken } = await import('../src/lib/crypto.js');
    const token = await signGrantToken({
      sub: 'user_123',
      agt: 'did:grantex:ag_01',
      dev: 'dev_TEST',
      scp: ['vault:google:exchange'],
      jti: 'tok_VAULT03',
      grnt: 'grnt_VAULT03',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    sqlMock.mockResolvedValueOnce([
      {
        is_revoked: false,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        grant_status: 'active',
      },
    ]);
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials/exchange',
      headers: { authorization: `Bearer ${token}` },
      payload: { service: 'google' },
    });

    expect(res.statusCode).toBe(404);
  });

  it('returns 401 when grant token is expired/invalid', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials/exchange',
      headers: { authorization: 'Bearer invalid.jwt.token' },
      payload: { service: 'google' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('UNAUTHORIZED');
  });

  it('returns 401 when grant token is revoked', async () => {
    const { signGrantToken } = await import('../src/lib/crypto.js');
    const token = await signGrantToken({
      sub: 'user_123',
      agt: 'did:grantex:ag_01',
      dev: 'dev_TEST',
      scp: ['vault:google:exchange'],
      jti: 'tok_VAULT04',
      grnt: 'grnt_VAULT04',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    mockRedis.get.mockResolvedValueOnce('1');

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials/exchange',
      headers: { authorization: `Bearer ${token}` },
      payload: { service: 'google' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('UNAUTHORIZED');
  });

  it.each([
    ['*'],
    ['google:*'],
    ['google:read'],
    ['google:credentials:read'],
    ['vault:google:*'],
    ['vault:google:read'],
    ['vault:credentials:exchange'],
  ])('returns 403 for wildcard or read-style scope %s (exact vault:<service>:exchange required)', async (scope) => {
    const { signGrantToken } = await import('../src/lib/crypto.js');
    const token = await signGrantToken({
      sub: 'user_123',
      agt: 'did:grantex:ag_01',
      dev: 'dev_TEST',
      scp: [scope],
      jti: `tok_VAULT_WILDCARD_${scope.replace(/[^a-z]/gi, '_')}`,
      grnt: 'grnt_VAULT_WILDCARD',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    sqlMock.mockResolvedValueOnce([
      { is_revoked: false, expires_at: new Date(Date.now() + 3600_000).toISOString(), grant_status: 'active' },
    ]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/vault/credentials/exchange',
      headers: { authorization: `Bearer ${token}` },
      payload: { service: 'google' },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('FORBIDDEN');
    expect(res.json().message).toContain('vault:google:exchange');
    // The credential row must never be read for an unscoped exchange.
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });

  describe('key-bound (cnf.jkt) grant tokens', () => {
    const EXCHANGE_URI = 'https://grantex.dev/v1/vault/credentials/exchange';

    async function dpopKey() {
      const { generateKeyPair, exportJWK, calculateJwkThumbprint } = await import('jose');
      const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
      const publicJwk = await exportJWK(publicKey);
      return { privateKey, publicJwk, thumbprint: await calculateJwkThumbprint(publicJwk, 'sha256') };
    }

    async function keyBoundToken(thumbprint: string): Promise<string> {
      const { signGrantToken } = await import('../src/lib/crypto.js');
      return signGrantToken({
        sub: 'user_123',
        agt: 'did:grantex:ag_01',
        dev: 'dev_TEST',
        scp: ['vault:google:exchange'],
        jti: `tok_VAULT_CNF_${Math.random().toString(16).slice(2)}`,
        grnt: 'grnt_VAULT_CNF',
        exp: Math.floor(Date.now() / 1000) + 3600,
        cnf: { jkt: thumbprint },
      });
    }

    async function dpopProof(token: string, key: Awaited<ReturnType<typeof dpopKey>>): Promise<string> {
      const { SignJWT } = await import('jose');
      const { accessTokenHash } = await import('../src/lib/dpop.js');
      return new SignJWT({
        htm: 'POST',
        htu: EXCHANGE_URI,
        jti: `dpop-${Math.random().toString(16).slice(2)}-${Date.now()}`,
        iat: Math.floor(Date.now() / 1000),
        ath: accessTokenHash(token),
      })
        .setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk: key.publicJwk })
        .sign(key.privateKey);
    }

    function primeActiveGrant() {
      sqlMock.mockResolvedValueOnce([
        { is_revoked: false, expires_at: new Date(Date.now() + 3600_000).toISOString(), grant_status: 'active' },
      ]);
    }

    it('rejects a bare Bearer presentation of a key-bound token (no DPoP proof)', async () => {
      const token = await keyBoundToken((await dpopKey()).thumbprint);
      primeActiveGrant();

      const res = await app.inject({
        method: 'POST',
        url: '/v1/vault/credentials/exchange',
        headers: { authorization: `Bearer ${token}` },
        payload: { service: 'google' },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe('INVALID_DPOP_PROOF');
      expect(sqlMock).toHaveBeenCalledTimes(1);
    });

    it('rejects a DPoP proof signed by a key other than the bound one', async () => {
      const boundKey = await dpopKey();
      const otherKey = await dpopKey();
      const token = await keyBoundToken(boundKey.thumbprint);
      primeActiveGrant();

      const res = await app.inject({
        method: 'POST',
        url: '/v1/vault/credentials/exchange',
        headers: { authorization: `DPoP ${token}`, dpop: await dpopProof(token, otherKey) },
        payload: { service: 'google' },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe('DPOP_KEY_MISMATCH');
    });

    it('releases the credential when the DPoP proof matches cnf.jkt', async () => {
      const key = await dpopKey();
      const token = await keyBoundToken(key.thumbprint);
      primeActiveGrant();
      sqlMock.mockResolvedValueOnce([
        {
          id: 'vault_cnf',
          access_token: 'encrypted:ya29.bound_token',
          refresh_token: null,
          token_expires_at: null,
          credential_type: 'oauth2',
          metadata: {},
        },
      ]);

      const res = await app.inject({
        method: 'POST',
        url: '/v1/vault/credentials/exchange',
        headers: { authorization: `DPoP ${token}`, dpop: await dpopProof(token, key) },
        payload: { service: 'google' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().accessToken).toBe('ya29.bound_token');
    });
  });
});
