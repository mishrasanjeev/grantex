/**
 * The revocation feed (PRD G-6). `enforce()` verifies a grant token offline
 * and cannot see a revocation; these endpoints are how an SDK finds out, and
 * how it knows when it can no longer trust what it knows.
 *
 *   GET /v1/revocations                 snapshot (no `since`) or changes since a cursor,
 *                                       optionally long-polling with `wait`
 *   GET /v1/revocations/status          one credential, for online checks
 *   GET /v1/revocations/stream          live Server-Sent Events with heartbeats
 *
 * On unless REVOCATION_FEED_ENABLED=false, when every route answers 404. When
 * the feed cannot be trusted — the triggers that fill it are missing — the
 * endpoints answer 503 rather than a feed that might miss a revocation.
 *
 * Each route keeps its per-address limit and draws on the developer's
 * revocation-status bucket rather than the plan, so learning about a
 * revocation does not compete with the tenant's other calls
 * (plugins/dynamicRateLimit.ts).
 *
 * The per-address limits are an abuse ceiling, counted before authentication.
 * The feed and the stream are called once per SDK instance (a long poll, or a
 * reconnect), so their limits scale with instances, not calls. The status
 * route is called once per enforce() by a client checking online, the SDK
 * default, so its per-address limit is the per-developer status budget
 * (STATUS_RATE_LIMIT): a server running many tools behind one address is
 * held to the developer's budget, not refused below it (FINDINGS G-65).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getSql } from '../db/client.js';
import { getRevocationFeedHub, resetRevocationFeedHub, type FeedBatch } from '../lib/revocation-feed/hub.js';
import { revocationFeedEnabledFor, revocationFeedSettings } from '../lib/revocation-feed/settings.js';
import { STATUS_RATE_LIMIT } from '../plugins/dynamicRateLimit.js';
import {
  decodeSnapshotToken,
  feedReady,
  readSince,
  revocationStatus,
  settledCursor,
  snapshotPage,
  MAX_PAGE,
  type FeedEntry,
} from '../lib/revocation-feed/store.js';

const MAX_WAIT_SECONDS = 25;
const MAX_SSE_BACKPRESSURE_BYTES = 262_144;
const streamsPerDeveloper = new Map<string, number>();

interface FeedQuery {
  since?: string;
  pageToken?: string;
  limit?: string;
  wait?: string;
}

interface StatusQuery {
  grantId?: string;
  jti?: string;
}

function notFound(request: FastifyRequest, reply: FastifyReply): FastifyReply {
  return reply.status(404).send({ message: 'Not found', code: 'NOT_FOUND', requestId: request.id });
}

function badRequest(request: FastifyRequest, reply: FastifyReply, message: string): FastifyReply {
  return reply.status(400).send({ message, code: 'BAD_REQUEST', requestId: request.id });
}

function unavailable(request: FastifyRequest, reply: FastifyReply): FastifyReply {
  return reply.status(503).send({
    message: 'The revocation feed is not ready on this deployment; do not treat its absence as "nothing is revoked"',
    code: 'FEED_UNAVAILABLE',
    requestId: request.id,
  });
}

function integerParam(value: string | undefined, name: string, min: number, max: number): number | null {
  if (value === undefined) return null;
  if (!/^\d{1,18}$/.test(value)) throw new Error(`${name} must be a non-negative integer`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be between ${min} and ${max}`);
  }
  return parsed;
}

export async function revocationRoutes(app: FastifyInstance): Promise<void> {
  const activeStreams = new Set<() => void>();

  // Fastify runs preClose BEFORE server.close() waits for open sockets; ending
  // hijacked SSE streams here prevents graceful shutdown from hanging until SIGKILL.
  app.addHook('preClose', async () => {
    for (const endStream of [...activeStreams]) {
      try {
        endStream();
      } catch {
        /* socket already closed */
      }
    }
    activeStreams.clear();
  });

  // The hub owns timers and a LISTEN connection; clean up after server close.
  app.addHook('onClose', async () => {
    for (const endStream of [...activeStreams]) {
      try {
        endStream();
      } catch {
        /* socket already closed */
      }
    }
    activeStreams.clear();
    streamsPerDeveloper.clear();
    await resetRevocationFeedHub();
  });

  app.get<{ Querystring: FeedQuery }>(
    '/v1/revocations',
    { config: { rateLimit: { max: 600, timeWindow: '1 minute' }, rateLimitClass: 'status' } },
    async (request, reply) => {
      const settings = revocationFeedSettings();
      if (!revocationFeedEnabledFor(settings, request.developer.id)) return notFound(request, reply);
      const sql = getSql();
      if (!await feedReady(sql)) return unavailable(request, reply);

      let since: number | null;
      let limit: number | null;
      let wait: number | null;
      try {
        since = integerParam(request.query.since, 'since', 0, Number.MAX_SAFE_INTEGER);
        limit = integerParam(request.query.limit, 'limit', 1, MAX_PAGE);
        wait = integerParam(request.query.wait, 'wait', 0, MAX_WAIT_SECONDS);
      } catch (err) {
        return badRequest(request, reply, err instanceof Error ? err.message : 'invalid query');
      }

      const developerId = request.developer.id;
      reply.header('Cache-Control', 'private, max-age=1');

      if (since === null) {
        // A client starting cold: everything currently revoked, suspended, or
        // hard-deleted, plus the position to stream from. Pin page 1's cursor
        // inside nextPageToken so events that occur while paging are never
        // skipped by a drifting cursor on page 2+.
        let decodedToken;
        try {
          decodedToken = decodeSnapshotToken(request.query.pageToken);
        } catch (err) {
          return badRequest(request, reply, err instanceof Error ? err.message : 'invalid pageToken');
        }
        const cursor = decodedToken.cursor !== null
          ? decodedToken.cursor
          : await settledCursor(sql, developerId, 0, settings.settleSeconds);
        let page;
        try {
          page = await snapshotPage(sql, developerId, request.query.pageToken, limit ?? MAX_PAGE, cursor);
        } catch (err) {
          return badRequest(request, reply, err instanceof Error ? err.message : 'invalid pageToken');
        }
        return reply.send({
          entries: page.entries,
          nextPageToken: page.nextPageToken,
          cursor,
          snapshot: true,
          serverTime: new Date().toISOString(),
        });
      }

      const pageLimit = limit ?? MAX_PAGE;
      let entries = await readSince(sql, developerId, since, pageLimit);
      if (entries.length === 0 && wait !== null && wait > 0) {
        entries = await waitForEntries(developerId, since, wait, pageLimit, request.raw);
      }
      // The cursor may never run ahead of what this response carried: a page
      // is bounded by `limit`, the settled maximum is not, and a client that
      // adopted the larger number would skip everything in between and still
      // believe itself up to date.
      const settled = await settledCursor(sql, developerId, since, settings.settleSeconds);
      const delivered = entries.reduce((highest, entry) => Math.max(highest, entry.seq), since);
      const cursor = entries.length > 0 ? Math.min(settled, delivered) : settled;

      const etag = `W/"r${cursor}-${entries.length}"`;
      if (entries.length === 0 && request.headers['if-none-match'] === etag) {
        reply.header('ETag', etag);
        return reply.status(304).send();
      }
      reply.header('ETag', etag);
      return reply.send({
        entries,
        cursor,
        snapshot: false,
        serverTime: new Date().toISOString(),
      });
    },
  );

  app.get<{ Querystring: StatusQuery }>(
    '/v1/revocations/status',
    // Per address: no lower than the developer's status budget, so one address
    // can use the whole budget (see the header). Still a ceiling: it counts
    // unauthenticated calls too, before the auth plugin looks the key up.
    { config: { rateLimit: { max: STATUS_RATE_LIMIT, timeWindow: '1 minute' }, rateLimitClass: 'status' } },
    async (request, reply) => {
      const settings = revocationFeedSettings();
      if (!revocationFeedEnabledFor(settings, request.developer.id)) return notFound(request, reply);
      const grantId = typeof request.query.grantId === 'string' ? request.query.grantId : null;
      const jti = typeof request.query.jti === 'string' ? request.query.jti : null;
      if (grantId === null && jti === null) {
        return badRequest(request, reply, 'grantId or jti is required');
      }
      if ((grantId !== null && grantId.length > 256) || (jti !== null && jti.length > 512)) {
        return badRequest(request, reply, 'grantId and jti must be short identifiers');
      }

      const status = await revocationStatus(getSql(), request.developer.id, grantId, jti);
      const etag = `W/"s${status.status}-${status.expiresAt ?? ''}"`;
      reply.header('Cache-Control', 'private, max-age=1');
      reply.header('ETag', etag);
      if (request.headers['if-none-match'] === etag) return reply.status(304).send();
      return reply.send({ ...status, checkedAt: new Date().toISOString() });
    },
  );

  // Live feed. Hijacked like /v1/events/stream, so it is exercised by the
  // integration and release tests rather than by inject().
  app.get<{ Querystring: { since?: string } }>(
    '/v1/revocations/stream',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' }, rateLimitClass: 'status' } },
    async (request, reply) => {
      const settings = revocationFeedSettings();
      if (!revocationFeedEnabledFor(settings, request.developer.id)) return notFound(request, reply);
      const sql = getSql();
      if (!await feedReady(sql)) return unavailable(request, reply);

      let since: number | null;
      try {
        since = integerParam(request.query.since, 'since', 0, Number.MAX_SAFE_INTEGER);
      } catch (err) {
        return badRequest(request, reply, err instanceof Error ? err.message : 'invalid query');
      }

      const developerId = request.developer.id;
      const open = streamsPerDeveloper.get(developerId) ?? 0;
      if (open >= settings.maxConnections) {
        return reply.status(429).send({
          message: `At most ${settings.maxConnections} revocation streams per developer on one instance`,
          code: 'TOO_MANY_CONNECTIONS',
          requestId: request.id,
        });
      }
      streamsPerDeveloper.set(developerId, open + 1);

      reply.hijack();
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) reply.raw.setHeader(name, value);
      }
      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        'connection': 'keep-alive',
        'x-accel-buffering': 'no',
      });

      let cursor = since ?? 0;
      // Assigned below, once the heartbeat it has to clear exists; the
      // subscriber may need it before that.
      let closeStream: () => void = () => {};
      const buffered: FeedEntry[] = [];
      let replayed = false;
      const write = (event: string, data: unknown): boolean => {
        if (reply.raw.destroyed || reply.raw.writableEnded) {
          closeStream();
          return false;
        }
        const ok = reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        if (!ok && reply.raw.writableLength > MAX_SSE_BACKPRESSURE_BYTES) {
          request.log.warn({ feed: 'revocation', developerId, bufferedBytes: reply.raw.writableLength }, 'revocation stream backpressure exceeded; closing');
          closeStream();
          reply.raw.end();
          return false;
        }
        return true;
      };
      const send = (entries: FeedEntry[]): void => {
        for (const entry of entries) {
          // Write first, advance after. The cursor is this stream's claim
          // about what the client has been told; abort immediately if the peer
          // is gone or exceeds backpressure so the client replays cleanly.
          if (!write('revocation', entry)) return;
          if (entry.seq > cursor) cursor = entry.seq;
        }
      };

      // The hub outlives this request, so it keeps the service logger rather
      // than a request-scoped child.
      const hub = getRevocationFeedHub(sql);
      const unsubscribe = hub.subscribe(developerId, (batch: FeedBatch) => {
        if (!replayed) {
          buffered.push(...batch.entries);
          return;
        }
        try {
          send(batch.entries);
        } catch (err) {
          request.log.warn({ err, feed: 'revocation', developerId }, 'revocation stream write failed; closing it');
          closeStream();
          reply.raw.end();
        }
      });

      // One place that lets a stream go, whichever way it ends: a failed
      // replay, a closed socket, an error on the socket, backpressure, or
      // server shutdown.
      let closed = false;
      let heartbeat: NodeJS.Timeout | null = null;
      const shutdownClose = (): void => {
        closeStream();
        if (!reply.raw.destroyed && !reply.raw.writableEnded) {
          reply.raw.end();
        }
        if (!reply.raw.destroyed) {
          reply.raw.destroy();
        }
      };
      const close = (): void => {
        closeStream();
      };
      closeStream = (): void => {
        if (closed) return;
        closed = true;
        activeStreams.delete(shutdownClose);
        if (heartbeat) clearInterval(heartbeat);
        unsubscribe();
        const count = (streamsPerDeveloper.get(developerId) ?? 1) - 1;
        if (count <= 0) streamsPerDeveloper.delete(developerId);
        else streamsPerDeveloper.set(developerId, count);
      };
      activeStreams.add(shutdownClose);
      request.raw.once('close', close);
      request.raw.once('error', close);

      try {
        // Replay this stream's own history, then flush anything the hub
        // delivered while we were reading it (duplicates are harmless: the
        // client keeps a set of revoked identifiers).
        let from = since ?? 0;
        for (;;) {
          const page = await readSince(sql, developerId, from, MAX_PAGE);
          if (page.length === 0) break;
          send(page);
          if (closed) return reply;
          from = page[page.length - 1]!.seq;
          if (page.length < MAX_PAGE) break;
        }
        replayed = true;
        send(buffered.splice(0));
        if (closed) return reply;
        write('ready', { cursor, serverTime: new Date().toISOString() });
      } catch (err) {
        request.log.error({ err, feed: 'revocation' }, 'revocation stream could not replay');
        close();
        reply.raw.end();
        return reply;
      }

      // A heartbeat says "the feed read the database this recently". It stops
      // when the feed cannot read, which is what makes a client fail closed.
      const staleAfter = settings.pollMs * 2 + 1_000;
      heartbeat = setInterval(() => {
        if (closed) return;
        const freshAt = hub.freshAt(developerId);
        if (freshAt > 0 && Date.now() - freshAt <= staleAfter) {
          write('heartbeat', { cursor, freshAt: new Date(freshAt).toISOString() });
        }
      }, settings.heartbeatMs);
      heartbeat.unref?.();
      // The socket may already have gone while the replay was running.
      if (closed) clearInterval(heartbeat);
      return reply;
    },
  );
}

async function waitForEntries(
  developerId: string,
  since: number,
  waitSeconds: number,
  maxEntries: number,
  rawRequest?: NodeJS.EventEmitter,
): Promise<FeedEntry[]> {
  const hub = getRevocationFeedHub(getSql());
  return new Promise<FeedEntry[]>((resolve) => {
    let settled = false;
    const onDisconnect = (): void => finish([]);
    const finish = (entries: FeedEntry[]): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rawRequest?.off('close', onDisconnect);
      rawRequest?.off('error', onDisconnect);
      unsubscribe();
      resolve(entries);
    };
    const unsubscribe = hub.subscribe(developerId, (batch) => {
      const fresh = batch.entries.filter((entry) => entry.seq > since).slice(0, maxEntries);
      if (fresh.length > 0) finish(fresh);
    });
    rawRequest?.once('close', onDisconnect);
    rawRequest?.once('error', onDisconnect);
    const timer = setTimeout(() => finish([]), waitSeconds * 1_000);
    timer.unref?.();
  });
}
