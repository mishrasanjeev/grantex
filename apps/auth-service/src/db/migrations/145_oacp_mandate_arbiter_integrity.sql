-- Forward-only integrity migration for OACP mandates, ACP allowances, and arbiter decisions (PR-8).

-- 1. Scope commerce_arbiter_decisions primary key to (tenant_id, decision_id)
--    so one tenant cannot conflict-DoS or probe another tenant's decision IDs (H-14).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'commerce_arbiter_decisions'::regclass
       AND contype = 'p'
       AND pg_get_constraintdef(oid) = 'PRIMARY KEY (decision_id)'
  ) THEN
    ALTER TABLE commerce_arbiter_decisions
      DROP CONSTRAINT commerce_arbiter_decisions_pkey;
    ALTER TABLE commerce_arbiter_decisions
      ADD CONSTRAINT commerce_arbiter_decisions_pkey PRIMARY KEY (tenant_id, decision_id);
  END IF;
END
$$;

-- 2. Enforce at most one active issued PaymentMandate per CartMandate (C-17).
CREATE UNIQUE INDEX IF NOT EXISTS uq_oacp_mandates_active_payment_per_cart
  ON oacp_mandates(tenant_id, parent_jti)
  WHERE mandate_type = 'payment' AND status = 'issued' AND parent_jti IS NOT NULL;

-- 3. Track issued ACP delegate-payment allowances per checkout passport so a
--    single passport cannot mint unbounded "one_time" allowances above its cap (C-17).
CREATE TABLE IF NOT EXISTS commerce_acp_allowances (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL,
  merchant_id         TEXT NOT NULL,
  passport_jti        TEXT NOT NULL,
  checkout_session_id TEXT NOT NULL,
  amount_minor_units  BIGINT NOT NULL CHECK (amount_minor_units >= 0),
  currency            TEXT NOT NULL,
  expires_at          TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_commerce_acp_allowances_session UNIQUE (tenant_id, passport_jti, checkout_session_id)
);

CREATE INDEX IF NOT EXISTS idx_commerce_acp_allowances_passport
  ON commerce_acp_allowances(tenant_id, passport_jti);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'grantex_app') THEN
    EXECUTE 'GRANT SELECT, INSERT ON commerce_acp_allowances TO grantex_app';
  END IF;
END
$$;
