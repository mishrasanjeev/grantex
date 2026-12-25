-- Forward-only migration for Wave 2 prepaid-wallet async 3-phase Saga states.
-- Allows external custody signing (wallet_payment_reservations.status = 'signing_pending')
-- and external funding verification (wallet_reload_requests.status = 'verifying_funding')
-- to execute outside PostgreSQL row/advisory locks while retaining crash recovery.

ALTER TABLE wallet_payment_reservations
  DROP CONSTRAINT IF EXISTS chk_wallet_reservation_status;
ALTER TABLE wallet_payment_reservations
  ADD CONSTRAINT chk_wallet_reservation_status
  CHECK (status IN ('signing_pending', 'reserved', 'settled', 'released', 'expired'));

CREATE INDEX IF NOT EXISTS idx_wallet_reservation_signing_pending
  ON wallet_payment_reservations(wallet_id, created_at)
  WHERE status = 'signing_pending';

ALTER TABLE wallet_reload_requests
  DROP CONSTRAINT IF EXISTS chk_wallet_reload_status;
ALTER TABLE wallet_reload_requests
  ADD CONSTRAINT chk_wallet_reload_status
  CHECK (status IN ('pending', 'approved', 'verifying_funding', 'rejected', 'cancelled', 'funded'));

CREATE INDEX IF NOT EXISTS idx_wallet_reload_verifying_funding
  ON wallet_reload_requests(wallet_id, updated_at)
  WHERE status = 'verifying_funding';
