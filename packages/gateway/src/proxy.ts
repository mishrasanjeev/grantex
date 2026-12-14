import type { VerifiedGrant } from '@grantex/sdk';
import type { FastifyRequest, FastifyReply } from 'fastify';
import { GatewayError } from './errors.js';
import { assertEgressDestination, type EgressOptions } from './egress.js';
import { log } from './logger.js';

export interface ProxyOptions extends EgressOptions {
  upstream: string;
  upstreamHeaders?: Record<string, string>;
  timeout?: number;
  /** Request headers (lower-case) addressed to this gateway, never relayed; set by the server for the checks that are on. */
  dropRequestHeaders?: Iterable<string>;
}

/**
 * Headers that describe *this* hop and must not be relayed to the next one
 * (RFC 9110 §7.6.1), plus the two the gateway replaces itself.
 *
 * `content-encoding` is deliberately *not* here: the body is relayed byte for
 * byte, so an inbound `gzip` still describes it accurately and the upstream
 * needs it to decode.
 *
 * `content-length` is dropped so fetch derives it from the body it actually
 * sends. A forwarded length can disagree with reality — a caller passing an
 * already-parsed object gets re-serialized here — and a stale one makes the
 * upstream read a truncated body or block waiting for bytes that never arrive.
 */
const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'authorization',
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'expect',
]);

/**
 * `fetch` transparently decodes the upstream body, so the response reaching the
 * client is neither the declared length nor the declared encoding. Relaying
 * either one leaves the client trying to gunzip plain text.
 */
/** Reserved for headers the gateway itself asserts about the verified grant. */
const GRANTEX_HEADER_PREFIX = 'x-grantex-';


const SUPPRESSED_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'trailer',
  'upgrade',
]);

/**
 * Hand the upstream exactly what the client sent.
 *
 * The gateway parses every content type as a buffer, so the normal path here is
 * the passthrough: relay those bytes untouched. Decoding them to a string first
 * would corrupt any non-UTF-8 payload, and `JSON.stringify` would wrap a
 * form-encoded body in quotes, turning `a=1&b=2` into `"a=1&b=2"`.
 *
 * Strings and plain objects are still handled so a caller that supplies an
 * already-parsed body — as the tests do — behaves sensibly.
 */
function serializeBody(body: unknown): string | Buffer | undefined {
  if (body === undefined || body === null) return undefined;
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === 'string') return body;
  return JSON.stringify(body);
}

export async function proxyRequest(
  req: FastifyRequest,
  reply: FastifyReply,
  grant: VerifiedGrant,
  options: ProxyOptions,
): Promise<void> {
  const targetUrl = `${options.upstream.replace(/\/$/, '')}${req.url}`;
  assertEgressDestination(targetUrl, options);
  const destination = options.restrictedEgress ? new URL(targetUrl) : undefined;

  // Build headers: strip Authorization, add upstream headers + Grantex context.
  // A real `Headers` instance normalises names, so a later `set` replaces an
  // earlier value instead of leaving two differently-cased keys that fetch
  // would merge into `user_attacker, user_1` upstream.
  const headers = new Headers();

  // Forward original headers, minus this hop's own and anything in the
  // gateway's reserved namespace: every inbound `x-grantex-*` is
  // client-controlled and must never reach the upstream.
  const rawHeaders = req.headers;
  const dropped = new Set(Array.from(options.dropRequestHeaders ?? [], (name) => name.toLowerCase()));
  for (const [key, value] of Object.entries(rawHeaders)) {
    const name = key.toLowerCase();
    if (HOP_BY_HOP_REQUEST_HEADERS.has(name)) continue;
    if (name.startsWith(GRANTEX_HEADER_PREFIX)) continue;
    if (dropped.has(name)) continue;
    if (value !== undefined) {
      headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
  }

  // Add configured upstream headers
  if (options.upstreamHeaders) {
    for (const [key, value] of Object.entries(options.upstreamHeaders)) {
      headers.set(key, value);
    }
  }

  // Add Grantex context headers last so a client cannot spoof them
  headers.set('x-grantex-principal', grant.principalId);
  headers.set('x-grantex-agent', grant.agentDid);
  headers.set('x-grantex-grantid', grant.grantId);

  const controller = new AbortController();
  const timeout = options.timeout ?? 30_000;
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const body = req.method !== 'GET' && req.method !== 'HEAD'
      ? serializeBody(req.body)
      : undefined;

    const response = await fetch(targetUrl, {
      method: req.method,
      headers,
      body,
      signal: controller.signal,
      redirect: 'error',
    });
    if (destination) log('info', 'Restricted outbound response', {
      destination: destination.origin, protocol: destination.protocol,
      port: Number(destination.port || (destination.protocol === 'https:' ? 443 : 80)),
      method: req.method, status: response.status,
    });

    // Forward response body with an upper byte bound (default 10 MiB) to prevent OOM.
    const maxResponseBytes = 10 * 1024 * 1024;
    let responseBody: string;
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxResponseBytes) {
          await reader.cancel().catch(() => undefined);
          throw new GatewayError('UPSTREAM_ERROR', 'Upstream response exceeds maximum allowed size', 502);
        }
        chunks.push(value);
      }
      responseBody = Buffer.concat(chunks).toString('utf8');
    } else {
      responseBody = await response.text();
      if (Buffer.byteLength(responseBody, 'utf8') > maxResponseBytes) {
        throw new GatewayError('UPSTREAM_ERROR', 'Upstream response exceeds maximum allowed size', 502);
      }
    }

    // Forward status code and headers only after bounded read succeeds
    reply.status(response.status);
    for (const [key, value] of response.headers.entries()) {
      if (SUPPRESSED_RESPONSE_HEADERS.has(key.toLowerCase())) continue;
      reply.header(key, value);
    }
    reply.send(responseBody);
  } catch (err) {
    if (destination) log('warn', 'Restricted outbound failure', {
      destination: destination.origin, protocol: destination.protocol,
      port: Number(destination.port || (destination.protocol === 'https:' ? 443 : 80)), method: req.method,
    });
    if (err instanceof GatewayError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new GatewayError(
        'UPSTREAM_TIMEOUT',
        `Upstream did not respond within ${timeout}ms`,
        504,
      );
    }
    throw new GatewayError(
      'UPSTREAM_ERROR',
      options.restrictedEgress ? 'Restricted upstream request failed; no redirect is permitted'
        : `Failed to reach upstream: ${err instanceof Error ? err.message : String(err)}`,
      502,
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
