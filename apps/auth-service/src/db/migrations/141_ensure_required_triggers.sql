-- Migration 141: Ensure all required audit-counter and revocation-feed triggers exist.
--
-- Earlier migrations (100, 112, 114) wrapped CREATE TRIGGER in an EXCEPTION
-- handler for lock_not_available (55P03) because the pre-ledger runner
-- re-applied every file on every boot. Under the once-only schema_migrations
-- ledger, a busy table could cause those migrations to record themselves as
-- applied without creating the triggers, leaving /v1/revocations stuck at 503.
--
-- This migration idempotently creates any missing trigger without swallowing
-- lock_not_available, so migrate.ts retries under its normal lock_timeout
-- policy and never records the migration as applied while a trigger is absent.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_entry_counter_trg') THEN
    CREATE TRIGGER audit_entry_counter_trg
      AFTER INSERT OR DELETE ON audit_entries
      FOR EACH ROW EXECUTE FUNCTION grantex_audit_entry_counter();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'grant_revocation_event_trg') THEN
    CREATE TRIGGER grant_revocation_event_trg
      AFTER UPDATE OF status ON grants
      FOR EACH ROW EXECUTE FUNCTION grantex_grant_revocation_event();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'grant_token_revocation_event_trg') THEN
    CREATE TRIGGER grant_token_revocation_event_trg
      AFTER UPDATE OF is_revoked ON grant_tokens
      FOR EACH ROW EXECUTE FUNCTION grantex_token_revocation_event();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'grant_deletion_event_trg') THEN
    CREATE TRIGGER grant_deletion_event_trg
      AFTER DELETE ON grants
      FOR EACH ROW EXECUTE FUNCTION grantex_grant_deletion_event();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'grant_token_deletion_event_trg') THEN
    CREATE TRIGGER grant_token_deletion_event_trg
      AFTER DELETE ON grant_tokens
      FOR EACH ROW EXECUTE FUNCTION grantex_token_deletion_event();
  END IF;
END
$$;
