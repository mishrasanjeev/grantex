import type { FastifyInstance } from 'fastify';
import { getSql } from '../db/client.js';
import { getRedis } from '../redis/client.js';

const HEALTH_CHECK_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Health check timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

interface HealthProbeResult {
  status: 'healthy' | 'degraded';
  statusCode: 200 | 503;
  database: 'ok' | 'error';
  redis: 'ok' | 'error';
}

let inFlightProbe: Promise<HealthProbeResult> | null = null;

async function runHealthProbe(): Promise<HealthProbeResult> {
  // Probe dependencies concurrently so two stalled dependencies still
  // produce a readiness response within one timeout window, not two.
  const [database, redis] = await Promise.all([
    (async (): Promise<'ok' | 'error'> => {
      try {
        const sql = getSql();
        await withTimeout(sql`SELECT 1`, HEALTH_CHECK_TIMEOUT_MS);
        return 'ok';
      } catch {
        return 'error';
      }
    })(),
    (async (): Promise<'ok' | 'error'> => {
      try {
        const redisClient = getRedis();
        await withTimeout(redisClient.ping(), HEALTH_CHECK_TIMEOUT_MS);
        return 'ok';
      } catch {
        return 'error';
      }
    })(),
  ]);

  const status = database === 'ok' && redis === 'ok' ? 'healthy' : 'degraded';
  const statusCode = status === 'healthy' ? 200 : 503;
  return { status, statusCode, database, redis };
}

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  // Lightweight liveness probe — zero DB/Redis I/O so transient cache or DB
  // outages do not trigger Kubernetes/Cloud Run CrashLoop restarts.
  app.get('/livez', { config: { skipAuth: true } }, async (_request, reply) => {
    return reply.status(200).send({ status: 'ok' });
  });

  app.get('/health', { config: { skipAuth: true } }, async (_request, reply) => {
    // Coalesce concurrent health probes into one in-flight check so a burst of
    // load-balancer or client probes cannot amplify Postgres/Redis traffic.
    if (!inFlightProbe) {
      inFlightProbe = runHealthProbe().finally(() => {
        inFlightProbe = null;
      });
    }
    const { status, statusCode, database, redis } = await inFlightProbe;
    return reply.status(statusCode).send({ status, database, redis });
  });
}
