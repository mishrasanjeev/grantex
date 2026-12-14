import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import * as jose from 'jose';
import { verifyCommand } from '../src/commands/verify.js';
import { enforceCommand } from '../src/commands/enforce.js';
import { setJsonMode } from '../src/format.js';

describe('CLI security hardening (H-30 & M-34)', () => {
  let keys: Awaited<ReturnType<typeof jose.generateKeyPair>>;
  let server: Server;
  let issuer: string;
  const savedUrl = process.env['GRANTEX_URL'];
  const savedKey = process.env['GRANTEX_KEY'];

  beforeAll(async () => {
    keys = await jose.generateKeyPair('ES256');
    const jwk = await jose.exportJWK(keys.publicKey);
    jwk.kid = 'es256-1';
    jwk.alg = 'ES256';
    jwk.use = 'sig';
    server = createServer((req, res) => {
      if (req.url === '/.well-known/jwks.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: [jwk] }));
      } else {
        res.writeHead(500);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    issuer = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env['GRANTEX_URL'] = issuer;
    process.env['GRANTEX_KEY'] = 'gx_test_key';
    setJsonMode(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setJsonMode(false);
    process.exitCode = undefined;
    if (savedUrl === undefined) delete process.env['GRANTEX_URL'];
    else process.env['GRANTEX_URL'] = savedUrl;
    if (savedKey === undefined) delete process.env['GRANTEX_KEY'];
    else process.env['GRANTEX_KEY'] = savedKey;
  });

  it('reports a forged expired token as invalid_signature rather than expired', async () => {
    const foreign = await jose.generateKeyPair('ES256');
    const now = Math.floor(Date.now() / 1000);
    const token = await new jose.SignJWT({
      iss: issuer,
      sub: 'user_1',
      scope: 'calendar:read',
      'urn:grantex:grant': {
        grant_id: 'grnt_1',
        agent_did: 'did:grantex:ag_1',
        developer_id: 'dev_1',
        delegation_depth: 0,
      },
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'es256-1', typ: 'at+jwt' })
      .setIssuedAt(now - 7200)
      .setExpirationTime(now - 3600)
      .setJti('jti_forged_exp')
      .sign(foreign.privateKey);

    vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const cmd = verifyCommand();
    cmd.exitOverride();
    await expect(cmd.parseAsync(['node', 'test', token, '--json'])).rejects.toThrow('process.exit');

    const out = JSON.parse((console.log as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(out.status).toBe('invalid_signature');
  });

  it('verifies ES256 Grantex 0.7 scope + urn:grantex:grant tokens cleanly', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await new jose.SignJWT({
      iss: issuer,
      sub: 'user_1',
      scope: 'calendar:read email:send',
      'urn:grantex:grant': {
        grant_id: 'grnt_07',
        agent_did: 'did:grantex:ag_07',
        developer_id: 'dev_07',
        delegation_depth: 1,
        parent_agent_did: 'did:grantex:ag_parent',
        parent_grant_id: 'grnt_parent',
      },
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'es256-1', typ: 'at+jwt' })
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .setJti('jti_07')
      .sign(keys.privateKey);

    const cmd = verifyCommand();
    cmd.exitOverride();
    await cmd.parseAsync(['node', 'test', token, '--json']);

    const out = JSON.parse((console.log as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(out.status).toBe('valid');
    expect(out.grantId).toBe('grnt_07');
    expect(out.agentDid).toBe('did:grantex:ag_07');
    expect(out.scopes).toEqual(['calendar:read', 'email:send']);
    expect(out.delegation).toEqual({
      depth: 1,
      parentAgent: 'did:grantex:ag_parent',
      parentGrant: 'grnt_parent',
    });
  });

  it('fails closed when --check-revocation cannot reach the revocation API', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await new jose.SignJWT({
      iss: issuer,
      sub: 'user_1',
      scope: 'calendar:read',
      'urn:grantex:grant': {
        grant_id: 'grnt_rev',
        agent_did: 'did:grantex:ag_rev',
        developer_id: 'dev_rev',
      },
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'es256-1', typ: 'at+jwt' })
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .setJti('jti_rev')
      .sign(keys.privateKey);

    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    const cmd = verifyCommand();
    cmd.exitOverride();
    await expect(
      cmd.parseAsync(['node', 'test', token, '--check-revocation', '--json']),
    ).rejects.toThrow('process.exit');

    const out = JSON.parse((console.log as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(out.status).toBe('revocation_check_failed');
    expect(out.revocation).toBe('check_failed');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('rejects path-traversal connector names before dynamic import in enforce test', async () => {
    const cmd = enforceCommand();
    cmd.exitOverride();
    await cmd.parseAsync([
      'node',
      'test',
      'test',
      '--token',
      'a.b.c',
      '--connector',
      '../../etc/passwd',
      '--tool',
      'read',
    ]);

    const out = JSON.parse((console.log as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(out.allowed).toBe(false);
    expect(out.reason).toMatch(/Invalid connector name/i);
    expect(process.exitCode).toBe(1);
  });
});
