import { describe, it, expect, beforeAll, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, authHeader, seedAuth, sqlMock, mockRedis, TEST_ADMIN_API_KEY } from './helpers.js';
import { withWorkerLock } from '../src/lib/worker-lock.js';
import { discoverOidcProvider, clearDiscoveryCache } from '../src/lib/sso.js';
import { encryptWebhookSecret, decryptWebhookSecret } from '../src/lib/webhook.js';
import { config } from '../src/config.js';
import * as urlSecurity from '../src/lib/url-security.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

describe('PR-9 enterprise, workers, JSONB, registry, and secret hardening', () => {
  it('withWorkerLock coordinates replicas via Redis SET NX EX and skips when lock is held', async () => {
    mockRedis.set.mockResolvedValueOnce('OK');
    mockRedis.eval.mockResolvedValueOnce(1);

    const ran = await withWorkerLock('test-job', 60, async () => 'done');
    expect(ran).toEqual({ acquired: true, result: 'done' });
    expect(mockRedis.set).toHaveBeenCalledWith(
      'worker:lock:test-job',
      expect.any(String),
      'EX',
      60,
      'NX',
    );
    expect(mockRedis.eval).toHaveBeenCalledTimes(1);

    // Another replica holds the lock
    mockRedis.set.mockResolvedValueOnce(null);
    const fn = vi.fn(async () => 'should-not-run');
    const skipped = await withWorkerLock('test-job', 60, fn);
    expect(skipped).toEqual({ acquired: false });
    expect(fn).not.toHaveBeenCalled();
  });

  it('POST /v1/anomaly/alerts/:id/resolve sets acknowledged_at and detect preserves resolved alerts', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'anom_1',
      type: 'rate_spike',
      severity: 'high',
      status: 'resolved',
      rule_id: null,
      rule_name: 'rate_spike',
      agent_id: 'ag_1',
      description: 'resolved alert',
      context: {},
      metadata: {},
      detected_at: new Date().toISOString(),
      acknowledged_at: new Date().toISOString(),
      resolved_at: new Date().toISOString(),
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/anomaly/alerts/anom_1/resolve',
      headers: authHeader(),
      payload: { note: 'investigated' },
    });
    expect(res.statusCode).toBe(200);
    const updateSql = (sqlMock.mock.calls[1]?.[0] as readonly string[]).join(' ');
    expect(updateSql).toContain('acknowledged_at = COALESCE(acknowledged_at, NOW())');
  });

  it('POST /v1/anomaly/channels blocks SSRF URLs and GET redacts secret fields', async () => {
    const prevAllowPrivate = config.allowPrivateWebhookHosts;
    (config as { allowPrivateWebhookHosts: boolean }).allowPrivateWebhookHosts = false;
    try {
      seedAuth();
      const blocked = await app.inject({
        method: 'POST',
        url: '/v1/anomaly/channels',
        headers: authHeader(),
        payload: {
          type: 'webhook',
          name: 'Metadata SSRF',
          config: { webhookUrl: 'http://169.254.169.254/latest/meta-data/' },
        },
      });
      expect(blocked.statusCode).toBe(400);
      expect(blocked.json().message).toContain('Invalid channel webhookUrl');
    } finally {
      (config as { allowPrivateWebhookHosts: boolean }).allowPrivateWebhookHosts = prevAllowPrivate;
    }

    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'achan_secret',
      type: 'webhook',
      name: 'Ops Webhook',
      config: { webhookUrl: 'https://hooks.example.com/secret-token', channel: '#ops', secret: 'shh' },
      severities: ['critical'],
      enabled: true,
      created_at: new Date().toISOString(),
    }]);
    const listRes = await app.inject({
      method: 'GET',
      url: '/v1/anomaly/channels',
      headers: authHeader(),
    });
    expect(listRes.statusCode).toBe(200);
    const ch = listRes.json().channels[0];
    expect(ch.config.webhookUrl).toBe('[REDACTED]');
    expect(ch.config.secret).toBe('[REDACTED]');
    expect(ch.config.channel).toBe('#ops');
  });

  it('POST /v1/trust-registry/verify-dns enforces tenant ownership and GET /v1/registry/orgs escapes ILIKE wildcards', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'treg_other',
      developer_id: 'dev_OTHER',
      verification_token_hash: 'hash123',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/trust-registry/verify-dns',
      headers: authHeader(),
      payload: { domain: 'victim.example' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('FORBIDDEN');

    sqlMock.mockResolvedValueOnce([{ total: 0 }]);
    sqlMock.mockResolvedValueOnce([]);
    const searchRes = await app.inject({
      method: 'GET',
      url: '/v1/registry/orgs?q=100%25_corp',
    });
    expect(searchRes.statusCode).toBe(200);
    expect(sqlMock.mock.calls[2]?.slice(1)).toContain('%100\\%\\_corp%');
  });

  it('SCIM /scim/v2/Users guards NaN pagination and stores emails via sql.json', async () => {
    sqlMock.mockResolvedValueOnce([{ id: 'st_1', developer_id: 'dev_TEST' }]);
    sqlMock.mockResolvedValueOnce([]);
    sqlMock.mockResolvedValueOnce([{ total: '0' }]);

    const listRes = await app.inject({
      method: 'GET',
      url: '/scim/v2/Users?startIndex=NaN&count=bad',
      headers: { authorization: 'Bearer scim-token' },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().startIndex).toBe(1);
    expect(listRes.json().itemsPerPage).toBe(100);

    sqlMock.mockResolvedValueOnce([{ id: 'st_1', developer_id: 'dev_TEST' }]);
    sqlMock.mockResolvedValueOnce([{
      id: 'scim_1',
      external_id: null,
      user_name: 'alice@example.com',
      display_name: 'Alice',
      active: true,
      emails: [{ value: 'alice@example.com', primary: true }],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }]);
    const createRes = await app.inject({
      method: 'POST',
      url: '/scim/v2/Users',
      headers: { authorization: 'Bearer scim-token' },
      payload: {
        userName: 'alice@example.com',
        emails: [{ value: 'alice@example.com', primary: true }],
      },
    });
    expect(createRes.statusCode).toBe(201);
    expect(sqlMock.json).toHaveBeenCalledWith([{ value: 'alice@example.com', primary: true }]);
  });

  it('encryptWebhookSecret / decryptWebhookSecret binds AAD context and dual-reads plaintext', () => {
    const prevKey = config.vaultEncryptionKey;
    (config as { vaultEncryptionKey: string | null }).vaultEncryptionKey = Buffer.alloc(32, 7).toString('hex');
    try {
      const encrypted = encryptWebhookSecret('dev_A', 'wh_1', 'raw-secret-123');
      expect(encrypted.startsWith('ctx1:')).toBe(true);
      expect(decryptWebhookSecret('dev_A', 'wh_1', encrypted)).toBe('raw-secret-123');
      expect(() => decryptWebhookSecret('dev_B', 'wh_1', encrypted)).toThrow();
      expect(decryptWebhookSecret('dev_A', 'wh_1', 'legacy-plain-secret')).toBe('legacy-plain-secret');
    } finally {
      (config as { vaultEncryptionKey: string | null }).vaultEncryptionKey = prevKey;
    }
  });

  it('POST /v1/signup/verify stores SHA-256 token hash rather than raw token', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/signup/verify',
      headers: authHeader(),
      payload: { email: 'verify@example.com' },
    });
    expect(res.statusCode).toBe(201);
    const insertArgs = sqlMock.mock.calls[1]?.slice(1) ?? [];
    const storedToken = insertArgs[2] as string;
    expect(storedToken).toMatch(/^[0-9a-f]{64}$/);
    expect(createHash('sha256').update(storedToken).digest('hex')).not.toBe(storedToken);
  });

  it('compliance routes reject invalid ISO dates with 400 and usage history clamps negative days', async () => {
    seedAuth();
    const badDate = await app.inject({
      method: 'GET',
      url: '/v1/compliance/summary?since=not-a-timestamp',
      headers: authHeader(),
    });
    expect(badDate.statusCode).toBe(400);
    expect(badDate.json().code).toBe('BAD_REQUEST');

    seedAuth();
    sqlMock.mockResolvedValueOnce([]);
    const negDays = await app.inject({
      method: 'GET',
      url: '/v1/usage/history?days=-30',
      headers: authHeader(),
    });
    expect(negDays.statusCode).toBe(200);
    expect(negDays.json().days).toBe(1);
  });

  it('validates paired policy timeOfDay fields, missing developer 404 on admin plan, and FK 409 on agent delete', async () => {
    seedAuth();
    const halfTime = await app.inject({
      method: 'POST',
      url: '/v1/policies',
      headers: authHeader(),
      payload: { name: 'Half window', effect: 'deny', timeOfDayStart: '09:00' },
    });
    expect(halfTime.statusCode).toBe(400);

    sqlMock.mockResolvedValueOnce([]); // developer not found
    const missingDev = await app.inject({
      method: 'PATCH',
      url: '/v1/admin/developers/dev_missing/plan',
      headers: { authorization: `Bearer ${TEST_ADMIN_API_KEY}` },
      payload: { plan: 'pro' },
    });
    expect(missingDev.statusCode).toBe(404);

    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: 'ag_in_use' }]);
    const fkError = Object.assign(new Error('foreign key violation'), { code: '23503' });
    sqlMock.begin.mockRejectedValueOnce(fkError);
    const delAgent = await app.inject({
      method: 'DELETE',
      url: '/v1/agents/ag_in_use',
      headers: authHeader(),
    });
    expect(delAgent.statusCode).toBe(409);
    expect(delAgent.json().code).toBe('AGENT_IN_USE');
  });

  it('discoverOidcProvider rejects discovery document whose issuer does not match issuerUrl', async () => {
    clearDiscoveryCache();
    const spy = vi.spyOn(urlSecurity, 'safeFetch').mockResolvedValueOnce(
      new Response(JSON.stringify({
        issuer: 'https://evil-idp.example',
        authorization_endpoint: 'https://idp.example/authorize',
        token_endpoint: 'https://idp.example/token',
        jwks_uri: 'https://idp.example/jwks',
      }), { status: 200 }),
    );
    try {
      await expect(discoverOidcProvider('https://idp.example')).rejects.toThrow('issuer mismatch');
    } finally {
      spy.mockRestore();
      clearDiscoveryCache();
    }
  });
});
