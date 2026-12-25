import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { getRedis } from '../redis/client.js';

const MAX_CONNECTIONS_PER_DEV = 5;
const KEEPALIVE_INTERVAL_MS = 30_000;
const CONN_COUNTER_TTL_SECONDS = 300;
const MAX_SSE_BACKPRESSURE_BYTES = 262_144;

type EventListener = (message: string) => void;

/**
 * Shared Redis pub/sub multiplexer per Fastify instance. Instead of opening a
 * dedicated `redis.duplicate()` connection per SSE/WebSocket client (which
 * exhausts Redis client limits under fan-out), one subscriber connection serves
 * all channels on the instance and subscribes/unsubscribes on 0->1 and 1->0
 * listener transitions.
 */
class EventSubscriberHub {
  private subscriber: Redis | null = null;
  private connectPromise: Promise<Redis> | null = null;
  private readonly channels = new Map<string, Set<EventListener>>();

  private async ensureSubscriber(redis: Redis): Promise<Redis> {
    if (this.subscriber) return this.subscriber;
    if (!this.connectPromise) {
      this.connectPromise = (async () => {
        const sub = redis.duplicate();
        sub.on('message', (channel: string, message: string) => {
          const listeners = this.channels.get(channel);
          if (!listeners) return;
          for (const listener of listeners) {
            try {
              listener(message);
            } catch {
              /* isolate individual client write failures */
            }
          }
        });
        await sub.connect();
        this.subscriber = sub;
        return sub;
      })().catch((err) => {
        this.connectPromise = null;
        throw err;
      });
    }
    return this.connectPromise;
  }

  async subscribe(redis: Redis, channel: string, listener: EventListener): Promise<() => Promise<void>> {
    const sub = await this.ensureSubscriber(redis);
    let listeners = this.channels.get(channel);
    const isFirst = !listeners || listeners.size === 0;
    if (!listeners) {
      listeners = new Set();
      this.channels.set(channel, listeners);
    }
    listeners.add(listener);
    if (isFirst) {
      try {
        await sub.subscribe(channel);
      } catch (err) {
        listeners.delete(listener);
        if (listeners.size === 0) this.channels.delete(channel);
        throw err;
      }
    }

    let removed = false;
    return async () => {
      if (removed) return;
      removed = true;
      const set = this.channels.get(channel);
      if (!set) return;
      set.delete(listener);
      if (set.size === 0) {
        this.channels.delete(channel);
        try {
          await this.subscriber?.unsubscribe(channel);
        } catch {
          /* transient disconnect during unsubscribe */
        }
      }
    };
  }

  async close(): Promise<void> {
    const sub = this.subscriber;
    this.subscriber = null;
    this.connectPromise = null;
    const activeChannels = [...this.channels.keys()];
    this.channels.clear();
    if (!sub) return;
    if (activeChannels.length > 0) {
      await Promise.all(activeChannels.map((ch) => sub.unsubscribe(ch).catch(() => undefined)));
    }
    try {
      sub.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}

/**
 * SSE + WebSocket event streaming routes.
 * Subscribes to Redis pub/sub channel `grantex:events:{developerId}`
 * and forwards events to connected clients.
 */
export async function eventsRoutes(app: FastifyInstance): Promise<void> {
  const hub = new EventSubscriberHub();
  const activeClosers = new Set<(shutdown?: boolean) => Promise<void>>();

  // Fastify runs preClose BEFORE server.close() waits for open HTTP sockets;
  // draining hijacked SSE/WS streams here prevents graceful shutdown hangs.
  app.addHook('preClose', async () => {
    const closers = [...activeClosers];
    activeClosers.clear();
    await Promise.all(closers.map((close) => close(true).catch(() => undefined)));
  });

  app.addHook('onClose', async () => {
    const closers = [...activeClosers];
    activeClosers.clear();
    await Promise.all(closers.map((close) => close(true).catch(() => undefined)));
    await hub.close();
  });

  // GET /v1/events/stream — Server-Sent Events
  app.get('/v1/events/stream', async (request, reply) => {
    const developerId = request.developer.id;
    const typesParam = (request.query as Record<string, string>)['types'];
    const filterTypes = typesParam ? typesParam.split(',') : null;

    const redis = getRedis();
    const connKey = `sse:connections:${developerId}`;
    const connCount = await redis.incr(connKey);
    await redis.expire(connKey, CONN_COUNTER_TTL_SECONDS);

    if (connCount > MAX_CONNECTIONS_PER_DEV) {
      await safeDecr(redis, connKey);
      return reply.status(429).send({
        message: `Max ${MAX_CONNECTIONS_PER_DEV} concurrent SSE connections per developer`,
        code: 'TOO_MANY_CONNECTIONS',
        requestId: request.id,
      });
    }

    const channel = `grantex:events:${developerId}`;
    let unsubscribe: (() => Promise<void>) | null = null;
    let keepalive: NodeJS.Timeout | null = null;
    let closed = false;

    const closeStream = async (shutdown = false): Promise<void> => {
      if (closed) return;
      closed = true;
      activeClosers.delete(closeStream);
      if (keepalive) {
        clearInterval(keepalive);
        keepalive = null;
      }
      try {
        if (unsubscribe) {
          await unsubscribe();
          unsubscribe = null;
        }
      } catch {
        /* best-effort unsubscribe */
      }
      await safeDecr(redis, connKey);
      if (!reply.raw.destroyed && !reply.raw.writableEnded) {
        try {
          reply.raw.end();
        } catch {
          /* socket already gone */
        }
      }
      if (shutdown && !reply.raw.destroyed) {
        try {
          reply.raw.destroy();
        } catch {
          /* socket already gone */
        }
      }
    };

    try {
      unsubscribe = await hub.subscribe(redis, channel, (message: string) => {
        if (closed || reply.raw.destroyed || reply.raw.writableEnded) {
          void closeStream();
          return;
        }
        if ((reply.raw.writableLength ?? 0) > MAX_SSE_BACKPRESSURE_BYTES) {
          void closeStream();
          return;
        }
        if (filterTypes) {
          try {
            const parsed = JSON.parse(message) as { type?: string };
            if (parsed.type && !filterTypes.includes(parsed.type)) return;
          } catch { /* forward unparseable messages */ }
        }
        try {
          reply.raw.write(`data: ${message}\n\n`);
        } catch {
          void closeStream();
        }
      });
    } catch (err) {
      await safeDecr(redis, connKey);
      throw err;
    }

    reply.hijack();

    // Always copy Fastify headers (including CORS headers) before writeHead so
    // browser EventSource/fetch clients see Access-Control-Allow-Origin even
    // when EVENT_STREAM_READY_ENABLED is unset.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(name, value);
    }
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    });

    activeClosers.add(closeStream);

    keepalive = setInterval(() => {
      if (
        closed
        || reply.raw.destroyed
        || reply.raw.writableEnded
        || (reply.raw.writableLength ?? 0) > MAX_SSE_BACKPRESSURE_BYTES
      ) {
        void closeStream();
        return;
      }
      try {
        reply.raw.write(': keepalive\n\n');
      } catch {
        void closeStream();
        return;
      }
      redis.expire(connKey, CONN_COUNTER_TTL_SECONDS).catch(() => { /* transient — next tick refreshes */ });
    }, KEEPALIVE_INTERVAL_MS);
    keepalive.unref?.();

    const onDisconnect = () => {
      void closeStream();
    };
    request.raw.once('close', onDisconnect);
    request.raw.once('error', onDisconnect);

    // A first SSE comment flushes idle response headers through buffering proxies.
    if (process.env['EVENT_STREAM_READY_ENABLED'] === 'true') {
      try {
        reply.raw.write(': connected\n\n');
      } catch {
        await closeStream();
      }
    }
  });

  // GET /v1/events/ws — WebSocket
  app.get('/v1/events/ws', { websocket: true }, async (socket, request) => {
    const developerId = request.developer.id;

    const redis = getRedis();
    const connKey = `ws:connections:${developerId}`;
    const connCount = await redis.incr(connKey);
    await redis.expire(connKey, CONN_COUNTER_TTL_SECONDS);

    if (connCount > MAX_CONNECTIONS_PER_DEV) {
      await safeDecr(redis, connKey);
      socket.close(1013, 'Too many connections');
      return;
    }

    let filterTypes: string[] | null = null;
    const channel = `grantex:events:${developerId}`;
    let unsubscribe: (() => Promise<void>) | null = null;
    let pingInterval: NodeJS.Timeout | null = null;
    let closed = false;

    const closeSocket = async (): Promise<void> => {
      if (closed) return;
      closed = true;
      activeClosers.delete(closeSocket);
      if (pingInterval) {
        clearInterval(pingInterval);
        pingInterval = null;
      }
      try {
        if (unsubscribe) {
          await unsubscribe();
          unsubscribe = null;
        }
      } catch {
        /* best-effort unsubscribe */
      }
      await safeDecr(redis, connKey);
      if (socket.readyState === 0 || socket.readyState === 1) {
        try {
          socket.close(1001, 'Server shutting down');
        } catch {
          /* socket already closing */
        }
      }
    };

    try {
      unsubscribe = await hub.subscribe(redis, channel, (message: string) => {
        if (closed || socket.readyState !== 1) return;
        if (filterTypes) {
          try {
            const parsed = JSON.parse(message) as { type?: string };
            if (parsed.type && !filterTypes.includes(parsed.type)) return;
          } catch { /* forward unparseable messages */ }
        }
        if (typeof socket.bufferedAmount === 'number' && socket.bufferedAmount > MAX_SSE_BACKPRESSURE_BYTES) {
          void closeSocket();
          return;
        }
        try {
          socket.send(message);
        } catch {
          void closeSocket();
        }
      });
    } catch {
      await safeDecr(redis, connKey);
      socket.close(1011, 'Event stream unavailable');
      return;
    }

    activeClosers.add(closeSocket);

    socket.on('message', (data: Buffer | string) => {
      try {
        const msg = JSON.parse(typeof data === 'string' ? data : data.toString()) as { types?: string[] };
        if (msg.types) {
          filterTypes = msg.types;
        }
      } catch { /* ignore invalid messages */ }
    });

    pingInterval = setInterval(() => {
      if (closed) return;
      if (socket.readyState === 1) {
        try {
          socket.ping();
        } catch {
          void closeSocket();
          return;
        }
        redis.expire(connKey, CONN_COUNTER_TTL_SECONDS).catch(() => { /* transient — next tick refreshes */ });
      }
    }, KEEPALIVE_INTERVAL_MS);
    pingInterval.unref?.();

    const onClose = () => {
      void closeSocket();
    };
    socket.once('close', onClose);
    socket.once('error', onClose);
  });
}

// DECR then clamp at 0 so transient counter drift (e.g. the key expired
// while long-lived clients were still connected) cannot drive the gauge
// negative and silently grant unlimited future connections.
const SAFE_DECR_SCRIPT = `
  local v = redis.call('DECR', KEYS[1])
  if v < 0 then
    redis.call('SET', KEYS[1], 0)
    return 0
  end
  return v
`;

async function safeDecr(redis: Redis, key: string): Promise<void> {
  try {
    await redis.eval(SAFE_DECR_SCRIPT, 1, key);
  } catch {
    // If the Lua call fails (e.g. redis temporarily unavailable),
    // fall back to a plain DECR. The subsequent keepalive tick will
    // restore the TTL and next connection's INCR will self-correct.
    await redis.decr(key).catch(() => { /* swallow */ });
  }
}
