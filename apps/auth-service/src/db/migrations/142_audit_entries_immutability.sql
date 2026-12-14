-- Migration 142: Enforce append-only immutability on audit_entries.
--
-- audit_entries backs the per-developer cryptographic hash chain used by
-- compliance evidence packs and regulatory exports. Normal application and
-- database sessions must not UPDATE, DELETE, or TRUNCATE audit rows.
-- Controlled maintenance or tamper-detection tests may opt in strictly within
-- a single transaction via `SET LOCAL grantex.allow_audit_mutation = 'true'`.

CREATE OR REPLACE FUNCTION grantex_audit_entries_immutable() RETURNS trigger AS $$
BEGIN
  IF current_setting('grantex.allow_audit_mutation', true) = 'true' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_entries is append-only and immutable (% blocked)', TG_OP
    USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'audit_entries_immutable_trg'
  ) THEN
    CREATE TRIGGER audit_entries_immutable_trg
      BEFORE UPDATE OR DELETE ON audit_entries
      FOR EACH ROW EXECUTE FUNCTION grantex_audit_entries_immutable();
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'audit_entries_no_truncate_trg'
  ) THEN
    CREATE TRIGGER audit_entries_no_truncate_trg
      BEFORE TRUNCATE ON audit_entries
      FOR EACH STATEMENT EXECUTE FUNCTION grantex_audit_entries_immutable();
  END IF;
END
$$;
