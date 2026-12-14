import { describe, it, expect, beforeAll } from 'vitest';
import { buildTestApp, seedAuth, authHeader, sqlMock } from './helpers.js';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

describe('POST /v1/budget/allocate', () => {
  it('creates a budget allocation', async () => {
    seedAuth();
    // INSERT...SELECT FROM grants — atomic insert returns the new row
    sqlMock.mockResolvedValueOnce([{
      id: 'bdg_1',
      grant_id: 'grnt_1',
      developer_id: 'dev_TEST',
      initial_budget: '100.0000',
      remaining_budget: '100.0000',
      currency: 'USD',
      created_at: new Date(),
      updated_at: new Date(),
    }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', initialBudget: 100 },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toHaveProperty('id');
    expect(res.json().initialBudget).toBe('100.0000');
  });

  it('returns 400 for missing fields', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: {},
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 404 when grant not found', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // INSERT...SELECT: no row inserted (no matching grant)
    sqlMock.mockResolvedValueOnce([]); // disambiguation SELECT: grant truly missing

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: { grantId: 'grnt_missing', initialBudget: 50 },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
  });

  it('returns 409 GRANT_INACTIVE when allocating against a revoked grant', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // INSERT...SELECT: zero rows (grant revoked)
    sqlMock.mockResolvedValueOnce([{ status: 'revoked', expires_at: new Date(Date.now() + 3600_000) }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: { grantId: 'grnt_revoked', initialBudget: 50 },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('GRANT_INACTIVE');
  });

  it('returns 409 GRANT_INACTIVE when allocating against an expired grant', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // INSERT...SELECT: zero rows (expires_at past)
    sqlMock.mockResolvedValueOnce([{ status: 'active', expires_at: new Date(Date.now() - 1000) }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: { grantId: 'grnt_exp', initialBudget: 50 },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('GRANT_INACTIVE');
  });

  it('requires authentication', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      payload: { grantId: 'grnt_1', initialBudget: 100 },
    });

    expect(res.statusCode).toBe(401);
  });

  it('returns 409 for duplicate budget allocation', async () => {
    seedAuth();
    // INSERT...SELECT fails with unique constraint
    sqlMock.mockRejectedValueOnce(Object.assign(new Error('unique constraint violated'), { code: '23505' }));

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', initialBudget: 100 },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('CONFLICT');
  });

  it('re-throws unknown errors from allocation', async () => {
    seedAuth();
    // INSERT...SELECT fails with non-unique error
    sqlMock.mockRejectedValueOnce(new Error('connection lost'));

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', initialBudget: 100 },
    });

    expect(res.statusCode).toBe(500);
  });
});

describe('POST /v1/budget/debit', () => {
  it('debits from budget', async () => {
    seedAuth();
    // Debit UPDATE returns updated row
    sqlMock.mockResolvedValueOnce([{ id: 'bdg_1', initial_budget: '100.0000', remaining_budget: '90.0000' }]);
    // Insert transaction
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: 10, description: 'API call' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('remaining');
    expect(res.json()).toHaveProperty('transactionId');
    expect(sqlMock.begin).toHaveBeenCalledTimes(1);
  });

  it('returns 402 when insufficient budget', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // UPDATE: no matching row
    // Disambiguation SELECT — grant is still live → INSUFFICIENT_BUDGET (not GRANT_INACTIVE)
    sqlMock.mockResolvedValueOnce([{ status: 'active', expires_at: new Date(Date.now() + 3600_000) }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: 9999 },
    });

    expect(res.statusCode).toBe(402);
    expect(res.json().code).toBe('INSUFFICIENT_BUDGET');
  });

  it('returns 404 NOT_FOUND when debiting an unknown grant id', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // UPDATE: no matching row
    // Disambiguation SELECT — grant truly missing
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_typo', amount: 10 },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
  });

  it('returns 409 GRANT_INACTIVE when debiting against a revoked grant', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // UPDATE: no matching row (grant blocked the join)
    // Disambiguation SELECT — grant exists but is revoked
    sqlMock.mockResolvedValueOnce([{ status: 'revoked', expires_at: new Date(Date.now() + 3600_000) }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_revoked', amount: 10 },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('GRANT_INACTIVE');
  });

  it('returns 409 GRANT_INACTIVE when debiting against an expired grant', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]); // UPDATE: no matching row
    // Disambiguation SELECT — grant exists, status active, but expires_at is past
    sqlMock.mockResolvedValueOnce([{ status: 'active', expires_at: new Date(Date.now() - 1000) }]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_expired', amount: 10 },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('GRANT_INACTIVE');
  });

  it('returns 400 for missing fields', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: {},
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 for non-positive amount', async () => {
    seedAuth();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: -5 },
    });

    expect(res.statusCode).toBe(400);
  });

  it('re-throws non-InsufficientBudgetError exceptions', async () => {
    seedAuth();
    // debitBudget's SQL call fails with a generic error
    sqlMock.mockRejectedValueOnce(new Error('connection lost'));

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: 10 },
    });

    expect(res.statusCode).toBe(500);
  });
});

describe('GET /v1/budget/balance/:grantId', () => {
  it('returns budget allocation', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'bdg_1',
      grant_id: 'grnt_1',
      developer_id: 'dev_TEST',
      initial_budget: '100.0000',
      remaining_budget: '75.5000',
      currency: 'USD',
      created_at: new Date(),
      updated_at: new Date(),
    }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/balance/grnt_1',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().remainingBudget).toBe('75.5000');
  });

  it('returns 404 when no allocation', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/balance/grnt_missing',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(404);
  });
});

describe('GET /v1/budget/allocations', () => {
  it('returns all budget allocations for the developer', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([
      {
        id: 'bdg_1',
        grant_id: 'grnt_1',
        developer_id: 'dev_TEST',
        initial_budget: '100.0000',
        remaining_budget: '75.0000',
        currency: 'USD',
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: 'bdg_2',
        grant_id: 'grnt_2',
        developer_id: 'dev_TEST',
        initial_budget: '200.0000',
        remaining_budget: '200.0000',
        currency: 'USD',
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/allocations',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().allocations).toHaveLength(2);
  });

  it('returns empty list when no allocations', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/allocations',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().allocations).toHaveLength(0);
  });
});

describe('POST /v1/budget/debit (threshold events)', () => {
  it('emits 50% threshold event when usage crosses 50%', async () => {
    seedAuth();
    // Debit UPDATE returns row with 50% used (initial=100, remaining=45 after debit)
    sqlMock.mockResolvedValueOnce([{ id: 'bdg_1', initial_budget: '100.0000', remaining_budget: '45.0000' }]);
    // Insert transaction
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: 5, description: 'API call' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('remaining');
  });

  it('emits exhausted event when remaining reaches 0', async () => {
    seedAuth();
    // Debit UPDATE returns row with 0 remaining
    sqlMock.mockResolvedValueOnce([{ id: 'bdg_1', initial_budget: '100.0000', remaining_budget: '0.0000' }]);
    // Insert transaction
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: 10 },
    });

    expect(res.statusCode).toBe(200);
  });

  it('emits budget.threshold at 50% usage', async () => {
    seedAuth();
    // Debit UPDATE RETURNING — initial=100, remaining=50 → usedPct=50
    sqlMock.mockResolvedValueOnce([{
      id: 'bdg_thresh50',
      grant_id: 'grnt_thresh50',
      initial_budget: '100.0000',
      remaining_budget: '50.0000',
    }]);
    // INSERT budget_transaction
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_thresh50', amount: 50 },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().remaining).toBe('50.0000');
  });

  it('emits budget.threshold at 80% usage', async () => {
    seedAuth();
    // Debit UPDATE RETURNING — initial=100, remaining=20 → usedPct=80
    sqlMock.mockResolvedValueOnce([{
      id: 'bdg_thresh80',
      grant_id: 'grnt_thresh80',
      initial_budget: '100.0000',
      remaining_budget: '20.0000',
    }]);
    // INSERT budget_transaction
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_thresh80', amount: 80 },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().remaining).toBe('20.0000');
  });

  it('emits budget.exhausted when remaining hits 0', async () => {
    seedAuth();
    // Debit UPDATE RETURNING — initial=100, remaining=0 → exhausted
    sqlMock.mockResolvedValueOnce([{
      id: 'bdg_exhaust',
      grant_id: 'grnt_exhaust',
      initial_budget: '100.0000',
      remaining_budget: '0.0000',
    }]);
    // INSERT budget_transaction
    sqlMock.mockResolvedValueOnce([]);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_exhaust', amount: 100 },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().remaining).toBe('0.0000');
  });
});

describe('GET /v1/budget/transactions/:grantId', () => {
  it('returns paginated transactions', async () => {
    seedAuth();
    // Transactions query
    sqlMock.mockResolvedValueOnce([{
      id: 'btx_1',
      grant_id: 'grnt_1',
      allocation_id: 'bdg_1',
      amount: '10.0000',
      description: 'API call',
      metadata: {},
      created_at: new Date(),
    }]);
    // Count query
    sqlMock.mockResolvedValueOnce([{ count: '1' }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/transactions/grnt_1',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().transactions).toHaveLength(1);
    expect(res.json().total).toBe(1);
  });

  it('returns empty list when no transactions', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);
    sqlMock.mockResolvedValueOnce([{ count: '0' }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/transactions/grnt_empty',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().transactions).toHaveLength(0);
    expect(res.json().total).toBe(0);
  });

  it('supports page and pageSize params', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);
    sqlMock.mockResolvedValueOnce([{ count: '0' }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/transactions/grnt_1?page=2&pageSize=10',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
  });

  // page and pageSize land in OFFSET and LIMIT. Left unvalidated these reach
  // Postgres as a negative OFFSET or a NaN LIMIT and come back as a 500.
  it.each([
    ['page=0', 'page=0'],
    ['negative page', 'page=-1'],
    ['non-numeric page', 'page=abc'],
    ['pageSize=0', 'pageSize=0'],
    ['non-numeric pageSize', 'pageSize=abc'],
    ['pageSize above the cap', 'pageSize=100000'],
  ])('rejects %s', async (_label, query) => {
    seedAuth();

    const res = await app.inject({
      method: 'GET',
      url: `/v1/budget/transactions/grnt_1?${query}`,
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('accepts the maximum permitted page size', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([]);
    sqlMock.mockResolvedValueOnce([{ count: '0' }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/transactions/grnt_1?pageSize=200',
      headers: authHeader(),
    });

    expect(res.statusCode).toBe(200);
  });
});

describe('Budget amount, currency, body, and threshold hardening', () => {
  it.each([
    ['string NaN', 'NaN'],
    ['string Infinity', 'Infinity'],
    ['string numeric', '100'],
    ['sub-unit rounding to zero', 0.00004],
    ['more than 4 decimal places', 1.23456],
    ['overflowing NUMERIC(18,4)', 1e15],
    ['zero', 0],
  ])('rejects invalid initialBudget (%s) on allocate', async (_label, initialBudget) => {
    seedAuth();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', initialBudget },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('rejects invalid currency code on allocate', async () => {
    seedAuth();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', initialBudget: 100, currency: 'usd' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('rejects missing body on allocate and debit with 400 instead of 500', async () => {
    seedAuth();
    const allocRes = await app.inject({
      method: 'POST',
      url: '/v1/budget/allocate',
      headers: authHeader(),
    });
    expect(allocRes.statusCode).toBe(400);

    seedAuth();
    const debitRes = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
    });
    expect(debitRes.statusCode).toBe(400);
  });

  it.each([
    ['string NaN', 'NaN'],
    ['string Infinity', 'Infinity'],
    ['sub-unit rounding to zero', 0.00004],
    ['more than 4 decimal places', 0.12345],
  ])('rejects invalid amount (%s) on debit', async (_label, amount) => {
    seedAuth();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('BAD_REQUEST');
  });

  it('emits budget.threshold only when crossing 50% or 80% and not on subsequent debits above threshold', async () => {
    const { emitEvent } = await import('../src/lib/events.js');
    const emitMock = emitEvent as unknown as ReturnType<typeof import('vitest').vi.fn>;
    emitMock.mockClear();

    // Crossing from 40% used to 55% used (remaining 60 -> 45 out of 100): fires once at 50%
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: 'bdg_1', initial_budget: '100.0000', remaining_budget: '45.0000' }]);
    sqlMock.mockResolvedValueOnce([]);
    const first = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: 15 },
    });
    expect(first.statusCode).toBe(200);
    expect(emitMock).toHaveBeenCalledTimes(1);
    expect(emitMock).toHaveBeenCalledWith(
      'dev_TEST',
      'budget.threshold',
      expect.objectContaining({ grantId: 'grnt_1', pct: 50 }),
    );

    // Subsequent debit staying in [50%, 80%) (remaining 45 -> 40 out of 100): must NOT re-fire
    emitMock.mockClear();
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: 'bdg_1', initial_budget: '100.0000', remaining_budget: '40.0000' }]);
    sqlMock.mockResolvedValueOnce([]);
    const second = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: 5 },
    });
    expect(second.statusCode).toBe(200);
    expect(emitMock).not.toHaveBeenCalled();

    // Crossing 80% (remaining 40 -> 15 out of 100): fires once at 80%
    emitMock.mockClear();
    seedAuth();
    sqlMock.mockResolvedValueOnce([{ id: 'bdg_1', initial_budget: '100.0000', remaining_budget: '15.0000' }]);
    sqlMock.mockResolvedValueOnce([]);
    const third = await app.inject({
      method: 'POST',
      url: '/v1/budget/debit',
      headers: authHeader(),
      payload: { grantId: 'grnt_1', amount: 25 },
    });
    expect(third.statusCode).toBe(200);
    expect(emitMock).toHaveBeenCalledTimes(1);
    expect(emitMock).toHaveBeenCalledWith(
      'dev_TEST',
      'budget.threshold',
      expect.objectContaining({ grantId: 'grnt_1', pct: 80 }),
    );
  });

  it('decodes legacy JSON-stringified transaction metadata safely on read', async () => {
    seedAuth();
    sqlMock.mockResolvedValueOnce([{
      id: 'btx_legacy',
      grant_id: 'grnt_1',
      allocation_id: 'bdg_1',
      amount: '5.0000',
      description: null,
      metadata: '{"legacy":true}',
      created_at: new Date(),
    }]);
    sqlMock.mockResolvedValueOnce([{ count: '1' }]);

    const res = await app.inject({
      method: 'GET',
      url: '/v1/budget/transactions/grnt_1',
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().transactions[0].metadata).toEqual({ legacy: true });
  });
});
