import { describe, expect, it, vi, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import type postgres from 'postgres';
import type { Redis } from 'ioredis';
import {
  beginCommerceIdempotency,
  releaseCommerceIdempotencyClaim,
  hashRequestBody,
} from '../src/lib/commerce/idempotency.js';
import { verifyAgentAssertion } from '../src/lib/commerce/agent-auth.js';
import { buildCommerceOrderFoundationDraft } from '../src/lib/commerce/order-foundation.js';
import { PluralPaymentProvider } from '../src/lib/commerce/payment-providers/plural.js';
import { reconcilePaymentIntent } from '../src/lib/commerce/payment-reconciliation.js';

type Sql = ReturnType<typeof postgres>;

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const MIGRATION_144_PATH = join(TEST_DIR, '../src/db/migrations/144_commerce_integrity_indexes.sql');

function createMockSql(handler: (query: string, values: unknown[]) => unknown) {
  const calls: Array<{ query: string; values: unknown[] }> = [];
  const fn = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join(' ? ');
    calls.push({ query, values });
    return Promise.resolve(handler(query, values));
  });
  (fn as unknown as Record<string, unknown>)['json'] = (val: unknown) => val;
  (fn as unknown as Record<string, unknown>)['begin'] = async (cb: (tx: unknown) => Promise<unknown>) => cb(fn);
  return { sql: fn as unknown as Sql, calls, mockFn: fn };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PR-7 commerce integrity hardening', () => {
  describe('migration 144 integrity indexes (C-13, C-15)', () => {
    it('defines active-cart payment-intent uniqueness and valid-only webhook dedupe indexes', () => {
      const sqlText = readFileSync(MIGRATION_144_PATH, 'utf8');
      expect(sqlText).toMatch(/uq_commerce_payment_intents_active_cart/);
      expect(sqlText).toMatch(/status IN \('created', 'authorized', 'checkout_created', 'payment_pending', 'paid'\)/);
      expect(sqlText).toMatch(/uq_provider_webhook_tenant_merchant_event/);
      expect(sqlText).toMatch(/uq_provider_webhook_tenant_payment_event/);
      expect(sqlText).toMatch(/signature_validation_status = 'valid'/);
      expect(sqlText).toMatch(/uq_merchant_webhook_source_event/);
      expect(sqlText).not.toMatch(/CONCURRENTLY/i);
    });
  });

  describe('C-14 atomic commerce idempotency claim and release', () => {
    it('returns in_progress when an uncommitted active claim exists for the same body', async () => {
      const scope = {
        tenantId: 'cten_1',
        merchantId: 'mch_1',
        endpoint: 'POST /v1/commerce/payments/intents/cpi_1/checkout-link',
        environment: 'sandbox' as const,
        idempotencyKey: 'idem-concurrent-1',
        requestBody: { success_url: 'https://merchant.example/ok' },
      };
      const bodyHash = hashRequestBody(scope.requestBody);
      const { sql, calls } = createMockSql(() => [{
        id: 'cidem_existing',
        request_body_hash: bodyHash,
        response_status: null,
        response_body: null,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        claimed: false,
      }]);

      const result = await beginCommerceIdempotency(sql, scope);
      expect(result.kind).toBe('in_progress');
      expect(calls[0]?.query).toContain('WITH claimed AS');
    });

    it('marks claimed=true on fresh claim and expires uncommitted claim on rollback', async () => {
      const scope = {
        tenantId: 'cten_1',
        merchantId: 'mch_1',
        endpoint: 'POST /v1/commerce/carts',
        environment: 'sandbox' as const,
        idempotencyKey: 'idem-fresh-1',
        requestBody: { merchant_id: 'mch_1' },
      };
      const bodyHash = hashRequestBody(scope.requestBody);
      const { sql, calls } = createMockSql((query) => {
        if (query.includes('WITH claimed AS')) {
          return [{
            id: 'cidem_new',
            request_body_hash: bodyHash,
            response_status: null,
            response_body: null,
            expires_at: new Date(Date.now() + 60_000).toISOString(),
            claimed: true,
          }];
        }
        return [];
      });

      const started = await beginCommerceIdempotency(sql, scope);
      expect(started.kind).toBe('proceed');
      if (started.kind === 'proceed') {
        expect(started.claimed).toBe(true);
        await releaseCommerceIdempotencyClaim(sql, started.recordId);
      }
      expect(calls.some((c) => c.query.includes('UPDATE commerce_idempotency_records') && c.query.includes('response_status IS NULL'))).toBe(true);
    });
  });

  describe('C-16 agent assertion future iat/exp and dynamic replay TTL', () => {
    async function createSignedAssertion(overrides: { iat: number; exp: number; jti?: string }) {
      const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true });
      const pubJwk = await exportJWK(publicKey);
      pubJwk.kid = 'k1';
      const token = await new SignJWT({
        tenant_id: 'cten_1',
        jti: overrides.jti ?? 'jti_test_1',
      })
        .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
        .setIssuer('cag_1')
        .setSubject('cag_1')
        .setAudience('grantex-commerce')
        .setIssuedAt(overrides.iat)
        .setExpirationTime(overrides.exp)
        .sign(privateKey);

      const { sql } = createMockSql(() => [{
        id: 'cag_1',
        tenant_id: 'cten_1',
        trust_status: 'trusted',
        public_key_jwk: pubJwk,
        api_key_hash: null,
        tenant_status: 'active',
      }]);
      return { token, sql };
    }

    it('rejects post-dated future iat beyond clock skew', async () => {
      const now = Math.floor(Date.now() / 1000);
      const { token, sql } = await createSignedAssertion({ iat: now + 120, exp: now + 240 });
      const redis = { set: vi.fn().mockResolvedValue('OK') } as unknown as Redis;

      const res = await verifyAgentAssertion(sql, redis, token);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.failure.kind).toBe('assertion_temporal_claim_invalid');
      }
      expect((redis as unknown as { set: ReturnType<typeof vi.fn> }).set).not.toHaveBeenCalled();
    });

    it('rejects exp beyond now + maxLifetime + skew even when exp - iat <= 300s', async () => {
      const now = Math.floor(Date.now() / 1000);
      const { token, sql } = await createSignedAssertion({ iat: now + 20, exp: now + 360 });
      const redis = { set: vi.fn().mockResolvedValue('OK') } as unknown as Redis;

      const res = await verifyAgentAssertion(sql, redis, token);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(['assertion_too_long_lived', 'assertion_temporal_claim_invalid']).toContain(res.failure.kind);
      }
    });

    it('sets Redis replay jti TTL dynamically to cover exp + skew + margin', async () => {
      const now = Math.floor(Date.now() / 1000);
      const { token, sql } = await createSignedAssertion({ iat: now, exp: now + 300, jti: 'jti_dyn_ttl' });
      const setMock = vi.fn().mockResolvedValue('OK');
      const redis = { set: setMock } as unknown as Redis;

      const res = await verifyAgentAssertion(sql, redis, token);
      expect(res.ok).toBe(true);
      expect(setMock).toHaveBeenCalledTimes(1);
      const ttlSeconds = setMock.mock.calls[0]?.[3] as number;
      expect(ttlSeconds).toBeGreaterThanOrEqual(330);
    });
  });

  describe('H-13 & M-11 Plural AUTHORIZED non-terminal mapping and reconciliation amount/cancelled checks', () => {
    it('maps Plural AUTHORIZED webhook status to non-terminal payment_pending and extracts money', async () => {
      const prevEnv = {
        PLURAL_SANDBOX_ENABLED: process.env['PLURAL_SANDBOX_ENABLED'],
        PLURAL_PINE_BASE_URL: process.env['PLURAL_PINE_BASE_URL'],
        PLURAL_PINE_CLIENT_ID: process.env['PLURAL_PINE_CLIENT_ID'],
        PLURAL_PINE_CLIENT_SECRET: process.env['PLURAL_PINE_CLIENT_SECRET'],
        PLURAL_WEBHOOK_SECRET: process.env['PLURAL_WEBHOOK_SECRET'],
      };
      const secretBytes = Buffer.from('test_plural_webhook_secret_bytes', 'utf8');
      const secret = secretBytes.toString('base64');
      process.env['PLURAL_SANDBOX_ENABLED'] = 'true';
      process.env['PLURAL_PINE_BASE_URL'] = 'https://plural-sandbox.example';
      process.env['PLURAL_PINE_CLIENT_ID'] = 'cid_test';
      process.env['PLURAL_PINE_CLIENT_SECRET'] = 'csec_test';
      process.env['PLURAL_WEBHOOK_SECRET'] = secret;
      try {
        const provider = new PluralPaymentProvider();
        const rawBody = JSON.stringify({
          event_id: 'evt_auth_1',
          event_type: 'PAYMENT_AUTHORIZED',
          order_id: 'ord_1',
          status: 'AUTHORIZED',
          order_amount: { value: 19900, currency: 'INR' },
        });
        const webhookId = 'msg_auth_1';
        const webhookTimestamp = String(Math.floor(Date.now() / 1000));
        const sig = createHmac('sha256', secretBytes)
          .update(`${webhookId}.${webhookTimestamp}.${rawBody}`)
          .digest('base64');
        const result = await provider.handleWebhook({
          provider_key: 'plural',
          raw_body: rawBody,
          received_at: new Date().toISOString(),
          headers: {
            'webhook-id': webhookId,
            'webhook-timestamp': webhookTimestamp,
            'webhook-signature': `v1,${sig}`,
          },
        });
        expect(result.signature_valid).toBe(true);
        expect(result.status).toBe('AUTHORIZED');
        expect(result.amount_minor_units).toBe(19900);
        expect(result.currency).toBe('INR');
        const pluralSrc = readFileSync(join(TEST_DIR, '../src/lib/commerce/payment-providers/plural.ts'), 'utf8');
        expect(pluralSrc).not.toMatch(/case\s+'AUTHORIZED':\s*return\s+'paid'/);
      } finally {
        for (const [k, v] of Object.entries(prevEnv)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    });

    it('refuses to mark payment_intent paid during reconciliation when provider settled amount mismatches', async () => {
      vi.spyOn(PluralPaymentProvider.prototype, 'getPaymentStatus').mockResolvedValue({
        status: 'paid',
        raw_status: 'CAPTURED',
        amount_minor_units: 500,
        currency: 'INR',
        provider_metadata: {},
      } as never);

      const intentRow = {
        id: 'cpi_mismatch',
        tenant_id: 'cten_1',
        merchant_id: 'mch_1',
        agent_id: 'cag_1',
        cart_id: 'ccart_1',
        passport_jti: 'jti_1',
        amount: 25000,
        currency: 'INR',
        provider: 'plural' as const,
        provider_environment: 'sandbox' as const,
        provider_payment_id: 'pay_mismatch',
        provider_order_id: 'ord_1',
        checkout_url: 'https://checkout.example/1',
        checkout_expires_at: new Date(Date.now() + 600_000).toISOString(),
        status: 'payment_pending' as const,
        line_items_snapshot: [],
        idempotency_key_hash: 'hash_1',
        provider_metadata: {},
        provider_raw_status: 'PENDING',
        policy_version: 'v1',
        decision_id: 'cpdec_1',
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const { sql } = createMockSql((query) => {
        if (query.includes('INSERT INTO commerce_audit_events')) {
          return [{ id: 'caud_mismatch', occurred_at: new Date().toISOString() }];
        }
        return [intentRow];
      });

      const outcome = await reconcilePaymentIntent(sql, intentRow, { requestId: 'req_1' });
      expect(outcome.kind).toBe('provider_error');
      if (outcome.kind === 'provider_error') {
        expect(outcome.error.provider_error_code).toBe('settlement_amount_mismatch');
      }
    });

    it('transitions payment_intent to cancelled during reconciliation when provider reports cancelled', async () => {
      vi.spyOn(PluralPaymentProvider.prototype, 'getPaymentStatus').mockResolvedValue({
        status: 'cancelled',
        raw_status: 'CANCELLED',
        provider_metadata: {},
      });

      const intentRow = {
        id: 'cpi_cancel',
        tenant_id: 'cten_1',
        merchant_id: 'mch_1',
        agent_id: 'cag_1',
        cart_id: 'ccart_1',
        passport_jti: 'jti_1',
        amount: 25000,
        currency: 'INR',
        provider: 'plural' as const,
        provider_environment: 'sandbox' as const,
        provider_payment_id: 'pay_cancel',
        provider_order_id: 'ord_1',
        checkout_url: 'https://checkout.example/1',
        checkout_expires_at: new Date(Date.now() + 600_000).toISOString(),
        status: 'payment_pending' as const,
        line_items_snapshot: [],
        idempotency_key_hash: 'hash_1',
        provider_metadata: {},
        provider_raw_status: 'PENDING',
        policy_version: 'v1',
        decision_id: 'cpdec_1',
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const { sql, calls } = createMockSql((query) => {
        if (query.includes('INSERT INTO commerce_audit_events')) {
          return [{ id: 'caud_cancel', occurred_at: new Date().toISOString() }];
        }
        return [{ ...intentRow, status: 'cancelled' }];
      });

      const outcome = await reconcilePaymentIntent(sql, intentRow, { requestId: 'req_2' });
      expect(outcome.kind).toBe('transitioned');
      if (outcome.kind === 'transitioned') {
        expect(outcome.toStatus).toBe('cancelled');
      }
      expect(calls.some((c) => c.values.includes('payment_intent.cancelled'))).toBe(true);
    });
  });

  describe('M-15 order foundation numeric and currency validation', () => {
    const baseInput = () => ({
      tenant_id: 'cten_1',
      merchant_id: 'mch_1',
      buyer_principal_id: 'buyer_1',
      agent_id: 'cag_1',
      cart_id: 'ccart_1',
      payment_intent_id: 'cpi_1',
      created_from: 'payment_intent_snapshot' as const,
      idempotency_key_hash: 'hash_1',
      source_freshness_refs: { cart_checked_at: '2026-06-10T00:00:00.000Z' },
      audit_evidence_refs: [{ audit_event_id: 'caud_1' }],
      scoped_refs: [
        { label: 'cart', tenant_id: 'cten_1', merchant_id: 'mch_1', id: 'ccart_1' },
        { label: 'payment_intent', tenant_id: 'cten_1', merchant_id: 'mch_1', id: 'cpi_1' },
      ],
    });

    it('rejects negative unit prices', () => {
      let caught: unknown;
      try {
        buildCommerceOrderFoundationDraft({
          ...baseInput(),
          line_items: [{
            product_id: 'p1',
            variant_id: 'v1',
            title: 'Item',
            sku: 'SKU-1',
            quantity: 1,
            unit_price_minor_units: -500,
            currency: 'INR',
            tax_amount_minor_units: null,
            final_price_minor_units: null,
            source_refs: [{ source: 'cart', source_id: 'ccart_1', checked_at: '2026-06-10T00:00:00.000Z', freshness: 'fresh' }],
          }],
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeDefined();
      expect(JSON.stringify(caught)).toContain('must be a non-negative safe integer');
    });

    it('rejects mixed currencies across line items', () => {
      let caught: unknown;
      try {
        buildCommerceOrderFoundationDraft({
          ...baseInput(),
          line_items: [
            {
              product_id: 'p1',
              variant_id: 'v1',
              title: 'Item A',
              sku: 'SKU-A',
              quantity: 1,
              unit_price_minor_units: 1000,
              currency: 'INR',
              tax_amount_minor_units: null,
              final_price_minor_units: null,
              source_refs: [{ source: 'cart', source_id: 'ccart_1', checked_at: '2026-06-10T00:00:00.000Z', freshness: 'fresh' }],
            },
            {
              product_id: 'p2',
              variant_id: 'v2',
              title: 'Item B',
              sku: 'SKU-B',
              quantity: 1,
              unit_price_minor_units: 1000,
              currency: 'USD',
              tax_amount_minor_units: null,
              final_price_minor_units: null,
              source_refs: [{ source: 'cart', source_id: 'ccart_1', checked_at: '2026-06-10T00:00:00.000Z', freshness: 'fresh' }],
            },
          ],
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeDefined();
      expect(JSON.stringify(caught)).toContain('mixed currencies are not allowed');
    });
  });

  describe('static contract guards for H-11, H-12, M-10, M-12, M-13, C-15', () => {
    it('verifies merchant caller scoping on passport verify, disabled checks on checkout-link & webhooks, discovery allowlist, and MCP remoteAddress', () => {
      const passportRoute = readFileSync(join(TEST_DIR, '../src/routes/commerce-passport.ts'), 'utf8');
      expect(passportRoute).toContain("caller.kind === 'merchant'");
      expect(passportRoute).toContain('merchant_mismatch');

      const cartPaymentRoute = readFileSync(join(TEST_DIR, '../src/routes/commerce-cart-payment.ts'), 'utf8');
      expect(cartPaymentRoute).toContain('payment_intent_expired');
      expect(cartPaymentRoute).toContain('idempotency_in_progress');
      expect(cartPaymentRoute).toContain('`POST /v1/commerce/payments/intents/${paymentIntent.id}/checkout-link`');

      const providerWebhookRoute = readFileSync(join(TEST_DIR, '../src/routes/commerce-provider-webhooks.ts'), 'utf8');
      expect(providerWebhookRoute).toContain("signature_validation_status = 'valid'");
      expect(providerWebhookRoute).toContain('settlement_amount_mismatch');
      expect(providerWebhookRoute).toContain("signatureStatus: 'blocked'");

      const merchantWebhookRoute = readFileSync(join(TEST_DIR, '../src/routes/commerce-merchant-webhooks.ts'), 'utf8');
      expect(merchantWebhookRoute).toContain("signature_validation_status = 'valid'");
      expect(merchantWebhookRoute).toContain('default_currency');

      const wellKnownRoute = readFileSync(join(TEST_DIR, '../src/routes/commerce-well-known.ts'), 'utf8');
      expect(wellKnownRoute).toContain('commercePublicDiscoveryMerchantAllowlist');

      const mcpRoute = readFileSync(join(TEST_DIR, '../src/routes/commerce-mcp.ts'), 'utf8');
      expect(mcpRoute).toContain('remoteAddress: request.ip');
    });
  });
});
