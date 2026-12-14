import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { getSql, type TxSql } from '../db/client.js';
import { sendEmail, verificationEmailHtml } from '../lib/email.js';
import { config } from '../config.js';

function hashVerificationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function verifyEmailRoutes(app: FastifyInstance): Promise<void> {
  // POST /v1/signup/verify — send verification email
  app.post<{ Body: { email: string } }>('/v1/signup/verify', {
    config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const rawEmail = request.body?.email;
    const developerId = request.developer.id;

    if (typeof rawEmail !== 'string') {
      return reply.status(400).send({
        message: 'email is required',
        code: 'BAD_REQUEST',
        requestId: request.id,
      });
    }
    const email = rawEmail.trim().toLowerCase();
    if (email.length === 0 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply.status(400).send({
        message: 'email must be a valid address',
        code: 'BAD_REQUEST',
        requestId: request.id,
      });
    }

    const sql = getSql();
    const token = randomUUID();
    const tokenHash = hashVerificationToken(token);
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000); // 24 hours

    const id = `emv_${randomUUID().replace(/-/g, '').slice(0, 20)}`;

    await sql`
      INSERT INTO email_verifications (id, developer_id, token, email, expires_at)
      VALUES (${id}, ${developerId}, ${tokenHash}, ${email}, ${expiresAt})
    `;

    // Send email (best-effort)
    try {
      await sendEmail({
        to: email,
        subject: 'Verify your Grantex email',
        html: verificationEmailHtml(token, config.publicBaseUrl),
      });
    } catch {
      // Email send failure is non-fatal
    }

    return reply.status(201).send({
      message: 'Verification email sent',
      expiresAt: expiresAt.toISOString(),
    });
  });

  // GET /v1/signup/verify/:token — verify email token
  app.get<{ Params: { token: string } }>('/v1/signup/verify/:token', {
    config: { skipAuth: true, rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { token } = request.params;
    const tokenHash = hashVerificationToken(token);
    const sql = getSql();

    const rows = await sql`
      SELECT id, developer_id, email, expires_at, verified_at
      FROM email_verifications
      WHERE token = ${tokenHash} OR token = ${token}
      LIMIT 1
    `;

    const row = rows[0];
    if (!row) {
      return reply.status(404).send({
        message: 'Invalid verification token',
        code: 'NOT_FOUND',
        requestId: request.id,
      });
    }

    if (row['verified_at']) {
      return reply.status(200).send({ message: 'Email already verified' });
    }

    if (new Date(row['expires_at'] as string) < new Date()) {
      return reply.status(400).send({
        message: 'Verification token expired',
        code: 'TOKEN_EXPIRED',
        requestId: request.id,
      });
    }

    // Bind the verified address onto the developer record so developers.email
    // is always the address that was actually proven. Without this, a developer
    // could verify any mailbox while the canonical email field stayed unset or
    // pointed to a different address.
    const verifiedEmail = (row['email'] as string).trim().toLowerCase();
    const developerId = row['developer_id'] as string;

    // Reject if another verified developer already owns this address — keeps
    // the application-level uniqueness invariant from signup intact.
    const conflicts = await sql`
      SELECT id FROM developers
      WHERE LOWER(email) = ${verifiedEmail}
        AND id != ${developerId}
        AND email_verified = TRUE
      LIMIT 1
    `;
    if (conflicts.length > 0) {
      return reply.status(409).send({
        message: 'This email is already verified by another account',
        code: 'EMAIL_TAKEN',
        requestId: request.id,
      });
    }

    try {
      await sql.begin(async (_tx) => {
        const tx = _tx as unknown as TxSql;
        await tx`
          UPDATE email_verifications
          SET verified_at = NOW()
          WHERE id = ${row['id'] as string}
        `;
        await tx`
          UPDATE developers
          SET email_verified = TRUE,
              email = ${verifiedEmail}
          WHERE id = ${developerId}
        `;
      });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        return reply.status(409).send({
          message: 'This email is already used by another account',
          code: 'EMAIL_TAKEN',
          requestId: request.id,
        });
      }
      throw error;
    }

    return reply.send({ message: 'Email verified successfully', email: verifiedEmail });
  });
}
