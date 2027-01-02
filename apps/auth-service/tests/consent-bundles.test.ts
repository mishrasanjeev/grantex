import { describe, it, expect, beforeAll, vi } from 'vitest';
import { buildTestApp, seedAuth, authHeader, sqlMock, TEST_DEVELOPER, TEST_AGENT } from './helpers.js';
import type { FastifyInstance } from 'fastify';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  computeOfflineAuditEntryHash,
  OFFLINE_AUDIT_GENESIS_HASH,
  type SignedOfflineAuditEntry,
} from '../src/lib/offline-audit.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

// ─── POST /v1/consent-bundles ────────────────────────────────────────────────

describe('POST /v1/consent-bundles', () => {
  it('creates bundle with valid params', async () => {
    seedAuth();
    // Agent lookup
    sqlMock.mockResolvedValueOnce([{ id: TEST_AGENT.id, did: TEST_AGENT.did, scopes: ['read', 'write'] }]);
    // Grant insert
    sqlMock.mockResolvedValueOnce([]);
    // Grant-token insert
    sqlMock.mockResolvedValueOnce([]);
    // Bundle insert
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: ['read', 'write'],
        offlineTTL: '48h',
        deviceId: 'dev-001',
        devicePlatform: 'raspberry-pi',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data).toBeDefined();
    expect(body.data.bundleId).toMatch(/^bundle_/);
    expect(body.data.grantToken).toBeDefined();
    expect(body.data.jwksSnapshot).toBeDefined();
    expect(body.data.jwksSnapshot.keys).toBeInstanceOf(Array);
    expect(body.data.jwksSnapshot.fetchedAt).toBeDefined();
    expect(body.data.jwksSnapshot.validUntil).toBeDefined();
    expect(body.data.offlineAuditKey).toBeDefined();
    expect(body.data.offlineAuditKey.publicKey).toBeDefined();
    expect(body.data.offlineAuditKey.privateKey).toBeDefined();
    expect(body.data.offlineAuditKey.publicKey).toContain('BEGIN PUBLIC KEY');
    expect(body.data.offlineAuditKey.privateKey).toContain('BEGIN PRIVATE KEY');
    expect(body.data.offlineAuditKey.algorithm).toBe('Ed25519');
    expect(body.data.checkpointAt).toBeTypeOf('number');
    expect(body.data.checkpointAt).toBeGreaterThan(1_000_000_000_000);
    expect(body.data.syncEndpoint).toContain('/v1/audit/offline-sync');
    expect(body.data.offlineExpiresAt).toBeDefined();
    const executedSql = sqlMock.mock.calls
      .map((call) => (call[0] as TemplateStringsArray).join(' '))
      .join('\n');
    expect(executedSql).toContain('INSERT INTO grant_tokens');
    expect(body.bundleId).toBe(body.data.bundleId);
    expect(body.grantToken).toBe(body.data.grantToken);
  });

  it('refuses a bundle when the agent became inactive before the insertion transaction', async () => {
    vi.stubEnv('AGENT_LIFECYCLE_STATES_ENABLED', 'true');
    try {
      seedAuth();
      sqlMock.mockResolvedValueOnce([{ id: TEST_AGENT.id, did: TEST_AGENT.did, scopes: ['read'] }]);
      const res = await app.inject({
        method: 'POST', url: '/v1/consent-bundles', headers: authHeader(),
        payload: { agentId: TEST_AGENT.id, userId: 'user_123', scopes: ['read'] },
      });
      expect(res.statusCode).toBe(404);
      const statements = sqlMock.mock.calls.map(([parts]) => String(parts));
      expect(statements.join('\n')).toContain('FOR UPDATE');
      expect(statements.join('\n')).not.toContain('INSERT INTO grants');
      expect(statements.join('\n')).not.toContain('INSERT INTO consent_bundles');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('rejects an audit algorithm that does not match the generated Ed25519 key', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: ['read'],
        offlineAuditKeyAlgorithm: 'RS256',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('Ed25519');
  });

  it('rejects missing agentId', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        userId: 'user_123',
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('rejects missing scopes', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: [],
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('rejects agent not owned by developer', async () => {
    seedAuth();
    // Agent lookup returns empty
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: 'ag_SOMEONE_ELSES',
        userId: 'user_123',
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
  });

  it('rejects invalid offlineTTL format', async () => {
    seedAuth();
    // Agent lookup
    sqlMock.mockResolvedValueOnce([{ id: TEST_AGENT.id, did: TEST_AGENT.did, scopes: ['read'] }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: ['read'],
        offlineTTL: 'invalid',
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('INVALID_TTL');
  });

  it('requires authentication', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: ['read'],
      },
    });

    expect(res.statusCode).toBe(401);
  });

  it('rejects scopes the agent is not registered to use', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: TEST_AGENT.id, did: TEST_AGENT.did, scopes: ['read'] }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: ['write'],
      },
    });

    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('INVALID_SCOPES');
  });

  it('rejects an offline TTL longer than seven days', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: TEST_AGENT.id, did: TEST_AGENT.did, scopes: ['read'] }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: ['read'],
        offlineTTL: '8d',
      },
    });

    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('INVALID_TTL');
  });
});

// ─── POST /v1/audit/offline-sync ─────────────────────────────────────────────

describe('POST /v1/audit/offline-sync', () => {
  const auditKeys = generateKeyPairSync('ed25519');
  const auditPublicJwk = auditKeys.publicKey.export({ format: 'jwk' });

  function signedEntry(
    partial: Omit<SignedOfflineAuditEntry, 'hash' | 'signature'>,
  ): SignedOfflineAuditEntry {
    const hash = computeOfflineAuditEntryHash(partial);
    return {
      ...partial,
      hash,
      signature: sign(null, Buffer.from(hash, 'utf8'), auditKeys.privateKey).toString('hex'),
    };
  }

  const firstEntry = signedEntry({
    seq: 1,
    timestamp: '2026-04-01T10:00:00Z',
    action: 'read',
    agentDID: TEST_AGENT.did,
    grantId: 'grnt_TEST01',
    scopes: ['read'],
    result: 'allow',
    prevHash: OFFLINE_AUDIT_GENESIS_HASH,
  });
  const validEntries = [
    firstEntry,
    signedEntry({
      seq: 2,
      timestamp: '2026-04-01T10:01:00Z',
      action: 'write',
      agentDID: TEST_AGENT.did,
      grantId: 'grnt_TEST01',
      scopes: ['write'],
      result: 'allow',
      metadata: { key: 'value' },
      prevHash: firstEntry.hash,
    }),
  ];

  function syncBundleRow() {
    return {
      id: 'bundle_TEST01',
      grant_id: 'grnt_TEST01',
      scopes: ['read', 'write'],
      status: 'active',
      audit_public_key: JSON.stringify(auditPublicJwk),
      agent_did: TEST_AGENT.did,
    };
  }

  it('accepts valid entries', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([syncBundleRow()]);
    // Lock bundle
    sqlMock.mockResolvedValueOnce([]);
    // Last persisted entry
    sqlMock.mockResolvedValueOnce([]);
    // Existing incoming sequences
    sqlMock.mockResolvedValueOnce([]);
    // tx(entryValues, ...) inner helper call
    sqlMock.mockResolvedValueOnce([]);
    // INSERT tagged template
    sqlMock.mockResolvedValueOnce([]);
    // Update bundle
    sqlMock.mockResolvedValueOnce([]);
    // Grant status check
    sqlMock.mockResolvedValueOnce([{ status: 'active', revoked_at: null }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/audit/offline-sync',
      headers: authHeader(),
      payload: {
        bundleId: 'bundle_TEST01',
        deviceId: 'dev-001',
        entries: validEntries,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.accepted).toBe(2);
    expect(body.data.rejected).toBe(0);
    expect(body.data.revocationStatus).toBe('valid');
    expect(body.data.newBundle).toBeNull();
  });

  it('rejects unknown bundleId', async () => {
    seedAuth();
    // Bundle lookup returns empty
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/audit/offline-sync',
      headers: authHeader(),
      payload: {
        bundleId: 'bundle_NONEXISTENT',
        entries: validEntries,
      },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
  });

  it('rejects empty entries array', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/audit/offline-sync',
      headers: authHeader(),
      payload: {
        bundleId: 'bundle_TEST01',
        entries: [],
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('rejects missing bundleId', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/audit/offline-sync',
      headers: authHeader(),
      payload: {
        entries: validEntries,
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('returns revoked status when grant is revoked', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([syncBundleRow()]);
    sqlMock.mockResolvedValueOnce([]); // lock bundle
    sqlMock.mockResolvedValueOnce([]); // last entry
    sqlMock.mockResolvedValueOnce([]); // existing sequences
    // tx(entryValues, ...) inner helper call
    sqlMock.mockResolvedValueOnce([]);
    // INSERT tagged template
    sqlMock.mockResolvedValueOnce([]);
    // Update bundle
    sqlMock.mockResolvedValueOnce([]);
    // Grant status check — revoked
    sqlMock.mockResolvedValueOnce([{ status: 'revoked', revoked_at: '2026-04-01T12:00:00Z' }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/audit/offline-sync',
      headers: authHeader(),
      payload: {
        bundleId: 'bundle_TEST01',
        entries: [validEntries[0]],
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.revocationStatus).toBe('revoked');
  });

  it('rejects a forged signature without persisting any entry', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([syncBundleRow()]);
    const forged = {
      ...validEntries[0]!,
      signature: '00'.repeat(64),
    };

    const res = await app.inject({
      method: 'POST',
      url: '/v1/audit/offline-sync',
      headers: authHeader(),
      payload: { bundleId: 'bundle_TEST01', entries: [forged] },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().errors[0].code).toBe('INVALID_SIGNATURE');
    expect(sqlMock.begin).not.toHaveBeenCalled();
  });

  it('accepts an idempotent retry without inserting duplicate rows', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([syncBundleRow()]);
    sqlMock.mockResolvedValueOnce([]); // lock bundle
    sqlMock.mockResolvedValueOnce([{ seq: 2, hash: validEntries[1]!.hash }]);
    sqlMock.mockResolvedValueOnce([
      { seq: 1, hash: validEntries[0]!.hash },
      { seq: 2, hash: validEntries[1]!.hash },
    ]);
    sqlMock.mockResolvedValueOnce([]); // update last_sync_at, +0 count
    sqlMock.mockResolvedValueOnce([{ status: 'active', revoked_at: null }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/audit/offline-sync',
      headers: authHeader(),
      payload: { bundleId: 'bundle_TEST01', entries: validEntries },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.accepted).toBe(2);
    const allSql = sqlMock.mock.calls.map((call) => (call[0] as TemplateStringsArray).join(' ')).join('\n');
    expect(allSql).not.toContain('INSERT INTO offline_audit_entries');
  });
});

// ─── GET /v1/consent-bundles/:bundleId/revocation-status ─────────────────────

describe('GET /v1/consent-bundles/:bundleId/revocation-status', () => {
  it('returns valid status', async () => {
    seedAuth();
    // Bundle + grant join
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_TEST01',
      status: 'active',
      revoked_at: null,
      revoked_by: null,
      grant_id: 'grnt_TEST01',
      checkpoint_at: '2026-04-06T10:00:00Z',
      grant_status: 'active',
    }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/consent-bundles/bundle_TEST01/revocation-status',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.bundleId).toBe('bundle_TEST01');
    expect(body.data.status).toBe('active');
    expect(body.data.revokedAt).toBeNull();
    expect(body.data.revokedBy).toBeNull();
    expect(body.data.grantRevoked).toBe(false);
    expect(body.data.checkpointAt).toBeTypeOf('number');
    expect(body.data.checkpointAt).toBeGreaterThan(1_000_000_000_000);
  });

  it('returns revoked status', async () => {
    seedAuth();
    const revokedAt = '2026-04-02T12:00:00Z';
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_TEST01',
      status: 'revoked',
      revoked_at: revokedAt,
      revoked_by: TEST_DEVELOPER.id,
      grant_id: 'grnt_TEST01',
      checkpoint_at: '2026-04-06T10:00:00Z',
      grant_status: 'revoked',
    }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/consent-bundles/bundle_TEST01/revocation-status',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.status).toBe('revoked');
    expect(body.data.revokedAt).toBe(revokedAt);
    expect(body.data.revokedBy).toBe(TEST_DEVELOPER.id);
    expect(body.data.grantRevoked).toBe(true);
  });

  it('returns 404 for non-existent bundle', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/consent-bundles/bundle_NONEXIST/revocation-status',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
  });
});

// ─── GET /v1/consent-bundles ─────────────────────────────────────────────────

describe('GET /v1/consent-bundles', () => {
  it('lists bundles for developer', async () => {
    seedAuth();
    // sql`` empty fragments for status, agentId, cursor conditionals
    sqlMock.mockResolvedValueOnce([]);
    sqlMock.mockResolvedValueOnce([]);
    sqlMock.mockResolvedValueOnce([]);
    // Main query result
    sqlMock.mockResolvedValueOnce([
      {
        id: 'bundle_001',
        agent_id: TEST_AGENT.id,
        grant_id: 'grnt_001',
        principal_id: 'user_123',
        scopes: ['read'],
        status: 'active',
        device_id: 'dev-001',
        device_platform: 'raspberry-pi',
        offline_expires_at: new Date('2026-04-06T10:00:00Z'),
        audit_entry_count: 5,
        last_sync_at: '2026-04-03T10:00:00Z',
        created_at: new Date('2026-04-01T10:00:00Z'),
      },
      {
        id: 'bundle_002',
        agent_id: TEST_AGENT.id,
        grant_id: 'grnt_002',
        principal_id: 'user_456',
        scopes: ['read', 'write'],
        status: 'revoked',
        device_id: null,
        device_platform: null,
        offline_expires_at: new Date('2026-04-05T10:00:00Z'),
        audit_entry_count: 0,
        last_sync_at: null,
        created_at: new Date('2026-03-30T10:00:00Z'),
      },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/consent-bundles',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { bundles: Array<Record<string, unknown>> };
    // Flat list envelope keyed by the collection name, like the other list routes;
    // each row carries `id` (not `bundleId`) because the portal reads `id`.
    expect(Object.keys(body)).toEqual(['bundles']);
    expect(body.bundles.map((row) => [row['id'], row['status'], row['devicePlatform']])).toEqual([
      ['bundle_001', 'active', 'raspberry-pi'],
      ['bundle_002', 'revoked', null],
    ]);
    for (const row of body.bundles) expect(row).not.toHaveProperty('bundleId');
  });

  it('filters by status', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/consent-bundles?status=active',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ bundles: [] });
  });

  it('filters by agentId', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: `/v1/consent-bundles?agentId=${TEST_AGENT.id}`,
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ bundles: [] });
  });
});

describe('GET /v1/consent-bundles/:bundleId', () => {
  it('returns a developer-owned bundle with the complete detail shape', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_001',
      agent_id: TEST_AGENT.id,
      grant_id: 'grnt_001',
      user_id: 'user_123',
      scopes: ['read'],
      status: 'active',
      device_id: 'dev-001',
      device_platform: 'raspberry-pi',
      offline_ttl: '48h',
      offline_expires_at: new Date('2027-04-06T10:00:00Z'),
      checkpoint_at: new Date('2027-04-04T10:00:00Z'),
      audit_entry_count: 2,
      last_sync_at: null,
      created_at: new Date('2027-04-04T10:00:00Z'),
      revoked_at: null,
    }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/consent-bundles/bundle_001',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: 'bundle_001',
      userId: 'user_123',
      offlineTTL: '48h',
      auditEntryCount: 2,
      revokedAt: null,
    });
  });

  it('does not expose another developer bundle', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/consent-bundles/bundle_other',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(404);
  });
});

describe('GET /v1/consent-bundles/:bundleId/audit', () => {
  it('returns synced audit entries for an owned bundle', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: 'bundle_001' }]);
    sqlMock.mockResolvedValueOnce([{
      id: 'oae_001',
      seq: 1,
      timestamp: new Date('2027-04-04T10:01:00Z'),
      action: 'read',
      agent_did: TEST_AGENT.did,
      grant_id: 'grnt_001',
      scopes: ['read'],
      result: 'allow',
      metadata: { source: 'offline' },
      prev_hash: '0',
      hash: 'abc',
      signature: 'sig',
      synced_at: new Date('2027-04-04T11:00:00Z'),
    }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/consent-bundles/bundle_001/audit',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().entries[0]).toMatchObject({
      id: 'oae_001',
      seq: 1,
      agentDID: TEST_AGENT.did,
      grantId: 'grnt_001',
    });
  });
});

describe('POST /v1/consent-bundles/:bundleId/refresh', () => {
  it('rotates keys and returns a persisted, usable grant token', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_001',
      agent_id: TEST_AGENT.id,
      grant_id: 'grnt_001',
      user_id: 'user_123',
      scopes: ['read'],
      offline_ttl: '48h',
      offline_expires_at: new Date(Date.now() + 3_600_000),
      status: 'active',
      agent_did: TEST_AGENT.did,
      grant_status: 'active',
    }]);
    sqlMock.mockResolvedValueOnce([]); // commerce Passport keys for JWKS snapshot
    sqlMock.mockResolvedValueOnce([]); // OACP issuer keys for JWKS snapshot
    sqlMock.mockResolvedValueOnce([{ id: 'bundle_001' }]); // guarded bundle update
    sqlMock.mockResolvedValueOnce([{ id: 'grnt_001' }]); // guarded grant update
    sqlMock.mockResolvedValueOnce([]); // insert grant token

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_001/refresh',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().grantToken).toBeTypeOf('string');
    expect(res.json().offlineAuditKey.privateKey).toContain('BEGIN PRIVATE KEY');
    expect(res.json().checkpointAt).toBeGreaterThan(1_000_000_000_000);
    expect(res.json().jwksSnapshot.validUntil).toBe(res.json().offlineExpiresAt);
    const allSql = sqlMock.mock.calls.map((call) => (call[0] as TemplateStringsArray).join(' ')).join('\n');
    expect(allSql).toContain('INSERT INTO grant_tokens');
    expect(sqlMock.begin).toHaveBeenCalledTimes(1);
  });

  it('refuses to revive an expired bundle', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_001',
      offline_ttl: '48h',
      offline_expires_at: new Date(Date.now() - 1),
      status: 'active',
      grant_status: 'active',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_001/refresh',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('BUNDLE_EXPIRED');
    expect(sqlMock.begin).not.toHaveBeenCalled();
  });

  it('rolls back when the bundle is revoked during refresh', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_001',
      agent_id: TEST_AGENT.id,
      grant_id: 'grnt_001',
      user_id: 'user_123',
      scopes: ['read'],
      offline_ttl: '48h',
      offline_expires_at: new Date(Date.now() + 3_600_000),
      status: 'active',
      agent_did: TEST_AGENT.did,
      grant_status: 'active',
    }]);
    sqlMock.mockResolvedValueOnce([]); // commerce Passport keys for JWKS snapshot
    sqlMock.mockResolvedValueOnce([]); // OACP issuer keys for JWKS snapshot
    sqlMock.mockResolvedValueOnce([]); // guarded update loses the revoke race

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_001/refresh',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('BUNDLE_INACTIVE');
    const allSql = sqlMock.mock.calls.map((call) => (call[0] as TemplateStringsArray).join(' ')).join('\n');
    expect(allSql).not.toContain('INSERT INTO grant_tokens');
  });
});

// ─── POST /v1/consent-bundles/:bundleId/revoke ───────────────────────────────

describe('POST /v1/consent-bundles/:bundleId/revoke', () => {
  it('revokes a bundle', async () => {
    seedAuth();
    // Bundle lookup
    sqlMock.mockResolvedValueOnce([{ id: 'bundle_TEST01', status: 'active', grant_id: 'grnt_TEST01' }]);
    // Update bundle
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_TEST01/revoke',
      headers: authHeader(),
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.bundleId).toBe('bundle_TEST01');
    expect(body.data.status).toBe('revoked');
    expect(body.data.revokedAt).toBeDefined();
  });

  it('revokes bundle and underlying grant', async () => {
    seedAuth();
    // Bundle lookup
    sqlMock.mockResolvedValueOnce([{ id: 'bundle_TEST01', status: 'active', grant_id: 'grnt_TEST01' }]);
    // Update bundle
    sqlMock.mockResolvedValueOnce([]);
    // Update grant
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_TEST01/revoke',
      headers: authHeader(),
      payload: { revokeGrant: true },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('revoked');
  });

  it('returns 404 for non-existent bundle', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_NONEXIST/revoke',
      headers: authHeader(),
      payload: {},
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
  });

  it('handles already-revoked bundle', async () => {
    seedAuth();
    // Bundle lookup — already revoked
    sqlMock.mockResolvedValueOnce([{ id: 'bundle_TEST01', status: 'revoked', grant_id: 'grnt_TEST01' }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_TEST01/revoke',
      headers: authHeader(),
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('revoked');
  });
});

describe('Consent bundle hardening regressions (C-05)', () => {
  let c05App: FastifyInstance;

  beforeAll(async () => {
    c05App = await buildTestApp();
  });

  it('denies bundle creation when a tenant policy matches with deny effect', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: TEST_AGENT.id, did: TEST_AGENT.did, scopes: ['read'], key_thumbprint: null }]);
    sqlMock.mockResolvedValueOnce([{
      id: 'pol_CB_DENY',
      name: 'deny-offline-read',
      effect: 'deny',
      priority: 100,
      agent_id: TEST_AGENT.id,
      principal_id: null,
      scopes: ['read'],
      time_of_day_start: null,
      time_of_day_end: null,
    }]);

    const res = await c05App.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: { agentId: TEST_AGENT.id, userId: 'user_123', scopes: ['read'] },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'POLICY_DENIED' });
  });

  it('requires an existing grantId when CONSENT_BUNDLES_REQUIRE_EXISTING_GRANT=true', async () => {
    vi.stubEnv('CONSENT_BUNDLES_REQUIRE_EXISTING_GRANT', 'true');
    try {
      seedAuth();
      sqlMock.mockResolvedValueOnce([{ id: TEST_AGENT.id, did: TEST_AGENT.did, scopes: ['read'], key_thumbprint: null }]);

      const res = await c05App.inject({
        method: 'POST',
        url: '/v1/consent-bundles',
        headers: authHeader(),
        payload: { agentId: TEST_AGENT.id, userId: 'user_123', scopes: ['read'] },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'GRANT_REQUIRED' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('binds cnf.jkt and aud onto created consent bundle grant tokens', async () => {
    const { decodeJwt } = await import('jose');
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: TEST_AGENT.id,
      did: TEST_AGENT.did,
      scopes: ['read'],
      key_thumbprint: 'jkt_AGENT_THUMBPRINT_01',
      resource_servers: ['https://merchant.example'],
    }]);
    sqlMock.mockResolvedValueOnce([]); // policies
    sqlMock.mockResolvedValueOnce([{ plan: 'pro', status: 'active' }]); // subscription
    sqlMock.mockResolvedValueOnce([{ count: 0 }]); // grant count
    sqlMock.mockResolvedValueOnce([]); // INSERT grants
    sqlMock.mockResolvedValueOnce([]); // INSERT grant_tokens
    sqlMock.mockResolvedValueOnce([]); // INSERT consent_bundles

    const res = await c05App.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: ['read'],
        audience: 'https://merchant.example',
      },
    });

    expect(res.statusCode).toBe(201);
    const claims = decodeJwt(res.json().data.grantToken);
    expect(claims['cnf']).toEqual({ jkt: 'jkt_AGENT_THUMBPRINT_01' });
    expect(claims['aud']).toBe('https://merchant.example');
  });

  it('reports suspended grants as revoked on revocation-status and blocks refresh for inactive agents', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_SUSP01',
      status: 'active',
      revoked_at: null,
      revoked_by: null,
      grant_id: 'grnt_SUSP01',
      checkpoint_at: new Date().toISOString(),
      grant_status: 'suspended',
    }]);
    const statusRes = await c05App.inject({
      method: 'GET',
      url: '/v1/consent-bundles/bundle_SUSP01/revocation-status',
      headers: authHeader(),
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().data).toMatchObject({ grantRevoked: true, grantStatus: 'suspended' });

    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_INACT01',
      agent_id: TEST_AGENT.id,
      grant_id: 'grnt_INACT01',
      user_id: 'user_123',
      scopes: ['read'],
      offline_ttl: '24h',
      offline_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      status: 'active',
      agent_did: TEST_AGENT.did,
      agent_status: 'suspended',
      key_thumbprint: null,
      grant_status: 'active',
      grant_audience: null,
    }]);
    const refreshRes = await c05App.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_INACT01/refresh',
      headers: authHeader(),
    });
    expect(refreshRes.statusCode).toBe(409);
    expect(refreshRes.json()).toMatchObject({ code: 'AGENT_INACTIVE' });
  });
});

describe('Consent bundle Wave 0 regressions (GX-C1)', () => {
  let gxC1App: FastifyInstance;

  beforeAll(async () => {
    gxC1App = await buildTestApp();
  });

  it('preserves delegation_depth, parent_grant_id, actor_chain, and authorization_details on bundle creation from an existing grant', async () => {
    const { decodeJwt } = await import('jose');
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: TEST_AGENT.id,
      did: TEST_AGENT.did,
      scopes: ['read'],
      key_thumbprint: 'jkt_AGENT_01',
    }]);
    sqlMock.mockResolvedValueOnce([]); // policies
    sqlMock.mockResolvedValueOnce([{
      id: 'grnt_DELEGATED_01',
      scopes: ['read'],
      expires_at: new Date(Date.now() + 2 * 3_600_000).toISOString(),
      audience: 'https://merchant.example',
      delegation_depth: 2,
      parent_grant_id: 'grnt_PARENT_01',
      parent_agent_did: 'did:grantex:ag_PARENT',
      actor_chain: { sub: 'did:grantex:ag_PARENT', act: { sub: 'did:grantex:ag_ROOT' } },
      authorization_details: [{ type: 'urn:grantex:tools:v1', tools: ['read_invoice'] }],
      agent_key_thumbprint: 'jkt_GRANT_01',
      fido_evidence: null,
    }]);
    sqlMock.mockResolvedValueOnce([]); // JWKS commerce keys
    sqlMock.mockResolvedValueOnce([]); // JWKS OACP keys
    sqlMock.mockResolvedValueOnce([{ id: 'grnt_DELEGATED_01' }]); // FOR SHARE lock
    sqlMock.mockResolvedValueOnce([]); // INSERT grant_tokens
    sqlMock.mockResolvedValueOnce([]); // INSERT consent_bundles

    const res = await gxC1App.inject({
      method: 'POST',
      url: '/v1/consent-bundles',
      headers: authHeader(),
      payload: {
        agentId: TEST_AGENT.id,
        userId: 'user_123',
        scopes: ['read'],
        grantId: 'grnt_DELEGATED_01',
        offlineTTL: '48h',
      },
    });

    expect(res.statusCode).toBe(201);
    const claims = decodeJwt(res.json().data.grantToken) as Record<string, unknown>;
    const grantClaim = claims['urn:grantex:grant'] as Record<string, unknown>;
    expect(grantClaim['delegation_depth']).toBe(2);
    expect(grantClaim['parent_grant_id']).toBe('grnt_PARENT_01');
    expect(claims['act']).toEqual({ sub: 'did:grantex:ag_PARENT', act: { sub: 'did:grantex:ag_ROOT' } });
    expect(claims['authorization_details']).toEqual([{ type: 'urn:grantex:tools:v1', tools: ['read_invoice'] }]);
    expect(claims['cnf']).toEqual({ jkt: 'jkt_GRANT_01' });
  });

  it('caps refreshed bundle expiry at underlying grant_expires_at, never extends grants.expires_at, and preserves delegation/RFC9396 claims', async () => {
    const { decodeJwt } = await import('jose');
    const grantExpiry = new Date(Date.now() + 900_000); // 15 minutes remaining on original grant
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_CAP01',
      agent_id: TEST_AGENT.id,
      grant_id: 'grnt_CAP01',
      user_id: 'user_123',
      scopes: ['read'],
      offline_ttl: '168h',
      offline_expires_at: new Date(Date.now() + 300_000).toISOString(),
      status: 'active',
      agent_did: TEST_AGENT.did,
      agent_status: 'active',
      key_thumbprint: 'jkt_AGENT_02',
      grant_status: 'active',
      grant_audience: 'https://merchant.example',
      grant_expires_at: grantExpiry.toISOString(),
      delegation_depth: 3,
      parent_grant_id: 'grnt_PARENT_02',
      parent_agent_did: 'did:grantex:ag_PARENT2',
      actor_chain: { sub: 'did:grantex:ag_PARENT2' },
      grant_authorization_details: [{ type: 'urn:grantex:tools:v1', max_calls: 5 }],
      grant_key_thumbprint: 'jkt_GRANT_02',
      fido_evidence: null,
    }]);
    sqlMock.mockResolvedValueOnce([]); // JWKS commerce keys
    sqlMock.mockResolvedValueOnce([]); // JWKS OACP keys
    sqlMock.mockResolvedValueOnce([{ id: 'bundle_CAP01' }]); // UPDATE consent_bundles
    sqlMock.mockResolvedValueOnce([{ id: 'grnt_CAP01' }]); // SELECT grants FOR SHARE
    sqlMock.mockResolvedValueOnce([]); // INSERT grant_tokens

    const res = await gxC1App.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_CAP01/refresh',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(new Date(body.offlineExpiresAt).getTime()).toBeLessThanOrEqual(grantExpiry.getTime());

    const claims = decodeJwt(body.grantToken) as Record<string, unknown>;
    const grantClaim = claims['urn:grantex:grant'] as Record<string, unknown>;
    expect(grantClaim['delegation_depth']).toBe(3);
    expect(grantClaim['parent_grant_id']).toBe('grnt_PARENT_02');
    expect(claims['act']).toEqual({ sub: 'did:grantex:ag_PARENT2' });
    expect(claims['authorization_details']).toEqual([{ type: 'urn:grantex:tools:v1', max_calls: 5 }]);
    expect(claims['exp']).toBeLessThanOrEqual(Math.floor(grantExpiry.getTime() / 1000));

    const allSql = sqlMock.mock.calls.map((call) => (call[0] as TemplateStringsArray).join(' ')).join('\n');
    expect(allSql).not.toContain('UPDATE grants');
    expect(allSql).toContain('FOR SHARE');
  });

  it('refuses to refresh a bundle whose underlying grant has already expired', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bundle_EXP01',
      agent_id: TEST_AGENT.id,
      grant_id: 'grnt_EXP01',
      user_id: 'user_123',
      scopes: ['read'],
      offline_ttl: '48h',
      offline_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      status: 'active',
      agent_did: TEST_AGENT.did,
      agent_status: 'active',
      grant_status: 'active',
      grant_expires_at: new Date(Date.now() - 10_000).toISOString(),
    }]);

    const res = await gxC1App.inject({
      method: 'POST',
      url: '/v1/consent-bundles/bundle_EXP01/refresh',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'GRANT_EXPIRED' });
  });
});


