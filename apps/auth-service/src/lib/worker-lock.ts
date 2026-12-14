import { randomBytes } from 'node:crypto';
import { getRedis } from '../redis/client.js';

const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

/**
 * Coordinate periodic background workers across multiple replicas using a
 * best-effort Redis lease (`SET key token NX EX ttlSeconds`).
 *
 * Returns `{ acquired: true, result }` when the lease was obtained (or when
 * Redis is uninitialized in unit-test environments), and `{ acquired: false }`
 * when another instance already holds the lease.
 */
export async function withWorkerLock<T>(
  name: string,
  ttlSeconds: number,
  fn: () => Promise<T>,
): Promise<{ acquired: true; result: T } | { acquired: false }> {
  let redis: ReturnType<typeof getRedis> | null = null;
  try {
    redis = getRedis();
  } catch {
    redis = null;
  }

  if (!redis || typeof redis.set !== 'function') {
    return { acquired: true, result: await fn() };
  }

  const key = `worker:lock:${name}`;
  const token = randomBytes(16).toString('hex');
  let acquired: string | null = null;
  try {
    acquired = await redis.set(key, token, 'EX', Math.max(5, Math.ceil(ttlSeconds)), 'NX');
  } catch {
    // Redis transient error — fall back to running locally so workers don't silently stall
    // in single-node or mock environments.
    return { acquired: true, result: await fn() };
  }

  if (acquired !== 'OK') {
    return { acquired: false };
  }

  try {
    const result = await fn();
    return { acquired: true, result };
  } finally {
    if (typeof redis.eval === 'function') {
      await redis.eval(RELEASE_LOCK_SCRIPT, 1, key, token).catch(() => {});
    }
  }
}
