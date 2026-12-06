// SPDX-License-Identifier: LicenseRef-Orchestrum-Personal-Use-1.0
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertPackageIdentity, sourcePackageIdentity } from '../../scripts/lib/package-release-identity.mjs';

test('packed release identities follow every selected source manifest', () => {
  for (const directory of ['sdk-ts', 'cli', 'gateway', 'adapters', 'strands', 'mcp-auth']) {
    const source = JSON.parse(readFileSync(new URL(`../../packages/${directory}/package.json`, import.meta.url), 'utf8'));
    const expected = sourcePackageIdentity(directory);
    assert.deepEqual(expected, { name: source.name, version: source.version });
    assert.doesNotThrow(() => assertPackageIdentity(source, expected));
    assert.throws(() => assertPackageIdentity({ ...source, version: '0.0.0' }, expected), /installed version/);
    assert.throws(() => assertPackageIdentity({ ...source, name: '@grantex/wrong-package' }, expected), /package name/);
  }
  assert.throws(() => sourcePackageIdentity('../sdk-ts'));
});
