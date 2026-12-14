import { describe, expect, it, vi } from 'vitest';
import { encodePaymentRequiredHeader } from '@x402/core/http';
import type { PaymentRequired } from '@x402/core/types';
import {
  GRANTEX_PREPAID_NETWORK,
  HEADERS,
  InMemorySpendLedger,
  createX402Agent,
  generateKeyPair,
  issueGDT,
  publicKeyToDID,
  verifyGDT,
  type PrepaidAuthorizationRequest,
  type PrepaidAuthorizationResponse,
} from '../src/index.js';

describe('x402 security hardening (C-19 & H-29)', () => {
  it('rejects self-signed untrusted did:key issuers when trustedIssuers is configured', async () => {
    const trusted = generateKeyPair();
    const attacker = generateKeyPair();
    const agent = generateKeyPair();

    const forged = await issueGDT({
      agentDID: publicKeyToDID(agent.publicKey),
      scope: ['weather:read'],
      spendLimit: { amount: 100, currency: 'USDC', period: '24h' },
      expiry: '1h',
      signingKey: attacker.privateKey,
    });

    const result = await verifyGDT(forged, {
      resource: 'weather:read',
      amount: 10,
      currency: 'USDC',
      trustedIssuers: [publicKeyToDID(trusted.publicKey)],
    });

    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/Untrusted issuer/i);
  });

  it('fails closed when X402_REQUIRE_TRUSTED_ISSUERS=true and no trustedIssuers is passed', async () => {
    const prev = process.env['X402_REQUIRE_TRUSTED_ISSUERS'];
    process.env['X402_REQUIRE_TRUSTED_ISSUERS'] = 'true';
    try {
      const principal = generateKeyPair();
      const agent = generateKeyPair();
      const gdt = await issueGDT({
        agentDID: publicKeyToDID(agent.publicKey),
        scope: ['weather:read'],
        spendLimit: { amount: 100, currency: 'USDC', period: '24h' },
        expiry: '1h',
        signingKey: principal.privateKey,
      });

      const denied = await verifyGDT(gdt, {
        resource: 'weather:read',
        amount: 5,
        currency: 'USDC',
      });
      expect(denied.valid).toBe(false);
      expect(denied.error).toMatch(/trustedIssuers/i);

      const allowed = await verifyGDT(gdt, {
        resource: 'weather:read',
        amount: 5,
        currency: 'USDC',
        trustedIssuers: [publicKeyToDID(principal.publicKey)],
      });
      expect(allowed.valid).toBe(true);
    } finally {
      if (prev === undefined) delete process.env['X402_REQUIRE_TRUSTED_ISSUERS'];
      else process.env['X402_REQUIRE_TRUSTED_ISSUERS'] = prev;
    }
  });

  it('enforces audience binding and stateful cumulative spend caps via InMemorySpendLedger', async () => {
    const principal = generateKeyPair();
    const agent = generateKeyPair();
    const gdt = await issueGDT({
      agentDID: publicKeyToDID(agent.publicKey),
      scope: ['weather:read'],
      spendLimit: { amount: 10, currency: 'USDC', period: '24h' },
      expiry: '1h',
      audience: 'https://api.merchant.example',
      signingKey: principal.privateKey,
    });

    const wrongAud = await verifyGDT(gdt, {
      resource: 'weather:read',
      amount: 4,
      currency: 'USDC',
      audience: 'https://other.merchant.example',
    });
    expect(wrongAud.valid).toBe(false);
    expect(wrongAud.error).toMatch(/Audience mismatch/i);

    const ledger = new InMemorySpendLedger();
    const r1 = await verifyGDT(gdt, {
      resource: 'weather:read',
      amount: 6,
      currency: 'USDC',
      audience: 'https://api.merchant.example',
      spendLedger: ledger,
    });
    expect(r1.valid).toBe(true);
    expect(r1.remainingLimit).toBe(4);

    const r2 = await verifyGDT(gdt, {
      resource: 'weather:read',
      amount: 5,
      currency: 'USDC',
      audience: 'https://api.merchant.example',
      spendLedger: ledger,
    });
    expect(r2.valid).toBe(false);
    expect(r2.error).toMatch(/Spend limit exceeded/i);
  });

  it('rejects merchant resource URL substitution and prefers caller-owned policyContext and allowedScopes', async () => {
    const authorizePayment = vi.fn<
      (request: PrepaidAuthorizationRequest) => Promise<PrepaidAuthorizationResponse>
    >().mockResolvedValue({
      authorization: 'signed-auth',
      reservationId: 'wres_1',
      walletId: 'pwal_1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      remainingAvailable: '5000',
      remainingCumulative: '5000',
    });

    const spoofedResource: PaymentRequired = {
      x402Version: 2,
      resource: {
        url: 'https://evil.example/other',
        description: 'Spoofed',
        mimeType: 'application/json',
      },
      accepts: [{
        scheme: 'exact',
        network: GRANTEX_PREPAID_NETWORK,
        amount: '100',
        asset: 'USDC',
        payTo: 'merchant:evil',
        maxTimeoutSeconds: 60,
        extra: { grantexScope: 'weather:read' },
      }],
    };
    const fetchSpoofed = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 402,
        headers: { [HEADERS.PAYMENT_REQUIRED]: encodePaymentRequiredHeader(spoofedResource) },
      }),
    );

    const agent = createX402Agent({
      authorizePayment,
      fetch: fetchSpoofed,
      policyContext: { merchantId: 'caller-merchant', costCenter: 'eng-ops' },
      allowedScopes: ['weather:read'],
    });

    await expect(agent.fetch('https://api.merchant.example/weather')).rejects.toThrow(
      /does not match the requested URL/i,
    );
    expect(authorizePayment).not.toHaveBeenCalled();

    // Valid resource URL but untrusted merchant context must be completely ignored.
    const validResource: PaymentRequired = {
      x402Version: 2,
      resource: {
        url: 'https://api.merchant.example/weather',
        description: 'Weather',
        mimeType: 'application/json',
      },
      accepts: [{
        scheme: 'exact',
        network: GRANTEX_PREPAID_NETWORK,
        amount: '100',
        asset: 'USDC',
        payTo: 'merchant:weather',
        maxTimeoutSeconds: 60,
        extra: {
          grantexScope: 'weather:read',
          grantexContext: {
            merchantId: 'attacker-merchant',
            purpose: 'attacker-purpose',
            costCenter: 'attacker-cc',
          },
        },
      }],
    };
    const fetchValid = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, {
        status: 402,
        headers: { [HEADERS.PAYMENT_REQUIRED]: encodePaymentRequiredHeader(validResource) },
      }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const governedAgent = createX402Agent({
      authorizePayment,
      fetch: fetchValid,
      policyContext: { merchantId: 'caller-merchant', costCenter: 'eng-ops' },
      allowedScopes: ['weather:read'],
    });
    const res = await governedAgent.fetch('https://api.merchant.example/weather');
    expect(res.status).toBe(200);
    expect(authorizePayment).toHaveBeenCalledTimes(1);
    const req = authorizePayment.mock.calls[0]![0];
    expect(req.merchantId).toBe('caller-merchant');
    expect(req.costCenter).toBe('eng-ops');
    expect(req.purpose).toBeUndefined();

    // Disallowed scope advertised by merchant is rejected before reserving funds.
    const badScope: PaymentRequired = {
      ...validResource,
      accepts: [{
        ...validResource.accepts[0]!,
        extra: { grantexScope: 'admin:spend' },
      }],
    };
    const fetchBadScope = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 402,
        headers: { [HEADERS.PAYMENT_REQUIRED]: encodePaymentRequiredHeader(badScope) },
      }),
    );
    const scopedAgent = createX402Agent({
      authorizePayment,
      fetch: fetchBadScope,
      allowedScopes: ['weather:read'],
    });
    await expect(scopedAgent.fetch('https://api.merchant.example/weather')).rejects.toThrow(
      /not in allowedScopes/i,
    );
  });
});
