import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { authHeader, buildTestApp, sqlMock } from './helpers.js';
import { seedCommerceContext, TEST_COMMERCE_TENANT_ID } from './commerce-helpers.js';
import {
  MockPaymentProvider,
  PluralPaymentProvider,
  isPaymentProviderError,
} from '../src/lib/commerce/payment-providers/index.js';
import {
  assertPaymentStatusTransition,
  canTransitionPaymentStatus,
} from '../src/lib/commerce/payment-state.js';
import {
  beginCommerceIdempotency,
  hashRequestBody,
} from '../src/lib/commerce/idempotency.js';
import { setSafeFetchForTests, validateOutboundUrl } from '../src/lib/url-security.js';

let app: FastifyInstance;

const MERCHANT = 'mch_PAYFOUND';
const CREDENTIAL = 'cpc_PAYFOUND';
const RAW_SECRET = 'raw-provider-secret-123';
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const OPENAPI_PATH = join(TEST_DIR, '..', '..', '..', 'docs', 'api', 'grantex-commerce-v1.openapi.yaml');

beforeAll(async () => {
  app = await buildTestApp();
});

beforeEach(() => {
  setSafeFetchForTests(async (url, init, policy) => {
    validateOutboundUrl(url, policy);
    return fetch(url, init);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSafeFetchForTests(null);
});

function credentialRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: CREDENTIAL,
    tenant_id: TEST_COMMERCE_TENANT_ID,
    merchant_id: MERCHANT,
    provider_key: 'mock',
    environment: 'sandbox',
    credential_ref: 'cref_TEST',
    secret_version: 1,
    status: 'pending',
    last_validated_at: null,
    last_validation_error: null,
    capabilities: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    rotated_at: null,
    ...overrides,
  };
}

function createPayload(secret: string = RAW_SECRET): Record<string, unknown> {
  return {
    merchant_id: MERCHANT,
    provider_key: 'mock',
    environment: 'sandbox',
    credential_payload: {
      api_key: secret,
      merchant_ref: 'mock-merchant',
    },
  };
}

function flattenedSqlCalls(): string {
  return JSON.stringify(sqlMock.mock.calls);
}

describe('Payment provider adapters', () => {
  it('MockPaymentProvider creates deterministic payment intents', async () => {
    const provider = new MockPaymentProvider();
    const result = await provider.createPaymentIntent({
      tenant_id: TEST_COMMERCE_TENANT_ID,
      merchant_id: MERCHANT,
      agent_id: 'cag_TEST',
      payment_intent_id: 'cpi_TEST',
      cart_id: 'cart_TEST',
      passport_jti: 'cpsp_TEST',
      amount: { amount_minor_units: 1234, currency: 'INR' },
      line_items_snapshot: [],
      idempotency_key: 'idem_TEST',
      environment: 'sandbox',
      metadata: {},
    });

    expect(result).toMatchObject({
      provider_payment_id: 'mock_pay_cpi_TEST',
      provider_order_id: 'mock_order_cpi_TEST',
      status: 'authorized',
      raw_status: 'mock_authorized',
    });
  });

  it('MockPaymentProvider normalizes decline and timeout paths', async () => {
    const provider = new MockPaymentProvider();
    await expect(provider.createPaymentIntent({
      tenant_id: TEST_COMMERCE_TENANT_ID,
      merchant_id: MERCHANT,
      agent_id: 'cag_TEST',
      payment_intent_id: 'cpi_DECLINE',
      cart_id: 'cart_TEST',
      passport_jti: 'cpsp_TEST',
      amount: { amount_minor_units: 1234, currency: 'INR' },
      line_items_snapshot: [],
      idempotency_key: 'idem_TEST',
      environment: 'sandbox',
      metadata: { mock_outcome: 'decline' },
    })).rejects.toSatisfy((err: unknown) =>
      isPaymentProviderError(err)
      && err.normalized.code === 'payment_declined'
      && err.normalized.retryable === false);

    await expect(provider.createPaymentIntent({
      tenant_id: TEST_COMMERCE_TENANT_ID,
      merchant_id: MERCHANT,
      agent_id: 'cag_TEST',
      payment_intent_id: 'cpi_TIMEOUT',
      cart_id: 'cart_TEST',
      passport_jti: 'cpsp_TEST',
      amount: { amount_minor_units: 1234, currency: 'INR' },
      line_items_snapshot: [],
      idempotency_key: 'idem_TEST',
      environment: 'sandbox',
      metadata: { mock_outcome: 'timeout' },
    })).rejects.toSatisfy((err: unknown) =>
      isPaymentProviderError(err)
      && err.normalized.code === 'provider_timeout'
      && err.normalized.retryable === true);
  });

  it('PluralPaymentProvider reports explicit disabled configuration without raw provider errors', async () => {
    const provider = new PluralPaymentProvider();
    const validation = await provider.validateCredentials({
      tenant_id: TEST_COMMERCE_TENANT_ID,
      merchant_id: MERCHANT,
      environment: 'sandbox',
      credential_ref: 'cref_TEST',
    });

    expect(validation.valid).toBe(false);
    const validationError = validation.error;
    expect(validationError).toBeDefined();
    if (!validationError) throw new Error('expected Plural validation error');
    expect(validationError).toMatchObject({
      code: 'provider_validation_failed',
      provider_key: 'plural',
      retryable: false,
    });
    expect(validationError.provider_error_code).toMatch(/plural_.*blocked|plural_provider_disabled/);
    expect(validationError.safe_metadata).toMatchObject({
      api_contract_confirmed: true,
      webhook_signature_confirmed: true,
      integration_mode: 'hosted_checkout',
    });
  });

  it('PluralPaymentProvider prepares payment intent references without creating provider state', async () => {
    vi.stubEnv('PLURAL_SANDBOX_ENABLED', 'true');
    vi.stubEnv('PLURAL_PINE_CLIENT_ID', 'plural-client');
    vi.stubEnv('PLURAL_PINE_CLIENT_SECRET', 'plural-secret');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const provider = new PluralPaymentProvider();
    const result = await provider.createPaymentIntent({
      tenant_id: TEST_COMMERCE_TENANT_ID,
      merchant_id: MERCHANT,
      agent_id: 'cag_TEST',
      payment_intent_id: 'cpi_PLURAL_TEST',
      cart_id: 'cart_TEST',
      passport_jti: 'cpsp_TEST',
      amount: { amount_minor_units: 2500, currency: 'INR' },
      line_items_snapshot: [],
      idempotency_key: 'idem_PLURAL',
      environment: 'sandbox',
      metadata: {},
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      provider_payment_id: 'cpi_PLURAL_TEST',
      status: 'authorized',
      raw_status: 'plural_ready_for_checkout',
      provider_metadata: {
        provider_environment: 'sandbox',
        integration_mode: 'hosted_checkout',
        merchant_order_reference: 'cpi_PLURAL_TEST',
        amount_minor_units: 2500,
        currency: 'INR',
      },
    });
  });

  it('PluralPaymentProvider creates hosted checkout orders through Plural', async () => {
    vi.stubEnv('PLURAL_SANDBOX_ENABLED', 'true');
    vi.stubEnv('PLURAL_PINE_CLIENT_ID', 'plural-client-checkout');
    vi.stubEnv('PLURAL_PINE_CLIENT_SECRET', 'plural-secret');
    vi.stubEnv('PLURAL_PINE_BASE_URL', 'https://plural.test/api');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        access_token: 'plural-access-token',
        expires_in: 3000,
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        order_id: 'order_PLURAL_123',
        redirect_url: 'https://payments.example/checkout/order_PLURAL_123',
        status: 'CREATED',
      }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new PluralPaymentProvider();
    const result = await provider.createCheckoutLink({
      tenant_id: TEST_COMMERCE_TENANT_ID,
      merchant_id: MERCHANT,
      payment_intent_id: 'cpi_PLURAL_TEST',
      provider_payment_id: 'cpi_PLURAL_TEST',
      amount: { amount_minor_units: 2500, currency: 'INR' },
      environment: 'sandbox',
      success_url: 'https://shop.example/success',
      cancel_url: 'https://shop.example/cancel',
      expires_at: '2026-06-14T12:00:00.000Z',
      idempotency_key: 'idem_PLURAL',
    });

    expect(result).toMatchObject({
      checkout_url: 'https://payments.example/checkout/order_PLURAL_123',
      provider_order_id: 'order_PLURAL_123',
      raw_status: 'CREATED',
      provider_metadata: {
        provider_environment: 'sandbox',
        integration_mode: 'hosted_checkout',
        plural_order_id: 'order_PLURAL_123',
        merchant_order_reference: 'cpi_PLURAL_TEST',
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://plural.test/api/auth/v1/token');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://plural.test/api/checkout/v1/orders');
    const orderRequest = fetchMock.mock.calls[1]?.[1] as { body?: string; headers?: Record<string, string> };
    expect(orderRequest.headers?.Authorization).toBe('Bearer plural-access-token');
    expect(JSON.parse(orderRequest.body ?? '{}')).toMatchObject({
      merchant_order_reference: 'cpi_PLURAL_TEST',
      order_amount: { value: 2500, currency: 'INR' },
      pre_auth: false,
      callback_url: 'https://shop.example/success',
      failure_callback_url: 'https://shop.example/cancel',
    });
  });

  it('PluralPaymentProvider rejects non-HTTPS or private PLURAL_PINE_BASE_URL in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('COMMERCE_LIVE_MODE_ENABLED', 'true');
    vi.stubEnv('PLURAL_LIVE_ENABLED', 'true');
    vi.stubEnv('PLURAL_PINE_CLIENT_ID', 'plural-client-prod');
    vi.stubEnv('PLURAL_PINE_CLIENT_SECRET', 'plural-secret');
    vi.stubEnv('PLURAL_PINE_BASE_URL', 'http://169.254.169.254/latest/meta-data');

    const provider = new PluralPaymentProvider();
    await expect(provider.createCheckoutLink({
      tenant_id: TEST_COMMERCE_TENANT_ID,
      merchant_id: MERCHANT,
      payment_intent_id: 'cpi_PLURAL_BAD_URL',
      provider_payment_id: 'cpi_PLURAL_BAD_URL',
      amount: { amount_minor_units: 2500, currency: 'INR' },
      environment: 'live',
      success_url: 'https://shop.example/success',
      cancel_url: 'https://shop.example/cancel',
      expires_at: '2026-06-14T12:00:00.000Z',
      idempotency_key: 'idem_PLURAL_BAD',
    })).rejects.toSatisfy((err: unknown) =>
      isPaymentProviderError(err)
      && err.normalized.code === 'invalid_provider_credentials'
      && err.normalized.provider_error_code === 'plural_base_url_invalid');
  });

  it('PluralPaymentProvider verifies Plural webhook HMAC signatures', async () => {
    vi.stubEnv('COMMERCE_LIVE_MODE_ENABLED', 'true');
    vi.stubEnv('PLURAL_LIVE_ENABLED', 'true');
    vi.stubEnv('PLURAL_PINE_CLIENT_ID', 'plural-client-webhook');
    vi.stubEnv('PLURAL_PINE_CLIENT_SECRET', 'plural-secret');
    const secretBytes = Buffer.from('plural-webhook-secret', 'utf8');
    vi.stubEnv('PLURAL_WEBHOOK_SECRET', secretBytes.toString('base64'));
    const rawBody = JSON.stringify({
      order_id: 'order_PLURAL_123',
      merchant_order_reference: 'cpi_PLURAL_TEST',
      status: 'PROCESSED',
    });
    const webhookId = 'wh_PLURAL_123';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secretBytes)
      .update(Buffer.concat([
        Buffer.from(`${webhookId}.${timestamp}.`, 'utf8'),
        Buffer.from(rawBody, 'utf8'),
      ]))
      .digest('base64');

    const provider = new PluralPaymentProvider();
    const result = await provider.handleWebhook({
      provider_key: 'plural',
      headers: {
        'webhook-id': webhookId,
        'webhook-timestamp': timestamp,
        'webhook-signature': `v1,${signature}`,
      },
      raw_body: rawBody,
      received_at: new Date().toISOString(),
    });

    expect(result).toMatchObject({
      event_id: webhookId,
      event_type: 'payment.paid',
      provider_payment_id: 'cpi_PLURAL_TEST',
      status: 'PROCESSED',
      signature_valid: true,
      replay: false,
      provider_metadata: {
        signature_scheme: 'plural-hmac-sha256-v1',
        plural_order_id: 'order_PLURAL_123',
        merchant_order_reference: 'cpi_PLURAL_TEST',
      },
    });
    // The order reference identifies the payment, not the merchant: it must
    // not be reported as merchant_ref, which is matched against the Grantex
    // merchant id (#1987).
    expect(result).not.toHaveProperty('merchant_ref');
  });

  it('PluralPaymentProvider rejects invalid or stale Plural webhooks', async () => {
    vi.stubEnv('COMMERCE_LIVE_MODE_ENABLED', 'true');
    vi.stubEnv('PLURAL_LIVE_ENABLED', 'true');
    vi.stubEnv('PLURAL_PINE_CLIENT_ID', 'plural-client-webhook-invalid');
    vi.stubEnv('PLURAL_PINE_CLIENT_SECRET', 'plural-secret');
    vi.stubEnv('PLURAL_WEBHOOK_SECRET', Buffer.from('plural-webhook-secret', 'utf8').toString('base64'));
    const provider = new PluralPaymentProvider();
    const rawBody = JSON.stringify({ order_id: 'order_PLURAL_123', status: 'PROCESSED' });

    await expect(provider.handleWebhook({
      provider_key: 'plural',
      headers: {
        'webhook-id': 'wh_BAD',
        'webhook-timestamp': String(Math.floor(Date.now() / 1000)),
        'webhook-signature': 'v1,bad',
      },
      raw_body: rawBody,
      received_at: new Date().toISOString(),
    })).rejects.toSatisfy((err: unknown) =>
      isPaymentProviderError(err)
      && err.normalized.code === 'webhook_signature_invalid');

    await expect(provider.handleWebhook({
      provider_key: 'plural',
      headers: {
        'webhook-id': 'wh_STALE',
        'webhook-timestamp': String(Math.floor(Date.now() / 1000) - 600),
        'webhook-signature': 'v1,bad',
      },
      raw_body: rawBody,
      received_at: new Date().toISOString(),
    })).rejects.toSatisfy((err: unknown) =>
      isPaymentProviderError(err)
      && err.normalized.code === 'webhook_replay_detected');
  });
});

describe('Provider credential APIs', () => {
  it('creates encrypted provider credentials and never returns or audits raw credentials', async () => {
    seedCommerceContext();
    sqlMock.mockResolvedValueOnce([{ id: MERCHANT }]);
    sqlMock.mockResolvedValueOnce([credentialRow()]);
    sqlMock.mockResolvedValueOnce([{ id: 'caud_CRED_CREATE', occurred_at: new Date().toISOString() }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/commerce/provider-credentials',
      headers: authHeader(),
      payload: createPayload(),
    });

    expect(res.statusCode).toBe(201);
    const bodyText = res.body;
    expect(bodyText).not.toContain(RAW_SECRET);
    expect(bodyText).not.toContain('encrypted_secret_blob');
    expect(res.json<{ data: { id: string; credential_ref: string }; audit_event_id: string }>())
      .toMatchObject({ data: { id: CREDENTIAL, credential_ref: 'cref_TEST' }, audit_event_id: 'caud_CRED_CREATE' });

    expect(flattenedSqlCalls()).not.toContain(RAW_SECRET);
    const insertCall = sqlMock.mock.calls.find((call) => {
      const tpl = call[0] as unknown;
      return Array.isArray(tpl) && tpl.some((s) =>
        typeof s === 'string' && /INSERT INTO commerce_provider_credentials/i.test(s));
    });
    expect(insertCall).toBeDefined();
    expect(insertCall!.slice(1).some((v) => typeof v === 'string' && v.length > 32)).toBe(true);
  });

  it('lists provider credential metadata without encrypted or raw credentials', async () => {
    seedCommerceContext();
    sqlMock.mockResolvedValueOnce([credentialRow()]);

    const res = await app.inject({
      method: 'GET',
      url: `/v1/commerce/provider-credentials?merchant_id=${MERCHANT}`,
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('encrypted_secret_blob');
    expect(res.body).not.toContain(RAW_SECRET);
    expect(res.json<{ items: Array<{ id: string }> }>().items[0]?.id).toBe(CREDENTIAL);
  });

  it('patches replacement credential payload without returning or auditing raw credentials', async () => {
    seedCommerceContext();
    sqlMock.mockResolvedValueOnce([credentialRow()]);
    sqlMock.mockResolvedValueOnce([credentialRow({ secret_version: 2, status: 'pending', rotated_at: new Date().toISOString() })]);
    sqlMock.mockResolvedValueOnce([{ id: 'caud_CRED_PATCH', occurred_at: new Date().toISOString() }]);

    const res = await app.inject({
      method: 'PATCH',
      url: `/v1/commerce/provider-credentials/${CREDENTIAL}`,
      headers: authHeader(),
      payload: { credential_payload: { api_key: RAW_SECRET, merchant_ref: 'rotated' } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(RAW_SECRET);
    expect(res.body).not.toContain('encrypted_secret_blob');
    expect(flattenedSqlCalls()).not.toContain(RAW_SECRET);
    expect(res.json<{ data: { secret_version: number; status: string } }>().data)
      .toMatchObject({ secret_version: 2, status: 'pending' });
  });

  it('validates mock credentials and stores only safe validation metadata', async () => {
    seedCommerceContext();
    sqlMock.mockResolvedValueOnce([credentialRow({ encrypted_secret_blob: 'ciphertext' })]);
    sqlMock.mockResolvedValueOnce([credentialRow({
      status: 'valid',
      capabilities: ['payment_intent.create', 'checkout_link.create', 'payment_status.read'],
      last_validated_at: new Date().toISOString(),
    })]);
    sqlMock.mockResolvedValueOnce([{ id: 'caud_CRED_VALIDATE', occurred_at: new Date().toISOString() }]);

    const res = await app.inject({
      method: 'POST',
      url: `/v1/commerce/provider-credentials/${CREDENTIAL}/validate`,
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json<{ data: { status: string; validation: { valid: boolean; capabilities: string[] } } }>();
    expect(body.data.status).toBe('valid');
    expect(body.data.validation.valid).toBe(true);
    expect(body.data.validation.capabilities).toContain('payment_intent.create');
    expect(res.body).not.toContain('ciphertext');
    expect(res.body).not.toContain(RAW_SECRET);
  });

  it('plural credential validation is blocked by the central live-mode guard before any provider call', async () => {
    seedCommerceContext();
    sqlMock.mockResolvedValueOnce([credentialRow({
      provider_key: 'plural',
      encrypted_secret_blob: 'ciphertext',
    })]);

    const res = await app.inject({
      method: 'POST',
      url: `/v1/commerce/provider-credentials/${CREDENTIAL}/validate`,
      headers: authHeader(),
    });

    // P0-23: with PLURAL_SANDBOX_ENABLED unset (the default in
    // vitest.config.ts), the guard rejects before the credential is
    // ever validated against the provider stub. The stable contract
    // — code, reason, provider_key — is the surface partners can rely
    // on, rather than the provider-stub's normalized 503 payload.
    expect(res.statusCode).toBe(403);
    const body = res.json<{ error: { code: string; details?: { reason?: string; provider_key?: string } } }>();
    expect(body.error.code).toBe('plural_live_disabled');
    expect(body.error.details?.reason).toBe('plural_sandbox_disabled');
    expect(body.error.details?.provider_key).toBe('plural');
    // Provider was never called: only the credential lookup SQL ran.
    expect(res.body).not.toContain('ciphertext');
  });
});

describe('Payment state machine', () => {
  it('allows only specified forward transitions', () => {
    expect(canTransitionPaymentStatus('created', 'authorized')).toBe(true);
    expect(canTransitionPaymentStatus('authorized', 'checkout_created')).toBe(true);
    expect(canTransitionPaymentStatus('checkout_created', 'payment_pending')).toBe(true);
    expect(canTransitionPaymentStatus('payment_pending', 'paid')).toBe(true);
    expect(canTransitionPaymentStatus('payment_pending', 'failed')).toBe(true);
    expect(canTransitionPaymentStatus('payment_pending', 'expired')).toBe(true);
    expect(canTransitionPaymentStatus('created', 'cancelled')).toBe(true);
    expect(canTransitionPaymentStatus('checkout_created', 'cancelled')).toBe(true);
  });

  it('rejects invalid payment state transitions', () => {
    expect(canTransitionPaymentStatus('created', 'paid')).toBe(false);
    expect(canTransitionPaymentStatus('paid', 'failed')).toBe(false);
    expect(() => assertPaymentStatusTransition('created', 'paid')).toThrow(/Invalid payment status transition/);
  });
});

describe('Commerce idempotency helper', () => {
  it('replays the original response for same key and same body', async () => {
    const body = { amount: 1000, currency: 'INR' };
    sqlMock.mockResolvedValueOnce([{
      id: 'cidm_REPLAY',
      request_body_hash: hashRequestBody(body),
      response_status: 201,
      response_body: { data: { id: 'cpi_EXISTING' } },
    }]);

    const result = await beginCommerceIdempotency(sqlMock as unknown as never, {
      tenantId: TEST_COMMERCE_TENANT_ID,
      merchantId: MERCHANT,
      endpoint: 'POST /v1/commerce/payments/intents',
      environment: 'sandbox',
      idempotencyKey: 'idem-key',
      requestBody: body,
    });

    expect(result).toEqual({
      kind: 'replay',
      recordId: 'cidm_REPLAY',
      statusCode: 201,
      responseBody: { data: { id: 'cpi_EXISTING' } },
    });
  });

  it('returns conflict for same key and different body', async () => {
    sqlMock.mockResolvedValueOnce([{
      id: 'cidm_CONFLICT',
      request_body_hash: hashRequestBody({ amount: 1000, currency: 'INR' }),
      response_status: 201,
      response_body: { data: { id: 'cpi_EXISTING' } },
    }]);

    const result = await beginCommerceIdempotency(sqlMock as unknown as never, {
      tenantId: TEST_COMMERCE_TENANT_ID,
      merchantId: MERCHANT,
      endpoint: 'POST /v1/commerce/payments/intents',
      environment: 'sandbox',
      idempotencyKey: 'idem-key',
      requestBody: { amount: 2000, currency: 'INR' },
    });

    expect(result.kind).toBe('conflict');
    if (result.kind === 'conflict') {
      expect(result.recordId).toBe('cidm_CONFLICT');
      expect(result.expectedBodyHash).not.toBe(result.actualBodyHash);
    }
  });
});

describe('M4A payment foundation migration', () => {
  it('adds provider credential and idempotency tables without provider-specific columns', () => {
    const migration = readFileSync(
      join(TEST_DIR, '../src/db/migrations/044_commerce_payment_foundations.sql'),
      'utf8',
    );
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS commerce_provider_credentials/);
    expect(migration).toMatch(/encrypted_secret_blob/);
    expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS commerce_idempotency_records/);
    expect(migration).toMatch(/uq_commerce_idempotency_scope/);

    const uncommented = migration
      .split(/\r?\n/)
      .map((line) => line.replace(/--[^\r\n]*/, ''))
      .join('\n')
      .toLowerCase();
    expect(uncommented).not.toMatch(/plural_/);
  });
});

describe('M4A OpenAPI provider credential contract', () => {
  function pathBlock(path: string): string {
    const content = readFileSync(OPENAPI_PATH, 'utf8');
    const start = content.indexOf(`  ${path}:`);
    expect(start, `OpenAPI must declare ${path}`).toBeGreaterThan(-1);
    const after = content.slice(start);
    const next = after.slice(1).search(/\n {2}\/[A-Za-z0-9{]/);
    return next === -1 ? after : after.slice(0, next + 1);
  }

  it('marks provider credential routes implemented with safe metadata schemas', () => {
    const content = readFileSync(OPENAPI_PATH, 'utf8');
    expect(content).toMatch(/ProviderCredential:\s*\n[\s\S]*Raw credential payloads and encrypted[\s\S]*never returned/);
    expect(content).toMatch(/CreateProviderCredentialRequest:\s*\n[\s\S]*credential_payload:/);
    expect(content).not.toMatch(/encrypted_secret_blob:\s*\{/);

    for (const route of [
      '/v1/commerce/provider-credentials',
      '/v1/commerce/provider-credentials/{credential_id}',
      '/v1/commerce/provider-credentials/{credential_id}/validate',
    ]) {
      const block = pathBlock(route);
      expect(block).toMatch(/x-implemented:\s*true/);
      expect(block).toMatch(/x-milestone:\s*M4A/);
    }
  });
});
