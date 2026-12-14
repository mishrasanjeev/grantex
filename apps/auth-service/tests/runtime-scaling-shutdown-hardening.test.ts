import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  seedAuth,
  authHeader,
  sqlMock,
  mockRedis,
} from './helpers.js';
import {
  corsAllowedOriginsConfigError,
  parseTrustProxySetting,
} from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { buildApp } from '../src/server.js';

let app: FastifyInstance;
let baseUrl: string;

beforeAll(async () => {
  app = await buildTestApp();
  baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
});

afterAll(async () => {
  await app.close();
});

describe('PR-10 runtime scaling, rate-limiting, and shutdown hardening', () => {
  it('supports hop-count TRUST_PROXY values (1..8) and resolves real client IP over spoofed XFF', async () => {
    expect(parseTrustProxySetting('1')).toBe(1);
    expect(parseTrustProxySetting('2')).toBe(2);
    expect(() => parseTrustProxySetting('0')).toThrow();
    expect(() => parseTrustProxySetting('9')).toThrow();

    const hopApp = await buildApp({ logger: false, trustProxy: 1 });
    hopApp.get('/_test/ip', { config: { skipAuth: true } }, async (req) => ({ ip: req.ip }));
    try {
      const res = await hopApp.inject({
        method: 'GET',
        url: '/_test/ip',
        remoteAddress: '10.0.0.5',
        headers: {
          'x-forwarded-for': '203.0.113.99, 198.51.100.42',
        },
      });
      expect(res.statusCode).toBe(200);
      // With 1 trusted proxy hop, the rightmost XFF entry added by the proxy is trusted
      // and attacker-prepended entries are ignored.
      expect(res.json<{ ip: string }>().ip).toBe('198.51.100.42');
    } finally {
      await hopApp.close();
    }
  });

  it('rejects localhost and wildcard CORS origins in production config validation', () => {
    expect(corsAllowedOriginsConfigError(['https://grantex.dev'], 'production')).toBeNull();
    expect(corsAllowedOriginsConfigError(['http://localhost:5173'], 'development')).toBeNull();
    expect(corsAllowedOriginsConfigError(['http://localhost:5173'], 'production')).toMatch(/loopback/i);
    expect(corsAllowedOriginsConfigError(['http://127.0.0.1:5173'], 'production')).toMatch(/loopback/i);
    expect(corsAllowedOriginsConfigError(['*'], 'production')).toMatch(/wildcard/i);
  });

  it('serves GET /livez with zero database or Redis calls', async () => {
    sqlMock.mockClear();
    mockRedis.ping.mockClear();

    const res = await app.inject({ method: 'GET', url: '/livez' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(sqlMock).not.toHaveBeenCalled();
    expect(mockRedis.ping).not.toHaveBeenCalled();
  });

  it('serves GET /.well-known/did.json with zero SQL queries', async () => {
    sqlMock.mockClear();
    const res = await app.inject({ method: 'GET', url: '/.well-known/did.json' });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ id: string; verificationMethod: Array<{ id: string }> }>();
    expect(body.id).toMatch(/^did:web:/);
    expect(body.verificationMethod.length).toBeGreaterThan(0);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('coalesces concurrent GET /health probes into a single DB/Redis check', async () => {
    sqlMock.mockClear();
    mockRedis.ping.mockClear();
    let releaseDb!: () => void;
    const dbGate = new Promise<void>((resolve) => {
      releaseDb = resolve;
    });
    sqlMock.mockImplementationOnce(async () => {
      await dbGate;
      return [{ '?column?': 1 }];
    });

    const p1 = app.inject({ method: 'GET', url: '/health' });
    const p2 = app.inject({ method: 'GET', url: '/health' });
    // Let both requests enter the health handler before releasing the DB gate.
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseDb();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(sqlMock).toHaveBeenCalledTimes(1);
    expect(mockRedis.ping).toHaveBeenCalledTimes(1);
  });

  it('maps HTTP 429 errors to RATE_LIMIT_EXCEEDED rather than BAD_REQUEST', async () => {
    const testApp = await buildApp({ logger: false });
    testApp.get(
      '/_test/limited',
      { config: { skipAuth: true, rateLimit: { max: 1, timeWindow: '1 minute' } } },
      async () => ({ ok: true }),
    );
    try {
      const first = await testApp.inject({ method: 'GET', url: '/_test/limited' });
      expect(first.statusCode).toBe(200);
      const second = await testApp.inject({ method: 'GET', url: '/_test/limited' });
      expect(second.statusCode).toBe(429);
      expect(second.json<{ code: string }>().code).toBe('RATE_LIMIT_EXCEEDED');
    } finally {
      await testApp.close();
    }
  });

  it('multiplexes one Redis subscriber across SSE connections and drains cleanly on app.close()', async () => {
    vi.stubEnv('EVENT_STREAM_READY_ENABLED', 'true');
    const localApp = await buildTestApp();
    const localUrl = await localApp.listen({ host: '127.0.0.1', port: 0 });
    mockRedis.duplicate.mockClear();
    mockRedis.subscribe.mockClear();

    const c1 = new AbortController();
    const c2 = new AbortController();
    try {
      seedAuth();
      const res1 = await fetch(`${localUrl}/v1/events/stream`, {
        headers: { ...authHeader(), Origin: 'http://localhost:5173' },
        signal: c1.signal,
      });
      expect(res1.status).toBe(200);
      expect(res1.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');

      seedAuth();
      const res2 = await fetch(`${localUrl}/v1/events/stream`, {
        headers: { ...authHeader(), Origin: 'http://localhost:5173' },
        signal: c2.signal,
      });
      expect(res2.status).toBe(200);

      // Two concurrent SSE clients share ONE multiplexed Redis subscriber and ONE SUBSCRIBE call.
      expect(mockRedis.duplicate).toHaveBeenCalledTimes(1);
      expect(mockRedis.subscribe).toHaveBeenCalledTimes(1);

      // Server shutdown must close hijacked streams promptly rather than hanging.
      const closeStart = Date.now();
      await localApp.close();
      expect(Date.now() - closeStart).toBeLessThan(3_000);
    } finally {
      c1.abort();
      c2.abort();
      vi.unstubAllEnvs();
    }
  });

  it('times out bounded migration advisory lock instead of hanging indefinitely', async () => {
    vi.stubEnv('MIGRATION_LOCK_WAIT_MS', '150');
    const migrationSql = Object.assign(vi.fn().mockResolvedValue([]), {
      unsafe: vi.fn().mockResolvedValue([{ acquired: false }]),
      release: vi.fn(),
    });
    const sql = { reserve: vi.fn().mockResolvedValue(migrationSql) };
    try {
      await expect(runMigrations(sql as never)).rejects.toThrow(/Timed out.*advisory lock/i);
      expect(migrationSql.release).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
