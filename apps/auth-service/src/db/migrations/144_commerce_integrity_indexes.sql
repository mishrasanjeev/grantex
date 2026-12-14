-- Forward-only integrity indexes for Commerce V1 payment intents and webhooks.
-- 1. Enforce at most one active or settled payment intent per cart (C-13).
CREATE UNIQUE INDEX IF NOT EXISTS uq_commerce_payment_intents_active_cart
  ON commerce_payment_intents(tenant_id, cart_id)
  WHERE status IN ('created', 'authorized', 'checkout_created', 'payment_pending', 'paid');

-- 2. Scope provider webhook deduplication strictly to validly signed events so
--    unauthenticated forged requests cannot poison event IDs (C-15).
DROP INDEX IF EXISTS uq_provider_webhook_tenant_merchant_event;
DROP INDEX IF EXISTS uq_provider_webhook_tenant_payment_event;
DROP INDEX IF EXISTS uq_provider_webhook_tenant_unknown_event;

CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_webhook_tenant_merchant_event
  ON commerce_provider_webhook_events(tenant_id, provider_key, merchant_id, provider_event_id)
  WHERE tenant_id IS NOT NULL AND merchant_id IS NOT NULL AND signature_validation_status = 'valid';

CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_webhook_tenant_payment_event
  ON commerce_provider_webhook_events(tenant_id, provider_key, provider_payment_id, provider_event_id)
  WHERE tenant_id IS NOT NULL AND provider_payment_id IS NOT NULL AND signature_validation_status = 'valid';

CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_webhook_tenant_unknown_event
  ON commerce_provider_webhook_events(tenant_id, source_type, source_key, provider_event_id, payload_hash)
  WHERE tenant_id IS NOT NULL AND merchant_id IS NULL AND provider_payment_id IS NULL AND signature_validation_status = 'valid';

-- 3. Scope merchant catalog webhook deduplication strictly to validly signed events (C-15).
DROP INDEX IF EXISTS uq_merchant_webhook_source_event;

CREATE UNIQUE INDEX IF NOT EXISTS uq_merchant_webhook_source_event
  ON commerce_merchant_webhook_events(tenant_id, merchant_id, source_key, provider_event_id)
  WHERE signature_validation_status = 'valid';
