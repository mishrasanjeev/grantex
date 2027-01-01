#!/usr/bin/env node
/**
 * Loopback-only HTTPS terminator for CI OWASP ZAP scans of the ephemeral
 * auth-service container. Mirrors Cloud Run's TLS-terminating frontend so
 * ZAP scans over HTTPS (verifying HSTS and avoiding false-positive HTTP Only
 * Site [10106] alerts on loopback CI containers) without weakening rule 10106
 * for non-loopback staging targets.
 */

import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

const LOOPBACK_HOST = '127.0.0.1';

export function sanitizeRequestPath(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
    return '/';
  }
  if (rawUrl.startsWith('/')) {
    return rawUrl;
  }
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.pathname}${parsed.search}` || '/';
  } catch {
    return '/';
  }
}

export function createLoopbackHttpsProxy({ cert, key, targetPort }) {
  const port = Number(targetPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid targetPort: ${targetPort}`);
  }

  return https.createServer(
    {
      cert,
      key,
      minVersion: 'TLSv1.2',
    },
    (req, res) => {
      const headers = { ...req.headers };
      delete headers.connection;
      headers['x-forwarded-proto'] = 'https';
      headers['x-forwarded-for'] = LOOPBACK_HOST;

      const upstream = http.request(
        {
          hostname: LOOPBACK_HOST,
          port,
          path: sanitizeRequestPath(req.url),
          method: req.method ?? 'GET',
          headers,
        },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.pipe(res);
        },
      );

      upstream.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json' });
        }
        res.end('{"error":"bad_gateway"}');
      });

      req.pipe(upstream);
    },
  );
}

function parseCliArgs(argv) {
  const opts = { listenPort: 3443, targetPort: 3001, certPath: '', keyPath: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--listen-port' && value) {
      opts.listenPort = Number(value);
      i += 1;
    } else if (flag === '--target-port' && value) {
      opts.targetPort = Number(value);
      i += 1;
    } else if (flag === '--cert' && value) {
      opts.certPath = value;
      i += 1;
    } else if (flag === '--key' && value) {
      opts.keyPath = value;
      i += 1;
    }
  }
  if (!opts.certPath || !opts.keyPath) {
    throw new Error('Usage: ci-https-loopback-proxy.mjs --cert <path> --key <path> [--listen-port 3443] [--target-port 3001]');
  }
  return opts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { listenPort, targetPort, certPath, keyPath } = parseCliArgs(process.argv.slice(2));
  const server = createLoopbackHttpsProxy({
    cert: readFileSync(certPath),
    key: readFileSync(keyPath),
    targetPort,
  });

  server.listen(listenPort, LOOPBACK_HOST, () => {
    process.stdout.write(`ci-https-loopback-proxy listening on https://${LOOPBACK_HOST}:${listenPort} -> http://${LOOPBACK_HOST}:${targetPort}\n`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
