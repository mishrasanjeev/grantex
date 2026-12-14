import { describe, it, expect, beforeAll, vi } from 'vitest';
import { buildTestApp, seedAuth, authHeader, sqlMock, TEST_DEVELOPER } from './helpers.js';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

// ---------------------------------------------------------------
// POST /v1/webauthn/register/options
// ---------------------------------------------------------------
describe('POST /v1/webauthn/register/options', () => {
  it('returns 400 when principalId is missing', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/register/options',
      headers: authHeader(),
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('returns registration options and challengeId', async () => {
    seedAuth();
    // Existing credentials query
    sqlMock.mockResolvedValueOnce([]);
    // Insert challenge
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/register/options',
      headers: authHeader(),
      payload: { principalId: 'user_123' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.challengeId).toBeDefined();
    expect(body.publicKey).toBeDefined();
    expect(body.publicKey.challenge).toBeDefined();
  });

  it('requires auth (returns 401 without API key)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/register/options',
      payload: { principalId: 'user_123' },
    });

    expect(res.statusCode).toBe(401);
  });

  it('passes existing credentials to generateRegOptions for exclusion', async () => {
    seedAuth();
    // Return existing credentials
    sqlMock.mockResolvedValueOnce([{
      credential_id: 'existingCredId',
      public_key: 'existingPK',
      counter: 5,
      transports: ['usb', 'ble'],
    }]);
    // Insert challenge
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/register/options',
      headers: authHeader(),
      payload: { principalId: 'user_with_cred' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().challengeId).toBeDefined();
  });
});

// ---------------------------------------------------------------
// POST /v1/webauthn/register/verify
// ---------------------------------------------------------------
describe('POST /v1/webauthn/register/verify', () => {
  it('returns 400 when challengeId is missing', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/register/verify',
      headers: authHeader(),
      payload: { response: {} },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('returns 400 when response is missing', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/register/verify',
      headers: authHeader(),
      payload: { challengeId: 'wac_test' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('returns 400 for invalid/expired challenge', async () => {
    seedAuth();
    // Challenge lookup returns empty
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/register/verify',
      headers: authHeader(),
      payload: {
        challengeId: 'wac_nonexistent',
        response: { id: 'test', rawId: 'test', type: 'public-key', response: { clientDataJSON: '', attestationObject: '' }, clientExtensionResults: {} },
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('Invalid or expired challenge');
  });

  it('creates credential on successful registration', async () => {
    seedAuth();
    // Atomically claim challenge
    sqlMock.mockResolvedValueOnce([{ challenge: 'mock-challenge', principal_id: 'user_123' }]);
    // Insert credential
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/register/verify',
      headers: authHeader(),
      payload: {
        challengeId: 'wac_test',
        response: { id: 'test', rawId: 'test', type: 'public-key', response: { clientDataJSON: '', attestationObject: '' }, clientExtensionResults: {} },
        deviceName: 'My YubiKey',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.id).toMatch(/^cred_/);
    expect(body.principalId).toBe('user_123');
    expect(body.deviceName).toBe('My YubiKey');
    expect(body.backedUp).toBe(true);

    const claimSql = (sqlMock.mock.calls[1]?.[0] as TemplateStringsArray).join(' ');
    expect(claimSql).toContain('UPDATE webauthn_challenges');
    expect(claimSql).toContain('consumed = FALSE');
  });
});

// ---------------------------------------------------------------
// GET /v1/webauthn/credentials
// ---------------------------------------------------------------
describe('GET /v1/webauthn/credentials', () => {
  it('returns 400 when principalId is missing', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'GET',
      url: '/v1/webauthn/credentials',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('returns empty credentials list', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/webauthn/credentials?principalId=user_123',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().credentials).toEqual([]);
  });

  it('returns credentials for a principal', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([
      {
        id: 'cred_1',
        principal_id: 'user_123',
        device_name: 'My YubiKey',
        backed_up: true,
        transports: ['usb'],
        created_at: '2026-03-08T00:00:00Z',
        last_used_at: null,
      },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/webauthn/credentials?principalId=user_123',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const creds = res.json().credentials;
    expect(creds).toHaveLength(1);
    expect(creds[0].id).toBe('cred_1');
    expect(creds[0].deviceName).toBe('My YubiKey');
    expect(creds[0].backedUp).toBe(true);
    expect(creds[0].transports).toEqual(['usb']);
  });
});

// ---------------------------------------------------------------
// DELETE /v1/webauthn/credentials/:id
// ---------------------------------------------------------------
describe('DELETE /v1/webauthn/credentials/:id', () => {
  it('deletes a credential', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: 'cred_1' }]);

    const res = await app.inject({
      method: 'DELETE',
      url: '/v1/webauthn/credentials/cred_1',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(204);
  });

  it('returns 404 for unknown credential', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'DELETE',
      url: '/v1/webauthn/credentials/cred_nonexistent',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
  });
});

// ---------------------------------------------------------------
// POST /v1/webauthn/assert/options (public)
// ---------------------------------------------------------------
describe('POST /v1/webauthn/assert/options', () => {
  it('returns 400 when authRequestId is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('returns 404 for unknown auth request', async () => {
    // Auth request lookup
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_nonexistent' },
    });

    expect(res.statusCode).toBe(404);
  });

  it('returns 400 when FIDO is not required for a sandbox developer', async () => {
    // Auth request lookup - sandbox requests do not need FIDO.
    sqlMock.mockResolvedValueOnce([{
      principal_id: 'user_123',
      developer_id: 'dev_TEST',
      fido_required: false,
      mode: 'sandbox',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_test' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('Passkey verification is not required');
  });

  it('returns 400 when principal has no FIDO credentials', async () => {
    // Auth request lookup - fido_required is true
    sqlMock.mockResolvedValueOnce([{
      principal_id: 'user_123',
      developer_id: 'dev_TEST',
      fido_required: true,
      mode: 'live',
    }]);
    // Credentials lookup — empty
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_test' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('No FIDO credentials');
  });

  it('requires a principal selection when PAR did not include a login hint', async () => {
    sqlMock.mockResolvedValueOnce([{
      principal_id: '',
      developer_id: 'dev_TEST',
      fido_required: true,
      mode: 'live',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_test' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('principalId is required');
  });

  it('defers binding auth_requests.principal_id until assertion verification when PAR omitted login_hint', async () => {
    sqlMock.mockResolvedValueOnce([{
      principal_id: '',
      developer_id: 'dev_TEST',
      fido_required: true,
      mode: 'live',
    }]);
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_test', principalId: 'user_123' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('No FIDO credentials');
    expect(sqlMock.mock.calls.map((call) => String(call[0])).join('\n')).not.toContain('SET principal_id =');
  });

  it('rejects invalid action values and enforces action when WEBAUTHN_REQUIRE_ACTION_BINDING=true', async () => {
    const invalid = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_test', action: 'invalid' },
    });
    expect(invalid.statusCode).toBe(400);

    vi.stubEnv('WEBAUTHN_REQUIRE_ACTION_BINDING', 'true');
    try {
      const missing = await app.inject({
        method: 'POST',
        url: '/v1/webauthn/assert/options',
        payload: { authRequestId: 'areq_test' },
      });
      expect(missing.statusCode).toBe(400);
      expect(missing.json().message).toContain('action');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('returns assertion options when FIDO is required and credentials exist', async () => {
    // Auth request lookup
    sqlMock.mockResolvedValueOnce([{
      principal_id: 'user_123',
      developer_id: 'dev_TEST',
      fido_required: true,
      mode: 'live',
    }]);
    // Credentials lookup
    sqlMock.mockResolvedValueOnce([{
      credential_id: 'bW9jay1jcmVk',
      public_key: 'AQIDBA',
      counter: 5,
      transports: ['internal'],
    }]);
    // Insert challenge
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_test' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.challengeId).toBeDefined();
    expect(body.publicKey).toBeDefined();
    expect(body.publicKey.challenge).toBeDefined();
  });

  it('requires a registered principal passkey for every live request', async () => {
    // Auth request lookup
    sqlMock.mockResolvedValueOnce([{
      principal_id: 'user_123',
      developer_id: 'dev_TEST',
      fido_required: false,
      mode: 'live',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_test' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('No FIDO credentials registered');
  });

  it('does not require auth (public endpoint)', async () => {
    // Auth request lookup — no match
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/options',
      payload: { authRequestId: 'areq_test' },
    });

    // Should get 404 (not found), not 401 (unauthorized)
    expect(res.statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------
// POST /v1/webauthn/assert/verify (public)
// ---------------------------------------------------------------
describe('POST /v1/webauthn/assert/verify', () => {
  it('returns 400 when challengeId is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/verify',
      payload: { response: {} },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 for invalid/expired challenge', async () => {
    // Challenge lookup — empty
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/verify',
      payload: {
        challengeId: 'wac_expired',
        response: { id: 'cred-id', rawId: 'cred-id', type: 'public-key', response: { clientDataJSON: '', authenticatorData: '', signature: '' }, clientExtensionResults: {} },
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('Invalid or expired challenge');
  });

  it('returns verified: true on successful assertion', async () => {
    // Atomically claim challenge
    sqlMock.mockResolvedValueOnce([{
      challenge: 'mock-auth-challenge',
      principal_id: 'user_123',
      developer_id: 'dev_TEST',
      auth_request_id: 'areq_test',
    }]);
    // Credential lookup
    sqlMock.mockResolvedValueOnce([{
      id: 'cred_1',
      credential_id: 'bW9jay1jcmVk',
      public_key: 'AQIDBA',
      counter: 5,
      transports: ['internal'],
    }]);
    // Conditional counter update
    sqlMock.mockResolvedValueOnce([{ id: 'cred_1' }]);
    // Persist the verified assertion on the pending authorization request.
    sqlMock.mockResolvedValueOnce([{ id: 'areq_test' }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/verify',
      payload: {
        challengeId: 'wac_test',
        response: { id: 'bW9jay1jcmVk', rawId: 'bW9jay1jcmVk', type: 'public-key', response: { clientDataJSON: '', authenticatorData: '', signature: '' }, clientExtensionResults: {} },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().verified).toBe(true);

    const claimSql = (sqlMock.mock.calls[0]?.[0] as TemplateStringsArray).join(' ');
    expect(claimSql).toContain('UPDATE webauthn_challenges');
    expect(claimSql).toContain('consumed = FALSE');
    const evidenceUpdate = sqlMock.mock.calls.find(([strings]) =>
      (strings as TemplateStringsArray).join(' ').includes('SET fido_verified = TRUE, fido_evidence'));
    expect(evidenceUpdate).toBeDefined();
    const evidence = evidenceUpdate![1] as Record<string, unknown>;
    expect(evidence['authRequestId']).toBe('areq_test');
    expect(evidence['credentialId']).toBe('bW9jay1jcmVk');
    expect(evidence['digest']).toMatch(/^[a-f0-9]{64}$/);
  });

  it('binds a deny assertion to fido_verified_action = deny, binds late-bound principal_id, and returns a single-use consentProof', async () => {
    sqlMock.mockResolvedValueOnce([{
      challenge: 'mock-auth-challenge',
      principal_id: 'user_123',
      developer_id: 'dev_TEST',
      auth_request_id: 'areq_test',
      action: 'deny',
      principal_late_bound: true,
    }]);
    sqlMock.mockResolvedValueOnce([{
      id: 'cred_1',
      credential_id: 'bW9jay1jcmVk',
      public_key: 'AQIDBA',
      counter: 5,
      transports: ['internal'],
    }]);
    sqlMock.mockResolvedValueOnce([{ id: 'cred_1' }]);
    sqlMock.mockResolvedValueOnce([{ id: 'areq_test' }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/verify',
      payload: {
        challengeId: 'wac_deny',
        response: { id: 'bW9jay1jcmVk', rawId: 'bW9jay1jcmVk', type: 'public-key', response: { clientDataJSON: '', authenticatorData: '', signature: '' }, clientExtensionResults: {} },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.verified).toBe(true);
    expect(body.action).toBe('deny');
    expect(typeof body.consentProof).toBe('string');
    expect(body.consentProof.length).toBeGreaterThanOrEqual(32);

    const updateSql = (sqlMock.mock.calls[3]?.[0] as TemplateStringsArray).join(' ');
    expect(updateSql).toContain('fido_verified = TRUE');
    expect(updateSql).toContain("principal_id = CASE WHEN principal_id = ''");
    expect(updateSql).toContain("fido_verified_action = 'deny'");
    expect(updateSql).toContain('fido_proof_hash =');
    expect(updateSql).not.toContain('fido_evidence');
  });

  it('re-evaluates policies for late-bound PAR principals and denies when a principal policy rejects', async () => {
    sqlMock.mockResolvedValueOnce([{
      challenge: 'mock-auth-challenge',
      principal_id: 'blocked_user',
      developer_id: 'dev_TEST',
      auth_request_id: 'areq_par',
      action: 'approve',
      principal_late_bound: true,
    }]);
    sqlMock.mockResolvedValueOnce([{
      id: 'cred_1',
      credential_id: 'bW9jay1jcmVk',
      public_key: 'AQIDBA',
      counter: 5,
      transports: ['internal'],
    }]);
    sqlMock.mockResolvedValueOnce([{ id: 'cred_1' }]);
    // Pending auth_request lookup for late-bound policy check
    sqlMock.mockResolvedValueOnce([{ agent_id: 'ag_1', scopes: ['payments:write'] }]);
    // Builtin policy backend queries policies for developer_id
    sqlMock.mockResolvedValueOnce([{
      id: 'pol_deny',
      name: 'Deny blocked_user',
      effect: 'deny',
      priority: 100,
      agent_id: null,
      principal_id: 'blocked_user',
      scopes: null,
      time_of_day_start: null,
      time_of_day_end: null,
    }]);
    // Mark auth_request denied
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/verify',
      payload: {
        challengeId: 'wac_late',
        response: { id: 'bW9jay1jcmVk', rawId: 'bW9jay1jcmVk', type: 'public-key', response: { clientDataJSON: '', authenticatorData: '', signature: '' }, clientExtensionResults: {} },
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('POLICY_DENIED');
    const allSql = sqlMock.mock.calls.map(([strings]) => (strings as TemplateStringsArray).join(' ')).join('\n');
    expect(allSql).not.toContain('fido_verified = TRUE');
  });

  it('returns 400 instead of 500 when verifyAuthResponse throws on malformed input', async () => {
    const webauthnMod = await import('../src/lib/webauthn.js');
    vi.mocked(webauthnMod.verifyAuthResponse).mockRejectedValueOnce(new Error('Unexpected end of JSON input'));
    sqlMock.mockResolvedValueOnce([{
      challenge: 'mock-auth-challenge',
      principal_id: 'user_123',
      developer_id: 'dev_TEST',
      auth_request_id: 'areq_test',
    }]);
    sqlMock.mockResolvedValueOnce([{
      id: 'cred_1',
      credential_id: 'bW9jay1jcmVk',
      public_key: 'AQIDBA',
      counter: 5,
      transports: ['internal'],
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/verify',
      payload: {
        challengeId: 'wac_malformed',
        response: { id: 'bW9jay1jcmVk', rawId: 'bW9jay1jcmVk', type: 'public-key', response: { clientDataJSON: '!!!', authenticatorData: '!!!', signature: '!!!' }, clientExtensionResults: {} },
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('marks consent verified without exporting assertion data when the rollout flag is off', async () => {
    vi.stubEnv('PORTABLE_WEBAUTHN_EVIDENCE_ENABLED', 'false');
    try {
      sqlMock.mockResolvedValueOnce([{
        challenge: 'mock-auth-challenge', principal_id: 'user_123',
        developer_id: 'dev_TEST', auth_request_id: 'areq_test',
      }]);
      sqlMock.mockResolvedValueOnce([{
        id: 'cred_1', credential_id: 'bW9jay1jcmVk', public_key: 'AQIDBA',
        counter: 5, transports: ['internal'],
      }]);
      sqlMock.mockResolvedValueOnce([{ id: 'cred_1' }]);
      sqlMock.mockResolvedValueOnce([{ id: 'areq_test' }]);
      const res = await app.inject({
        method: 'POST', url: '/v1/webauthn/assert/verify',
        payload: {
          challengeId: 'wac_test',
          response: { id: 'bW9jay1jcmVk', rawId: 'bW9jay1jcmVk', type: 'public-key', response: { clientDataJSON: '', authenticatorData: '', signature: '' }, clientExtensionResults: {} },
        },
      });
      expect(res.statusCode).toBe(200);
      const update = sqlMock.mock.calls.find(([strings]) =>
        (strings as TemplateStringsArray).join(' ').includes('SET fido_verified = TRUE'));
      expect((update![0] as TemplateStringsArray).join(' ')).not.toContain('fido_evidence');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('does not report success when the authorization request is no longer pending', async () => {
    sqlMock.mockResolvedValueOnce([{
      challenge: 'mock-auth-challenge', principal_id: 'user_123',
      developer_id: 'dev_TEST', auth_request_id: 'areq_test',
    }]);
    sqlMock.mockResolvedValueOnce([{
      id: 'cred_1', credential_id: 'bW9jay1jcmVk', public_key: 'AQIDBA',
      counter: 5, transports: ['internal'],
    }]);
    sqlMock.mockResolvedValueOnce([{ id: 'cred_1' }]);
    sqlMock.mockResolvedValueOnce([]);
    const res = await app.inject({
      method: 'POST', url: '/v1/webauthn/assert/verify',
      payload: {
        challengeId: 'wac_test',
        response: { id: 'bW9jay1jcmVk', rawId: 'bW9jay1jcmVk', type: 'public-key', response: { clientDataJSON: '', authenticatorData: '', signature: '' }, clientExtensionResults: {} },
      },
    });
    expect(res.statusCode).toBe(410);
  });

  it('rejects an assertion when its credential counter changed concurrently', async () => {
    sqlMock.mockResolvedValueOnce([{
      challenge: 'mock-auth-challenge',
      principal_id: 'user_123',
      developer_id: 'dev_TEST',
      auth_request_id: 'areq_test',
    }]);
    sqlMock.mockResolvedValueOnce([{
      id: 'cred_1',
      credential_id: 'bW9jay1jcmVk',
      public_key: 'AQIDBA',
      counter: 5,
      transports: ['internal'],
    }]);
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webauthn/assert/verify',
      payload: {
        challengeId: 'wac_test',
        response: { id: 'bW9jay1jcmVk', rawId: 'bW9jay1jcmVk', type: 'public-key', response: { clientDataJSON: '', authenticatorData: '', signature: '' }, clientExtensionResults: {} },
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('counter changed');
  });
});

// ---------------------------------------------------------------
// PATCH /v1/me (FIDO settings)
// ---------------------------------------------------------------
describe('PATCH /v1/me', () => {
  it('returns 400 when no fields provided', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      headers: authHeader(),
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('updates fidoRequired', async () => {
    seedAuth();
    // Update query
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      headers: authHeader(),
      payload: { fidoRequired: true },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().updated).toBe(true);
  });

  it('updates fidoRpName', async () => {
    seedAuth();
    // Update query
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      headers: authHeader(),
      payload: { fidoRpName: 'My App' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().updated).toBe(true);
  });

  it('updates both fields at once', async () => {
    seedAuth();
    // Update query
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      headers: authHeader(),
      payload: { fidoRequired: true, fidoRpName: 'My App' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().updated).toBe(true);
  });

  it('requires auth', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      payload: { fidoRequired: true },
    });

    expect(res.statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------
// Consent FIDO enforcement
// ---------------------------------------------------------------
describe('POST /v1/consent/:id/approve (FIDO enforcement)', () => {
  it('returns 403 when FIDO required but not verified', async () => {
    // UPDATE returns no rows (FIDO gate blocks it)
    sqlMock.mockResolvedValueOnce([]);
    // Follow-up FIDO check query
    sqlMock.mockResolvedValueOnce([{
      fido_required: true,
      fido_verified: false,
      status: 'pending',
      expires_at: new Date(Date.now() + 86400_000).toISOString(),
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent/areq_test/approve',
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('FIDO_REQUIRED');
  });

  it('allows approval for sandbox requests without FIDO', async () => {
    // UPDATE succeeds (sandbox mode satisfies the consent decision gate)
    sqlMock.mockResolvedValueOnce([{ id: 'areq_test', code: 'TESTCODE', redirect_uri: null, state: null }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent/areq_test/approve',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().code).toBeDefined();
  });

  it('allows approval when FIDO required and verified', async () => {
    // UPDATE succeeds (fido_verified=TRUE satisfies the WHERE clause)
    sqlMock.mockResolvedValueOnce([{ id: 'areq_test', code: 'TESTCODE', redirect_uri: null, state: null }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/consent/areq_test/approve',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().code).toBeDefined();
  });
});
