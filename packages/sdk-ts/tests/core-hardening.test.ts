import { generateKeyPairSync } from 'node:crypto';
import { createServer, type RequestListener, type Server } from 'node:http';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Grantex } from '../src/client.js';
import { GrantexTokenError } from '../src/errors.js';
import { ToolManifest, Permission } from '../src/manifest.js';
import { DenialReason, CapSubReason, DecisionSubReason } from '../src/denials.js';
import { claimsToVerifiedGrant, clearRemoteJwksCache, verifyGrantToken, GRANT_CLAIM } from '../src/verify.js';
import { verifyDecisionGrant, DecisionGrantError, computeActionHash } from '../src/decisions/index.js';
import { createOacpStatusListFetcher } from '../src/oacp/fetchers.js';

const servers: Server[] = [];

afterEach(async () => {
  clearRemoteJwksCache();
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function startServer(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  return `http://127.0.0.1:${port}`;
}

function baseClaims(extra: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: 'https://issuer.example',
    sub: 'user_01',
    jti: 'tok_01',
    iat: now - 10,
    exp: now + 3600,
    scope: 'tool:payments:write',
    [GRANT_CLAIM]: {
      agent_did: 'did:grantex:ag_01',
      developer_id: 'dev_01',
      grant_id: 'grnt_01',
    },
    ...extra,
  };
}

describe('SDK TS core security hardening (PR-14)', () => {
  it('rejects non-array authorization_details, delegation_depth > 10, and null legacy aliases', () => {
    expect(() =>
      claimsToVerifiedGrant(baseClaims({ authorization_details: { type: 'not-an-array' } })),
    ).toThrow(/authorization_details must be an array/);

    expect(() =>
      claimsToVerifiedGrant(
        baseClaims({
          [GRANT_CLAIM]: {
            agent_did: 'did:grantex:ag_01',
            developer_id: 'dev_01',
            grant_id: 'grnt_01',
            delegation_depth: 11,
          },
        }),
      ),
    ).toThrow(/maximum delegation depth 10/);

    for (const alias of ['agt', 'dev', 'grnt', 'parentAgt', 'parentGrnt', 'delegationDepth']) {
      expect(() => claimsToVerifiedGrant(baseClaims({ [alias]: null }))).toThrow(/must not be null/);
    }
  });

  it('rejects unexpected typ headers and weak 1024-bit RSA verification keys', async () => {
    const rsa2048 = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk2048 = { ...(await exportJWK(rsa2048.publicKey)), kid: 'k-2048', alg: 'RS256', use: 'sig' };
    // Synthetic 1024-bit RSA public JWK fixture (no weak key generation needed:
    // the verifier rejects undersized RSA keys during key resolution before signature verification).
    const shortModulus = Buffer.alloc(128);
    shortModulus[0] = 0x80;
    shortModulus[127] = 0x01;
    const jwk1024 = {
      kty: 'RSA',
      kid: 'k-1024',
      alg: 'RS256',
      use: 'sig',
      n: shortModulus.toString('base64url'),
      e: 'AQAB',
    };

    const baseUrl = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk2048, jwk1024] }));
    });
    const jwksUri = `${baseUrl}/.well-known/jwks.json`;

    const wrongTyp = await new SignJWT(baseClaims({ iss: baseUrl }))
      .setProtectedHeader({ alg: 'RS256', kid: 'k-2048', typ: 'decision+jwt' })
      .sign(rsa2048.privateKey);
    await expect(verifyGrantToken(wrongTyp, { jwksUri })).rejects.toThrow(GrantexTokenError);

    const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k-1024', typ: 'at+jwt' })).toString('base64url');
    const payloadB64 = Buffer.from(JSON.stringify(baseClaims({ iss: baseUrl }))).toString('base64url');
    const sigB64 = Buffer.alloc(128, 1).toString('base64url');
    const weakKeyToken = `${headerB64}.${payloadB64}.${sigB64}`;
    await expect(verifyGrantToken(weakKeyToken, { jwksUri })).rejects.toThrow(/at least 2048 bits/);
  });

  it('rejects negative amount in enforce() to prevent capped:N bypass', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k-cap', alg: 'RS256', use: 'sig' };
    const baseUrl = await startServer((req, res) => {
      if (req.url === '/.well-known/jwks.json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const token = await new SignJWT(baseClaims({ iss: baseUrl, scope: 'tool:payments:write:capped:50' }))
      .setProtectedHeader({ alg: 'RS256', kid: 'k-cap', typ: 'at+jwt' })
      .sign(privateKey);

    const client = new Grantex({ apiKey: 'gx_test_key', baseUrl, revocationCheck: 'offline' });
    client.loadManifest(new ToolManifest({ connector: 'payments', tools: { pay: Permission.WRITE } }));

    const result = await client.enforce({
      grantToken: token,
      connector: 'payments',
      tool: 'pay',
      amount: -10,
    });
    expect(result.allowed).toBe(false);
    expect(result.reasonCode).toBe(DenialReason.CAP_EXCEEDED);
    expect(result.subReason).toBe(CapSubReason.INVALID_AMOUNT);
  });

  it('does not auto-retry non-idempotent POST mutations on transient 503', async () => {
    let calls = 0;
    const baseUrl = await startServer((_req, res) => {
      calls += 1;
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'unavailable' }));
    });
    const client = new Grantex({ apiKey: 'gx_test_key', baseUrl, maxRetries: 2 });

    for (const invoke of [
      () => client.rotateKey(),
      () => client.grants.delegate({ parentGrantToken: 'tok', subAgentId: 'ag_1', scopes: ['a:read'] }),
      () => client.webhooks.create({ url: 'https://merchant.example/hook', events: ['grant.created'] }),
      () => client.audit.log({ agentId: 'ag_1', agentDid: 'did:grantex:ag_1', grantId: 'g_1', principalId: 'u_1', action: 'x.y' }),
      () => client.budgets.allocate({ grantId: 'g_1', initialBudget: 100 }),
    ]) {
      calls = 0;
      await expect(invoke()).rejects.toThrow();
      expect(calls).toBe(1);
    }
  });

  it('validates decision grant nbf against now instead of Date(0)', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const now = 1_750_000_000;
    const action = { case_id: 'case-1', action: 'case_decision', decision: 'approve', subject: 'gb:00000001' };
    const hash = computeActionHash(action);
    const makeGrant = (nbf: number) =>
      new SignJWT({
        iss: 'https://issuer.example',
        aud: 'urn:grantex:decision',
        sub: 'approver_1',
        dev: 'dev_1',
        jti: 'dgnt_01HXYZ0123456789ABCDEFGHJK',
        idp: 'idp',
        approver_auth: 'oidc',
        amr: ['mfa'],
        auth_time: now - 30,
        action,
        action_hash: hash,
        connector: 'acme_kyb',
        case_version: 'v1',
        dwell_ms: 5000,
        dwell_source: 'server',
        decision_request: 'dreq_1',
        memo_hash: hash,
        policy_score_hash: hash,
        iat: now - 10,
        nbf,
        exp: now + 300,
      })
        .setProtectedHeader({ alg: 'RS256', typ: 'decision+jwt', kid: 'k-dec' })
        .sign(privateKey);

    // Valid nbf <= now must succeed (previously rejected by Date(0)).
    const validToken = await makeGrant(now - 5);
    const verified = await verifyDecisionGrant(validToken, action, 'v1', {
      issuer: 'https://issuer.example',
      key: publicKey,
      now,
    });
    expect(verified.jti).toBe('dgnt_01HXYZ0123456789ABCDEFGHJK');

    // Future nbf > now must fail closed.
    const futureToken = await makeGrant(now + 120);
    await expect(
      verifyDecisionGrant(futureToken, action, 'v1', {
        issuer: 'https://issuer.example',
        key: publicKey,
        now,
      }),
    ).rejects.toMatchObject({ name: 'DecisionGrantError', subReason: DecisionSubReason.MALFORMED });
    expect(DecisionGrantError).toBeDefined();
  });

  it('rejects encoded traversal, prefix-boundary bypasses, and supports invalidate() in OACP status-list fetcher', async () => {
    let fetches = 0;
    const fetcher = createOacpStatusListFetcher({
      allowedPrefixes: ['https://issuer.example/status/oacp'],
      fetch: async () => {
        fetches += 1;
        const payload = Buffer.from(JSON.stringify({ ttl: 300, exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url');
        return new Response(`hdr.${payload}.sig`, {
          status: 200,
          headers: { 'content-type': 'application/statuslist+jwt' },
        });
      },
    });

    await expect(fetcher('https://issuer.example/status/oacp-evil/list1')).rejects.toThrow(/outside/);
    await expect(fetcher('https://issuer.example/status/oacp/%2e%2e/secret')).rejects.toThrow(/dot segments|encoded/);
    await expect(fetcher('https://issuer.example/status/oacp/a%2fb')).rejects.toThrow(/dot segments|encoded/);

    await fetcher('https://issuer.example/status/oacp/lst_1');
    await fetcher('https://issuer.example/status/oacp/lst_1');
    expect(fetches).toBe(1);
    fetcher.invalidate('https://issuer.example/status/oacp/lst_1');
    await fetcher('https://issuer.example/status/oacp/lst_1');
    expect(fetches).toBe(2);
  });
});
