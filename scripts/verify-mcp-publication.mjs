import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function verifyMcpPublication(artifactBytes, manifest, releaseVersion, mode, fetchRegistry = fetch) {
  assert.ok(Buffer.isBuffer(artifactBytes) && ['before-registry', 'after-registry'].includes(mode));
  assert.match(releaseVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.name, 'io.github.mishrasanjeev/grantex');
  assert.equal(manifest.version, releaseVersion);
  assert.equal(manifest.packages.length, 1);
  const pkg = manifest.packages[0];
  assert.equal(pkg.identifier, '@grantex/mcp');
  assert.equal(pkg.registryType, 'npm');
  assert.equal(pkg.version, manifest.version);
  assert.deepEqual(pkg.transport, { type: 'stdio' });
  const metadataResponse = await fetchRegistry(`https://registry.npmjs.org/%40grantex%2Fmcp/${releaseVersion}`, { signal: AbortSignal.timeout(30_000) });
  assert.equal(metadataResponse.status, 200, 'Exact npm version must be published first');
  const metadata = await metadataResponse.json();
  assert.equal(metadata.name, pkg.identifier);
  assert.equal(metadata.version, pkg.version);
  assert.equal(metadata.mcpName, manifest.name);
  assert.equal(metadata.dist.integrity, `sha512-${createHash('sha512').update(artifactBytes).digest('base64')}`,
    'Published npm bytes must match the validated release artifact');
  const url = `https://registry.modelcontextprotocol.io/v0.1/servers/io.github.mishrasanjeev%2Fgrantex/versions/${releaseVersion}?include_deleted=true`;
  const response = await fetchRegistry(url, { signal: AbortSignal.timeout(30_000) });
  if (mode === 'before-registry') {
    assert.equal(response.status, 404, 'Refuse an existing version or unknown registry state');
  } else {
    assert.equal(response.status, 200);
    const record = await response.json();
    assert.equal(record.server.name, manifest.name);
    assert.equal(record.server.version, manifest.version);
    assert.deepEqual(record.server.packages, manifest.packages);
    assert.equal(record._meta['io.modelcontextprotocol.registry/official'].status, 'active');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [artifact, manifestPath, releaseVersion, mode] = process.argv.slice(2);
  assert.ok(artifact && manifestPath);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  await verifyMcpPublication(readFileSync(artifact), manifest, releaseVersion, mode);
  console.log(`MCP ${mode} verification passed for ${manifest.name}@${manifest.version}`);
}
