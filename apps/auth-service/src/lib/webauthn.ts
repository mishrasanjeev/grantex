import { createHash } from 'node:crypto';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type {
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
  AuthenticatorTransport,
} from '@simplewebauthn/server';
import { config } from '../config.js';

export interface StoredCredential {
  credentialId: string;
  publicKey: string; // base64url
  counter: number;
  transports: string[];
}

export interface GeneratedWebAuthnOptions {
  challenge: string;
}

export async function generateRegOptions(
  principalId: string,
  rpName: string,
  existingCredentials: StoredCredential[],
  requireUserVerification = false,
  developerId?: string,
): Promise<GeneratedWebAuthnOptions> {
  // WebAuthn Level 2 §5.4.3 caps user.id at 64 bytes and binds discoverable
  // credentials to (rpId, user.id). Hashing (developerId, principalId) yields
  // a fixed 32-byte tenant-scoped handle so tenants sharing rpId never
  // overwrite each other's resident passkeys.
  const userID = developerId
    ? new Uint8Array(createHash('sha256').update(`${developerId}\0${principalId}`).digest())
    : new TextEncoder().encode(principalId);
  return await generateRegistrationOptions({
    rpName,
    rpID: config.fidoRpId,
    userName: principalId,
    userID,
    attestationType: 'direct',
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: requireUserVerification ? 'required' : 'preferred',
    },
    excludeCredentials: existingCredentials.map((c) => ({
      id: c.credentialId,
      transports: c.transports as AuthenticatorTransport[],
    })),
  });
}

export async function verifyRegResponse(
  response: RegistrationResponseJSON,
  expectedChallenge: string,
  requireUserVerification = false,
) {
  return verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: config.fidoOrigin,
    expectedRPID: config.fidoRpId,
    requireUserVerification,
  });
}

export async function generateAuthOptions(
  credentials: StoredCredential[],
): Promise<GeneratedWebAuthnOptions> {
  return await generateAuthenticationOptions({
    rpID: config.fidoRpId,
    allowCredentials: credentials.map((c) => ({
      id: c.credentialId,
      transports: c.transports as AuthenticatorTransport[],
    })),
    userVerification: config.passkeyEnrollmentEnabled ? 'required' : 'preferred',
  });
}

export async function verifyAuthResponse(
  response: AuthenticationResponseJSON,
  expectedChallenge: string,
  credential: StoredCredential,
) {
  const uint8Key = Buffer.from(credential.publicKey, 'base64url');
  return verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: config.fidoOrigin,
    expectedRPID: config.fidoRpId,
    requireUserVerification: Boolean(config.passkeyEnrollmentEnabled),
    credential: {
      id: credential.credentialId,
      publicKey: uint8Key,
      counter: credential.counter,
      transports: credential.transports as AuthenticatorTransport[],
    },
  });
}
