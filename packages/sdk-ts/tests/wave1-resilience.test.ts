import { afterEach, describe, expect, it, vi } from 'vitest';
import { Grantex } from '../src/client.js';

describe('Wave 1 TS SDK non-idempotent POST retry safety', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never retries non-idempotent authorize, decisions, or commerce secret-rotation POSTs on 503', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response(
      JSON.stringify({ message: 'temporarily unavailable' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    const client = new Grantex({
      apiKey: 'gx_test',
      baseUrl: 'https://api.example.test',
      maxRetries: 2,
    });

    const ops: Array<() => Promise<unknown>> = [
      () => client.authorize({ agentId: 'ag_1', userId: 'usr_1', scopes: ['read'] }),
      () => client.decisions.createRequest({
        action: {
          case_id: 'case_1',
          action: 'payment_approve',
          decision: 'approve',
          subject: 'inv:001',
        },
        connector: 'erp',
        caseVersion: 'v1',
        memo: { content: 'approve' },
        policyScore: { content: { score: 1 } },
      }),
      () => client.commerce.exchangeConsentForPassport({ consent_request_id: 'cr_1' }),
      () => client.commerce.rotateWebhookSourceSecret('src_1'),
    ];

    for (const op of ops) {
      fetchMock.mockClear();
      await expect(op()).rejects.toThrow();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });
});
