import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { getSql, type TxSql } from '../db/client.js';
import { newSubscriptionId } from '../lib/ids.js';
import { isPlanName } from '../lib/plans.js';
import { getStripe } from '../lib/stripe.js';

type PlanParam = 'pro' | 'enterprise';

interface CheckoutBody {
  plan: PlanParam;
  successUrl: string;
  cancelUrl: string;
}

interface PortalBody {
  returnUrl: string;
}

export async function billingRoutes(app: FastifyInstance): Promise<void> {
  // ----------------------------------------------------------------
  // POST /v1/billing/webhook (Stripe → us)
  // Must be in its own child scope so we can install a raw-body
  // content-type parser without affecting the other billing routes.
  // ----------------------------------------------------------------
  await app.register(async (webhookApp: FastifyInstance) => {
    webhookApp.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      (_req, body, done) => {
        done(null, body as Buffer);
      },
    );

    webhookApp.post<{ Body: Buffer }>(
      '/v1/billing/webhook',
      { config: { skipAuth: true } },
      async (request, reply) => {
        const stripeWebhookSecret = config.stripeWebhookSecret;
        if (!stripeWebhookSecret) {
          return reply.status(503).send({ message: 'Billing not configured', code: 'SERVICE_UNAVAILABLE', requestId: request.id });
        }

        let stripe: ReturnType<typeof getStripe>;
        try {
          stripe = getStripe();
        } catch {
          return reply.status(503).send({ message: 'Billing not configured', code: 'SERVICE_UNAVAILABLE', requestId: request.id });
        }

        const sig = request.headers['stripe-signature'];
        if (!sig || typeof sig !== 'string') {
          return reply.status(400).send({ message: 'Missing stripe-signature header', code: 'BAD_REQUEST', requestId: request.id });
        }

        let event: ReturnType<typeof stripe.webhooks.constructEvent>;
        try {
          event = stripe.webhooks.constructEvent(request.body, sig, stripeWebhookSecret);
        } catch {
          return reply.status(400).send({ message: 'Invalid webhook signature', code: 'BAD_REQUEST', requestId: request.id });
        }

        const sql = getSql();
        const eventId = typeof event.id === 'string' && event.id.length > 0 ? event.id : null;
        const eventCreated = typeof event.created === 'number' && Number.isSafeInteger(event.created)
          ? event.created
          : null;

        let duplicate = false;
        await sql.begin(async (_tx) => {
          const tx = _tx as unknown as TxSql;
          if (eventId !== null) {
            const claimed = await tx<{ event_id: string }[]>`
              INSERT INTO stripe_webhook_events (event_id, event_type, event_created)
              VALUES (${eventId}, ${event.type}, ${eventCreated})
              ON CONFLICT (event_id) DO NOTHING
              RETURNING event_id
            `;
            if (!claimed[0]) {
              duplicate = true;
              return;
            }
          }

          if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
            const session = event.data.object as unknown as {
              customer?: string | { id?: string } | null;
              subscription?: string | { id?: string } | null;
              payment_status?: string | null;
              metadata?: { developerId?: string; plan?: string } | null;
            };
            const paymentStatus = session.payment_status;
            // For async payment methods (SEPA, ACH), checkout.session.completed fires
            // with payment_status === 'unpaid'; wait for async_payment_succeeded.
            if (
              event.type === 'checkout.session.completed'
              && typeof paymentStatus === 'string'
              && paymentStatus !== 'paid'
              && paymentStatus !== 'no_payment_required'
            ) {
              return;
            }

            const metadata = session.metadata ?? {};
            const { developerId, plan } = metadata;
            const customerId = extractStripeId(session.customer);
            const subscriptionId = extractStripeId(session.subscription);
            if (!developerId || !plan || !isPlanName(plan) || !customerId || !subscriptionId) {
              return;
            }

            await tx`
              INSERT INTO subscriptions (
                id, developer_id, stripe_customer_id, stripe_subscription_id, plan, status, last_stripe_event_created
              )
              VALUES (
                ${newSubscriptionId()}, ${developerId}, ${customerId}, ${subscriptionId}, ${plan}, 'active', ${eventCreated}
              )
              ON CONFLICT (developer_id) DO UPDATE SET
                stripe_customer_id        = EXCLUDED.stripe_customer_id,
                stripe_subscription_id    = EXCLUDED.stripe_subscription_id,
                plan                      = EXCLUDED.plan,
                status                    = 'active',
                last_stripe_event_created = COALESCE(EXCLUDED.last_stripe_event_created, subscriptions.last_stripe_event_created),
                updated_at                = now()
              WHERE ${eventCreated}::bigint IS NULL
                 OR subscriptions.last_stripe_event_created IS NULL
                 OR subscriptions.last_stripe_event_created <= ${eventCreated}::bigint
            `;
          } else if (event.type === 'customer.subscription.updated') {
            const sub = event.data.object as unknown as {
              id?: string;
              customer?: string | { id?: string };
              status?: string;
              current_period_end?: number | null;
              items?: { data?: Array<{ price?: { id?: string }; current_period_end?: number | null }> };
            };
            if (!sub.id || !sub.status) return;
            const firstItem = sub.items?.data?.[0];
            const priceId = firstItem?.price?.id ?? '';
            let plan: string = 'free';
            if (priceId === config.stripePricePro) plan = 'pro';
            else if (priceId === config.stripePriceEnterprise) plan = 'enterprise';

            // Stripe API >= 2025-03-31.basil (including 2026-06-24.dahlia) moved
            // current_period_end onto subscription items; fall back to top-level for older payloads.
            const rawPeriodEnd = firstItem?.current_period_end ?? sub.current_period_end ?? null;
            const periodEnd = typeof rawPeriodEnd === 'number' && Number.isFinite(rawPeriodEnd)
              ? rawPeriodEnd
              : null;

            await tx`
              UPDATE subscriptions SET
                plan                      = ${plan},
                status                    = ${sub.status},
                current_period_end        = COALESCE(to_timestamp(${periodEnd}::double precision), current_period_end),
                last_stripe_event_created = COALESCE(${eventCreated}::bigint, last_stripe_event_created),
                updated_at                = now()
              WHERE stripe_subscription_id = ${sub.id}
                AND (
                  ${eventCreated}::bigint IS NULL
                  OR last_stripe_event_created IS NULL
                  OR last_stripe_event_created <= ${eventCreated}::bigint
                )
            `;
          } else if (event.type === 'customer.subscription.deleted') {
            const sub = event.data.object as { id?: string };
            if (!sub.id) return;
            await tx`
              UPDATE subscriptions SET
                plan                      = 'free',
                status                    = 'canceled',
                last_stripe_event_created = COALESCE(${eventCreated}::bigint, last_stripe_event_created),
                updated_at                = now()
              WHERE stripe_subscription_id = ${sub.id}
                AND (
                  ${eventCreated}::bigint IS NULL
                  OR last_stripe_event_created IS NULL
                  OR last_stripe_event_created <= ${eventCreated}::bigint
                )
            `;
          } else if (event.type === 'invoice.payment_failed') {
            const inv = event.data.object as unknown as {
              subscription?: string | { id?: string } | null;
              parent?: { subscription_details?: { subscription?: string | { id?: string } | null } | null } | null;
              lines?: { data?: Array<{ parent?: { subscription_item_details?: { subscription?: string | { id?: string } | null } | null } | null }> } | null;
            };
            // Stripe API >= 2025-03-31.basil moved invoice.subscription under parent.subscription_details.
            const subscriptionId = extractStripeId(inv.parent?.subscription_details?.subscription)
              ?? extractStripeId(inv.lines?.data?.[0]?.parent?.subscription_item_details?.subscription)
              ?? extractStripeId(inv.subscription);
            if (!subscriptionId) return;
            await tx`
              UPDATE subscriptions SET
                status                    = 'past_due',
                last_stripe_event_created = COALESCE(${eventCreated}::bigint, last_stripe_event_created),
                updated_at                = now()
              WHERE stripe_subscription_id = ${subscriptionId}
                AND (
                  ${eventCreated}::bigint IS NULL
                  OR last_stripe_event_created IS NULL
                  OR last_stripe_event_created <= ${eventCreated}::bigint
                )
            `;
          }
        });

        if (duplicate) {
          return reply.send({ received: true, duplicate: true });
        }
        return reply.send({ received: true });
      },
    );
  });

  // ----------------------------------------------------------------
  // GET /v1/billing/subscription
  // ----------------------------------------------------------------
  app.get('/v1/billing/subscription', async (request, reply) => {
    const sql = getSql();
    const rows = await sql<{ plan: string; status: string; current_period_end: string | null }[]>`
      SELECT plan, status, current_period_end
      FROM subscriptions
      WHERE developer_id = ${request.developer.id}
    `;
    const row = rows[0];
    return reply.send({
      plan: row?.plan ?? 'free',
      status: row?.status ?? 'active',
      currentPeriodEnd: row?.current_period_end ?? null,
    });
  });

  // ----------------------------------------------------------------
  // POST /v1/billing/checkout
  // ----------------------------------------------------------------
  app.post<{ Body: CheckoutBody }>('/v1/billing/checkout', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const body = request.body as unknown;
    const { plan, successUrl, cancelUrl } =
      body && typeof body === 'object' && !Array.isArray(body)
        ? body as Partial<CheckoutBody>
        : {};

    if (!plan || !['pro', 'enterprise'].includes(plan)) {
      return reply.status(400).send({ message: "plan must be 'pro' or 'enterprise'", code: 'BAD_REQUEST', requestId: request.id });
    }
    if (!isRedirectUrl(successUrl) || !isRedirectUrl(cancelUrl)) {
      return reply.status(400).send({ message: 'successUrl and cancelUrl must be absolute HTTP(S) URLs', code: 'BAD_REQUEST', requestId: request.id });
    }

    const priceId = plan === 'pro' ? config.stripePricePro : config.stripePriceEnterprise;

    let stripe: ReturnType<typeof getStripe>;
    try {
      stripe = getStripe();
    } catch {
      return reply.status(503).send({ message: 'Billing not configured', code: 'SERVICE_UNAVAILABLE', requestId: request.id });
    }

    if (!priceId) {
      return reply.status(503).send({ message: 'Billing not configured', code: 'SERVICE_UNAVAILABLE', requestId: request.id });
    }

    const sql = getSql();
    const existingRows = await sql<{ stripe_customer_id: string | null; plan: string; status: string }[]>`
      SELECT stripe_customer_id, plan, status
      FROM subscriptions
      WHERE developer_id = ${request.developer.id}
      LIMIT 1
    `;
    const existing = existingRows[0];
    if (
      existing
      && existing.plan !== 'free'
      && (existing.status === 'active' || existing.status === 'trialing')
    ) {
      return reply.status(409).send({
        message: 'An active paid subscription already exists. Use POST /v1/billing/portal to manage or change your plan.',
        code: 'ALREADY_SUBSCRIBED',
        requestId: request.id,
      });
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      ...(existing?.stripe_customer_id ? { customer: existing.stripe_customer_id } : {}),
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: { developerId: request.developer.id, plan },
    });

    return reply.status(201).send({ checkoutUrl: session.url });
  });

  // ----------------------------------------------------------------
  // POST /v1/billing/portal
  // ----------------------------------------------------------------
  app.post<{ Body: PortalBody }>('/v1/billing/portal', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const body = request.body as unknown;
    const returnUrl = body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Partial<PortalBody>).returnUrl
      : undefined;
    if (!isRedirectUrl(returnUrl)) {
      return reply.status(400).send({ message: 'returnUrl must be an absolute HTTP(S) URL', code: 'BAD_REQUEST', requestId: request.id });
    }

    const sql = getSql();
    const rows = await sql<{ stripe_customer_id: string | null }[]>`
      SELECT stripe_customer_id FROM subscriptions WHERE developer_id = ${request.developer.id}
    `;
    const customerId = rows[0]?.stripe_customer_id;
    if (!customerId) {
      return reply.status(400).send({ message: 'No active subscription found. Complete a checkout first.', code: 'BAD_REQUEST', requestId: request.id });
    }

    let stripe: ReturnType<typeof getStripe>;
    try {
      stripe = getStripe();
    } catch {
      return reply.status(503).send({ message: 'Billing not configured', code: 'SERVICE_UNAVAILABLE', requestId: request.id });
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });

    return reply.status(201).send({ portalUrl: session.url });
  });
}

function isRedirectUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function extractStripeId(value: string | { id?: string } | null | undefined): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (value && typeof value === 'object' && typeof value.id === 'string' && value.id.length > 0) {
    return value.id;
  }
  return null;
}
