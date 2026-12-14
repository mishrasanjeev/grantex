import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { runMigrations } from '../src/db/migrate.js';

const testDir = dirname(fileURLToPath(import.meta.url));
const serviceDir = join(testDir, '..');
const migrationsDir = join(serviceDir, 'src', 'db', 'migrations');

const indexMigrations = [
  '064_agents_developer_created_index.sql',
  '065_auth_requests_owner_agent_index.sql',
  '066_grants_developer_issued_index.sql',
  '067_grants_active_expiry_index.sql',
  '068_grants_principal_session_index.sql',
  '069_grants_parent_index.sql',
  '070_grant_tokens_grant_index.sql',
  '071_refresh_tokens_grant_index.sql',
  '072_audit_developer_timestamp_index.sql',
  '073_audit_principal_timestamp_index.sql',
  '074_webhooks_developer_created_index.sql',
  '075_webhook_deliveries_webhook_created_index.sql',
  '076_policies_evaluation_index.sql',
  '077_anomalies_developer_detected_index.sql',
  '078_commerce_products_listing_index.sql',
  '079_commerce_variants_product_listing_index.sql',
  '081_commerce_products_search_index.sql',
  '082_grants_agent_principal_history_index.sql',
  '083_grants_status_listing_index.sql',
  '084_audit_agent_timestamp_index.sql',
  '085_webhook_deliveries_status_index.sql',
  '086_anomalies_status_listing_index.sql',
] as const;

describe('database performance migrations', () => {
  it.each(indexMigrations)('%s builds exactly one index without a blocking table build', (file) => {
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    expect(sql.match(/CREATE INDEX CONCURRENTLY/gi)).toHaveLength(1);
    expect(sql.match(/CREATE INDEX/gi)).toHaveLength(1);
    expect(sql).toMatch(/IF NOT EXISTS/i);
  });

  it('installs pg_trgm before creating the matching catalog search index', () => {
    const extension = readFileSync(join(migrationsDir, '080_pg_trgm_extension.sql'), 'utf8');
    const index = readFileSync(join(migrationsDir, '081_commerce_products_search_index.sql'), 'utf8');
    const catalog = readFileSync(join(serviceDir, 'src', 'lib', 'commerce', 'catalog.ts'), 'utf8');
    const searchDocument = "COALESCE(p.title, '') || ' ' || COALESCE(p.brand, '') || ' ' || p.product_id";

    expect(extension).toMatch(/CREATE EXTENSION IF NOT EXISTS pg_trgm/i);
    expect(index).toContain('gin_trgm_ops');
    expect(catalog.match(new RegExp(searchDocument.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))).toHaveLength(2);
  });

  it('uses concrete predicates for high-volume optional-filter routes', () => {
    for (const file of ['grants.ts', 'audit.ts', 'webhooks.ts', 'anomalies.ts']) {
      const source = readFileSync(join(serviceDir, 'src', 'routes', file), 'utf8');
      expect(source).not.toMatch(/IS NULL OR/i);
    }
  });

  it('serializes startup migrations on one reserved database session', () => {
    const source = readFileSync(join(serviceDir, 'src', 'db', 'migrate.ts'), 'utf8');
    expect(source).toContain('sql.reserve()');
    expect(source).toContain("pg_try_advisory_lock(hashtextextended('grantex:migrations', 0))");
    expect(source).toContain("pg_advisory_unlock(hashtextextended('grantex:migrations', 0))");
    expect(source).toContain('migrationSql.release()');
  });

  it('stores refresh-token replay recovery metadata', () => {
    const sql = readFileSync(join(migrationsDir, '088_refresh_token_replay_window.sql'), 'utf8');

    expect(sql).toContain('ADD COLUMN IF NOT EXISTS used_at TIMESTAMPTZ');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS rotated_to_token_id TEXT');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS replay_expires_at TIMESTAMPTZ');
    expect(sql).toContain('refresh_tokens_rotated_to_token_id_fkey');
    expect(sql).toMatch(/REFERENCES refresh_tokens\(id\)/);
  });

  it('adds DAAP request binding and durable exact-response recovery fields', () => {
    const sql = readFileSync(join(migrationsDir, '089_daap_security_hardening.sql'), 'utf8');

    expect(sql).toContain('ADD COLUMN IF NOT EXISTS redirect_uris TEXT[]');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS resource_servers TEXT[]');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS public_jwk JSONB');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS agent_key_thumbprint TEXT');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS replay_request_hash TEXT');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS replay_grant_token TEXT');
    expect(sql).not.toContain('CREATE UNIQUE INDEX');
  });

  it('holds the migration lock while pending files run, and releases the connection', async () => {
    const migrationSql = Object.assign(vi.fn().mockResolvedValue([]), {
      unsafe: vi.fn().mockImplementation(async (stmt: string) =>
        (stmt.includes('pg_try_advisory_lock') ? [{ acquired: true }] : [])),
      release: vi.fn(),
    });
    const sql = { reserve: vi.fn().mockResolvedValue(migrationSql) };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    let summary;
    try {
      summary = await runMigrations(sql as never);
    } finally {
      log.mockRestore();
    }

    const tagged = migrationSql.mock.calls.map((call) => (call[0] as string[]).join(''));
    const statements = migrationSql.unsafe.mock.calls.map((call) => call[0] as string);
    expect(sql.reserve).toHaveBeenCalledOnce();
    expect(statements[0]).toContain('pg_try_advisory_lock');
    expect(statements[statements.length - 1]).toContain('pg_advisory_unlock');
    // The session's lock_timeout is put back before the connection returns to
    // the pool, so application statements do not inherit it and abort on a
    // contended row instead of waiting.
    expect(statements[statements.length - 2]).toBe('RESET lock_timeout');
    expect(statements.indexOf('RESET lock_timeout'))
      .toBeGreaterThan(statements.findIndex((statement) => statement.startsWith('SET lock_timeout')));
    expect(tagged.some((query) => query.includes('SELECT filename, checksum FROM schema_migrations'))).toBe(true);
    expect(migrationSql.release).toHaveBeenCalledOnce();

    // An empty ledger means every file is pending, and each one is recorded.
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
    const executed = migrationSql.unsafe.mock.calls.map((call) => call[0] as string);
    expect(executed.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS schema_migrations'))).toBe(true);
    expect(executed.some((statement) => statement.startsWith('SET lock_timeout'))).toBe(true);
    expect(summary.applied).toEqual(files);
    expect(
      tagged.filter((query) => query.includes('INSERT INTO schema_migrations')),
    ).toHaveLength(files.length);
  });

  /**
   * A `CREATE INDEX CONCURRENTLY` file must not get a ledger row while one of
   * its indexes is invalid.
   *
   * Postgres creates the catalog entry before it waits, so a timed-out build
   * leaves the index behind, invalid. The retry re-runs the same
   * `IF NOT EXISTS` statement, which matches that index by name and skips —
   * so the statement "succeeds" and, before this guard, the ledger row went
   * in on top. The file is never pending again, so nothing ever repairs it:
   * the index stays unusable for reads and maintained on every write, for
   * good.
   *
   * Here the file runs cleanly and the catalogue still reports its index
   * invalid, which is that state exactly.
   */
  it('refuses to record a concurrent-index file while its index is invalid', async () => {
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
    const concurrent = files.find((f) => f.includes('grants_parent_index'))!;
    const indexName = 'idx_grants_parent';
    // Everything applied except the one concurrent file.
    const ledger = files.filter((f) => f !== concurrent).map((filename) => ({
      filename,
      checksum: createHash('sha256')
        .update(readFileSync(join(migrationsDir, filename), 'utf8'), 'utf8')
        .digest('hex'),
    }));

    const migrationSql = Object.assign(
      vi.fn().mockImplementation(async (strings: TemplateStringsArray) => {
        const query = strings.join('');
        if (query.includes('FROM schema_migrations')) return ledger;
        // The catalogue says the index this file builds is invalid — the
        // state a timed-out build leaves behind.
        if (query.includes('NOT i.indisvalid')) return [{ indexname: indexName }];
        return [];
      }),
      {
        unsafe: vi.fn().mockImplementation(async (stmt: string) =>
          (stmt.includes('pg_try_advisory_lock') ? [{ acquired: true }] : [])),
        release: vi.fn(),
      },
    );
    const sql = { reserve: vi.fn().mockResolvedValue(migrationSql) };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      await expect(runMigrations(sql as never)).rejects.toThrow(new RegExp(concurrent));
    } finally {
      log.mockRestore();
      warn.mockRestore();
    }

    const tagged = migrationSql.mock.calls.map((call) => (call[0] as string[]).join(''));
    const statements = migrationSql.unsafe.mock.calls.map((call) => call[0] as string);
    // No ledger row for it: a recorded file is never run again, so this is
    // the difference between a bad boot and a permanently invalid index.
    expect(tagged.some((query) => query.includes('INSERT INTO schema_migrations'))).toBe(false);
    // It tried to repair it first, and on every attempt rather than once
    // before the loop — the pass used to run once, over the pending files,
    // and so could not see an index this run's own retry had invalidated.
    const repairs = statements.filter((statement) => statement.startsWith('DROP INDEX CONCURRENTLY'));
    expect(repairs.length).toBeGreaterThan(1);
    expect(repairs[0]).toContain(indexName);
    // And the session is still put back before the connection is released.
    expect(statements).toContain('RESET lock_timeout');
    expect(migrationSql.release).toHaveBeenCalledOnce();
  });

  it('runs no migration file, and takes no lock on a table, when the ledger has them all', async () => {
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
    const ledger = files.map((filename) => ({
      filename,
      checksum: createHash('sha256')
        .update(readFileSync(join(migrationsDir, filename), 'utf8'), 'utf8')
        .digest('hex'),
    }));
    const migrationSql = Object.assign(
      vi.fn().mockImplementation(async (strings: TemplateStringsArray) =>
        (strings.join('').includes('FROM schema_migrations') ? ledger : [])),
      {
        unsafe: vi.fn().mockImplementation(async (stmt: string) =>
          (stmt.includes('pg_try_advisory_lock') ? [{ acquired: true }] : [])),
        release: vi.fn(),
      },
    );
    const sql = { reserve: vi.fn().mockResolvedValue(migrationSql) };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    let summary;
    try {
      summary = await runMigrations(sql as never);
    } finally {
      log.mockRestore();
    }

    expect(summary.applied).toEqual([]);
    expect(summary.skipped).toBe(files.length);
    expect(summary.changed).toEqual([]);
    // Only the ledger table is touched: no ALTER TABLE, no CREATE INDEX, and
    // so no lock request queued in front of live traffic (FINDINGS G-18).
    const executed = migrationSql.unsafe.mock.calls.map((call) => call[0] as string);
    expect(executed.filter((statement) => /ALTER TABLE|CREATE INDEX|CREATE TRIGGER/i.test(statement))).toEqual([]);
    expect(executed.filter((statement) => /CREATE TABLE/i.test(statement))).toEqual([
      expect.stringContaining('CREATE TABLE IF NOT EXISTS schema_migrations'),
    ]);
    // Nothing else runs at all: lock, ledger table, reset, unlock.
    expect(executed).toHaveLength(4);
    // With nothing pending the timeout is never set, so there is nothing to
    // leak — but the reset runs anyway, because it is cheaper than reasoning
    // about which path set it.
    expect(executed.some((statement) => statement.startsWith('SET lock_timeout'))).toBe(false);
    expect(executed).toContain('RESET lock_timeout');
  });
});
