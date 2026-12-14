import { afterEach, describe, expect, it, vi } from 'vitest';
import * as jose from 'jose';
import {
  createPaymentChallenge,
  formatPaymentCredential,
  requirePayment,
} from '../src/payment-auth.js';
import { clearJwksCache, verifyPassport } from '../src/verifier.js';

describe('MPP security hardening (C-20 & H-31)', () => {
  const secret = 'test-hmac-secret-0123456789abcdef';

  afterEach(() => {
    vi.unstubAllGlobals();
    clearJwksCache();
  });

  it('rejects pipe delimiter injection in realm and intent', () => {
    expect(() =>
      createPaymentChallenge({
        secret,
        realm: 'shop|evil',
        method: 'tempo',
        intent: 'charge',
        request: { amount: '100', currency: 'USD' },
      }),
    ).toThrow(/must not contain "\|"/i);

    expect(() =>
      createPaymentChallenge({
        secret,
        realm: 'shop.example',
        method: 'tempo',
        intent: 'charge|bypass',
        request: { amount: '100', currency: 'USD' },
      }),
    ).toThrow(/without "\|"/i);
  });

  it('rejects cross-route offer substitution, missing digest under bindBody, and challenge replay', async () => {
    const mockRes = () => ({
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
      type: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    });

    const cheapChallenge = createPaymentChallenge({
      secret,
      realm: 'api.merchant.example',
      method: 'tempo',
      intent: 'charge',
      request: { amount: '1', currency: 'USD' },
    });
    const cheapAuth = formatPaymentCredential({
      challenge: cheapChallenge,
      payload: { txHash: '0xcheap' },
    });

    const expensiveMiddleware = requirePayment({
      secret,
      realm: 'api.merchant.example',
      bindBody: true,
      offers: () => [{
        method: 'tempo',
        intent: 'charge',
        request: { amount: '10000', currency: 'USD' },
      }],
      verifyPayload: vi.fn().mockResolvedValue({
        reference: 'ref_1',
      }),
    });

    // 1. Cheap challenge from another route is rejected (offer mismatch + missing digest).
    const res1 = mockRes();
    const next1 = vi.fn();
    await expensiveMiddleware(
      { headers: { authorization: cheapAuth }, body: Buffer.from('{"item":"gold"}') } as never,
      res1 as never,
      next1,
    );
    expect(res1.status).toHaveBeenCalledWith(402);
    expect(next1).not.toHaveBeenCalled();

    // 2. Valid digest-bound challenge matching the $100 offer succeeds once, then replay is rejected.
    const body = Buffer.from('{"item":"gold"}');
    const validChallenge = createPaymentChallenge({
      secret,
      realm: 'api.merchant.example',
      method: 'tempo',
      intent: 'charge',
      request: { amount: '10000', currency: 'USD' },
      body,
    });
    const validAuth = formatPaymentCredential({
      challenge: validChallenge,
      payload: { txHash: '0xvalid' },
    });

    const res2 = mockRes();
    const next2 = vi.fn();
    await expensiveMiddleware(
      { headers: { authorization: validAuth }, body } as never,
      res2 as never,
      next2,
    );
    expect(next2).toHaveBeenCalledTimes(1);
    expect(next2).toHaveBeenCalledWith();

    const res3 = mockRes();
    const next3 = vi.fn();
    await expensiveMiddleware(
      { headers: { authorization: validAuth }, body } as never,
      res3 as never,
      next3,
    );
    expect(res3.status).toHaveBeenCalledWith(402);
    expect(next3).not.toHaveBeenCalled();
  });

  it('rejects currency mismatches and vc.type mismatches in verifyPassport', async () => {
    clearJwksCache();
    const { privateKey, publicKey } = await jose.generateKeyPair('RS256');
    const jwk = await jose.exportJWK(publicKey);
    jwk.kid = 'k1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ keys: [jwk] }),
    }));

    const credential = {
      '@context': ['https://www.w3.org/ns/credentials/v2'],
      id: 'urn:grantex:passport:p1',
      type: ['VerifiableCredential', 'AgentPassportCredential'],
      issuer: 'did:web:grantex.dev',
      validFrom: new Date(Date.now() - 10_000).toISOString(),
      validUntil: new Date(Date.now() + 60_000).toISOString(),
      credentialSubject: {
        id: 'did:grantex:ag_1',
        type: 'AIAgent',
        humanDID: 'did:grantex:user_1',
        grantId: 'grnt_1',
        allowedMPPCategories: ['inference'],
        maxTransactionAmount: { amount: 50, currency: 'USDC' },
        delegationDepth: 0,
      },
      proof: {
        type: 'JsonWebSignature2020',
        created: new Date().toISOString(),
        verificationMethod: 'did:web:grantex.dev#k1',
        proofPurpose: 'assertionMethod',
        proofValue: '',
      },
    };

    const signedWrongType = await new jose.SignJWT({
      vc: {
        type: ['VerifiableCredential', 'OtherCredential'],
        credentialSubject: credential.credentialSubject,
      },
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer('did:web:grantex.dev')
      .setJti(credential.id)
      .setExpirationTime('1h')
      .sign(privateKey);

    credential.proof.proofValue = signedWrongType;
    const wrongTypeEncoded = Buffer.from(JSON.stringify(credential)).toString('base64url');
    await expect(verifyPassport(wrongTypeEncoded)).rejects.toMatchObject({
      code: 'CREDENTIAL_MISMATCH',
    });

    const signedValid = await new jose.SignJWT({
      vc: {
        type: ['VerifiableCredential', 'AgentPassportCredential'],
        credentialSubject: credential.credentialSubject,
      },
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer('did:web:grantex.dev')
      .setJti(credential.id)
      .setExpirationTime('1h')
      .sign(privateKey);

    credential.proof.proofValue = signedValid;
    const validEncoded = Buffer.from(JSON.stringify(credential)).toString('base64url');
    await expect(
      verifyPassport(validEncoded, {
        maxAmount: 10,
        currency: 'EUR',
      }),
    ).rejects.toMatchObject({ code: 'AMOUNT_EXCEEDED' });
  });
});
