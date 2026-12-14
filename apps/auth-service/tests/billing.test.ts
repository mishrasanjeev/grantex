import { describe, it, expect, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, authHeader, seedAuth, sqlMock } from './helpers.js';
import { mockStripe, mockGetStripe } from './setup.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

describe('GET /v1/billing/subscription', () => {
  it('returns free plan when no subscription row exists', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // no subscription

    const res = await app.inject({
      method: 'GET',
      url: '/v1/billing/subscription',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json<{ plan: string; status: string; currentPeriodEnd: null }>();
    expect(body.plan).toBe('free');
    expect(body.status).toBe('active');
    expect(body.currentPeriodEnd).toBeNull();
  });

  it('returns subscription details when a row exists', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([
      { plan: 'pro', status: 'active', current_period_end: '2026-12-31T00:00:00.000Z' },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/billing/subscription',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    const body = res.json<{ plan: string; status: string; currentPeriodEnd: string }>();
    expect(body.plan).toBe('pro');
    expect(body.status).toBe('active');
    expect(body.currentPeriodEnd).toBe('2026-12-31T00:00:00.000Z');
  });
});

describe('POST /v1/billing/checkout', () => {
  it('returns a checkout URL for the pro plan', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: {
        plan: 'pro',
        successUrl: 'https://app.example.com/success',
        cancelUrl: 'https://app.example.com/cancel',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json<{ checkoutUrl: string }>();
    expect(body.checkoutUrl).toBe('https://checkout.stripe.com/test');
    expect(mockStripe.checkout.sessions.create).toHaveBeenCalledOnce();
  });

  it('returns 400 for an invalid plan name', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: { plan: 'ultimate', successUrl: 'https://x.com', cancelUrl: 'https://x.com' },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when successUrl is missing', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: { plan: 'pro', cancelUrl: 'https://x.com' },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when the checkout body is missing', async () => {
    seedAuth();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects non-HTTP checkout redirect URLs', async () => {
    seedAuth();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: {
        plan: 'pro',
        successUrl: 'javascript:alert(1)',
        cancelUrl: 'https://app.example.com/cancel',
      },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('POST /v1/billing/portal', () => {
  it('returns a portal URL for a developer with a Stripe customer', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ stripe_customer_id: 'cus_TEST123' }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/portal',
      headers: authHeader(),
      payload: { returnUrl: 'https://app.example.com/settings' },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json<{ portalUrl: string }>();
    expect(body.portalUrl).toBe('https://billing.stripe.com/test');
    expect(mockStripe.billingPortal.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_TEST123' }),
    );
  });

  it('returns 400 when no Stripe customer exists yet', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // no subscription row

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/portal',
      headers: authHeader(),
      payload: { returnUrl: 'https://app.example.com/settings' },
    });

    expect(res.statusCode).toBe(400);
  });
});

describe('POST /v1/billing/portal (error path)', () => {
  it('returns 400 when returnUrl is missing', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/portal',
      headers: authHeader(),
      payload: {},
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('rejects non-HTTP portal return URLs', async () => {
    seedAuth();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/portal',
      headers: authHeader(),
      payload: { returnUrl: 'data:text/html,unsafe' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('POST /v1/billing/checkout (enterprise plan)', () => {
  it('resolves the enterprise price ID', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: {
        plan: 'enterprise',
        successUrl: 'https://app.example.com/success',
        cancelUrl: 'https://app.example.com/cancel',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ plan: 'enterprise' }),
      }),
    );
  });
});

describe('POST /v1/billing/checkout (priceId not configured)', () => {
  it('returns 503 when price ID is null', async () => {
    seedAuth();

    // Temporarily remove the price env var so config.stripePricePro is null.
    // The config object is imported from a module and reads env vars at load time,
    // so we need to directly patch the config object.
    const { config } = await import('../src/config.js');
    const originalPricePro = config.stripePricePro;
    (config as { stripePricePro: string | null }).stripePricePro = null;

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: {
        plan: 'pro',
        successUrl: 'https://app.example.com/success',
        cancelUrl: 'https://app.example.com/cancel',
      },
    });

    // Restore
    (config as { stripePricePro: string | null }).stripePricePro = originalPricePro;

    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('SERVICE_UNAVAILABLE');
  });
});

describe('POST /v1/billing/checkout (stripe not configured)', () => {
  it('returns 503 when getStripe throws', async () => {
    seedAuth();

    mockGetStripe.mockImplementationOnce(() => { throw new Error('STRIPE_SECRET_KEY is not configured'); });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: {
        plan: 'pro',
        successUrl: 'https://app.example.com/success',
        cancelUrl: 'https://app.example.com/cancel',
      },
    });

    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('SERVICE_UNAVAILABLE');
  });
});

describe('POST /v1/billing/portal (stripe not configured)', () => {
  it('returns 503 when getStripe throws', async () => {
    seedAuth();
    // Has a subscription with a stripe customer
    sqlMock.mockResolvedValueOnce([{ stripe_customer_id: 'cus_TEST123' }]);

    mockGetStripe.mockImplementationOnce(() => { throw new Error('STRIPE_SECRET_KEY is not configured'); });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/portal',
      headers: authHeader(),
      payload: { returnUrl: 'https://app.example.com/settings' },
    });

    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('SERVICE_UNAVAILABLE');
  });
});

describe('POST /v1/billing/webhook', () => {
  const MOCK_SESSION = {
    type: 'checkout.session.completed',
    data: {
      object: {
        customer: 'cus_TEST123',
        subscription: 'sub_TEST456',
        metadata: { developerId: 'dev_TEST', plan: 'pro' },
      },
    },
  };

  it('processes checkout.session.completed and upserts subscription', async () => {
    mockStripe.webhooks.constructEvent.mockReturnValue(MOCK_SESSION);
    sqlMock.mockResolvedValueOnce([]); // UPSERT

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'sig_test',
      },
      payload: JSON.stringify({ type: 'checkout.session.completed' }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json<{ received: boolean }>().received).toBe(true);
    expect(mockStripe.webhooks.constructEvent).toHaveBeenCalledOnce();
  });

  it('processes customer.subscription.updated event', async () => {
    mockStripe.webhooks.constructEvent.mockReturnValue({
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_TEST456',
          customer: 'cus_TEST123',
          status: 'active',
          current_period_end: 1735689600,
          items: { data: [{ price: { id: 'price_pro_123' } }] },
        },
      },
    });
    sqlMock.mockResolvedValueOnce([]); // UPDATE

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'sig_test',
      },
      payload: JSON.stringify({ type: 'customer.subscription.updated' }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().received).toBe(true);
  });

  it('processes customer.subscription.deleted event', async () => {
    mockStripe.webhooks.constructEvent.mockReturnValue({
      type: 'customer.subscription.deleted',
      data: {
        object: { id: 'sub_TEST456' },
      },
    });
    sqlMock.mockResolvedValueOnce([]); // UPDATE

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'sig_test',
      },
      payload: JSON.stringify({ type: 'customer.subscription.deleted' }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().received).toBe(true);
  });

  it('processes invoice.payment_failed event', async () => {
    mockStripe.webhooks.constructEvent.mockReturnValue({
      type: 'invoice.payment_failed',
      data: {
        object: { subscription: 'sub_TEST456' },
      },
    });
    sqlMock.mockResolvedValueOnce([]); // UPDATE

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'sig_test',
      },
      payload: JSON.stringify({ type: 'invoice.payment_failed' }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().received).toBe(true);
  });

  it('handles checkout.session.completed with missing metadata gracefully', async () => {
    mockStripe.webhooks.constructEvent.mockReturnValue({
      type: 'checkout.session.completed',
      data: {
        object: {
          customer: 'cus_TEST123',
          subscription: 'sub_TEST456',
          metadata: {},
        },
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'sig_test',
      },
      payload: JSON.stringify({ type: 'checkout.session.completed' }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().received).toBe(true);
  });

  it('handles unknown webhook event type', async () => {
    mockStripe.webhooks.constructEvent.mockReturnValue({
      type: 'some.unknown.event',
      data: { object: {} },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'sig_test',
      },
      payload: JSON.stringify({ type: 'some.unknown.event' }),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().received).toBe(true);
  });

  it('returns 400 when Stripe signature is invalid', async () => {
    mockStripe.webhooks.constructEvent.mockImplementation(() => {
      throw new Error('No signatures found matching the expected signature for payload');
    });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'bad_sig',
      },
      payload: JSON.stringify({ type: 'checkout.session.completed' }),
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when stripe-signature header is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({}),
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 503 when stripeWebhookSecret is not configured', async () => {
    const { config } = await import('../src/config.js');
    const original = config.stripeWebhookSecret;
    (config as { stripeWebhookSecret: string | null }).stripeWebhookSecret = null;

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'sig_test',
      },
      payload: JSON.stringify({}),
    });

    (config as { stripeWebhookSecret: string | null }).stripeWebhookSecret = original;

    expect(res.statusCode).toBe(503);
    expect(res.json().message).toBe('Billing not configured');
  });

  it('returns 503 when getStripe throws in webhook handler', async () => {
    mockGetStripe.mockImplementationOnce(() => { throw new Error('STRIPE_SECRET_KEY is not configured'); });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 'sig_test',
      },
      payload: JSON.stringify({}),
    });

    expect(res.statusCode).toBe(503);
    expect(res.json().message).toBe('Billing not configured');
  });

  it('ignores checkout.session.completed when payment_status is unpaid and activates on async_payment_succeeded', async () => {
    sqlMock.mockClear();
    mockStripe.webhooks.constructEvent.mockReturnValueOnce({
      id: 'evt_unpaid_1',
      created: 1735689600,
      type: 'checkout.session.completed',
      data: {
        object: {
          customer: 'cus_ASYNC',
          subscription: 'sub_ASYNC',
          payment_status: 'unpaid',
          metadata: { developerId: 'dev_TEST', plan: 'pro' },
        },
      },
    });
    sqlMock.mockResolvedValueOnce([{ event_id: 'evt_unpaid_1' }]); // dedupe claim

    const unpaidRes = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'sig_test' },
      payload: JSON.stringify({ id: 'evt_unpaid_1' }),
    });
    expect(unpaidRes.statusCode).toBe(200);
    // Only the dedupe INSERT should have run — no subscriptions UPSERT.
    expect(sqlMock).toHaveBeenCalledTimes(1);

    sqlMock.mockClear();
    mockStripe.webhooks.constructEvent.mockReturnValueOnce({
      id: 'evt_paid_2',
      created: 1735689700,
      type: 'checkout.session.async_payment_succeeded',
      data: {
        object: {
          customer: 'cus_ASYNC',
          subscription: 'sub_ASYNC',
          payment_status: 'paid',
          metadata: { developerId: 'dev_TEST', plan: 'pro' },
        },
      },
    });
    sqlMock.mockResolvedValueOnce([{ event_id: 'evt_paid_2' }]); // dedupe claim
    sqlMock.mockResolvedValueOnce([]); // subscriptions UPSERT

    const paidRes = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'sig_test' },
      payload: JSON.stringify({ id: 'evt_paid_2' }),
    });
    expect(paidRes.statusCode).toBe(200);
    expect(sqlMock).toHaveBeenCalledTimes(2);
  });

  it('skips duplicate Stripe webhook events by event.id', async () => {
    sqlMock.mockClear();
    mockStripe.webhooks.constructEvent.mockReturnValueOnce({
      id: 'evt_dup_1',
      created: 1735689600,
      type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_DUP' } },
    });
    sqlMock.mockResolvedValueOnce([]); // ON CONFLICT DO NOTHING returned 0 rows

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'sig_test' },
      payload: JSON.stringify({ id: 'evt_dup_1' }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: true, duplicate: true });
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });

  it('handles Stripe 2026-06-24.dahlia item-level current_period_end and invoice parent.subscription_details', async () => {
    sqlMock.mockClear();
    mockStripe.webhooks.constructEvent.mockReturnValueOnce({
      id: 'evt_dahlia_sub',
      created: 1735689800,
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_DAHLIA',
          status: 'active',
          items: {
            data: [{ price: { id: 'price_pro_123' }, current_period_end: 1767225600 }],
          },
        },
      },
    });
    sqlMock.mockResolvedValueOnce([{ event_id: 'evt_dahlia_sub' }]);
    sqlMock.mockResolvedValueOnce([]);

    const subRes = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'sig_test' },
      payload: JSON.stringify({ id: 'evt_dahlia_sub' }),
    });
    expect(subRes.statusCode).toBe(200);
    expect(sqlMock).toHaveBeenCalledTimes(2);
    // Verify the item-level period end timestamp was passed to SQL
    const subUpdateValues = sqlMock.mock.calls[1]!.slice(1);
    expect(subUpdateValues).toContain(1767225600);

    sqlMock.mockClear();
    mockStripe.webhooks.constructEvent.mockReturnValueOnce({
      id: 'evt_dahlia_inv',
      created: 1735689900,
      type: 'invoice.payment_failed',
      data: {
        object: {
          parent: {
            subscription_details: {
              subscription: { id: 'sub_DAHLIA' },
            },
          },
        },
      },
    });
    sqlMock.mockResolvedValueOnce([{ event_id: 'evt_dahlia_inv' }]);
    sqlMock.mockResolvedValueOnce([]);

    const invRes = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'sig_test' },
      payload: JSON.stringify({ id: 'evt_dahlia_inv' }),
    });
    expect(invRes.statusCode).toBe(200);
    expect(sqlMock).toHaveBeenCalledTimes(2);
    const invUpdateValues = sqlMock.mock.calls[1]!.slice(1);
    expect(invUpdateValues).toContain('sub_DAHLIA');
  });
});

describe('POST /v1/billing/checkout duplicate protection & customer reuse', () => {
  it('returns 409 ALREADY_SUBSCRIBED when developer already has an active paid subscription', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      stripe_customer_id: 'cus_EXIST',
      plan: 'pro',
      status: 'active',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: {
        plan: 'enterprise',
        successUrl: 'https://app.example.com/success',
        cancelUrl: 'https://app.example.com/cancel',
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('ALREADY_SUBSCRIBED');
    expect(mockStripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('reuses existing stripe_customer_id when re-subscribing after cancellation', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      stripe_customer_id: 'cus_RETURNING',
      plan: 'free',
      status: 'canceled',
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/checkout',
      headers: authHeader(),
      payload: {
        plan: 'pro',
        successUrl: 'https://app.example.com/success',
        cancelUrl: 'https://app.example.com/cancel',
      },
    });
    expect(res.statusCode).toBe(201);
    expect(mockStripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_RETURNING' }),
    );
  });
});

describe('resolveEffectivePlan (BILLING_ENFORCE_ACTIVE_STATUS)', () => {
  it('preserves legacy plan resolution when enforcement flag is false and downgrades inactive rows when true', async () => {
    const { resolveEffectivePlan } = await import('../src/lib/plans.js');
    expect(resolveEffectivePlan({ plan: 'pro', status: 'past_due' }, false)).toBe('pro');
    expect(resolveEffectivePlan({ plan: 'pro', status: 'past_due' }, true)).toBe('free');
    expect(resolveEffectivePlan({ plan: 'enterprise', status: 'canceled' }, true)).toBe('free');
    expect(resolveEffectivePlan({ plan: 'enterprise', status: 'unpaid' }, true)).toBe('free');
    expect(resolveEffectivePlan({ plan: 'pro', status: 'active' }, true)).toBe('pro');
    expect(resolveEffectivePlan({ plan: 'enterprise', status: 'trialing' }, true)).toBe('enterprise');
    expect(resolveEffectivePlan({ plan: 'pro' }, true)).toBe('free');
  });
});
