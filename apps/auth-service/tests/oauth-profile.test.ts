import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  calculateJwkThumbprint,
  decodeJwt,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type CryptoKey,
  type JWK,
} from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessTokenHash, verifyDpopProof } from '../src/lib/dpop.js';
import { signOAuthAccessToken } from '../src/lib/crypto.js';
import { sealRefreshReplayToken } from '../src/lib/refresh-replay.js';
import { buildTestApp, mockRedis, sqlMock } from './helpers.js';

interface DpopKey {
  privateKey: CryptoKey;
  publicJwk: JWK;
  thumbprint: string;
}

let app: FastifyInstance;
let dpopKey: DpopKey;

async function createDpopKey(): Promise<DpopKey> {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const publicJwk = await exportJWK(publicKey);
  return {
    privateKey,
    publicJwk,
    thumbprint: await calculateJwkThumbprint(publicJwk, 'sha256'),
  };
}

async function dpopProof(options: {
  method: string;
  uri: string;
  key?: DpopKey;
  accessToken?: string;
  jti?: string;
  issuedAt?: number;
}): Promise<string> {
  const key = options.key ?? dpopKey;
  return new SignJWT({
    htm: options.method.toUpperCase(),
    htu: options.uri,
    jti: options.jti ?? randomUUID(),
    iat: options.issuedAt ?? Math.floor(Date.now() / 1000),
    ...(options.accessToken ? { ath: accessTokenHash(options.accessToken) } : {}),
  })
    .setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk: key.publicJwk })
    .sign(key.privateKey);
}

function form(values: Record<string, string>): string {
  return new URLSearchParams(values).toString();
}

function oauthRefreshRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'ref_oauth_parent',
    is_used: false,
    refresh_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    used_at: null,
    rotated_to_token_id: null,
    replay_expires_at: null,
    replay_request_hash: null,
    replay_jti: null,
    replay_issued_at: null,
    replay_grant_token: null,
    family_id: 'ref_oauth_parent',
    grant_id: 'grnt_oauth_refresh',
    agent_id: 'ag_oauth',
    principal_id: 'principal_123',
    developer_id: 'dev_oauth',
    scopes: ['grantex.resource.read'],
    status: 'active',
    grant_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    audience: 'https://grantex.dev/oauth/resource',
    agent_key_thumbprint: dpopKey.thumbprint,
    protocol: 'oauth-agent-grants-03',
    authorization_details: null,
    agent_did: 'did:grantex:ag_oauth',
    agent_status: 'active',
    current_key_thumbprint: dpopKey.thumbprint,
    ...overrides,
  };
}

function oauthRefreshReplayHash(refreshToken: string, idempotencyKey: string): string {
  return createHash('sha256')
    .update(`grantex-oauth-refresh-replay:v1\0ag_oauth\0${refreshToken}\0${dpopKey.thumbprint}\0${idempotencyKey}`)
    .digest('hex');
}

beforeAll(async () => {
  dpopKey = await createDpopKey();
  app = await buildTestApp();
});

beforeEach(() => {
  mockRedis.set.mockResolvedValue('OK');
});

describe('OAuth consent passkey policy', () => {
  it.each([
    { mode: 'sandbox', fidoRequired: false, automatic: true },
    { mode: 'sandbox', fidoRequired: true, automatic: false },
    { mode: 'live', fidoRequired: false, automatic: false },
    { mode: 'live', fidoRequired: true, automatic: false },
  ])('keeps $mode with fidoRequired=$fidoRequired behind the appropriate consent gate', async ({ mode, fidoRequired, automatic }) => {
    const requestUri = 'urn:ietf:params:oauth:request_uri:passkey-test';
    sqlMock.mockResolvedValueOnce([{
      request_uri: requestUri, client_id: 'ag_oauth', developer_id: 'dev_oauth',
      status: 'pushed', expires_at: new Date(Date.now() + 60_000).toISOString(),
      mode, fido_required: fidoRequired, principal_hint: 'principal_123',
      scopes: ['grantex.resource.read'], redirect_uri: 'https://client.example/callback',
      state: 'state-test', resource: 'https://grantex.dev/oauth/resource',
      code_challenge: 'A'.repeat(43), dpop_jkt: dpopKey.thumbprint, authorization_details: null,
    }]);
    sqlMock.mockResolvedValueOnce([]); // no policy auto-approval
    sqlMock.mockResolvedValueOnce([{ request_uri: requestUri }]);
    sqlMock.mockResolvedValueOnce([]);
    const response = await app.inject({
      method: 'GET', url: `/oauth/authorize?client_id=ag_oauth&request_uri=${encodeURIComponent(requestUri)}`,
    });
    expect(response.statusCode).toBe(303);
    const location = new URL(response.headers.location!);
    if (automatic) {
      expect(location.origin).toBe('https://client.example');
      expect(location.searchParams.has('code')).toBe(true);
    } else {
      expect(location.pathname).toBe('/consent');
      expect(location.searchParams.has('code')).toBe(false);
    }
    const insert = sqlMock.mock.calls.find((call) =>
      Array.isArray(call[0]) && call[0].join('').includes('INSERT INTO auth_requests'));
    expect(insert).toContain(automatic ? 'approved' : 'pending');
  });
});

describe('DPoP proof verification', () => {
  it('validates method, URI, freshness, signature, and access-token hash', async () => {
    const token = 'header.payload.signature';
    const proof = await dpopProof({
      method: 'GET',
      uri: 'https://grantex.dev/oauth/resource',
      accessToken: token,
    });

    const result = await verifyDpopProof(proof, {
      method: 'GET',
      targetUri: 'https://grantex.dev/oauth/resource',
      accessToken: token,
    });

    expect(result.thumbprint).toBe(dpopKey.thumbprint);
    expect(mockRedis.set).toHaveBeenCalledWith(
      expect.stringContaining(`dpop:proof:${dpopKey.thumbprint}:`),
      '1',
      'EX',
      expect.any(Number),
      'NX',
    );
  });

  it('rejects a replayed proof', async () => {
    const proof = await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' });
    mockRedis.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);

    await expect(verifyDpopProof(proof, {
      method: 'POST',
      targetUri: 'https://grantex.dev/oauth/token',
    })).resolves.toMatchObject({ thumbprint: dpopKey.thumbprint });
    await expect(verifyDpopProof(proof, {
      method: 'POST',
      targetUri: 'https://grantex.dev/oauth/token',
    })).rejects.toThrow('already been used');
  });

  it('rejects an incorrect access-token hash', async () => {
    const proof = await dpopProof({
      method: 'GET',
      uri: 'https://grantex.dev/oauth/resource',
      accessToken: 'first-token',
    });
    await expect(verifyDpopProof(proof, {
      method: 'GET',
      targetUri: 'https://grantex.dev/oauth/resource',
      accessToken: 'different-token',
    })).rejects.toThrow('access-token hash');
  });
});

describe('OAuth agent-grants profile routes', () => {
  it('rechecks lifecycle status after capacity locking without consuming the code', async () => {
    vi.stubEnv('AGENT_LIFECYCLE_STATES_ENABLED', 'true');
    try {
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      sqlMock.mockImplementation(async (parts: TemplateStringsArray) => {
        const query = parts.join('?');
        if (query.includes('FROM auth_requests ar')) return [{
          id: 'areq_oauth_lifecycle', status: 'approved',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          agent_status: 'active', agent_id: 'ag_oauth', developer_id: 'dev_oauth',
          principal_id: 'principal_123', scopes: ['grantex.resource.read'],
          redirect_uri: 'https://client.example/callback', code_challenge: challenge,
          agent_key_thumbprint: dpopKey.thumbprint, key_thumbprint: dpopKey.thumbprint,
          audience: 'https://grantex.dev/oauth/resource', authorization_details: null,
        }];
        if (query.includes('COALESCE((SELECT plan')) return [{ plan: 'free', count: '0' }];
        return [];
      });
      const res = await app.inject({
        method: 'POST', url: '/oauth/token',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
        },
        payload: form({
          grant_type: 'authorization_code', code: 'still-approved', client_id: 'ag_oauth',
          redirect_uri: 'https://client.example/callback', code_verifier: verifier,
        }),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_grant' });
      const statements = sqlMock.mock.calls.map(([parts]) => String(parts));
      const lock3 = statements.findIndex((statement) => statement.includes('hashtextextended') && statement.includes(', 3)'));
      const lock4 = statements.findIndex((statement) => statement.includes('hashtextextended') && statement.includes(', 4)'));
      const activeRead = statements.findIndex((statement) => statement.includes('SELECT id FROM agents'));
      expect(lock3).toBeGreaterThanOrEqual(0);
      expect(lock4).toBeGreaterThan(lock3);
      expect(activeRead).toBeGreaterThan(lock4);
      expect(statements.join('\n')).not.toMatch(/INSERT INTO grants|UPDATE auth_requests/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('marks token responses as non-cacheable', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form({ grant_type: 'unsupported' }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['pragma']).toBe('no-cache');
  });

  it('recovers the exact OAuth refresh response for the same retry identity', async () => {
    const refreshToken = 'ref_oauth_parent';
    const idempotencyKey = 'oauth-refresh-attempt-00000001';
    sqlMock
      .mockResolvedValueOnce([oauthRefreshRow()])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: refreshToken }])
      .mockResolvedValueOnce([]);

    const first = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': idempotencyKey,
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
      },
      payload: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'ag_oauth' }),
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json<{ access_token: string; refresh_token: string }>();
    const initialRotation = sqlMock.mock.calls.find((call) =>
      String(call[0]).includes('replay_grant_token =')
    );
    expect(initialRotation?.some(
      (value) => typeof value === 'string' && value.startsWith('enc:v1:'),
    )).toBe(true);
    expect(initialRotation).not.toContain(firstBody.access_token);

    const replayIssuedAt = Math.floor(Date.now() / 1000);
    sqlMock
      .mockResolvedValueOnce([oauthRefreshRow({
        is_used: true,
        rotated_to_token_id: firstBody.refresh_token,
        replay_expires_at: new Date(Date.now() + 60_000).toISOString(),
        replay_request_hash: oauthRefreshReplayHash(refreshToken, idempotencyKey),
        replay_jti: 'tok_oauth_replay',
        replay_issued_at: replayIssuedAt,
        replay_grant_token: sealRefreshReplayToken(firstBody.access_token),
      })])
      .mockResolvedValueOnce([{
        id: firstBody.refresh_token,
        grant_id: 'grnt_oauth_refresh',
        is_used: false,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }]);

    const replay = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': idempotencyKey,
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
      },
      payload: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'ag_oauth' }),
    });

    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({
      access_token: firstBody.access_token,
      refresh_token: firstBody.refresh_token,
      refresh_replay: true,
    });
  });

  it('refuses an OAuth refresh replay after the agent is suspended', async () => {
    process.env['AGENT_LIFECYCLE_STATES_ENABLED'] = 'true';
    try {
      const refreshToken = 'ref_oauth_parent';
      const idempotencyKey = 'oauth-refresh-attempt-00000002';
      sqlMock
        .mockResolvedValueOnce([oauthRefreshRow({
          is_used: true,
          agent_status: 'suspended',
          rotated_to_token_id: 'ref_oauth_child',
          replay_expires_at: new Date(Date.now() + 60_000).toISOString(),
          replay_request_hash: oauthRefreshReplayHash(refreshToken, idempotencyKey),
          replay_jti: 'tok_oauth_replay',
          replay_issued_at: Math.floor(Date.now() / 1000),
          replay_grant_token: sealRefreshReplayToken('committed-access-token'),
        })])
        .mockResolvedValueOnce([{
          id: 'ref_oauth_child', grant_id: 'grnt_oauth_refresh', is_used: false,
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        }]);

      const res = await app.inject({
        method: 'POST', url: '/oauth/token',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'idempotency-key': idempotencyKey,
          dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
        },
        payload: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'ag_oauth' }),
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_grant' });
    } finally {
      delete process.env['AGENT_LIFECYCLE_STATES_ENABLED'];
    }
  });

  it('refuses an OAuth refresh replay for a revoked or suspended grant even when AGENT_LIFECYCLE_STATES_ENABLED is unset', async () => {
    delete process.env['AGENT_LIFECYCLE_STATES_ENABLED'];
    for (const status of ['revoked', 'suspended'] as const) {
      const refreshToken = `ref_oauth_${status}`;
      const idempotencyKey = `oauth-refresh-${status}-000001`;
      sqlMock
        .mockResolvedValueOnce([oauthRefreshRow({
          status,
          is_used: true,
          rotated_to_token_id: 'ref_oauth_child',
          replay_expires_at: new Date(Date.now() + 60_000).toISOString(),
          replay_request_hash: oauthRefreshReplayHash(refreshToken, idempotencyKey),
          replay_jti: 'tok_oauth_replay',
          replay_issued_at: Math.floor(Date.now() / 1000),
          replay_grant_token: sealRefreshReplayToken('committed-access-token'),
        })])
        .mockResolvedValueOnce([{
          id: 'ref_oauth_child', grant_id: 'grnt_oauth_refresh', is_used: false,
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        }]);

      const res = await app.inject({
        method: 'POST', url: '/oauth/token',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'idempotency-key': idempotencyKey,
          dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
        },
        payload: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'ag_oauth' }),
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_grant' });
    }
  });

  it('revokes the OAuth token family when a used refresh token has a different retry key', async () => {
    const refreshToken = 'ref_oauth_parent';
    sqlMock
      .mockResolvedValueOnce([oauthRefreshRow({
        is_used: true,
        rotated_to_token_id: 'ref_oauth_child',
        replay_expires_at: new Date(Date.now() + 60_000).toISOString(),
        replay_request_hash: oauthRefreshReplayHash(refreshToken, 'original-refresh-attempt-0001'),
        replay_jti: 'tok_oauth_replay',
        replay_issued_at: Math.floor(Date.now() / 1000),
        replay_grant_token: sealRefreshReplayToken('committed-access-token'),
      })])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': 'different-refresh-attempt-0001',
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
      },
      payload: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'ag_oauth' }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_grant' });
    expect(sqlMock.mock.calls.map((call) => String(call[0])).join('\n'))
      .toContain("UPDATE grants SET status = 'revoked'");
  });

  it('revokes the OAuth token family when a used refresh token is re-presented without a recovery key', async () => {
    // Inside the recovery window, with an active unused successor: elapsed
    // time alone never returns that successor.
    const refreshToken = 'ref_oauth_parent';
    sqlMock
      .mockResolvedValueOnce([oauthRefreshRow({
        is_used: true,
        rotated_to_token_id: 'ref_oauth_child',
        replay_expires_at: new Date(Date.now() + 290_000).toISOString(),
        replay_request_hash: oauthRefreshReplayHash(refreshToken, 'oauth-refresh-attempt-00000003'),
        replay_jti: 'tok_oauth_replay',
        replay_issued_at: Math.floor(Date.now() / 1000) - 10,
        replay_grant_token: sealRefreshReplayToken('committed-access-token'),
      })])
      .mockResolvedValue([]);

    const res = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
      },
      payload: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'ag_oauth' }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_grant' });
    expect(res.body).not.toContain('committed-access-token');
    expect(res.body).not.toContain('ref_oauth_child');
    const statements = sqlMock.mock.calls.map((call) => String(call[0]));
    expect(statements.some((statement) => statement.includes('SELECT id, grant_id, is_used, expires_at')))
      .toBe(false);
    expect(statements.join('\n')).toContain("UPDATE grants SET status = 'revoked'");
  });

  it('keeps the act claim of a profile token family identical across refresh', async () => {
    // Profile tokens from the authorization-code grant carry no act; refresh
    // must not add one.
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    sqlMock.mockImplementation(async (parts: TemplateStringsArray) => {
      const query = parts.join('?');
      if (query.includes('FROM auth_requests ar')) return [{
        id: 'areq_oauth_act', status: 'approved',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        agent_status: 'active', agent_id: 'ag_oauth', developer_id: 'dev_oauth',
        principal_id: 'principal_123', scopes: ['grantex.resource.read'],
        redirect_uri: 'https://client.example/callback', code_challenge: challenge,
        agent_key_thumbprint: dpopKey.thumbprint, key_thumbprint: dpopKey.thumbprint,
        audience: 'https://grantex.dev/oauth/resource', authorization_details: null,
      }];
      if (query.includes('COALESCE((SELECT plan')) return [{ plan: 'free', count: '0' }];
      if (query.includes('UPDATE auth_requests')) return [{ id: 'areq_oauth_act' }];
      return [];
    });
    const initial = await app.inject({
      method: 'POST', url: '/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
      },
      payload: form({
        grant_type: 'authorization_code', code: 'approved-code', client_id: 'ag_oauth',
        redirect_uri: 'https://client.example/callback', code_verifier: verifier,
      }),
    });
    expect(initial.statusCode).toBe(200);
    const initialClaims = decodeJwt(initial.json<{ access_token: string }>().access_token);

    sqlMock.mockReset();
    sqlMock
      .mockResolvedValueOnce([oauthRefreshRow()])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'ref_oauth_parent' }])
      .mockResolvedValueOnce([]);
    const refreshed = await app.inject({
      method: 'POST', url: '/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
      },
      payload: form({ grant_type: 'refresh_token', refresh_token: 'ref_oauth_parent', client_id: 'ag_oauth' }),
    });
    expect(refreshed.statusCode).toBe(200);
    const refreshedClaims = decodeJwt(refreshed.json<{ access_token: string }>().access_token);

    expect(initialClaims).not.toHaveProperty('act');
    expect(refreshedClaims).not.toHaveProperty('act');
    expect(refreshedClaims).toMatchObject({
      sub: initialClaims['sub'],
      client_id: initialClaims['client_id'],
      aud: initialClaims['aud'],
      scope: initialClaims['scope'],
      cnf: initialClaims['cnf'],
    });
  });

  it('revokes the OAuth token family instead of accepting plaintext replay state', async () => {
    const refreshToken = 'ref_oauth_parent';
    const idempotencyKey = 'oauth-refresh-attempt-00000001';
    sqlMock
      .mockResolvedValueOnce([oauthRefreshRow({
        is_used: true,
        rotated_to_token_id: 'ref_oauth_child',
        replay_expires_at: new Date(Date.now() + 60_000).toISOString(),
        replay_request_hash: oauthRefreshReplayHash(refreshToken, idempotencyKey),
        replay_jti: 'tok_oauth_replay',
        replay_issued_at: Math.floor(Date.now() / 1000),
        replay_grant_token: 'legacy-plaintext-access-token',
      })])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': idempotencyKey,
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/token' }),
      },
      payload: form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'ag_oauth' }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_grant' });
    expect(sqlMock.mock.calls.map((call) => String(call[0])).join('\n'))
      .toContain('replay_grant_token = NULL');
  });

  it('rejects malformed OAuth scope spacing instead of normalizing it', async () => {
    for (const scope of [' grantex.resource.read', 'grantex.resource.read ', 'grantex.resource.read  payments.read']) {
      const res = await app.inject({
        method: 'POST',
        url: '/oauth/par',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: form({
          client_id: 'ag_oauth',
          response_type: 'code',
          redirect_uri: 'https://client.example/callback',
          scope,
          state: randomBytes(32).toString('base64url'),
          code_challenge: randomBytes(32).toString('base64url'),
          code_challenge_method: 'S256',
          resource: 'https://grantex.dev/oauth/resource',
          dpop_jkt: dpopKey.thumbprint,
        }),
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_scope' });
    }
  });

  it('accepts a registered, proof-bound pushed authorization request', async () => {
    sqlMock
      .mockResolvedValueOnce([{
        id: 'ag_oauth',
        developer_id: 'dev_oauth',
        scopes: ['grantex.resource.read', 'payments.read'],
        redirect_uris: ['https://client.example/callback'],
        resource_servers: ['https://grantex.dev/oauth/resource'],
        key_thumbprint: dpopKey.thumbprint,
        key_verified_thumbprint: null,
        status: 'active',
        mode: 'live',
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const proof = await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/par' });
    const res = await app.inject({
      method: 'POST',
      url: '/oauth/par',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        dpop: proof,
      },
      payload: form({
        client_id: 'ag_oauth',
        response_type: 'code',
        redirect_uri: 'https://client.example/callback',
        scope: 'grantex.resource.read payments.read',
        state: randomBytes(32).toString('base64url'),
        code_challenge: randomBytes(32).toString('base64url'),
        code_challenge_method: 'S256',
        resource: 'https://grantex.dev/oauth/resource',
        login_hint: 'principal_123',
      }),
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      request_uri: expect.stringMatching(/^urn:ietf:params:oauth:request_uri:/),
      expires_in: 90,
    });
    expect(sqlMock.mock.calls.map((call) => String(call[0])).join('\n')).toContain('INSERT INTO oauth_par_requests');
    expect(sqlMock.mock.calls.map((call) => String(call[0])).join('\n')).toContain('key_verified_thumbprint');
  });

  it('accepts dpop_jkt without a proof only after possession was verified', async () => {
    sqlMock
      .mockResolvedValueOnce([{
        id: 'ag_oauth',
        developer_id: 'dev_oauth',
        scopes: ['grantex.resource.read'],
        redirect_uris: ['https://client.example/callback'],
        resource_servers: ['https://grantex.dev/oauth/resource'],
        key_thumbprint: dpopKey.thumbprint,
        key_verified_thumbprint: dpopKey.thumbprint,
        status: 'active',
        mode: 'live',
      }])
      .mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/oauth/par',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form({
        client_id: 'ag_oauth',
        response_type: 'code',
        redirect_uri: 'https://client.example/callback',
        scope: 'grantex.resource.read',
        state: randomBytes(32).toString('base64url'),
        code_challenge: randomBytes(32).toString('base64url'),
        code_challenge_method: 'S256',
        resource: 'https://grantex.dev/oauth/resource',
        login_hint: 'principal_123',
        dpop_jkt: dpopKey.thumbprint,
      }),
    });

    expect(res.statusCode).toBe(201);
  });

  it('rejects dpop_jkt when the registered key has no proof-of-possession record', async () => {
    sqlMock.mockResolvedValueOnce([{
      id: 'ag_oauth',
      developer_id: 'dev_oauth',
      scopes: ['grantex.resource.read'],
      redirect_uris: ['https://client.example/callback'],
      resource_servers: ['https://grantex.dev/oauth/resource'],
      key_thumbprint: dpopKey.thumbprint,
      key_verified_thumbprint: null,
      status: 'active',
      mode: 'live',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/oauth/par',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form({
        client_id: 'ag_oauth',
        response_type: 'code',
        redirect_uri: 'https://client.example/callback',
        scope: 'grantex.resource.read',
        state: randomBytes(32).toString('base64url'),
        code_challenge: randomBytes(32).toString('base64url'),
        code_challenge_method: 'S256',
        resource: 'https://grantex.dev/oauth/resource',
        login_hint: 'principal_123',
        dpop_jkt: dpopKey.thumbprint,
      }),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_dpop_proof' });
  });

  it('rejects a PAR proof whose key is not registered for the client', async () => {
    const otherKey = await createDpopKey();
    sqlMock.mockResolvedValueOnce([{
      id: 'ag_oauth',
      developer_id: 'dev_oauth',
      scopes: ['grantex.resource.read'],
      redirect_uris: ['https://client.example/callback'],
      resource_servers: ['https://grantex.dev/oauth/resource'],
      key_thumbprint: dpopKey.thumbprint,
      status: 'active',
      mode: 'live',
    }]);
    const proof = await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/par', key: otherKey });
    const res = await app.inject({
      method: 'POST',
      url: '/oauth/par',
      headers: { 'content-type': 'application/x-www-form-urlencoded', dpop: proof },
      payload: form({
        client_id: 'ag_oauth',
        response_type: 'code',
        redirect_uri: 'https://client.example/callback',
        scope: 'grantex.resource.read',
        state: randomBytes(32).toString('base64url'),
        code_challenge: randomBytes(32).toString('base64url'),
        code_challenge_method: 'S256',
        resource: 'https://grantex.dev/oauth/resource',
        login_hint: 'principal_123',
      }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_dpop_proof' });
  });

  it('rejects bearer presentation of a DPoP-bound token', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/oauth/resource',
      headers: { authorization: 'Bearer fake-token' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'invalid_token' });
  });

  it('authorizes a resource request only after token, audience, scope, and DPoP validation', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await signOAuthAccessToken({
      sub: 'principal_123',
      clientId: 'ag_oauth',
      scopes: ['grantex.resource.read'],
      jti: 'tok_oauth_resource',
      aud: 'https://grantex.dev/oauth/resource',
      cnf: { jkt: dpopKey.thumbprint },
      exp: now + 300,
    });
    sqlMock.mockResolvedValueOnce([{
      is_revoked: false,
      expires_at: new Date((now + 300) * 1000).toISOString(),
      grant_id: 'grnt_oauth_resource',
      grant_status: 'active',
    }]);
    const proof = await dpopProof({
      method: 'GET',
      uri: 'https://grantex.dev/oauth/resource',
      accessToken: token,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/oauth/resource',
      headers: { authorization: `DPoP ${token}`, dpop: proof },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      subject: 'principal_123',
      client_id: 'ag_oauth',
      scope: 'grantex.resource.read',
      authorized: true,
    });
    expect(sqlMock.mock.calls.map((call) => String(call[0])).join('\n')).toContain('g.protocol =');
  });

  it('refuses an otherwise live OAuth access token after agent retirement', async () => {
    process.env['AGENT_LIFECYCLE_STATES_ENABLED'] = 'true';
    try {
      const now = Math.floor(Date.now() / 1000);
      const token = await signOAuthAccessToken({
        sub: 'principal_123', clientId: 'ag_oauth', scopes: ['grantex.resource.read'],
        jti: 'tok_oauth_retired', aud: 'https://grantex.dev/oauth/resource',
        cnf: { jkt: dpopKey.thumbprint }, exp: now + 300,
      });
      sqlMock.mockResolvedValueOnce([{
        is_revoked: false, expires_at: new Date((now + 300) * 1000).toISOString(),
        grant_id: 'grnt_oauth_resource', grant_status: 'active', agent_status: 'retired',
      }]);
      const res = await app.inject({
        method: 'GET', url: '/oauth/resource',
        headers: {
          authorization: `DPoP ${token}`,
          dpop: await dpopProof({ method: 'GET', uri: 'https://grantex.dev/oauth/resource', accessToken: token }),
        },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ error: 'invalid_token' });
    } finally {
      delete process.env['AGENT_LIFECYCLE_STATES_ENABLED'];
    }
  });
});

describe('POST /oauth/revoke', () => {
  it('revoking a refresh token also revokes the grant, its access tokens, and the Redis fast path', async () => {
    const grantExpiresAt = new Date(Date.now() + 3_600_000).toISOString();
    sqlMock
      .mockResolvedValueOnce([{ id: 'ag_oauth', developer_id: 'dev_oauth', key_thumbprint: dpopKey.thumbprint }])
      .mockResolvedValueOnce([{ family_id: 'ref_oauth_parent', grant_id: 'grnt_oauth_refresh', grant_expires_at: grantExpiresAt }])
      .mockResolvedValueOnce([])   // UPDATE refresh_tokens (family)
      .mockResolvedValueOnce([])   // UPDATE grants
      .mockResolvedValueOnce([]);  // UPDATE grant_tokens

    const res = await app.inject({
      method: 'POST',
      url: '/oauth/revoke',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/revoke' }),
      },
      payload: form({ client_id: 'ag_oauth', token: 'ref_oauth_parent' }),
    });

    expect(res.statusCode).toBe(200);
    const sqlText = sqlMock.mock.calls.map((call) => String(call[0])).join('\n');
    expect(sqlText).toContain('UPDATE refresh_tokens');
    expect(sqlText).toContain("UPDATE grants SET status = 'revoked'");
    expect(sqlText).toContain('UPDATE grant_tokens SET is_revoked = TRUE');
    expect(mockRedis.set).toHaveBeenCalledWith('revoked:grant:grnt_oauth_refresh', '1', 'EX', expect.any(Number));
  });

  it('does not touch grants when the refresh token belongs to another client', async () => {
    sqlMock
      .mockResolvedValueOnce([{ id: 'ag_oauth', developer_id: 'dev_oauth', key_thumbprint: dpopKey.thumbprint }])
      .mockResolvedValueOnce([]);  // no refresh row for this client/developer/protocol

    const res = await app.inject({
      method: 'POST',
      url: '/oauth/revoke',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        dpop: await dpopProof({ method: 'POST', uri: 'https://grantex.dev/oauth/revoke' }),
      },
      payload: form({ client_id: 'ag_oauth', token: 'ref_someone_else' }),
    });

    expect(res.statusCode).toBe(200);
    const sqlText = sqlMock.mock.calls.map((call) => String(call[0])).join('\n');
    expect(sqlText).not.toContain("UPDATE grants SET status = 'revoked'");
    expect(mockRedis.set).not.toHaveBeenCalledWith(expect.stringContaining('revoked:grant:'), '1', 'EX', expect.any(Number));
  });
});
