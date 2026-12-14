import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { getSql } from '../db/client.js';
import { config } from '../config.js';
import { newWebAuthnCredentialId, newWebAuthnChallengeId } from '../lib/ids.js';
import { generateRegOptions, verifyRegResponse, generateAuthOptions, verifyAuthResponse } from '../lib/webauthn.js';
import { createWebAuthnEvidence } from '../lib/webauthn-evidence.js';
import { emitEvent } from '../lib/events.js';
import { getPolicyBackend } from '../lib/policy-backend.js';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import type { RegistrationResponseJSON, AuthenticationResponseJSON } from '@simplewebauthn/server';

type ConsentAssertionAction = 'approve' | 'deny';

export async function webauthnRoutes(app: FastifyInstance): Promise<void> {
  // POST /v1/webauthn/register/options — generate registration options (protected)
  app.post<{ Body: { principalId: string } }>(
    '/v1/webauthn/register/options',
    async (request, reply) => {
      const { principalId } = request.body;
      if (!principalId) {
        return reply.status(400).send({ message: 'principalId is required', code: 'BAD_REQUEST', requestId: request.id });
      }

      const sql = getSql();
      const developerId = request.developer.id;
      const rpName = request.developer.name || 'Grantex';

      // Fetch existing credentials for exclusion
      const existingRows = await sql`
        SELECT credential_id, public_key, counter, transports
        FROM webauthn_credentials
        WHERE principal_id = ${principalId} AND developer_id = ${developerId}
      `;

      const existing = existingRows.map((r) => ({
        credentialId: r['credential_id'] as string,
        publicKey: r['public_key'] as string,
        counter: Number(r['counter']),
        transports: (r['transports'] as string[]) ?? [],
      }));

      const options = await generateRegOptions(
        principalId,
        rpName,
        existing,
        Boolean(config.passkeyEnrollmentEnabled),
        developerId,
      );

      // Store challenge
      const challengeId = newWebAuthnChallengeId();
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
      await sql`
        INSERT INTO webauthn_challenges (id, challenge, principal_id, developer_id, ceremony_type, expires_at)
        VALUES (${challengeId}, ${options.challenge}, ${principalId}, ${developerId}, 'registration', ${expiresAt})
      `;

      return reply.send({ challengeId, publicKey: options });
    },
  );

  // POST /v1/webauthn/register/verify — verify registration response (protected)
  app.post<{ Body: { challengeId: string; response: RegistrationResponseJSON; deviceName?: string } }>(
    '/v1/webauthn/register/verify',
    async (request, reply) => {
      const { challengeId, response, deviceName } = request.body;
      if (!challengeId || !response) {
        return reply.status(400).send({ message: 'challengeId and response are required', code: 'BAD_REQUEST', requestId: request.id });
      }

      const sql = getSql();
      const developerId = request.developer.id;

      // Claim the challenge atomically. A separate SELECT followed by UPDATE
      // lets two concurrent requests both observe consumed = FALSE and replay
      // the same registration ceremony.
      const challengeRows = await sql`
        UPDATE webauthn_challenges
        SET consumed = TRUE
        WHERE id = ${challengeId} AND developer_id = ${developerId}
          AND ceremony_type = 'registration' AND consumed = FALSE AND expires_at > NOW()
        RETURNING challenge, principal_id
      `;
      const challengeRow = challengeRows[0];
      if (!challengeRow) {
        return reply.status(400).send({ message: 'Invalid or expired challenge', code: 'BAD_REQUEST', requestId: request.id });
      }

      let verification: Awaited<ReturnType<typeof verifyRegResponse>>;
      try {
        verification = await verifyRegResponse(
          response,
          challengeRow['challenge'] as string,
          Boolean(config.passkeyEnrollmentEnabled),
        );
      } catch {
        return reply.status(400).send({ message: 'Registration verification failed', code: 'BAD_REQUEST', requestId: request.id });
      }
      if (!verification.verified || !verification.registrationInfo) {
        return reply.status(400).send({ message: 'Registration verification failed', code: 'BAD_REQUEST', requestId: request.id });
      }

      const { credential, credentialBackedUp } = verification.registrationInfo;
      const credId = newWebAuthnCredentialId();

      await sql`
        INSERT INTO webauthn_credentials (id, principal_id, developer_id, credential_id, public_key, counter, transports, aaguid, backed_up, device_name)
        VALUES (
          ${credId},
          ${challengeRow['principal_id'] as string},
          ${developerId},
          ${credential.id},
          ${isoBase64URL.fromBuffer(credential.publicKey)},
          ${credential.counter},
          ${(credential.transports ?? []) as string[]},
          ${verification.registrationInfo.aaguid ?? null},
          ${credentialBackedUp},
          ${deviceName ?? null}
        )
      `;

      emitEvent(developerId, 'fido.registered', {
        principalId: challengeRow['principal_id'] as string,
        credentialId: credId,
      }).catch(() => {});

      return reply.status(201).send({
        id: credId,
        principalId: challengeRow['principal_id'] as string,
        deviceName: deviceName ?? null,
        backedUp: credentialBackedUp,
        transports: credential.transports ?? [],
        createdAt: new Date().toISOString(),
      });
    },
  );

  // GET /v1/webauthn/credentials — list credentials for a principal (protected)
  app.get<{ Querystring: { principalId: string } }>(
    '/v1/webauthn/credentials',
    async (request, reply) => {
      const principalId = request.query.principalId;
      if (!principalId) {
        return reply.status(400).send({ message: 'principalId query param is required', code: 'BAD_REQUEST', requestId: request.id });
      }

      const sql = getSql();
      const rows = await sql`
        SELECT id, principal_id, device_name, backed_up, transports, created_at, last_used_at
        FROM webauthn_credentials
        WHERE principal_id = ${principalId} AND developer_id = ${request.developer.id}
        ORDER BY created_at DESC
      `;

      return reply.send({
        credentials: rows.map((r) => ({
          id: r['id'],
          principalId: r['principal_id'],
          deviceName: r['device_name'] ?? null,
          backedUp: r['backed_up'],
          transports: r['transports'] ?? [],
          createdAt: r['created_at'],
          lastUsedAt: r['last_used_at'] ?? null,
        })),
      });
    },
  );

  // DELETE /v1/webauthn/credentials/:id — remove a credential (protected)
  app.delete<{ Params: { id: string } }>(
    '/v1/webauthn/credentials/:id',
    async (request, reply) => {
      const sql = getSql();
      const rows = await sql`
        DELETE FROM webauthn_credentials
        WHERE id = ${request.params.id} AND developer_id = ${request.developer.id}
        RETURNING id
      `;
      if (!rows[0]) {
        return reply.status(404).send({ message: 'Credential not found', code: 'NOT_FOUND', requestId: request.id });
      }
      return reply.status(204).send();
    },
  );

  // POST /v1/webauthn/assert/options — generate assertion options (PUBLIC, used from consent page)
  app.post<{ Body: { authRequestId: string; principalId?: string; action?: ConsentAssertionAction } }>(
    '/v1/webauthn/assert/options',
    { config: { skipAuth: true, rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { authRequestId, principalId: requestedPrincipalId, action } = request.body;
      if (!authRequestId) {
        return reply.status(400).send({ message: 'authRequestId is required', code: 'BAD_REQUEST', requestId: request.id });
      }
      if (requestedPrincipalId !== undefined
          && (typeof requestedPrincipalId !== 'string'
            || requestedPrincipalId.trim().length === 0
            || requestedPrincipalId.length > 256)) {
        return reply.status(400).send({ message: 'principalId must contain 1 to 256 characters', code: 'BAD_REQUEST', requestId: request.id });
      }
      if (action !== undefined && action !== 'approve' && action !== 'deny') {
        return reply.status(400).send({ message: 'action must be approve or deny', code: 'BAD_REQUEST', requestId: request.id });
      }
      if (config.webauthnRequireActionBinding && action === undefined) {
        return reply.status(400).send({ message: 'action (approve or deny) is required', code: 'BAD_REQUEST', requestId: request.id });
      }

      const sql = getSql();

      // Look up auth request to get principal and developer.
      const arRows = await sql`
        SELECT ar.principal_id, ar.developer_id, d.fido_required, d.mode
        FROM auth_requests ar
        JOIN developers d ON d.id = ar.developer_id
        WHERE ar.id = ${authRequestId} AND ar.status = 'pending' AND ar.expires_at > NOW()
      `;
      const ar = arRows[0];
      if (!ar) {
        return reply.status(404).send({ message: 'Auth request not found or expired', code: 'NOT_FOUND', requestId: request.id });
      }

      if (ar['mode'] !== 'live' && !ar['fido_required']) {
        return reply.status(400).send({ message: 'Passkey verification is not required for this request', code: 'BAD_REQUEST', requestId: request.id });
      }

      let principalId = ar['principal_id'] as string;
      const developerId = ar['developer_id'] as string;
      let principalLateBound = false;
      if (principalId.length === 0) {
        if (requestedPrincipalId === undefined) {
          return reply.status(400).send({ message: 'principalId is required for this authorization request', code: 'BAD_REQUEST', requestId: request.id });
        }
        // Defer binding auth_requests.principal_id until cryptographic passkey
        // verification succeeds in /v1/webauthn/assert/verify so an unauthenticated
        // caller cannot brick a pending request with an arbitrary principalId.
        principalId = requestedPrincipalId.trim();
        principalLateBound = true;
      } else if (requestedPrincipalId !== undefined && requestedPrincipalId.trim() !== principalId) {
        return reply.status(400).send({ message: 'principalId does not match this authorization request', code: 'BAD_REQUEST', requestId: request.id });
      }

      // Fetch credentials
      const credRows = await sql`
        SELECT credential_id, public_key, counter, transports
        FROM webauthn_credentials
        WHERE principal_id = ${principalId} AND developer_id = ${developerId}
      `;

      if (credRows.length === 0) {
        return reply.status(400).send({ message: 'No FIDO credentials registered for this principal', code: 'BAD_REQUEST', requestId: request.id });
      }

      const credentials = credRows.map((r) => ({
        credentialId: r['credential_id'] as string,
        publicKey: r['public_key'] as string,
        counter: Number(r['counter']),
        transports: (r['transports'] as string[]) ?? [],
      }));

      const options = await generateAuthOptions(credentials);

      // Store challenge
      const challengeId = newWebAuthnChallengeId();
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
      await sql`
        INSERT INTO webauthn_challenges
          (id, challenge, principal_id, developer_id, ceremony_type, auth_request_id, action, principal_late_bound, expires_at)
        VALUES
          (${challengeId}, ${options.challenge}, ${principalId}, ${developerId}, 'assertion', ${authRequestId}, ${action ?? null}, ${principalLateBound}, ${expiresAt})
      `;

      return reply.send({ challengeId, publicKey: options });
    },
  );

  // POST /v1/webauthn/assert/verify — verify assertion (PUBLIC, used from consent page)
  app.post<{ Body: { challengeId: string; response: AuthenticationResponseJSON } }>(
    '/v1/webauthn/assert/verify',
    { config: { skipAuth: true, rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { challengeId, response } = request.body;
      if (!challengeId || !response || typeof response.id !== 'string' || response.id.length === 0) {
        return reply.status(400).send({ message: 'challengeId and response are required', code: 'BAD_REQUEST', requestId: request.id });
      }

      const sql = getSql();

      // Claim the challenge atomically so a concurrent replay cannot verify
      // against the same assertion challenge.
      const challengeRows = await sql`
        UPDATE webauthn_challenges
        SET consumed = TRUE
        WHERE id = ${challengeId} AND ceremony_type = 'assertion' AND consumed = FALSE AND expires_at > NOW()
        RETURNING challenge, principal_id, developer_id, auth_request_id, action, principal_late_bound
      `;
      const challengeRow = challengeRows[0];
      if (!challengeRow) {
        return reply.status(400).send({ message: 'Invalid or expired challenge', code: 'BAD_REQUEST', requestId: request.id });
      }
      const authRequestId = challengeRow['auth_request_id'] as string | null;
      const challengePrincipalId = challengeRow['principal_id'] as string;
      const challengeDeveloperId = challengeRow['developer_id'] as string;
      const verifiedAction: ConsentAssertionAction | null =
        challengeRow['action'] === 'approve' || challengeRow['action'] === 'deny'
          ? challengeRow['action']
          : null;
      const principalLateBound = challengeRow['principal_late_bound'] === true;

      if (config.portableWebAuthnEvidenceEnabled && !authRequestId) {
        return reply.status(400).send({ message: 'Assertion is not bound to an authorization request', code: 'BAD_REQUEST', requestId: request.id });
      }

      // Find the credential being used
      const credentialId = response.id;
      const credRows = await sql`
        SELECT id, credential_id, public_key, counter, transports
        FROM webauthn_credentials
        WHERE credential_id = ${credentialId}
          AND principal_id = ${challengePrincipalId}
          AND developer_id = ${challengeDeveloperId}
      `;
      const credRow = credRows[0];
      if (!credRow) {
        return reply.status(400).send({ message: 'Credential not found', code: 'BAD_REQUEST', requestId: request.id });
      }

      const storedCred = {
        credentialId: credRow['credential_id'] as string,
        publicKey: credRow['public_key'] as string,
        counter: Number(credRow['counter']),
        transports: (credRow['transports'] as string[]) ?? [],
      };

      let verification: Awaited<ReturnType<typeof verifyAuthResponse>>;
      try {
        verification = await verifyAuthResponse(response, challengeRow['challenge'] as string, storedCred);
      } catch {
        return reply.status(400).send({ message: 'Assertion verification failed', code: 'BAD_REQUEST', requestId: request.id });
      }
      if (!verification.verified) {
        return reply.status(400).send({ message: 'Assertion verification failed', code: 'BAD_REQUEST', requestId: request.id });
      }

      // Update counter and last_used_at
      const counterRows = await sql`
        UPDATE webauthn_credentials
        SET counter = ${verification.authenticationInfo.newCounter}, last_used_at = NOW()
        WHERE id = ${credRow['id'] as string}
          AND counter = ${Number(credRow['counter'])}
        RETURNING id
      `;
      if (!counterRows[0]) {
        return reply.status(400).send({
          message: 'Credential counter changed; start a new assertion',
          code: 'BAD_REQUEST',
          requestId: request.id,
        });
      }

      // Mint a single-use browser-held consent proof token whenever the assertion
      // is bound to an explicit consent action ('approve' or 'deny').
      const consentProof = verifiedAction ? randomBytes(32).toString('base64url') : undefined;
      const consentProofHash = consentProof
        ? createHash('sha256').update(consentProof).digest('hex')
        : null;

      if (verifiedAction === 'deny') {
        // Record passkey verification and bind a late-bound principal while
        // pinning fido_verified_action = 'deny' and a single-use fido_proof_hash
        // so /v1/consent/:id/approve rejects any race attempting to turn a Deny
        // ceremony into an Approve.
        if (authRequestId) {
          const denyRows = await sql`
            UPDATE auth_requests
            SET fido_verified = TRUE,
                principal_id = CASE WHEN principal_id = '' THEN ${challengePrincipalId} ELSE principal_id END,
                fido_verified_action = 'deny',
                fido_proof_hash = ${consentProofHash}
            WHERE id = ${authRequestId}
              AND (principal_id = ${challengePrincipalId} OR principal_id = '')
              AND developer_id = ${challengeDeveloperId}
              AND status = 'pending'
              AND expires_at > NOW()
            RETURNING id
          `;
          if (!denyRows[0]) {
            return reply.status(410).send({ message: 'Authorization request expired or already processed', code: 'GONE', requestId: request.id });
          }
        }

        emitEvent(challengeDeveloperId, 'fido.assertion', {
          principalId: challengePrincipalId,
          authRequestId,
          action: 'deny',
        }).catch(() => {});

        return reply.header('Cache-Control', 'no-store').send({
          verified: true,
          action: 'deny',
          consentProof,
        });
      }

      // When OAuth PAR omitted login_hint, policies could only run with an empty
      // principalId at /oauth/authorize. Re-evaluate the policy backend now that
      // the principal has been cryptographically verified, before binding or
      // marking fido_verified = TRUE.
      if (principalLateBound && authRequestId) {
        const pendingRows = await sql<{ agent_id: string; scopes: string[] }[]>`
          SELECT agent_id, scopes
          FROM auth_requests
          WHERE id = ${authRequestId}
            AND (principal_id = ${challengePrincipalId} OR principal_id = '')
            AND developer_id = ${challengeDeveloperId}
            AND status = 'pending'
            AND expires_at > NOW()
        `;
        const pendingReq = pendingRows[0];
        if (!pendingReq) {
          return reply.status(410).send({ message: 'Authorization request expired or already processed', code: 'GONE', requestId: request.id });
        }
        const policyDecision = await getPolicyBackend().evaluate({
          agentId: pendingReq.agent_id,
          principalId: challengePrincipalId,
          scopes: pendingReq.scopes,
          developerId: challengeDeveloperId,
        });
        if (policyDecision.effect === 'deny') {
          await sql`
            UPDATE auth_requests
            SET status = 'denied',
                principal_id = CASE WHEN principal_id = '' THEN ${challengePrincipalId} ELSE principal_id END
            WHERE id = ${authRequestId}
              AND developer_id = ${challengeDeveloperId}
              AND status = 'pending'
          `;
          return reply.status(403).send({
            message: policyDecision.reason ?? 'Authorization denied by policy',
            code: 'POLICY_DENIED',
            requestId: request.id,
          });
        }
      }

      // Keep the verified assertion so token exchange can bind it to the grant.
      const evidence = config.portableWebAuthnEvidenceEnabled && authRequestId ? createWebAuthnEvidence({
        authRequestId,
        credentialId,
        credentialPublicKey: storedCred.publicKey,
        previousCounter: storedCred.counter,
        rpId: config.fidoRpId,
        origin: config.fidoOrigin,
        challenge: challengeRow['challenge'] as string,
        clientDataJSON: response.response.clientDataJSON,
        authenticatorData: response.response.authenticatorData,
        signature: response.response.signature,
        userVerified: verification.authenticationInfo.userVerified,
        assertedAt: new Date().toISOString(),
      }) : undefined;
      if (evidence) {
        const verifiedRows = await sql`
          UPDATE auth_requests
          SET fido_verified = TRUE, fido_evidence = ${sql.json(evidence as never)},
              principal_id = CASE WHEN principal_id = '' THEN ${challengePrincipalId} ELSE principal_id END,
              fido_verified_action = ${verifiedAction},
              fido_proof_hash = ${consentProofHash}
          WHERE id = ${authRequestId}
            AND (principal_id = ${challengePrincipalId} OR principal_id = '')
            AND developer_id = ${challengeDeveloperId}
            AND status = 'pending'
            AND expires_at > NOW()
          RETURNING id
        `;
        if (!verifiedRows[0]) {
          return reply.status(410).send({ message: 'Authorization request expired or already processed', code: 'GONE', requestId: request.id });
        }
      } else if (authRequestId) {
        const verifiedRows = await sql`
          UPDATE auth_requests SET fido_verified = TRUE,
              principal_id = CASE WHEN principal_id = '' THEN ${challengePrincipalId} ELSE principal_id END,
              fido_verified_action = ${verifiedAction},
              fido_proof_hash = ${consentProofHash}
          WHERE id = ${authRequestId}
            AND (principal_id = ${challengePrincipalId} OR principal_id = '')
            AND developer_id = ${challengeDeveloperId}
            AND status = 'pending' AND expires_at > NOW()
          RETURNING id
        `;
        if (!verifiedRows[0]) {
          return reply.status(410).send({ message: 'Authorization request expired or already processed', code: 'GONE', requestId: request.id });
        }
      }

      emitEvent(challengeDeveloperId, 'fido.assertion', {
        principalId: challengePrincipalId,
        authRequestId,
        ...(verifiedAction ? { action: verifiedAction } : {}),
      }).catch(() => {});

      if (consentProof) {
        reply.header('Cache-Control', 'no-store');
      }
      return reply.send({
        verified: true,
        ...(verifiedAction && consentProof ? { action: verifiedAction, consentProof } : {}),
      });
    },
  );
}
