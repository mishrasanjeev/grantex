// SPDX-License-Identifier: LicenseRef-Orchestrum-Personal-Use-1.0
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export function sourcePackageIdentity(directory) {
  assert.match(directory, /^[a-z0-9-]+$/);
  const manifest = JSON.parse(readFileSync(new URL(`../../packages/${directory}/package.json`, import.meta.url), 'utf8'));
  assert.match(manifest.name, /^@grantex\/[a-z0-9-]+$/);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  return { name: manifest.name, version: manifest.version };
}

export function assertPackageIdentity(actual, expected) {
  assert.equal(actual.name, expected.name, 'Installed package name must match the source release');
  assert.equal(actual.version, expected.version, `${expected.name} installed version must match the source release`);
}
