import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWorkerMode } from '../src/config.js';

describe('Wave 3 auth-service worker mode isolation', () => {
  it('accepts all, api, and worker modes and rejects invalid values', () => {
    expect(parseWorkerMode('all')).toBe('all');
    expect(parseWorkerMode('api')).toBe('api');
    expect(parseWorkerMode('worker')).toBe('worker');
    expect(() => parseWorkerMode('background')).toThrow(
      /GRANTEX_WORKER_MODE must be one of: all|api|worker/,
    );
    expect(() => parseWorkerMode('')).toThrow(/GRANTEX_WORKER_MODE/);
  });

  it('defaults GRANTEX_WORKER_MODE to all and isolates worker startup in index.ts', () => {
    const configSrc = readFileSync(join(process.cwd(), 'src', 'config.ts'), 'utf8');
    expect(configSrc).toContain("optional('GRANTEX_WORKER_MODE', 'all')");

    const indexSrc = readFileSync(join(process.cwd(), 'src', 'index.ts'), 'utf8');
    expect(indexSrc).toContain('buildWorkerHealthApp');
    expect(indexSrc).toContain("const runApi = config.workerMode === 'all' || config.workerMode === 'api'");
    expect(indexSrc).toContain("const runWorkers = config.workerMode === 'all' || config.workerMode === 'worker'");
    expect(indexSrc).toContain("app.get('/livez'");
    expect(indexSrc).toContain("app.get('/health'");
  });
});
