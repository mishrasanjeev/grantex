// SPDX-License-Identifier: LicenseRef-Orchestrum-Personal-Use-1.0
/**
 * ACP surfaces Grantex serves to the merchant runtime, under /v1/commerce.
 *
 * Authentication: the commerce caller resolver. Each route accepts the
 * AgenticOrg service token with the one route scope it carries there (for a
 * tenant in COMMERCE_C6Z_AUTHORITY_SERVICE_TENANTS, or an enrolled tenant and
 * one of its enrolled merchants), an operator of the tenant, or the platform
 * admin.
 *
 *   POST /oacp/acp/delegate-payment-allowance   ACP delegate-payment allowance and
 *                                               risk-signal envelope from a checkout
 *                                               Commerce Passport (G35)
 *   GET  /oacp/acp/orders/:orderId/event        ACP order_create / order_update event
 *                                               body for a Grantex order (G37)
 */
import type { FastifyInstance } from 'fastify';
import { ACP_DELEGATE_PAYMENT_ALLOWANCE_SCOPE, ACP_ORDER_EVENTS_READ_SCOPE } from '../lib/commerce/caller.js';
import {
  ACP_ORDER_EVENT_TYPES,
  AcpOrderEventError,
  mapGrantexOrderToAcpEvent,
  type AcpOrderEventType,
  type GrantexOrderHandoffRecord,
  type GrantexOrderRecord,
} from '../lib/commerce/acp-order-events.js';
import {
  AcpAllowanceError,
  assertNoCardData,
  deriveAcpDelegatePaymentEnvelope,
} from '../lib/commerce/acp-delegate-payment.js';
import { verifyCommercePassport, type VerifyPassportError } from '../lib/commerce/passport.js';
import { appendCommerceAudit } from '../lib/commerce/audit.js';
import { CommerceHttpError } from '../lib/commerce/errors.js';
import { ulid } from 'ulid';
import { config } from '../config.js';
import { getSql, type TxSql } from '../db/client.js';
import { getRedis } from '../redis/client.js';
import { unverifiedMerchantClaim } from '../lib/commerce/oacp-service-tenants.js';
import { requireCallerForTenant, requireKind, serviceTenantVerdict } from './commerce-oacp-runtime.js';

interface AllowanceBody {
  tenant_id?: unknown;
  passport_jwt?: unknown;
  checkout_session_id?: unknown;
  merchant_id?: unknown;
  amount?: unknown;
  currency?: unknown;
}

const ALLOWANCE_FIELDS = new Set(['tenant_id', 'passport_jwt', 'checkout_session_id', 'merchant_id', 'amount', 'currency']);

function invalid(field: string, message: string): CommerceHttpError {
  return new CommerceHttpError(422, 'validation_failed', 'Request validation failed', {
    details: { fields: { [field]: message } },
    retryable: false,
  });
}

function passportFailure(error: VerifyPassportError): CommerceHttpError {
  if (error.kind === 'revocation_unavailable') {
    return new CommerceHttpError(503, 'revocation_unavailable', 'Passport revocation state is unavailable; refusing', { retryable: true });
  }
  if (error.kind === 'tenant_mismatch' || error.kind === 'merchant_mismatch') {
    return new CommerceHttpError(403, `passport_${error.kind}`, 'The passport belongs to another tenant or merchant', { retryable: false });
  }
  if (error.kind === 'revoked') {
    return new CommerceHttpError(403, 'passport_revoked', 'The passport is revoked', { retryable: false });
  }
  return new CommerceHttpError(400, 'passport_invalid', `Passport verification failed (${error.kind})`, { retryable: false });
}

export async function commerceOacpAcpRoutes(app: FastifyInstance) {
  app.post<{ Body: AllowanceBody }>('/oacp/acp/delegate-payment-allowance', async (request, reply) => {
    requireKind(request);
    const body = (request.body ?? {}) as AllowanceBody;
    if (typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be a JSON object');
    try {
      assertNoCardData(body);
    } catch (err) {
      if (err instanceof AcpAllowanceError) throw new CommerceHttpError(err.status, err.code, err.message, { retryable: false });
      throw err;
    }
    const unknown = Object.keys(body).find((key) => !ALLOWANCE_FIELDS.has(key));
    if (unknown !== undefined) throw invalid(unknown, 'unknown member');
    if (typeof body.tenant_id !== 'string' || body.tenant_id.length === 0) throw invalid('tenant_id', 'required');
    // The merchant: the one named, else the passport's (verified below, so
    // reading it early can only refuse sooner).
    await requireCallerForTenant(request, body.tenant_id, ACP_DELEGATE_PAYMENT_ALLOWANCE_SCOPE,
      typeof body.merchant_id === 'string' ? body.merchant_id : unverifiedMerchantClaim(body.passport_jwt), {
        code: 'tenant_not_allowed', message: 'Caller may not derive allowances for this tenant',
      });
    if (typeof body.passport_jwt !== 'string' || body.passport_jwt.length === 0 || body.passport_jwt.length > 8192) {
      throw invalid('passport_jwt', 'required compact JWT');
    }
    if (typeof body.checkout_session_id !== 'string') throw invalid('checkout_session_id', 'required');
    if (body.merchant_id !== undefined && (typeof body.merchant_id !== 'string' || body.merchant_id.length === 0)) {
      throw invalid('merchant_id', 'must be a non-empty string');
    }
    if (body.amount !== undefined && typeof body.amount !== 'number') throw invalid('amount', 'must be an integer in minor units');
    if (body.currency !== undefined && typeof body.currency !== 'string') throw invalid('currency', 'must be an ISO 4217 code');

    const sql = getSql();
    let redis: import('ioredis').Redis | null = null;
    try { redis = getRedis(); } catch { redis = null; }
    // Payment-affecting: the online revocation check runs and fails closed.
    const verified = await verifyCommercePassport(sql, redis, body.passport_jwt, {
      mode: 'payment_affecting',
      expectedTenantId: body.tenant_id,
      ...(typeof body.merchant_id === 'string' ? { expectedMerchantId: body.merchant_id } : {}),
    });
    const audit = (
      db: ReturnType<typeof getSql>,
      eventType: 'acp.delegate_payment_allowance.issued' | 'acp.delegate_payment_allowance.refused',
      metadata: Record<string, unknown>,
      passport?: { jti: string; merchantId: string; agentId: string; subject: string; policyVersion: string | null },
    ) =>
      appendCommerceAudit(db, {
        tenantId: body.tenant_id as string,
        merchantId: passport?.merchantId ?? null,
        agentId: passport?.agentId ?? null,
        userPrincipalId: passport?.subject ?? null,
        eventType,
        resourceType: 'acp_checkout_session',
        resourceId: body.checkout_session_id as string,
        passportJti: passport?.jti ?? null,
        policyVersion: passport?.policyVersion ?? null,
        requestId: request.id,
        metadata,
      });
    if (!verified.ok) {
      await audit(sql, 'acp.delegate_payment_allowance.refused', { refusal: `passport_${verified.error.kind}` }).catch(() => undefined);
      throw passportFailure(verified.error);
    }

    const passport = verified.passport;
    const checkoutSessionId = body.checkout_session_id;
    let envelope: ReturnType<typeof deriveAcpDelegatePaymentEnvelope>;
    let recorded: { id: string };
    try {
      const outcome = await sql.begin(async (_tx) => {
        const tx = _tx as unknown as TxSql;
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`acp-allowance:${passport.tenantId}:${passport.jti}`}, 29))`;
        const existingRows = await tx<Array<{
          checkout_session_id: string;
          amount_minor_units: string | number;
          currency: string;
        }>>`
          SELECT checkout_session_id, amount_minor_units, currency
            FROM commerce_acp_allowances
           WHERE tenant_id = ${passport.tenantId}
             AND passport_jti = ${passport.jti}
        `;
        const existingForSession = existingRows.find((r) => r.checkout_session_id === checkoutSessionId);
        const allocatedOther = existingRows
          .filter((r) => r.checkout_session_id !== checkoutSessionId)
          .reduce((sum, r) => sum + Number(r.amount_minor_units), 0);
        const passportCap = passport.maxAmount ?? 0;
        const remainingCap = Math.max(0, passportCap - allocatedOther);

        const derived = deriveAcpDelegatePaymentEnvelope(passport, {
          checkout_session_id: checkoutSessionId,
          amount: body.amount as number | undefined,
          currency: body.currency as string | undefined,
          remainingCap,
          bindRequestedAmount: config.acpAllowanceBindRequestedAmount,
        });

        if (existingForSession) {
          const existingAmount = Number(existingForSession.amount_minor_units);
          if (existingForSession.currency.toLowerCase() !== derived.allowance.currency.toLowerCase()
            || (typeof body.amount === 'number' && body.amount > existingAmount)) {
            throw new CommerceHttpError(409, 'allowance_conflict',
              'An allowance was already issued for this checkout session with different terms',
              { retryable: false });
          }
          derived.allowance.max_amount = existingAmount;
        } else {
          if (allocatedOther > 0 && remainingCap <= 0 && derived.allowance.max_amount >= 0) {
            throw new AcpAllowanceError('allowance_exceeds_passport_cap', 422,
              'This checkout passport has already exhausted its allowance cap across prior checkout sessions');
          }
          if (allocatedOther + derived.allowance.max_amount > passportCap) {
            throw new AcpAllowanceError('allowance_exceeds_passport_cap', 422,
              'Cumulative allowances exceed the passport amount cap');
          }
          const allowanceId = `cacpa_${ulid()}`;
          await tx`
            INSERT INTO commerce_acp_allowances (
              id, tenant_id, merchant_id, passport_jti, checkout_session_id,
              amount_minor_units, currency, expires_at
            ) VALUES (
              ${allowanceId}, ${passport.tenantId}, ${passport.merchantId}, ${passport.jti},
              ${checkoutSessionId}, ${derived.allowance.max_amount}, ${derived.allowance.currency},
              ${derived.allowance.expires_at}::timestamptz
            )
          `;
        }

        // The allowance is recorded before it is returned: no record, no allowance.
        const auditRow = await audit(tx as unknown as ReturnType<typeof getSql>, 'acp.delegate_payment_allowance.issued', {
          allowance: derived.allowance,
          risk_signal_count: derived.risk_signals.length,
          checks: derived.authority.checks,
        }, passport);
        return { envelope: derived, recorded: auditRow };
      });
      envelope = outcome.envelope;
      recorded = outcome.recorded;
    } catch (err) {
      if (err instanceof AcpAllowanceError) {
        await audit(sql, 'acp.delegate_payment_allowance.refused', { refusal: err.code }, passport).catch(() => undefined);
        throw new CommerceHttpError(err.status, err.code, err.message, { retryable: false });
      }
      throw err;
    }
    reply.header('cache-control', 'no-store');
    return reply.status(200).send({ ...envelope, audit_event_id: recorded.id });
  });

  app.get<{
    Params: { orderId: string };
    Querystring: { tenant_id?: string; permalink_base?: string; checkout_session_id?: string; event_type?: string };
  }>('/oacp/acp/orders/:orderId/event', async (request, reply) => {
    requireKind(request);
    const q = request.query;
    if (typeof q.tenant_id !== 'string' || q.tenant_id.length === 0) throw invalid('tenant_id', 'required');
    await requireCallerForTenant(request, q.tenant_id, ACP_ORDER_EVENTS_READ_SCOPE, undefined, {
      code: 'tenant_not_allowed', message: 'Caller may not read orders for this tenant',
    });
    if (typeof q.permalink_base !== 'string' || q.permalink_base.length === 0) throw invalid('permalink_base', 'required https URL');
    if (q.event_type !== undefined && !(ACP_ORDER_EVENT_TYPES as readonly string[]).includes(q.event_type)) {
      throw invalid('event_type', `must be one of ${ACP_ORDER_EVENT_TYPES.join(', ')}`);
    }
    if (q.checkout_session_id !== undefined && !/^[A-Za-z0-9_.:-]{1,256}$/.test(q.checkout_session_id)) {
      throw invalid('checkout_session_id', 'must be 1 to 256 URL-safe characters');
    }
    const sql = getSql();
    const orders = await sql<Array<GrantexOrderRecord & { merchant_id?: string | null }>>`
      SELECT id, merchant_id, cart_id, payment_intent_id, status, line_items_snapshot, commercial_facts_snapshot,
             created_at, updated_at
        FROM commerce_orders
       WHERE tenant_id = ${q.tenant_id} AND id = ${request.params.orderId}
    `;
    const row = orders[0];
    // Another tenant's order, or for an enrolled tenant's service caller a
    // merchant it did not enrol, answers exactly like a missing one.
    const merchantOutOfScope = row !== undefined
      && (request.commerceCaller as { kind?: string } | undefined)?.kind === 'service'
      && (await serviceTenantVerdict(request, q.tenant_id, ACP_ORDER_EVENTS_READ_SCOPE, row.merchant_id ?? null)) !== 'allowed';
    if (!row || merchantOutOfScope) throw new CommerceHttpError(404, 'order_not_found', 'Order not found', { retryable: false });
    const { merchant_id: _merchant, ...order } = row;
    const handoffs = await sql<GrantexOrderHandoffRecord[]>`
      SELECT id, handoff_type, status, handoff_snapshot, created_at, updated_at
        FROM commerce_order_handoffs
       WHERE tenant_id = ${q.tenant_id} AND order_id = ${order.id}
       ORDER BY created_at, id
    `;
    try {
      const event = mapGrantexOrderToAcpEvent({
        order: { ...order, created_at: new Date(order.created_at).toISOString(), updated_at: new Date(order.updated_at).toISOString() },
        handoffs,
        permalink_base: q.permalink_base,
        checkout_session_id: q.checkout_session_id,
        event_type: q.event_type as AcpOrderEventType | undefined,
      });
      reply.header('cache-control', 'no-store');
      return reply.status(200).send({ event });
    } catch (err) {
      if (err instanceof AcpOrderEventError) {
        throw err.code === 'acp_order_checkout_reference_missing'
          ? new CommerceHttpError(409, err.code, err.message, { retryable: false })
          : invalid(err.code === 'invalid_permalink_base' ? 'permalink_base' : 'event_type', err.message);
      }
      throw err;
    }
  });
}
