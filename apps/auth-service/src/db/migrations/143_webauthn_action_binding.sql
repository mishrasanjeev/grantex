-- Bind WebAuthn consent assertions to the intended decision ('approve' or 'deny'),
-- track late-bound OAuth PAR principal selection, and store a single-use browser-held
-- consent proof hash so a live Deny ceremony cannot be raced into a fido_verified Approve.

ALTER TABLE webauthn_challenges
  ADD COLUMN IF NOT EXISTS action TEXT
    CHECK (action IS NULL OR action IN ('approve', 'deny'));

ALTER TABLE webauthn_challenges
  ADD COLUMN IF NOT EXISTS principal_late_bound BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE auth_requests
  ADD COLUMN IF NOT EXISTS fido_verified_action TEXT
    CHECK (fido_verified_action IS NULL OR fido_verified_action IN ('approve', 'deny'));

ALTER TABLE auth_requests
  ADD COLUMN IF NOT EXISTS fido_proof_hash TEXT;
