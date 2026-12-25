import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

export interface OutboundUrlPolicy {
  allowedProtocols: readonly string[];
  allowInsecureHttp?: boolean;
  allowPrivateHosts?: boolean;
}

export interface ResolvedOutboundAddress {
  address: string;
  family: 4 | 6;
}

export type OutboundDnsResolver = (hostname: string) => Promise<ResolvedOutboundAddress[]>;

export interface PinnedOutboundTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

export interface SafeConnectOptions {
  policy: OutboundUrlPolicy;
  port?: number;
  tls?: boolean;
  timeoutMs?: number;
  rejectUnauthorized?: boolean;
  resolver?: OutboundDnsResolver;
}

type SafeFetchOverride = (
  value: string,
  init: RequestInit,
  policy: OutboundUrlPolicy,
  resolver?: OutboundDnsResolver,
) => Promise<Response>;
type SafeHeadersInit = RequestInit['headers'];
type SafeRequestBody = RequestInit['body'];

const LOCAL_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  '0.0.0.0',
  'metadata.google.internal',
  'metadata.goog',
]);

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
export const DEFAULT_TOTAL_TIMEOUT_MS = 30_000;
export const MAX_OUTBOUND_RESPONSE_BYTES = 2 * 1024 * 1024;
let safeFetchOverride: SafeFetchOverride | null = null;

export function setSafeFetchForTests(override: SafeFetchOverride | null): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('safeFetch test override is only available in test');
  }
  safeFetchOverride = override;
}

function parseIpv4(hostname: string): number[] | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => {
    if (!/^\d{1,3}$/.test(part)) return Number.NaN;
    return Number(part);
  });
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return null;
  }
  return octets;
}

function isPrivateIpv4(hostname: string): boolean {
  const octets = parseIpv4(hostname);
  if (!octets) return false;
  const a = octets[0]!;
  const b = octets[1]!;
  const c = octets[2]!;
  return a === 10
    || a === 127
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0)       // 192.0.0.0/24 IETF protocol assignments
    || (a === 198 && (b === 18 || b === 19))   // 198.18.0.0/15 benchmarking
    || (a === 169 && b === 254)                // 169.254.0.0/16 link-local / cloud metadata
    || (a === 100 && b >= 64 && b <= 127)      // 100.64.0.0/10 CGNAT
    || a === 0                                 // 0.0.0.0/8 "this host"
    || a >= 224;                               // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast
}

function ipv4FromUint32(value: number): string {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ].join('.');
}

function parseIpv6ToBigInt(address: string): bigint | null {
  if (address.includes('%')) return null;

  let working = address.toLowerCase();
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1 or 64:ff9b::169.254.169.254)
  // into two 16-bit hex groups before expanding "::".
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const octets = parseIpv4(working.slice(lastColon + 1));
    if (!octets) return null;
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = working.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseGroups = (segment: string): number[] | null => {
    if (segment === '') return [];
    const parts = segment.split(':');
    const nums: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      nums.push(parseInt(part, 16));
    }
    return nums;
  };

  let groups: number[];
  if (doubleColonParts.length === 2) {
    const left = parseGroups(doubleColonParts[0]!);
    const right = parseGroups(doubleColonParts[1]!);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    const parsed = parseGroups(working);
    if (!parsed || parsed.length !== 8) return null;
    groups = parsed;
  }

  let result = 0n;
  for (const group of groups) {
    result = (result << 16n) | BigInt(group);
  }
  return result;
}

function isPrivateIpv6(hostname: string): boolean {
  // Zone identifiers (e.g. fe80::1%eth0) are strictly local-interface scoped.
  if (hostname.includes('%')) return true;
  const val = parseIpv6ToBigInt(hostname);
  // Fail closed if an IPv6 literal cannot be canonicalized.
  if (val === null) return true;

  const prefix96 = val >> 32n;
  const prefix64 = val >> 64n;
  const prefix48 = val >> 80n;
  const prefix32 = val >> 96n;
  const prefix16 = val >> 112n;
  const prefix10 = val >> 118n;
  const prefix7 = val >> 121n;

  // ::/128 unspecified, ::1/128 loopback, ::/96 deprecated IPv4-compatible
  if (prefix96 === 0n) return true;
  // ::ffff:0:0/96 IPv4-mapped IPv6 — evaluate the embedded IPv4 address
  if (prefix96 === 0xffffn) {
    return isPrivateIpv4(ipv4FromUint32(Number(val & 0xffffffffn)));
  }
  // ::ffff:0:0:0/96 IPv4-translated (RFC 2765)
  if (prefix96 === 0xffff0000n) return true;
  // 64:ff9b::/96 NAT64 well-known prefix (RFC 6052) & 64:ff9b:1::/48 local-use (RFC 8215)
  if (prefix96 === 0x0064ff9b0000000000000000n || prefix48 === 0x0064ff9b0001n) return true;
  // 100::/64 discard-only (RFC 6666)
  if (prefix64 === 0x0100000000000000n) return true;
  // 2001::/32 Teredo & 2001:2::/48 benchmarking
  if (prefix32 === 0x20010000n || prefix48 === 0x200100020000n) return true;
  // 2002::/16 6to4 (deprecated RFC 7526 — embeds arbitrary IPv4)
  if (prefix16 === 0x2002n) return true;
  // fc00::/7 unique local (ULA)
  if (prefix7 === 0x7en) return true;
  // fe80::/10 link-local
  if (prefix10 === 0x3fan) return true;

  return false;
}

export function isBlockedPrivateHost(hostname: string): boolean {
  // Strip surrounding [] (IPv6 literals) and any trailing dots before
  // comparing — a trailing dot makes a hostname an absolute FQDN that DNS
  // resolves identically (e.g. "localhost." === "localhost"), so without
  // stripping it the loopback/private guards can be bypassed.
  const normalized = hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (
    LOCAL_HOSTNAMES.has(normalized)
    || normalized.endsWith('.localhost')
    || normalized.endsWith('.metadata.google.internal')
  ) {
    return true;
  }
  const zoneIdx = normalized.indexOf('%');
  const candidate = zoneIdx === -1 ? normalized : normalized.slice(0, zoneIdx);
  const ipVersion = net.isIP(candidate);
  if (ipVersion === 4) return isPrivateIpv4(candidate);
  if (ipVersion === 6) return isPrivateIpv6(normalized);
  return false;
}

/**
 * Validate an outbound URL string against the supplied policy.
 */
export function validateOutboundUrl(value: string, policy: OutboundUrlPolicy): URL {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) {
    throw new Error('URL is required and must be 2048 characters or fewer');
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('URL must be absolute and valid');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URL must not contain embedded credentials');
  }

  if (!parsed.hostname) {
    // URLs like "ldap:///dc=example" parse cleanly with an empty hostname,
    // and downstream callers (LDAP socket open, fetch) end up with ambiguous
    // or default-target behavior instead of a deterministic rejection.
    throw new Error('URL must include a hostname');
  }

  if (!policy.allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`URL protocol must be one of: ${policy.allowedProtocols.join(', ')}`);
  }

  if (parsed.protocol === 'http:' && !policy.allowInsecureHttp) {
    throw new Error('HTTP URLs are disabled; use HTTPS');
  }

  if (!policy.allowPrivateHosts && isBlockedPrivateHost(parsed.hostname)) {
    throw new Error('Private, loopback, and link-local hosts are not allowed');
  }

  return parsed;
}

async function defaultResolver(hostname: string): Promise<ResolvedOutboundAddress[]> {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results
    .filter((entry): entry is ResolvedOutboundAddress => entry.family === 4 || entry.family === 6)
    .map((entry) => ({ address: entry.address, family: entry.family }));
}

function unbracketHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '');
}

const DEFAULT_DNS_TIMEOUT_MS = 5_000;

function raceDnsWithSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal | null,
  timeoutMs: number = DEFAULT_DNS_TIMEOUT_MS,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(abortErrorFromSignal(signal));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortErrorFromSignal(signal!));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`DNS lookup timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
    }
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

export async function resolvePinnedOutboundTarget(
  value: string,
  policy: OutboundUrlPolicy,
  resolver: OutboundDnsResolver = defaultResolver,
  options?: { signal?: AbortSignal | null | undefined; dnsTimeoutMs?: number | undefined },
): Promise<PinnedOutboundTarget> {
  const url = validateOutboundUrl(value, policy);
  const host = unbracketHost(url.hostname);
  const ipVersion = net.isIP(host);
  const addresses: ResolvedOutboundAddress[] = (ipVersion === 4 || ipVersion === 6) && resolver === defaultResolver
    ? [{ address: host, family: ipVersion }]
    : await raceDnsWithSignal(resolver(host), options?.signal, options?.dnsTimeoutMs ?? DEFAULT_DNS_TIMEOUT_MS);
  if (addresses.length === 0) {
    throw new Error('URL hostname could not be resolved');
  }

  if (!policy.allowPrivateHosts) {
    const blocked = addresses.find((entry) => isBlockedPrivateHost(entry.address));
    if (blocked) {
      throw new Error('Resolved private, loopback, and link-local addresses are not allowed');
    }
  }

  const first = addresses[0]!;
  return { url, address: first.address, family: first.family };
}

function createPinnedLookup(target: PinnedOutboundTarget) {
  return (_hostname: string, options: unknown, callback: (err: NodeJS.ErrnoException | null, address: string, family: number) => void): void => {
    // Newer Node HTTP agents request lookup({ all: true }) and expect the
    // array callback overload. Returning the legacy single-address shape in
    // that mode produces `Invalid IP address: undefined` before connect.
    if (typeof options === 'object' && options !== null && (options as { all?: boolean }).all) {
      const allCallback = callback as unknown as (
        err: NodeJS.ErrnoException | null,
        addresses: ResolvedOutboundAddress[],
      ) => void;
      allCallback(null, [{ address: target.address, family: target.family }]);
      return;
    }
    callback(null, target.address, target.family);
  };
}

function normalizeHeaders(headers: SafeHeadersInit | undefined): Record<string, string> {
  const normalized = new Headers(headers);
  if (normalized.has('host')) {
    throw new Error('Host header override is not allowed for pinned outbound requests');
  }

  const result: Record<string, string> = {};
  normalized.forEach((value, key) => {
    result[key] = value;
  });
  return result;
}

function normalizeRequestBody(body: SafeRequestBody | null | undefined): string | Buffer | Uint8Array | undefined {
  if (body === null || body === undefined) return undefined;
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  throw new Error('Unsupported safeFetch request body type');
}

function responseHeaders(headers: http.IncomingHttpHeaders): Headers {
  const result = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const item of value) result.append(key, item);
    } else if (value !== undefined) {
      result.set(key, value);
    }
  }
  return result;
}

function abortErrorFromSignal(signal: AbortSignal | null | undefined): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error) return reason;
  if (typeof reason === 'object' && reason !== null && 'name' in reason && (reason as { name?: unknown }).name === 'TimeoutError') {
    const err = new Error('Outbound request timeout');
    err.name = 'TimeoutError';
    return err;
  }
  return new Error('Outbound request aborted');
}

export async function safeFetch(
  value: string,
  init: RequestInit,
  policy: OutboundUrlPolicy,
  resolver?: OutboundDnsResolver,
): Promise<Response> {
  if (safeFetchOverride) {
    return safeFetchOverride(value, init, policy, resolver);
  }

  const target = await resolvePinnedOutboundTarget(value, policy, resolver, { signal: init.signal });
  if (target.url.protocol !== 'http:' && target.url.protocol !== 'https:') {
    throw new Error('safeFetch supports only HTTP and HTTPS URLs');
  }

  const body = normalizeRequestBody(init.body);
  const headers = normalizeHeaders(init.headers);
  // Frame the body by length. Without Content-Length, node sends it with
  // Transfer-Encoding: chunked, which is valid HTTP/1.1 but which plenty of
  // servers, gateways and filtering proxies refuse on a POST - an OpenID
  // Connect token endpoint among them. The length is always known here,
  // because normalizeRequestBody has already materialised the body.
  // normalizeHeaders returns lower-case names (Headers.forEach does).
  if (body !== undefined && headers['content-length'] === undefined && headers['transfer-encoding'] === undefined) {
    headers['content-length'] = String(typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength);
  }
  const requestImpl = target.url.protocol === 'https:' ? https.request : http.request;
  const lookup = createPinnedLookup(target);
  const host = unbracketHost(target.url.hostname);
  // RFC 6066 §3: TLS SNI must be a DNS hostname, never a literal IP address.
  const servername = target.url.protocol === 'https:' && net.isIP(host) === 0 ? host : undefined;

  return await new Promise<Response>((resolve, reject) => {
    if (init.signal?.aborted) {
      reject(abortErrorFromSignal(init.signal));
      return;
    }

    let settled = false;
    let totalTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = (): void => {
      if (totalTimer !== null) {
        clearTimeout(totalTimer);
        totalTimer = null;
      }
      init.signal?.removeEventListener('abort', abort);
    };

    const failRequest = (error: Error, res?: http.IncomingMessage): void => {
      if (settled) return;
      settled = true;
      cleanup();
      res?.destroy();
      request.destroy();
      reject(error);
    };

    const succeed = (response: Response): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(response);
    };

    const request = requestImpl({
      protocol: target.url.protocol,
      hostname: host,
      port: target.url.port || undefined,
      path: `${target.url.pathname}${target.url.search}`,
      method: init.method ?? 'GET',
      headers,
      // Disable global keep-alive pooling so every outbound request dials the
      // freshly resolved & policy-checked IP via our pinned lookup rather than
      // reusing a pooled socket from an earlier DNS answer or policy.
      agent: false,
      lookup,
      servername,
      timeout: DEFAULT_REQUEST_TIMEOUT_MS,
    }, (res) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;

      const contentLength = res.headers['content-length'];
      if (typeof contentLength === 'string' && /^\d+$/.test(contentLength)) {
        const declaredBytes = Number(contentLength);
        if (!Number.isSafeInteger(declaredBytes) || declaredBytes > MAX_OUTBOUND_RESPONSE_BYTES) {
          failRequest(new Error(`Outbound response exceeds ${MAX_OUTBOUND_RESPONSE_BYTES} byte limit`), res);
          return;
        }
      }

      res.on('data', (chunk: Buffer | string) => {
        if (settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buffer.length;
        if (totalBytes > MAX_OUTBOUND_RESPONSE_BYTES) {
          failRequest(new Error(`Outbound response exceeds ${MAX_OUTBOUND_RESPONSE_BYTES} byte limit`), res);
          return;
        }
        chunks.push(buffer);
      });
      res.on('end', () => {
        if (settled) return;
        const status = res.statusCode ?? 502;
        if (status < 200 || status > 599) {
          failRequest(new Error(`Outbound response returned invalid HTTP status ${status}`), res);
          return;
        }
        // Fetch spec null-body statuses (204, 205, 304) reject any non-null body
        // in the Response constructor; passing Buffer.concat([]) throws synchronously.
        const nullBody = status === 204 || status === 205 || status === 304;
        try {
          succeed(new Response(nullBody ? null : Buffer.concat(chunks), {
            status,
            statusText: res.statusMessage ?? '',
            headers: responseHeaders(res.headers),
          }));
        } catch (error) {
          failRequest(error instanceof Error ? error : new Error(String(error)), res);
        }
      });
      res.on('error', (error) => {
        failRequest(error instanceof Error ? error : new Error(String(error)), res);
      });
      res.on('aborted', () => {
        failRequest(new Error('Outbound response stream aborted'), res);
      });
    });

    const abort = (): void => {
      failRequest(abortErrorFromSignal(init.signal));
    };
    init.signal?.addEventListener('abort', abort, { once: true });

    totalTimer = setTimeout(() => {
      const err = new Error('Outbound request timeout');
      err.name = 'TimeoutError';
      failRequest(err);
    }, DEFAULT_TOTAL_TIMEOUT_MS);
    totalTimer.unref?.();

    request.on('error', (error) => {
      failRequest(error instanceof Error ? error : new Error(String(error)));
    });
    request.on('timeout', () => {
      const err = new Error('Outbound request timeout');
      err.name = 'TimeoutError';
      failRequest(err);
    });
    request.on('close', () => {
      cleanup();
    });
    if (body !== undefined) request.write(body);
    request.end();
  });
}

export async function safeConnect(
  value: string,
  options: SafeConnectOptions,
): Promise<net.Socket> {
  const target = await resolvePinnedOutboundTarget(value, options.policy, options.resolver);
  const port = options.port ?? parseInt(target.url.port || (options.tls ? '443' : '80'), 10);
  const lookup = createPinnedLookup(target);
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const host = unbracketHost(target.url.hostname);
  const servername = net.isIP(host) === 0 ? host : undefined;

  return await new Promise<net.Socket>((resolve, reject) => {
    const socket = options.tls
      ? tls.connect({
          host,
          port,
          ...(servername ? { servername } : {}),
          rejectUnauthorized: options.rejectUnauthorized,
          lookup,
        }, () => resolve(socket as unknown as net.Socket))
      : net.createConnection({
          host,
          port,
          lookup,
        }, () => resolve(socket));

    socket.on('error', reject);
    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('Connection timeout'));
    });
  });
}

export function assertValidRedirectUri(value: string): void {
  validateOutboundUrl(value, {
    allowedProtocols: ['https:', 'http:'],
    allowInsecureHttp: process.env.NODE_ENV !== 'production',
    allowPrivateHosts: process.env.NODE_ENV !== 'production',
  });
}
