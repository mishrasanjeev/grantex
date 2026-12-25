import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import {
  BASE_NETWORK,
  BASE_USDC,
  baseUsdcCustody,
  clearVerifiedBaseRpcCache,
} from '../src/lib/base-usdc-custody.js';
import { clearDiscoveryCache, clearJwksCache, discoverOidcProvider } from '../src/lib/sso.js';
import { clearApproverIdpCaches, discover as discoverApproverIdp } from '../src/lib/decisions/approver-oidc.js';
import { setSafeFetchForTests } from '../src/lib/url-security.js';

describe('Wave 2 prepaid wallet Saga and migration 147', () => {
  it('migration 147 extends status constraints forward-only without CONCURRENTLY and leaves 091/092 intact', () => {
    const m147 = readFileSync(
      join(process.cwd(), 'src', 'db', 'migrations', '147_prepaid_wallet_async_saga.sql'),
      'utf8',
    );
    expect(m147).toContain("'signing_pending'");
    expect(m147).toContain("'verifying_funding'");
    expect(m147).toContain('idx_wallet_reservation_signing_pending');
    expect(m147).toContain('idx_wallet_reload_verifying_funding');
    expect(m147.toUpperCase()).not.toContain('CONCURRENTLY');

    const m091 = readFileSync(
      join(process.cwd(), 'src', 'db', 'migrations', '091_agent_prepaid_wallets.sql'),
      'utf8',
    );
    expect(m091).toContain('REVOKE DELETE, TRUNCATE ON');
  });

  it('prepaid-wallet Saga never uses DELETE and executes external custody/funding RPC outside transactions', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'lib', 'prepaid-wallet.ts'), 'utf8');
    // Migration 091 revokes DELETE from grantex_app on all wallet tables; Saga compensation must use UPDATE only.
    expect(src).not.toMatch(/DELETE\s+FROM\s+(prepaid_wallets|wallet_payment_reservations|wallet_reload_requests|wallet_ledger_entries)/i);
    // Reserve Saga holds signing_pending in Phase 1, calls custody.sign outside TX, then promotes via CAS in Phase 3.
    expect(src).toContain("'signing_pending'");
    expect(src).toContain('phase3AbortError');
    // Reload Saga holds verifying_funding in Phase 1, verifies funding outside TX, then promotes via CAS in Phase 3.
    expect(src).toContain("'verifying_funding'");
  });

  it('baseUsdcCustody caches eth_chainId per RPC URL and resets via clearVerifiedBaseRpcCache', async () => {
    const privateKey = `0x${'11'.repeat(32)}` as const;
    const address = privateKeyToAccount(privateKey).address;
    const recipient = `0x${'22'.repeat(20)}` as const;
    vi.stubEnv('BASE_USDC_RPC_URL', 'https://rpc.example.test/base-wave2');
    vi.stubEnv(
      'BASE_USDC_WALLETS',
      JSON.stringify({
        w1: { privateKey, developerId: 'dev_wave2', principalId: 'principal_wave2' },
      }),
    );

    let chainIdCalls = 0;
    const nowHex = `0x${Math.floor(Date.now() / 1000).toString(16)}`;
    const originalFetch = globalThis.fetch;
    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as
        | { id?: number; method?: string }
        | Array<{ id?: number; method?: string }>;
      const respondOne = (req: { id?: number; method?: string }) => {
        if (req.method === 'eth_chainId') {
          chainIdCalls += 1;
          return { jsonrpc: '2.0', id: req.id ?? 1, result: '0x2105' }; // 8453
        }
        if (req.method === 'eth_getBlockByNumber') {
          return {
            jsonrpc: '2.0',
            id: req.id ?? 1,
            result: {
              number: '0x100',
              hash: `0x${'aa'.repeat(32)}`,
              parentHash: `0x${'00'.repeat(32)}`,
              timestamp: nowHex,
              transactions: [],
            },
          };
        }
        if (req.method === 'eth_call') {
          // balanceOf -> 1_000_000 = 0xf4240
          return { jsonrpc: '2.0', id: req.id ?? 1, result: `0x${'0'.repeat(59)}f4240` };
        }
        return { jsonrpc: '2.0', id: req.id ?? 1, result: '0x0' };
      };
      const payload = Array.isArray(parsed) ? parsed.map(respondOne) : respondOne(parsed);
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      clearVerifiedBaseRpcCache();
      const custody = baseUsdcCustody({
        developerId: 'dev_wave2',
        principalId: 'principal_wave2',
        providerWalletId: 'w1',
        walletAddress: address,
        network: BASE_NETWORK,
        asset: BASE_USDC,
      });

      const expiresAt = new Date(Date.now() + 120_000);
      const first = await custody.sign('1000', recipient, expiresAt, '0');
      const second = await custody.sign('1000', recipient, expiresAt, '0');
      expect(first.fromBlock).toBe('256');
      expect(second.fromBlock).toBe('256');
      expect(chainIdCalls).toBe(1);

      clearVerifiedBaseRpcCache();
      await custody.sign('1000', recipient, expiresAt, '0');
      expect(chainIdCalls).toBe(2);
    } finally {
      vi.stubGlobal('fetch', originalFetch);
      vi.unstubAllEnvs();
      clearVerifiedBaseRpcCache();
    }
  });
});

describe('Wave 2 OIDC/JWKS single-flight coalescing & timeout bounds', () => {
  beforeEach(() => {
    clearDiscoveryCache();
    clearJwksCache();
    clearApproverIdpCaches();
    setSafeFetchForTests(null);
  });

  afterEach(() => {
    clearDiscoveryCache();
    clearJwksCache();
    clearApproverIdpCaches();
    setSafeFetchForTests(null);
  });

  it('coalesces concurrent SSO OIDC discovery requests and passes an AbortSignal timeout', async () => {
    let fetchCount = 0;
    let sawSignal = false;
    setSafeFetchForTests(async (_url, init) => {
      fetchCount += 1;
      sawSignal = init?.signal instanceof AbortSignal;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response(
        JSON.stringify({
          issuer: 'https://idp.example/sso-wave2',
          authorization_endpoint: 'https://idp.example/sso-wave2/authorize',
          token_endpoint: 'https://idp.example/sso-wave2/token',
          jwks_uri: 'https://idp.example/sso-wave2/jwks.json',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const results = await Promise.all(
      Array.from({ length: 6 }, () => discoverOidcProvider('https://idp.example/sso-wave2')),
    );
    expect(fetchCount).toBe(1);
    expect(sawSignal).toBe(true);
    for (const doc of results) {
      expect(doc.issuer).toBe('https://idp.example/sso-wave2');
    }
  });

  it('coalesces concurrent approver-oidc discovery requests and passes an AbortSignal timeout', async () => {
    let fetchCount = 0;
    let sawSignal = false;
    setSafeFetchForTests(async (_url, init) => {
      fetchCount += 1;
      sawSignal = init?.signal instanceof AbortSignal;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response(
        JSON.stringify({
          issuer: 'https://approver-idp.example',
          authorization_endpoint: 'https://approver-idp.example/authorize',
          token_endpoint: 'https://approver-idp.example/token',
          jwks_uri: 'https://approver-idp.example/jwks.json',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () => discoverApproverIdp('https://approver-idp.example')),
    );
    expect(fetchCount).toBe(1);
    expect(sawSignal).toBe(true);
    for (const doc of results) {
      expect(doc.issuer).toBe('https://approver-idp.example');
    }
  });
});
