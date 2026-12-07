import assert from 'node:assert/strict';
import test from 'node:test';
import { requireUnpublishedNpm } from '../../scripts/require-unpublished-npm.mjs';

test('only a definitive public registry 404 permits a new version', async () => {
  let requested;
  await requireUnpublishedNpm('@grantex/mcp', '0.1.12', async (url, options) => {
    requested = url;
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(null, { status: 404 });
  });
  assert.equal(requested, 'https://registry.npmjs.org/%40grantex%2Fmcp/0.1.12');
});

test('immutable versions, authorization failures and registry errors fail closed', async () => {
  for (const status of [200, 301, 401, 403, 408, 429, 500, 503]) {
    await assert.rejects(requireUnpublishedNpm('@grantex/mcp', '0.1.12', async () => new Response(null, { status })));
  }
  await assert.rejects(requireUnpublishedNpm('@grantex/mcp', '0.1.12', async () => { throw new Error('transport unavailable'); }), /transport unavailable/);
});

test('ranges and invalid package identifiers never reach the registry', async () => {
  for (const [name, version] of [['@grantex/mcp', '^0.1.12'], ['../mcp', '0.1.12'], ['', '0.1.12']]) {
    await assert.rejects(requireUnpublishedNpm(name, version, async () => { assert.fail('unexpected registry request'); }), /exact package/);
  }
});
