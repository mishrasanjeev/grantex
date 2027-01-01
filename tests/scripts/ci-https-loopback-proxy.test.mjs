import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createLoopbackHttpsProxy,
  sanitizeRequestPath,
} from '../../scripts/ci-https-loopback-proxy.mjs';

test('sanitizeRequestPath preserves paths and strips external origins', () => {
  assert.equal(sanitizeRequestPath('/health?verbose=1'), '/health?verbose=1');
  assert.equal(sanitizeRequestPath('https://evil.example/v1/tokens?x=1'), '/v1/tokens?x=1');
  assert.equal(sanitizeRequestPath(''), '/');
});

test('loopback HTTPS proxy terminates TLS and forwards x-forwarded-proto=https', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'grantex-zap-tls-'));
  const keyPath = path.join(dir, 'tls.key');
  const certPath = path.join(dir, 'tls.crt');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1',
    '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-keyout', keyPath, '-out', certPath,
  ], { stdio: 'ignore' });

  const upstream = http.createServer((req, res) => {
    res.writeHead(200, {
      'content-type': 'application/json',
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
    });
    res.end(JSON.stringify({
      url: req.url,
      proto: req.headers['x-forwarded-proto'],
    }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstream.address().port;

  const certPem = readFileSync(certPath);
  const proxy = createLoopbackHttpsProxy({
    cert: certPem,
    key: readFileSync(keyPath),
    targetPort: upstreamPort,
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const proxyPort = proxy.address().port;

  try {
    const response = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: '127.0.0.1',
          port: proxyPort,
          path: '/health',
          method: 'GET',
          ca: certPem,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => { body += chunk; });
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        },
      );
      req.on('error', reject);
      req.end();
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');
    assert.deepEqual(JSON.parse(response.body), { url: '/health', proto: 'https' });
  } finally {
    await new Promise((resolve) => proxy.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('security-scan workflow targets loopback HTTPS for ephemeral ZAP scans without globally suppressing rule 10106', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/security-scan.yml', import.meta.url), 'utf8');
  const rules = readFileSync(new URL('../../.zap/rules.tsv', import.meta.url), 'utf8');
  assert.match(workflow, /target:\s*'https:\/\/localhost:3443'/);
  assert.match(workflow, /target:\s*\$\{\{\s*inputs\.zap_full_target_url\s*\|\|\s*'https:\/\/localhost:3443'\s*\}\}/);
  assert.doesNotMatch(rules, /^10106\b/m);
});
