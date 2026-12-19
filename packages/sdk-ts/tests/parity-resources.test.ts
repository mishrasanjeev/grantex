import { describe, it, expect, vi, afterEach } from 'vitest';
import { Grantex } from '../src/client.js';

function makeFetch(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(status === 204 ? '' : JSON.stringify(body)),
  });
}

describe('Grantex 0.10.0 parity resources & endpoints', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls livez, health, me, and wires walletSpendPolicies', async () => {
    const fetchMock = makeFetch(200, { status: 'ok', id: 'dev_01' });
    vi.stubGlobal('fetch', fetchMock);
    const client = new Grantex({ apiKey: 'test-key', baseUrl: 'https://api.example.test' });

    expect(client.walletSpendPolicies).toBeDefined();
    expect((await client.livez()).status).toBe('ok');
    expect((await client.health())['status']).toBe('ok');
    expect((await client.me())['id']).toBe('dev_01');

    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls).toEqual([
      'https://api.example.test/livez',
      'https://api.example.test/health',
      'https://api.example.test/v1/me',
    ]);
  });

  it('supports SSO enforcement read and current session logout', async () => {
    const fetchMock = makeFetch(204, {});
    vi.stubGlobal('fetch', fetchMock);
    const client = new Grantex({ apiKey: 'test-key', baseUrl: 'https://api.example.test' });

    await client.sso.getEnforcement();
    await client.sso.logoutCurrentSession();

    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.example.test/v1/sso/enforce');
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).method).toBe('GET');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://api.example.test/v1/sso/sessions/current');
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).method).toBe('DELETE');
  });

  it('supports DPDP breach register operations', async () => {
    const fetchMock = makeFetch(200, { breachId: 'br_01', status: 'open' });
    vi.stubGlobal('fetch', fetchMock);
    const client = new Grantex({ apiKey: 'test-key', baseUrl: 'https://api.example.test' });

    await client.dpdp.recordBreach({ summary: 'Synthetic test breach' });
    await client.dpdp.getBreach('br_01');
    await client.dpdp.updateBreach('br_01', { status: 'initial_intimated' });
    await client.dpdp.recordBreachIntimations('br_01', { channel: 'email', dataPrincipalIds: ['p_1'] });

    expect(fetchMock.mock.calls.map((c) => [c[0], (c[1] as RequestInit).method])).toEqual([
      ['https://api.example.test/v1/dpdp/breaches', 'POST'],
      ['https://api.example.test/v1/dpdp/breaches/br_01', 'GET'],
      ['https://api.example.test/v1/dpdp/breaches/br_01', 'PATCH'],
      ['https://api.example.test/v1/dpdp/breaches/br_01/principal-intimations', 'POST'],
    ]);
  });

  it('supports trust registry lookup, orgs, and DNS verification', async () => {
    const fetchMock = makeFetch(200, { organizationDID: 'did:web:issuer.example', verified: true });
    vi.stubGlobal('fetch', fetchMock);
    const client = new Grantex({ apiKey: 'test-key', baseUrl: 'https://api.example.test' });

    await client.registry.lookupOrg('did:web:issuer.example');
    await client.registry.listTrustRecords();
    await client.registry.listOrgs({ q: 'issuer', verified: true, limit: 10 });
    await client.registry.getOrg('did:web:issuer.example');
    await client.registry.registerOrg({ did: 'did:web:issuer.example', name: 'Issuer Example' });
    await client.registry.verifyDns('did:web:issuer.example');
    await client.registry.verifyOrgDns('org_01');

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.example.test/v1/trust-registry/did%3Aweb%3Aissuer.example',
    );
    expect(fetchMock.mock.calls[5]?.[0]).toBe('https://api.example.test/v1/trust-registry/verify-dns');
    expect(JSON.parse(String((fetchMock.mock.calls[5]?.[1] as RequestInit).body))).toEqual({
      domain: 'issuer.example',
    });
    expect(fetchMock.mock.calls[6]?.[0]).toBe(
      'https://api.example.test/v1/registry/orgs/org_01/verify-dns',
    );
  });

  it('supports consent bundles, offline audit sync, emergency stop, and budget allocations', async () => {
    const fetchMock = makeFetch(200, { id: 'bnd_01', allocations: [] });
    vi.stubGlobal('fetch', fetchMock);
    const client = new Grantex({ apiKey: 'test-key', baseUrl: 'https://api.example.test' });

    await client.consentBundles.create({ agentId: 'ag_1', userId: 'u_1', scopes: ['read'] });
    await client.consentBundles.list({ agentId: 'ag_1' });
    await client.consentBundles.get('bnd_01');
    await client.consentBundles.getAudit('bnd_01');
    await client.consentBundles.getRevocationStatus('bnd_01');
    await client.consentBundles.refresh('bnd_01');
    await client.consentBundles.revoke('bnd_01');
    await client.consentBundles.offlineAuditSync({ bundleId: 'bnd_01', entries: [] });
    await client.emergencyStop.stop({
      scope: { type: 'agent', id: 'ag_1' },
      reason: 'Containment test',
      confirm: 'stop agent:ag_1',
      dryRun: true,
    });
    await client.emergencyStop.unfreeze({
      scope: { type: 'agent', id: 'ag_1' },
      reason: 'Cleared',
      confirm: 'unfreeze agent:ag_1',
    });
    await client.emergencyStop.list({ page: 1, pageSize: 20 });
    await client.budgets.allocations();

    expect(fetchMock.mock.calls.map((c) => [c[0], (c[1] as RequestInit).method])).toEqual([
      ['https://api.example.test/v1/consent-bundles', 'POST'],
      ['https://api.example.test/v1/consent-bundles?agentId=ag_1', 'GET'],
      ['https://api.example.test/v1/consent-bundles/bnd_01', 'GET'],
      ['https://api.example.test/v1/consent-bundles/bnd_01/audit', 'GET'],
      ['https://api.example.test/v1/consent-bundles/bnd_01/revocation-status', 'GET'],
      ['https://api.example.test/v1/consent-bundles/bnd_01/refresh', 'POST'],
      ['https://api.example.test/v1/consent-bundles/bnd_01/revoke', 'POST'],
      ['https://api.example.test/v1/audit/offline-sync', 'POST'],
      ['https://api.example.test/v1/emergency-stop', 'POST'],
      ['https://api.example.test/v1/emergency-stop/unfreeze', 'POST'],
      ['https://api.example.test/v1/emergency-stops?page=1&pageSize=20', 'GET'],
      ['https://api.example.test/v1/budget/allocations', 'GET'],
    ]);
  });
});
