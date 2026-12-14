import { describe, expect, it } from 'vitest';
import {
  config,
  ed25519ConfigWarnings,
  parseIntegerSetting,
  parsePolicyBackend,
  passkeyOriginConfigError,
  portableEvidenceCascadeConfigError,
  parseTrustProxySetting,
} from '../src/config.js';

describe('configuration parsing', () => {
  it('warns in production when ED25519_PRIVATE_KEY is unset, since the key would be per process', () => {
    expect(ed25519ConfigWarnings({ ed25519PrivateKey: null }, 'production')).toEqual([
      expect.stringContaining('ED25519_PRIVATE_KEY is not set'),
    ]);
    expect(ed25519ConfigWarnings({ ed25519PrivateKey: 'placeholder-pem' }, 'production')).toEqual([]);
    expect(ed25519ConfigWarnings({ ed25519PrivateKey: null }, 'development')).toEqual([]);
  });
  it('reads the DPDP flags at call time, on only for exactly true', () => {
    const names = {
      DPDP_WITHDRAWAL_REVOKES_GRANT: () => config.dpdpWithdrawalRevokesGrant,
      DPDP_ENFORCE_GRANT_PRINCIPAL: () => config.dpdpEnforceGrantPrincipal,
      DPDP_CONSENT_EXPIRY_ENABLED: () => config.dpdpConsentExpiryEnabled,
      DPDP_CONSENT_EXPIRY_REVOKES_GRANT: () => config.dpdpConsentExpiryRevokesGrant,
      DPDP_REQUIRE_PERSISTENT_PROOF_KEY: () => config.dpdpRequirePersistentProofKey,
      DPDP_REVOCATION_CASCADE: () => config.dpdpRevocationCascade,
      DPDP_ERASURE_EXPANDED: () => config.dpdpErasureExpanded,
    };
    for (const [name, read] of Object.entries(names)) {
      const previous = process.env[name];
      try {
        delete process.env[name];
        expect(read()).toBe(false);
        process.env[name] = 'TRUE';
        expect(read()).toBe(false);
        process.env[name] = 'true';
        expect(read()).toBe(true);
      } finally {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
      }
    }
  });
  it('validates the hosted passkey origin and relying-party binding', () => {
    expect(passkeyOriginConfigError('https://grantex.dev', 'grantex.dev', true)).toBeNull();
    expect(passkeyOriginConfigError('https://login.example.com', 'example.com', true)).toBeNull();
    expect(passkeyOriginConfigError('http://localhost:3001', 'localhost', false)).toBeNull();
    expect(passkeyOriginConfigError('http://localhost:3001', 'localhost', true)).toMatch(/HTTPS/);
    expect(passkeyOriginConfigError('https://example.com/consent', 'example.com', true)).toMatch(/canonical/);
    expect(passkeyOriginConfigError('https://example.com', 'evil.example', true)).toMatch(/FIDO_RP_ID/);
  });
  it('requires cascade revocation when portable evidence is enabled', () => {
    expect(portableEvidenceCascadeConfigError(false, false, false)).toBeNull();
    expect(portableEvidenceCascadeConfigError(false, true, false)).toBeNull();
    expect(portableEvidenceCascadeConfigError(true, true, true)).toBeNull();
    expect(portableEvidenceCascadeConfigError(true, false, true)).toMatch(/IRREGULARITY_CASCADE_REVOCATION_ENABLED/);
    expect(portableEvidenceCascadeConfigError(true, true, false)).toMatch(/PORTABLE_WEBAUTHN_EVIDENCE_STATUS_CHECK_ENABLED/);
  });
  it('accepts bounded integer settings', () => {
    expect(parseIntegerSetting('PORT', '3001', 1, 65_535)).toBe(3001);
    expect(parseIntegerSetting('LIMIT', '1', 1, 100)).toBe(1);
  });

  it('rejects partial, non-finite, and out-of-range integers', () => {
    expect(() => parseIntegerSetting('PORT', '3001junk', 1, 65_535)).toThrow(/PORT/);
    expect(() => parseIntegerSetting('PORT', 'NaN', 1, 65_535)).toThrow(/PORT/);
    expect(() => parseIntegerSetting('PORT', '0', 1, 65_535)).toThrow(/PORT/);
    expect(() => parseIntegerSetting('PORT', '65536', 1, 65_535)).toThrow(/PORT/);
  });

  it('parses explicit trusted proxy chains and bounded hop counts (1..8)', () => {
    expect(parseTrustProxySetting(undefined)).toBe(false);
    expect(parseTrustProxySetting('false')).toBe(false);
    expect(parseTrustProxySetting(' false ')).toBe(false);
    expect(parseTrustProxySetting('1')).toBe(1);
    expect(parseTrustProxySetting('2')).toBe(2);
    expect(parseTrustProxySetting('8')).toBe(8);
    expect(parseTrustProxySetting('127.0.0.1/32, 10.0.0.0/8')).toEqual([
      '127.0.0.1/32',
      '10.0.0.0/8',
    ]);
    expect(parseTrustProxySetting('127.0.0.1, ::1, 2001:db8::/32')).toEqual([
      '127.0.0.1', '::1', '2001:db8::/32',
    ]);
  });

  it('rejects proxy aliases, blanket ranges, invalid addresses, and out-of-range hop counts', () => {
    expect(() => parseTrustProxySetting('true')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('*')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('0.0.0.0/0')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('9')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('16')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('0')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('::/0')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('17')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('uniquelocal')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('loopback')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('proxy.internal')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('10.0.0.0/33')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('fc00::/129')).toThrow(/TRUST_PROXY/);
    expect(() => parseTrustProxySetting('127.0.0.1/32/1')).toThrow(/TRUST_PROXY/);
  });

  it('rejects unknown policy backends instead of silently using builtin', () => {
    expect(parsePolicyBackend('opa')).toBe('opa');
    expect(() => parsePolicyBackend('open-policy-agent')).toThrow(/POLICY_BACKEND/);
  });

  it('enables consent retention only for exactly "true"', () => {
    const saved = process.env['AGENT_CONSENT_RETENTION_GUARD_ENABLED'];
    try {
      delete process.env['AGENT_CONSENT_RETENTION_GUARD_ENABLED'];
      expect(config.agentConsentRetentionGuardEnabled).toBe(false);
      for (const value of ['false', 'TRUE', '1', 'yes', ' true', '']) {
        process.env['AGENT_CONSENT_RETENTION_GUARD_ENABLED'] = value;
        expect(config.agentConsentRetentionGuardEnabled).toBe(false);
      }
      process.env['AGENT_CONSENT_RETENTION_GUARD_ENABLED'] = 'true';
      expect(config.agentConsentRetentionGuardEnabled).toBe(true);
    } finally {
      if (saved === undefined) delete process.env['AGENT_CONSENT_RETENTION_GUARD_ENABLED'];
      else process.env['AGENT_CONSENT_RETENTION_GUARD_ENABLED'] = saved;
    }
  });

  it('turns the public registry routes on only for exactly "true"', () => {
    const saved = process.env['REGISTRY_PUBLIC_ENDPOINTS_ENABLED'];
    try {
      delete process.env['REGISTRY_PUBLIC_ENDPOINTS_ENABLED'];
      expect(config.registryPublicEndpointsEnabled).toBe(false);
      for (const value of ['false', 'TRUE', '1', 'yes', ' true', '']) {
        process.env['REGISTRY_PUBLIC_ENDPOINTS_ENABLED'] = value;
        expect(config.registryPublicEndpointsEnabled).toBe(false);
      }
      process.env['REGISTRY_PUBLIC_ENDPOINTS_ENABLED'] = 'true';
      expect(config.registryPublicEndpointsEnabled).toBe(true);
    } finally {
      if (saved === undefined) delete process.env['REGISTRY_PUBLIC_ENDPOINTS_ENABLED'];
      else process.env['REGISTRY_PUBLIC_ENDPOINTS_ENABLED'] = saved;
    }
  });
});
