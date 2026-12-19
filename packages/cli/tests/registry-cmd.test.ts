import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/client.js', () => ({
  requireClient: vi.fn(),
}));

import { requireClient } from '../src/client.js';
import { registryCommand } from '../src/commands/registry-cmd.js';
import { setJsonMode } from '../src/format.js';

const mockClient = {
  registry: {
    lookupOrg: vi.fn(),
    listOrgs: vi.fn(),
    verifyDns: vi.fn(),
  },
};

describe('registryCommand()', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (requireClient as ReturnType<typeof vi.fn>).mockResolvedValue(mockClient);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setJsonMode(false);
  });

  it('calls client.registry.lookupOrg without invoking a private request method', async () => {
    mockClient.registry.lookupOrg.mockResolvedValue({
      organizationDID: 'did:web:issuer.example',
      name: 'Issuer Example',
      trustLevel: 'verified',
      verifiedAt: '2026-12-19T00:00:00Z',
      domains: ['issuer.example'],
      badges: ['dns-verified'],
    });
    const cmd = registryCommand();
    cmd.exitOverride();
    await cmd.parseAsync(['node', 'test', 'lookup', 'did:web:issuer.example']);
    expect(mockClient.registry.lookupOrg).toHaveBeenCalledWith('did:web:issuer.example');
  });

  it('calls client.registry.listOrgs with query options', async () => {
    mockClient.registry.listOrgs.mockResolvedValue({
      data: [
        {
          did: 'did:web:issuer.example',
          name: 'Issuer Example',
          description: null,
          verificationLevel: 'verified',
          badges: [],
          stats: { totalAgents: 3, weeklyActiveGrants: 12, averageRating: 4.9 },
          website: null,
          logoUrl: null,
        },
      ],
      meta: { total: 1 },
    });
    const cmd = registryCommand();
    cmd.exitOverride();
    await cmd.parseAsync(['node', 'test', 'orgs', '--query', 'issuer', '--verified', '--limit', '10']);
    expect(mockClient.registry.listOrgs).toHaveBeenCalledWith({
      q: 'issuer',
      verified: true,
      limit: 10,
    });
  });

  it('calls client.registry.verifyDns', async () => {
    mockClient.registry.verifyDns.mockResolvedValue({ verified: true, domain: 'issuer.example' });
    const cmd = registryCommand();
    cmd.exitOverride();
    await cmd.parseAsync(['node', 'test', 'verify-dns', 'did:web:issuer.example']);
    expect(mockClient.registry.verifyDns).toHaveBeenCalledWith('did:web:issuer.example');
    const allOutput = (console.log as ReturnType<typeof vi.fn>).mock.calls
      .map((c: unknown[]) => c.join(' '))
      .join('\n');
    expect(allOutput).toContain('DNS verified');
  });
});
