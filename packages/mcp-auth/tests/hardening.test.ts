import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import * as jose from 'jose';
import type { Grantex } from '@grantex/sdk';
import { createMcpAuthServer } from '../src/server.js';
import { InMemoryStorage } from '../src/storage/memory.js';
import { createMcpResourceGuard } from '../src/resource/guard.js';

describe('mcp-auth security hardening (H-34)', () => {
  let keys: Awaited<ReturnType<typeof jose.generateKeyPair>>;
  let jwksServer: Server;
  let jwksUri: string;
  const grantexIssuer = 'https://issuer.example';
  const resource = 'https://mcp.merchant.example/mcp';

  beforeAll(async () => {
    keys = await jose.generateKeyPair('ES256');
    const jwk = await jose.exportJWK(keys.publicKey);
    jwk.kid = 'k-es256';
    jwk.alg = 'ES256';
    jwk.use = 'sig';
    jwksServer = createServer((req, res) => {
      if (req.url === '/.well-known/jwks.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [jwk] }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
    const addr = jwksServer.address();
    jwksUri = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/.well-known/jwks.json`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => jwksServer.close((e) => (e ? reject(e) : resolve())));
  });

  it('introspects Grantex 0.7 scope + urn:grantex:grant tokens without legacy scp', async () => {
    const storage = new InMemoryStorage();
    const grantex = { tokens: { revoke: vi.fn().mockResolvedValue(undefined) } } as unknown as Grantex;
    const app = await createMcpAuthServer({
      grantex,
      agentId: 'ag_1',
      issuer: 'https://auth.merchant.example',
      resource,
      grantexIssuer,
      jwksUri,
      scopes: ['calendar:read'],
      storage,
      resolvePrincipal: async () => ({ principalId: 'principal-1' }),
      allowUnauthenticatedIntrospection: true,
      introspectionCurrentGrant: 'none',
    });

    const token = await new jose.SignJWT({
      scope: 'calendar:read email:send',
      'urn:grantex:grant': {
        grant_id: 'grnt_v07',
        agent_did: 'did:grantex:ag_v07',
        developer_id: 'dev_v07',
        delegation_depth: 1,
        parent_agent_did: 'did:grantex:ag_root',
      },
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'k-es256', typ: 'at+jwt' })
      .setIssuer(grantexIssuer)
      .setAudience(resource)
      .setSubject('principal-1')
      .setIssuedAt()
      .setExpirationTime('1h')
      .setJti('jti_v07')
      .sign(keys.privateKey);

    const res = await app.inject({
      method: 'POST',
      url: '/introspect',
      payload: { token },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      active: true,
      scope: 'calendar:read email:send',
      grantex_grant_id: 'grnt_v07',
      grantex_agent_did: 'did:grantex:ag_v07',
      client_id: 'dev_v07',
      grantex_delegation_depth: 1,
      grantex_parent_agent: 'did:grantex:ag_root',
    });
    await app.close();
  });

  it('allows the issuing client to revoke a resolvePrincipal token while refusing other clients', async () => {
    const storage = new InMemoryStorage();
    const revokeSpy = vi.fn().mockResolvedValue(undefined);
    const grantex = { tokens: { revoke: revokeSpy } } as unknown as Grantex;
    const app = await createMcpAuthServer({
      grantex,
      agentId: 'ag_1',
      issuer: 'https://auth.merchant.example',
      resource,
      grantexIssuer,
      jwksUri,
      scopes: ['calendar:read'],
      storage,
      resolvePrincipal: async () => ({ principalId: 'human-alice' }),
    });

    const regA = (await app.inject({
      method: 'POST',
      url: '/register',
      payload: { redirect_uris: ['https://client-a.example/cb'], client_name: 'Client A' },
    })).json();
    const regB = (await app.inject({
      method: 'POST',
      url: '/register',
      payload: { redirect_uris: ['https://client-b.example/cb'], client_name: 'Client B' },
    })).json();

    const token = await new jose.SignJWT({
      scope: 'calendar:read',
      'urn:grantex:grant': {
        grant_id: 'grnt_rp',
        agent_did: 'did:grantex:ag_rp',
        developer_id: 'dev_rp',
      },
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'k-es256', typ: 'at+jwt' })
      .setIssuer(grantexIssuer)
      .setAudience(resource)
      .setSubject('human-alice')
      .setIssuedAt()
      .setExpirationTime('1h')
      .setJti('jti_rp_1')
      .sign(keys.privateKey);

    await storage.putAccessTokenBinding('jti_rp_1', {
      clientId: regA.client_id,
      expiresAt: Date.now() + 3600_000,
    });

    // Client B cannot revoke Client A's token.
    const denied = await app.inject({
      method: 'POST',
      url: '/revoke',
      payload: {
        token,
        client_id: regB.client_id,
        client_secret: regB.client_secret,
      },
    });
    expect(denied.statusCode).toBe(403);
    expect(revokeSpy).not.toHaveBeenCalled();

    // Client A revokes its own token even though sub is 'human-alice'.
    const allowed = await app.inject({
      method: 'POST',
      url: '/revoke',
      payload: {
        token,
        client_id: regA.client_id,
        client_secret: regA.client_secret,
      },
    });
    expect(allowed.statusCode).toBe(200);
    expect(revokeSpy).toHaveBeenCalledWith('jti_rp_1');
    expect(await storage.isTokenRevoked('jti_rp_1')).toBe(true);
    await app.close();
  });

  it('rejects tokens missing exp claim in resource guard', async () => {
    const storage = new InMemoryStorage();
    const guard = createMcpResourceGuard({
      issuer: grantexIssuer,
      jwksUri,
      audience: resource,
      revocations: storage,
      currentGrant: 'none',
    });

    const expLessToken = await new jose.SignJWT({
      scope: 'calendar:read',
      'urn:grantex:grant': {
        grant_id: 'grnt_noexp',
        agent_did: 'did:grantex:ag_noexp',
        developer_id: 'dev_noexp',
      },
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'k-es256', typ: 'at+jwt' })
      .setIssuer(grantexIssuer)
      .setAudience(resource)
      .setSubject('human-alice')
      .setIssuedAt()
      .setJti('jti_noexp')
      .sign(keys.privateKey);

    const result = await guard({
      method: 'POST',
      header: (name) => (name.toLowerCase() === 'authorization' ? `Bearer ${expLessToken}` : undefined),
      bodyParsed: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(401);
      expect(result.reason).toBe('invalid_token');
    }
  });
});
