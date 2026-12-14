-- Migration 140: Budget finite-amount CHECK constraints and Stripe webhook deduplication / ordering.
--
-- Budget allocations and debits use NUMERIC(18, 4), which in PostgreSQL 14+
-- accepts 'NaN' and 'Infinity'. Adding NOT VALID CHECK constraints followed by
-- VALIDATE CONSTRAINT rejects non-finite or non-positive amounts without taking
-- an ACCESS EXCLUSIVE lock across table validation.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_budget_allocations_initial_finite_positive'
  ) THEN
    ALTER TABLE budget_allocations
      ADD CONSTRAINT chk_budget_allocations_initial_finite_positive
      CHECK (
        initial_budget > 0
        AND initial_budget <> 'NaN'::numeric
        AND initial_budget < 'Infinity'::numeric
      ) NOT VALID;
  END IF;
END $$;
ALTER TABLE budget_allocations VALIDATE CONSTRAINT chk_budget_allocations_initial_finite_positive;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_budget_allocations_remaining_finite_nonneg'
  ) THEN
    ALTER TABLE budget_allocations
      ADD CONSTRAINT chk_budget_allocations_remaining_finite_nonneg
      CHECK (
        remaining_budget >= 0
        AND remaining_budget <> 'NaN'::numeric
        AND remaining_budget < 'Infinity'::numeric
      ) NOT VALID;
  END IF;
END $$;
ALTER TABLE budget_allocations VALIDATE CONSTRAINT chk_budget_allocations_remaining_finite_nonneg;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_budget_transactions_amount_finite_positive'
  ) THEN
    ALTER TABLE budget_transactions
      ADD CONSTRAINT chk_budget_transactions_amount_finite_positive
      CHECK (
        amount > 0
        AND amount <> 'NaN'::numeric
        AND amount < 'Infinity'::numeric
      ) NOT VALID;
  END IF;
END $$;
ALTER TABLE budget_transactions VALIDATE CONSTRAINT chk_budget_transactions_amount_finite_positive;

-- Stripe webhook deduplication ledger and monotonic ordering guard on subscriptions.
CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  event_id      TEXT PRIMARY KEY,
  event_type    TEXT NOT NULL,
  event_created BIGINT,
  processed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS last_stripe_event_created BIGINT;
