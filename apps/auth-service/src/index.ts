import { initTracing, shutdownTracing } from './lib/tracing.js';
import { config, ed25519ConfigWarnings, signingKeyConfigWarnings, validateConfig } from './config.js';
import { grantTokenClaimsStartupNotices } from './lib/grant-token-claims.js';
import { logLicenceNotice } from './lib/licence-notice.js';
import { initKeys, initEdKey, stopKeyReload } from './lib/crypto.js';
import { getSql } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { reportMigrationSummary } from './db/migration-report.js';
import { eventBridgeSettings } from './lib/event-bridge/settings.js';
import { revocationFeedSettings } from './lib/revocation-feed/settings.js';
import { getRedis } from './redis/client.js';
import { buildApp } from './server.js';
import { hashApiKey } from './lib/hash.js';
import { newDeveloperId } from './lib/ids.js';
import { newUsageDailyId } from './lib/ids.js';
import { startWebhookDeliveryWorker, stopWebhookDeliveryWorker } from './workers/webhookDelivery.js';
import { startAnomalyDetectionWorker, stopAnomalyDetectionWorker } from './workers/anomalyDetection.js';
import { startUsageRollupWorker } from './workers/usageRollup.js';
import {
  startRegistryIssuerStatusRecheckWorker,
  stopRegistryIssuerStatusRecheckWorker,
} from './workers/registryIssuerStatusRecheck.js';
import {
  startRegistryStatusReconciliationWorker,
  stopRegistryStatusReconciliationWorker,
} from './workers/registryStatusReconciliation.js';
import {
  startEventBridgeReceiptPruneWorker,
  stopEventBridgeReceiptPruneWorker,
} from './workers/eventBridgeReceiptPrune.js';
import {
  startRevocationFeedPruneWorker,
  stopRevocationFeedPruneWorker,
} from './workers/revocationFeedPrune.js';
import {
  startCommercePaymentReconciliationWorker,
  stopCommercePaymentReconciliationWorker,
} from './workers/commercePaymentReconciliation.js';
import {
  startDpdpConsentExpiryWorker,
  stopDpdpConsentExpiryWorker,
} from './workers/dpdpConsentExpiry.js';
import {
  startDpdpBreachDeadlineWorker,
  stopDpdpBreachDeadlineWorker,
} from './workers/dpdpBreachDeadlines.js';
import Fastify from 'fastify';
import { closeSql } from './db/client.js';
import { closeRedis } from './redis/client.js';

async function buildWorkerHealthApp(
  sql: ReturnType<typeof getSql>,
  redis: ReturnType<typeof getRedis>,
) {
  const app = Fastify({ logger: true });
  app.get('/livez', async () => ({ status: 'alive', mode: 'worker' }));
  app.get('/health', async (_req, reply) => {
    let dbOk = false;
    let redisOk = false;
    try {
      await sql`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    try {
      redisOk = (await redis.ping()) === 'PONG';
    } catch {
      redisOk = false;
    }
    const healthy = dbOk && redisOk;
    return reply.status(healthy ? 200 : 503).send({
      status: healthy ? 'healthy' : 'unhealthy',
      mode: 'worker',
      database: dbOk ? 'ok' : 'error',
      redis: redisOk ? 'ok' : 'error',
    });
  });
  return app;
}

async function main() {
  // State the licence terms first, so they appear even if startup fails.
  logLicenceNotice();

  // Validate required environment variables before anything else
  validateConfig();

  // Initialize OpenTelemetry tracing (must be first — hooks module loading)
  await initTracing();

  // Initialize DB connection
  const sql = getSql();

  // Apply anything this database has not seen (at most once per file), then
  // say what happened: a deploy can fail here, so the summary is logged and
  // counted rather than discarded.
  reportMigrationSummary(await runMigrations(sql), 'startup');

  for (const warning of [
    ...signingKeyConfigWarnings(config),
    ...grantTokenClaimsStartupNotices(config),
    ...ed25519ConfigWarnings(config, process.env['NODE_ENV']),
  ]) {
    console.warn(`[config] Warning: ${warning}`);
  }

  // Initialize the platform signing keys. After migrations, because the
  // postgres key store reads platform_signing_keys.
  await initKeys();

  // Initialize Ed25519 key (optional — for DID / VC support)
  await initEdKey();

  // Initialize Redis connection
  const redis = getRedis();
  await redis.connect();

  // Seed a live developer API key if configured (dev only)
  if (config.seedApiKey) {
    const seedKeyHash = hashApiKey(config.seedApiKey);
    const existing = await sql`SELECT id FROM developers WHERE api_key_hash = ${seedKeyHash}`;
    if (!existing[0]) {
      const devId = newDeveloperId();
      await sql`
        INSERT INTO developers (id, api_key_hash, name, mode)
        VALUES (${devId}, ${seedKeyHash}, 'Seed Developer', 'live')
        ON CONFLICT (api_key_hash) DO NOTHING
      `;
      console.log(`Seeded live developer: id=${devId}`);
    }
  }

  // Seed a sandbox developer API key if configured (dev only)
  if (config.seedSandboxKey) {
    const sandboxKeyHash = hashApiKey(config.seedSandboxKey);
    const existing = await sql`SELECT id FROM developers WHERE api_key_hash = ${sandboxKeyHash}`;
    if (!existing[0]) {
      const devId = newDeveloperId();
      await sql`
        INSERT INTO developers (id, api_key_hash, name, mode)
        VALUES (${devId}, ${sandboxKeyHash}, 'Seed Sandbox Developer', 'sandbox')
        ON CONFLICT (api_key_hash) DO NOTHING
      `;
      console.log(`Seeded sandbox developer: id=${devId}`);
    }
  }

  const runApi = config.workerMode === 'all' || config.workerMode === 'api';
  const runWorkers = config.workerMode === 'all' || config.workerMode === 'worker';

  const app = runApi ? await buildApp() : await buildWorkerHealthApp(sql, redis);

  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
  app.log.info({ workerMode: config.workerMode, runApi, runWorkers }, 'Grantex auth-service started');

  // Start background workers only when workerMode is 'all' or 'worker' so
  // autoscaled API replicas (GRANTEX_WORKER_MODE=api) do not duplicate polling loops.
  let stopUsageRollup: (() => void) | null = null;
  if (runWorkers) {
    startWebhookDeliveryWorker(sql);
    startAnomalyDetectionWorker(sql);
    stopUsageRollup = config.usageMeteringEnabled
      ? startUsageRollupWorker(sql, redis, newUsageDailyId)
      : null;
    // Only while the event bridge is on: it keeps the replay store bounded
    // without removing a receipt whose delivery could still be replayed.
    if (eventBridgeSettings().enabled) startEventBridgeReceiptPruneWorker(sql);
    // Only while the revocation feed is served: it keeps the append-only feed
    // table bounded (lib/revocation-feed/settings.ts).
    if (revocationFeedSettings().enabled) startRevocationFeedPruneWorker(sql);
    // Rereads issuers' status lists for accepted registry attestations before
    // each read goes stale; a stale read stops counting toward a trust level.
    // With reconciliation on, its worker does that one fetch per list and
    // also cascades to the acceptance lists and the bound grants.
    if (config.registryStatusReconciliationEnabled) startRegistryStatusReconciliationWorker(sql);
    else startRegistryIssuerStatusRecheckWorker(sql);
    if (config.commerceReconciliationWorkerEnabled) {
      startCommercePaymentReconciliationWorker(sql, {
        intervalMs: config.commerceReconciliationIntervalMs,
        limit: config.commerceReconciliationLimit,
      });
    }

    // Marks DPDP consent records past processing_expires_at expired (and, with
    // DPDP_CONSENT_EXPIRY_REVOKES_GRANT=true, revokes their grants). Off unless
    // DPDP_CONSENT_EXPIRY_ENABLED=true.
    if (config.dpdpConsentExpiryEnabled) startDpdpConsentExpiryWorker(sql);
    // Emits dpdp.breach.board_report_due before and after a recorded breach's
    // 72-hour Board deadline. Off unless DPDP_BREACH_DEADLINE_ALERTS_ENABLED=true.
    if (config.dpdpBreachDeadlineAlertsEnabled) startDpdpBreachDeadlineWorker(sql);
  }

  // Graceful shutdown: single-flight guard, stop workers and timers, close HTTP/SSE/WS,
  // flush tracing, then close Redis and SQL pools with a hard deadline fallback.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceExitTimer = setTimeout(() => {
      app.log.error(`Graceful shutdown timed out after 25s (${signal}); forcing exit`);
      process.exit(1);
    }, 25_000);
    forceExitTimer.unref?.();

    app.log.info(`Received ${signal}, shutting down gracefully...`);
    stopKeyReload();
    if (runWorkers) {
      stopWebhookDeliveryWorker();
      stopAnomalyDetectionWorker();
      stopUsageRollup?.();
      stopEventBridgeReceiptPruneWorker();
      stopRevocationFeedPruneWorker();
      stopCommercePaymentReconciliationWorker();
      stopDpdpConsentExpiryWorker();
      stopDpdpBreachDeadlineWorker();
      stopRegistryIssuerStatusRecheckWorker();
      stopRegistryStatusReconciliationWorker();
    }

    let exitCode = 0;
    try {
      await app.close();
    } catch (err) {
      exitCode = 1;
      app.log.error(err, 'Error closing Fastify server during shutdown');
    }
    try {
      await shutdownTracing();
    } catch (err) {
      app.log.error(err, 'Error flushing tracing during shutdown');
    }
    try {
      await closeRedis();
    } catch (err) {
      exitCode = 1;
      app.log.error(err, 'Error closing Redis during shutdown');
    }
    try {
      await closeSql();
    } catch (err) {
      exitCode = 1;
      app.log.error(err, 'Error closing Postgres pool during shutdown');
    }
    clearTimeout(forceExitTimer);
    process.exit(exitCode);
  };
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
