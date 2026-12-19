import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  recordBreach,
  listBreaches,
  getBreach,
  updateBreach,
  recordBreachIntimations,
  BreachError,
} from '../src/index.js';

const API = 'https://api.example.test';
const KEY = 'test-api-key';

function serve(status: number, body: unknown) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('DPDP breach register helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls POST/GET/PATCH/POST on /v1/dpdp/breaches*', async () => {
    const fn = serve(200, {
      breachId: 'br_01',
      status: 'open',
      nature: 'unauthorized_access',
      affectedCount: 2,
      awareAt: '2026-12-19T00:00:00Z',
      createdAt: '2026-12-19T00:00:00Z',
      breaches: [],
      nextCursor: null,
    });

    await recordBreach(
      {
        description: 'Synthetic test breach',
        nature: 'unauthorized_access',
        extent: '2 synthetic records',
        affectedCount: 2,
      },
      KEY,
      API,
    );
    await listBreaches(KEY, API, { status: 'open', limit: 20 });
    await getBreach('br_01', KEY, API);
    await updateBreach('br_01', { status: 'initial_intimated' }, KEY, API);
    await recordBreachIntimations('br_01', { channel: 'email', dataPrincipalIds: ['p_1'] }, KEY, API);

    const calls = fn.mock.calls.map((c) => [String(c[0]), (c[1] as RequestInit).method]);
    expect(calls).toEqual([
      ['https://api.example.test/v1/dpdp/breaches', 'POST'],
      ['https://api.example.test/v1/dpdp/breaches?status=open&limit=20', 'GET'],
      ['https://api.example.test/v1/dpdp/breaches/br_01', 'GET'],
      ['https://api.example.test/v1/dpdp/breaches/br_01', 'PATCH'],
      ['https://api.example.test/v1/dpdp/breaches/br_01/principal-intimations', 'POST'],
    ]);
  });

  it('validates required inputs fail-closed with BreachError', async () => {
    await expect(
      recordBreach({ description: 'x', nature: 'y', extent: 'z' }, KEY, API),
    ).rejects.toBeInstanceOf(BreachError);
    await expect(
      recordBreachIntimations('br_01', { channel: 'email', dataPrincipalIds: [] }, KEY, API),
    ).rejects.toBeInstanceOf(BreachError);
  });
});
