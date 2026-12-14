-- Forward-only migration for JSONB double-encoding repair, unique active policy
-- bundles, SCIM external_id uniqueness, and custom-domain anti-squatting (PR-9).

-- 1. Idempotently repair any legacy double-encoded JSONB strings where
--    JSON.stringify(...) was passed to a JSONB column instead of sql.json(...) (H-10).
DO $$
DECLARE
  target RECORD;
  rec RECORD;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('scim_users', 'id', 'emails'),
      ('vault_credentials', 'id', 'metadata'),
      ('anomalies', 'id', 'metadata'),
      ('anomaly_rules', 'id', 'condition'),
      ('anomaly_channels', 'id', 'config'),
      ('commerce_policies', 'id', 'rules'),
      ('commerce_tenants', 'id', 'metadata'),
      ('commerce_product_variants', 'id', 'attributes'),
      ('commerce_agents', 'id', 'public_key_jwk'),
      ('commerce_payment_intents', 'id', 'provider_metadata'),
      ('commerce_idempotency_records', 'id', 'response_body'),
      ('commerce_provider_webhook_events', 'id', 'provider_metadata'),
      ('commerce_provider_webhook_events', 'id', 'safe_headers_json')
    ) AS t(tbl, pk, col)
  LOOP
    IF EXISTS (
      SELECT 1
        FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = target.tbl
         AND column_name = target.col
         AND data_type = 'jsonb'
    ) THEN
      FOR rec IN EXECUTE format(
        'SELECT %I::text AS row_id, (%I #>> ''{}'') AS raw_text FROM %I WHERE jsonb_typeof(%I) = ''string''',
        target.pk, target.col, target.tbl, target.col
      )
      LOOP
        BEGIN
          IF rec.raw_text IS NOT NULL AND (left(btrim(rec.raw_text), 1) IN ('{', '[')) THEN
            EXECUTE format(
              'UPDATE %I SET %I = $1::jsonb WHERE %I::text = $2',
              target.tbl, target.col, target.pk
            ) USING rec.raw_text, rec.row_id;
          END IF;
        EXCEPTION WHEN invalid_text_representation THEN
          NULL;
        END;
      END LOOP;
    END IF;
  END LOOP;
END
$$;

-- 2. Enforce at most one active policy bundle per (developer_id, format) (M-20).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'policy_bundles') THEN
    UPDATE policy_bundles pb
       SET active = FALSE
     WHERE pb.active = TRUE
       AND pb.id NOT IN (
         SELECT DISTINCT ON (developer_id, format) id
           FROM policy_bundles
          WHERE active = TRUE
          ORDER BY developer_id, format, created_at DESC, id DESC
       );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_policy_bundles_active_per_dev_format
      ON policy_bundles(developer_id, format)
      WHERE active = TRUE;
  END IF;
END
$$;

-- 3. Prevent duplicate SCIM external_id per developer when clean (M-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'scim_users')
     AND NOT EXISTS (
       SELECT 1 FROM scim_users
        WHERE external_id IS NOT NULL
        GROUP BY developer_id, external_id
       HAVING COUNT(*) > 1
     ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_scim_users_developer_external_id
      ON scim_users(developer_id, external_id)
      WHERE external_id IS NOT NULL;
  END IF;
END
$$;

-- 4. Prevent unverified custom-domain squatting: global uniqueness applies only
--    to verified domains while per-developer uniqueness prevents self-duplicates (H-18).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'custom_domains') THEN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = 'custom_domains'::regclass
         AND conname = 'custom_domains_domain_key'
    ) THEN
      ALTER TABLE custom_domains DROP CONSTRAINT custom_domains_domain_key;
    END IF;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_custom_domains_verified_domain
      ON custom_domains(domain)
      WHERE verified = TRUE;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_custom_domains_dev_domain
      ON custom_domains(developer_id, domain);
  END IF;
END
$$;
