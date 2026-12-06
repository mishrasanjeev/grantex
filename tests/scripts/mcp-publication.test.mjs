import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { verifyMcpPublication } from '../../scripts/verify-mcp-publication.mjs';

const bytes = Buffer.from('synthetic immutable package bytes');
const manifest = { name: 'io.github.mishrasanjeev/grantex', version: '0.1.12',
  packages: [{ identifier: '@grantex/mcp', registryType: 'npm', version: '0.1.12', transport: { type: 'stdio' } }] };
const metadata = { name: '@grantex/mcp', version: '0.1.12', mcpName: manifest.name,
  dist: { integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` } };
const record = { server: manifest, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active' } } };
function registry({ npm = metadata, npmStatus = 200, registryStatus = 404, server = record } = {}) {
  const calls = [];
  return { calls, fetch: async (url, options) => {
    assert.ok(options.signal instanceof AbortSignal);
    calls.push(url);
    return url.startsWith('https://registry.npmjs.org/')
      ? Response.json(npm, { status: npmStatus }) : Response.json(server, { status: registryStatus });
  } };
}

test('only exact already-published npm bytes and an unused registry version permit publication', async () => {
  const fixture = registry();
  await verifyMcpPublication(bytes, manifest, 'before-registry', fixture.fetch);
  assert.equal(fixture.calls.length, 2);
  assert.match(fixture.calls[1], /io\.github\.mishrasanjeev%2Fgrantex\/versions\/0\.1\.12\?include_deleted=true$/);
});

test('missing packages, changed bytes and an existing or unavailable registry fail closed', async () => {
  for (const fixture of [registry({ npmStatus: 404 }), registry({ npmStatus: 503 }),
    registry({ npm: { ...metadata, version: '0.1.11' } }),
    registry({ npm: { ...metadata, dist: { integrity: 'sha512-invalid' } } }),
    registry({ registryStatus: 200 }), registry({ registryStatus: 429 }), registry({ registryStatus: 503 })]) {
    await assert.rejects(verifyMcpPublication(bytes, manifest, 'before-registry', fixture.fetch));
  }
  await assert.rejects(verifyMcpPublication(bytes, manifest, 'before-registry', async () => { throw new Error('transport unavailable'); }), /transport unavailable/);
});

test('post-publication verification requires the active exact registry record and unchanged npm bytes', async () => {
  await verifyMcpPublication(bytes, manifest, 'after-registry', registry({ registryStatus: 200 }).fetch);
  await assert.rejects(verifyMcpPublication(bytes, manifest, 'after-registry', registry().fetch));
  const inactive = { ...record, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'deprecated' } } };
  await assert.rejects(verifyMcpPublication(bytes, manifest, 'after-registry', registry({ registryStatus: 200, server: inactive }).fetch));
});
