import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../lib/constants', () => ({ API_BASE_URL: 'http://localhost:3000' }));

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function ok(data: unknown, status = 200) {
  mockFetch.mockResolvedValueOnce({ ok: true, status, json: () => Promise.resolve(data) });
}
function err(status: number, code: string, msg: string) {
  mockFetch.mockResolvedValueOnce({
    ok: false,
    status,
    statusText: msg,
    json: () => Promise.resolve({ code, message: msg }),
  });
}

import { listEnforceLogs } from '../enforce-log';

const MOCK_AUDIT_ALLOWED = {
  entryId: 'aud_01',
  timestamp: '2026-04-08T00:00:00Z',
  agentId: 'ag_01',
  agentDid: 'did:grantex:ag_01',
  grantId: 'grnt_01',
  principalId: 'user_1',
  developerId: 'dev_1',
  action: 'salesforce.create_lead',
  metadata: {
    connector: 'salesforce',
    tool: 'create_lead',
    permission: 'write',
    reason: 'Scope tool:salesforce:write covers write permission',
    scopes: ['tool:salesforce:write'],
  },
  hash: 'h1',
  prevHash: null,
  status: 'success' as const,
};

const MOCK_AUDIT_DENIED = {
  ...MOCK_AUDIT_ALLOWED,
  entryId: 'aud_02',
  action: 'stripe.run_payment',
  metadata: {
    connector: 'stripe',
    tool: 'run_payment',
    permission: 'admin',
    reason: 'read scope does not permit write operations',
    scopes: ['tool:stripe:read'],
  },
  status: 'blocked' as const,
};

describe('enforce-log', () => {
  beforeEach(() => { mockFetch.mockReset(); });

  it('listEnforceLogs queries GET /v1/audit/entries without params', async () => {
    ok({ entries: [MOCK_AUDIT_ALLOWED] });
    const result = await listEnforceLogs();
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]!.connector).toBe('salesforce');
    expect(result.entries[0]!.result).toBe('allowed');
    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:3000/v1/audit/entries',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('listEnforceLogs filters by result', async () => {
    ok({ entries: [MOCK_AUDIT_ALLOWED, MOCK_AUDIT_DENIED] });
    const result = await listEnforceLogs({ result: 'denied' });
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]!.id).toBe('aud_02');
    expect(result.entries[0]!.result).toBe('denied');
    expect(result.entries[0]!.reason).toContain('read scope');
  });

  it('listEnforceLogs filters by connector', async () => {
    ok({ entries: [MOCK_AUDIT_ALLOWED, MOCK_AUDIT_DENIED] });
    const result = await listEnforceLogs({ connector: 'stripe' });
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]!.connector).toBe('stripe');
  });

  it('listEnforceLogs passes agentId filter to /v1/audit/entries', async () => {
    ok({ entries: [MOCK_AUDIT_ALLOWED] });
    await listEnforceLogs({ agentId: 'ag_01' });
    expect(mockFetch.mock.calls[0]![0]).toBe('http://localhost:3000/v1/audit/entries?agentId=ag_01');
  });

  it('listEnforceLogs paginates mapped entries', async () => {
    ok({ entries: [MOCK_AUDIT_ALLOWED, MOCK_AUDIT_DENIED] });
    const result = await listEnforceLogs({ page: 2, pageSize: 1 });
    expect(result.total).toBe(2);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(1);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]!.id).toBe('aud_02');
  });

  it('listEnforceLogs throws on error', async () => {
    err(401, 'UNAUTHORIZED', 'Invalid key');
    await expect(listEnforceLogs()).rejects.toThrow('Invalid key');
  });

  it('listEnforceLogs throws on server error', async () => {
    err(500, 'INTERNAL', 'Server error');
    await expect(listEnforceLogs()).rejects.toThrow('Server error');
  });
});
