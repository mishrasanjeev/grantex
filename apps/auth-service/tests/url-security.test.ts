import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_OUTBOUND_RESPONSE_BYTES,
  safeFetch,
} from '../src/lib/url-security.js';

const servers: http.Server[] = [];

async function startServer(
  handler: http.RequestListener,
): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind to TCP');
  return { server, port: address.port };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(async (server) => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }));
});

const localPolicy = {
  allowedProtocols: ['http:'],
  allowInsecureHttp: true,
  allowPrivateHosts: true,
} as const;

const localResolver = async () => [{ address: '127.0.0.1', family: 4 as const }];

describe('safeFetch response limits', () => {
  it('rejects a response whose declared Content-Length exceeds the limit', async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(200, {
        'Content-Length': String(MAX_OUTBOUND_RESPONSE_BYTES + 1),
      });
      res.end();
    });

    await expect(safeFetch(
      `http://outbound.test:${port}/large`,
      {},
      localPolicy,
      localResolver,
    )).rejects.toThrow(/exceeds .* byte limit/);
  });

  it('stops buffering a chunked response once it crosses the limit', async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.write(Buffer.alloc(MAX_OUTBOUND_RESPONSE_BYTES, 0x61));
      res.end(Buffer.from('b'));
    });

    await expect(safeFetch(
      `http://outbound.test:${port}/stream`,
      {},
      localPolicy,
      localResolver,
    )).rejects.toThrow(/exceeds .* byte limit/);
  });

  it('returns responses at or below the limit', async () => {
    const { port } = await startServer((_req, res) => {
      res.end('ok');
    });

    const response = await safeFetch(
      `http://outbound.test:${port}/ok`,
      {},
      localPolicy,
      localResolver,
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
  });
});

describe('safeFetch request framing', () => {
  /** Records how the server saw one request. */
  async function echoRequest(init: Parameters<typeof safeFetch>[1]): Promise<{ headers: http.IncomingHttpHeaders; body: string }> {
    let seen: { headers: http.IncomingHttpHeaders; body: string } | undefined;
    const { port } = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        seen = { headers: req.headers, body: Buffer.concat(chunks).toString('utf-8') };
        res.end('ok');
      });
    });
    await safeFetch(`http://outbound.test:${port}/echo`, init, localPolicy, localResolver);
    if (!seen) throw new Error('the server did not see the request');
    return seen;
  }

  // Without this, node frames the body with Transfer-Encoding: chunked, which
  // is valid HTTP/1.1 but which plenty of servers and gateways refuse on a
  // POST - an OpenID Connect token endpoint among them.
  it('frames a request body by length, not chunked', async () => {
    const body = new URLSearchParams({ grant_type: 'authorization_code', code: 'abc' }).toString();
    const seen = await echoRequest({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    expect(seen.headers['content-length']).toBe(String(Buffer.byteLength(body)));
    expect(seen.headers['transfer-encoding']).toBeUndefined();
    expect(seen.body).toBe(body);
  });

  it('counts bytes, not characters, and leaves an explicit framing alone', async () => {
    const body = 'reason=stra\u00dfe\u00a0\u20ac';
    const seen = await echoRequest({ method: 'POST', body });
    expect(seen.headers['content-length']).toBe(String(Buffer.byteLength(body)));
    expect(seen.body).toBe(body);

    const explicit = await echoRequest({
      method: 'POST',
      headers: { 'Content-Length': String(Buffer.byteLength('a=1')) },
      body: 'a=1',
    });
    expect(explicit.headers['content-length']).toBe('3');
  });

  it('sends no framing headers when there is no body', async () => {
    const seen = await echoRequest({ method: 'GET' });
    expect(seen.headers['content-length']).toBeUndefined();
    expect(seen.headers['transfer-encoding']).toBeUndefined();
  });

  // An empty string is a body, not the absence of one: a POST with no
  // Content-Length at all is what a strict server answers 411 to.
  it('frames an empty body as length zero', async () => {
    const seen = await echoRequest({ method: 'POST', body: '' });
    expect(seen.headers['content-length']).toBe('0');
    expect(seen.headers['transfer-encoding']).toBeUndefined();
    expect(seen.body).toBe('');
  });

  // A caller that asks for chunked still gets it: the streaming callers that
  // want it must not be silently switched to a length they did not compute.
  it('leaves a caller who asked for chunked framing alone', async () => {
    const seen = await echoRequest({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' },
      body: '{"a":1}',
    });
    expect(seen.headers['transfer-encoding']).toBe('chunked');
    expect(seen.headers['content-length']).toBeUndefined();
    expect(seen.body).toBe('{"a":1}');
  });
});

describe('safeFetch null-body statuses, DNS pinning, and SSRF hardening', () => {
  it('returns valid Response without crashing on HTTP 204, 205, and 304', async () => {
    for (const statusCode of [204, 205, 304]) {
      const { port } = await startServer((_req, res) => {
        res.writeHead(statusCode);
        res.end();
      });

      const response = await safeFetch(
        `http://outbound.test:${port}/empty-${statusCode}`,
        { method: 'POST', body: '{}' },
        localPolicy,
        localResolver,
      );

      expect(response.status).toBe(statusCode);
      expect(await response.text()).toBe('');
    }
  });

  it('re-runs pinned DNS lookup on every request instead of reusing keep-alive sockets', async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(200, { Connection: 'keep-alive' });
      res.end('ok');
    });

    let lookups = 0;
    const countingResolver = async () => {
      lookups += 1;
      return [{ address: '127.0.0.1', family: 4 as const }];
    };

    const r1 = await safeFetch(`http://pin-check.test:${port}/1`, {}, localPolicy, countingResolver);
    const r2 = await safeFetch(`http://pin-check.test:${port}/2`, {}, localPolicy, countingResolver);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(lookups).toBe(2);

    // A subsequent request whose DNS flips to a private IP under strict policy must fail.
    await expect(safeFetch(
      `http://pin-check.test:${port}/3`,
      {},
      { allowedProtocols: ['http:'], allowInsecureHttp: true, allowPrivateHosts: false },
      countingResolver,
    )).rejects.toThrow(/private, loopback, and link-local/i);
  });

  it('blocks NAT64, IPv4-translated, 6to4, Teredo, multicast, metadata, and special IPv4/IPv6 ranges', async () => {
    const { isBlockedPrivateHost } = await import('../src/lib/url-security.js');
    const blockedHosts = [
      'metadata.google.internal',
      'sub.metadata.google.internal',
      'metadata.goog',
      '192.0.0.1',
      '198.18.0.1',
      '198.19.255.254',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
      '[64:ff9b::169.254.169.254]',
      '[64:ff9b::a9fe:a9fe]',
      '[64:ff9b:1::1]',
      '[::ffff:0:127.0.0.1]',
      '[::ffff:0:7f00:1]',
      '[::127.0.0.1]',
      '[::7f00:1]',
      '[0:0:0:0:0:0:0:1]',
      '[0000:0000:0000:0000:0000:ffff:a9fe:a9fe]',
      '[100::1]',
      '[2001::1]',
      '[2001:2::1]',
      '[2001:db8::1]',
      '[2002:a9fe:a9fe::1]',
      '[fec0::1]',
      '[ff02::1]',
      '[fe80::1%eth0]',
    ];
    for (const host of blockedHosts) {
      expect(isBlockedPrivateHost(host), `expected ${host} to be blocked`).toBe(true);
    }

    const publicHosts = [
      '8.8.8.8',
      '1.1.1.1',
      '[::ffff:8.8.8.8]',
      '[2606:4700:4700::1111]',
      'api.resend.com',
    ];
    for (const host of publicHosts) {
      expect(isBlockedPrivateHost(host), `expected ${host} to be allowed`).toBe(false);
    }
  });

  it('resolves public IPv6 literal URLs without bracket DNS errors', async () => {
    const { resolvePinnedOutboundTarget } = await import('../src/lib/url-security.js');
    const target = await resolvePinnedOutboundTarget(
      'https://[2606:4700:4700::1111]/health',
      { allowedProtocols: ['https:'], allowInsecureHttp: false, allowPrivateHosts: false },
    );
    expect(target.address).toBe('2606:4700:4700::1111');
    expect(target.family).toBe(6);
  });

  it('aborts promptly when caller AbortSignal times out', async () => {
    const { port } = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.write('partial');
      // Never ends — simulates a slow-drip response
    });

    await expect(safeFetch(
      `http://slow-drip.test:${port}/hang`,
      { signal: AbortSignal.timeout(100) },
      localPolicy,
      localResolver,
    )).rejects.toThrow(/timeout|aborted/i);
  });
});
