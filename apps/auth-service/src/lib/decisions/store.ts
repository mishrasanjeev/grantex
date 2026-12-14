/**
 * Postgres operations for decision grants (PRD G-3). Every operation that
 * changes authority runs in one transaction with row locks taken in a fixed
 * order (case, request, its grants, then the developer's audit chain), so
 * concurrent approvals and consumptions serialise instead of racing:
 *
 * - a `jti` is consumed by `UPDATE ... WHERE consumed_at IS NULL`, so of two
 *   parallel consumptions exactly one succeeds;
 * - `UNIQUE (request_id, approver_sub)` and `UNIQUE (request_id,
 *   approval_position)` make a second approval by the same person, or a third
 *   approval, impossible even under a race;
 * - the audit entry is written in the same transaction as the change it
 *   records, so there is no minted or consumed grant without its entry.
 */
import { createHash, randomBytes } from 'node:crypto';
import type postgres from 'postgres';
import { ulid } from 'ulid';
import { computeAuditHash } from '../hash.js';
import { nextStamp } from '../evidence-service/service.js';
import { decrypt, encrypt } from '../vault-crypto.js';
import type { TxSql } from '../../db/client.js';
import { assertIssuanceOpen } from '../revocation/issuance-freeze.js';
import { computeActionHash, type DecisionAction } from './action.js';
import { canonicalize } from './canonical.js';
import type { ApproverIdp } from './approver-oidc.js';
import { NO_GRANT_TOKEN, notLiveGrantToken, type CallingAgent } from './calling-agent.js';
import { approverEmailHash, encryptApproverName } from './personal-data.js';
import {
  DecisionError,
  DecisionSubReason,
  approverAuthMethod,
  approverSubject,
  assertStepUp,
  decisionGrantExpiry,
  isDecisionRequestId,
  serverDwellMs,
  type ApproverClaims,
  type DwellPolicy,
  type StepUpPolicy,
} from './policy.js';
import {
  signDecisionGrant,
  verifyDecisionGrantSignature,
  DecisionTokenError,
  type DecisionGrantClaims,
  type FourEyesClaim,
} from './token.js';

export type Sql = ReturnType<typeof postgres>;

export const newDecisionRequestId = (): string => `dreq_${ulid()}`;
export const newDecisionGrantId = (): string => `dgnt_${ulid()}`;
export const newApproverSessionId = (): string => `dsess_${ulid()}`;
export const newPageViewId = (): string => `dview_${ulid()}`;
export const newApproverIdpId = (): string => `dapi_${ulid()}`;

export const sha256Hex = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const contentHash = (value: string): string => `sha256:${createHash('sha256').update(value, 'utf8').digest('base64url')}`;

export interface DecisionRequestRow {
  id: string;
  developer_id: string;
  case_id: string;
  case_version: string;
  connector: string;
  action: DecisionAction;
  action_hash: string;
  approvals_required: number;
  memo_ref: string | null;
  memo_content: string;
  memo_hash: string;
  policy_score_ref: string | null;
  policy_score: unknown;
  policy_score_hash: string;
  agent_id: string | null;
  grant_id: string | null;
  status: 'pending' | 'approved' | 'consumed' | 'superseded' | 'cancelled';
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface DecisionGrantRow {
  jti: string;
  developer_id: string;
  request_id: string;
  session_id: string;
  approver_sub: string;
  approver_email_hash: string | null;
  approver_auth: string;
  dwell_ms: number;
  dwell_source: 'server';
  case_id: string;
  case_version: string;
  action_hash: string;
  approval_position: number;
  first_jti: string | null;
  claims: DecisionGrantClaims;
  issued_at: Date;
  expires_at: Date;
  consumed_at: Date | null;
  revoked_at: Date | null;
  revoked_reason: string | null;
}

export interface ApproverSessionRow {
  id: string;
  developer_id: string;
  idp_id: string;
  issuer: string;
  idp_subject: string;
  subject: string;
  email_hash: string | null;
  name_encrypted: string | null;
  acr: string | null;
  amr: string[];
  approver_auth: string;
  auth_time: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

export interface ApproverIdpRow {
  id: string;
  developer_id: string;
  issuer: string;
  client_id: string;
  client_secret_encrypted: string | null;
  acr_values: string[];
  require_verified_email: boolean;
  display_name: string;
  status: 'active' | 'disabled';
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

function tx(value: unknown): Sql {
  return value as Sql;
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === '23505';
}

// ── Audit ────────────────────────────────────────────────────────────────

export interface DecisionAuditEntry {
  developerId: string;
  action: 'decision.requested' | 'decision.approved' | 'decision.consumed' | 'decision.consume_refused'
    | 'decision.grants_released' | 'decision.release_refused'
    | 'decision.case_changed' | 'decision.cancelled' | 'decision.approver_signed_in'
    | 'decision.approver_idp_added' | 'decision.approver_idp_disabled';
  principalId: string;
  agentId?: string | null;
  agentDid?: string | null;
  grantId?: string | null;
  status?: 'success' | 'blocked';
  metadata: Record<string, unknown>;
}

/**
 * Appends an entry to the developer's audit hash chain inside the caller's
 * transaction (same lock and hash as POST /v1/audit/log). Decision records are
 * security records, so the plan's audit-entry limit does not apply to them.
 */
export async function appendDecisionAudit(sql: Sql, entry: DecisionAuditEntry): Promise<string> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${entry.developerId}, 0))`;
  const last = await sql<{ id: string; hash: string; timestamp: Date | string }[]>`
    SELECT id, hash, timestamp FROM audit_entries
    WHERE developer_id = ${entry.developerId}
    ORDER BY timestamp DESC, id DESC
    LIMIT 1
  `;
  const head = last[0];
  const prevHash = head?.hash ?? null;
  const headTs = head?.timestamp !== undefined && head?.timestamp !== null
    ? new Date(head.timestamp).getTime()
    : 0;
  const stamp = nextStamp(
    {
      hash: prevHash,
      timestampMs: Number.isFinite(headTs) ? headTs : 0,
      id: typeof head?.id === 'string' ? head.id : null,
    },
    new Date(),
  );
  const id = stamp.id;
  const timestamp = stamp.timestamp;
  const fields = {
    id,
    agentId: entry.agentId ?? '',
    agentDid: entry.agentDid ?? '',
    grantId: entry.grantId ?? '',
    principalId: entry.principalId,
    developerId: entry.developerId,
    action: entry.action,
    metadata: entry.metadata,
    timestamp,
    prevHash,
    status: entry.status ?? 'success',
  };
  const hash = computeAuditHash(fields);
  await sql`
    INSERT INTO audit_entries (id, agent_id, agent_did, grant_id, principal_id, developer_id, action, metadata, hash, previous_hash, timestamp, status)
    VALUES (${id}, ${fields.agentId}, ${fields.agentDid}, ${fields.grantId}, ${fields.principalId}, ${fields.developerId},
            ${fields.action}, ${sql.json(fields.metadata as postgres.JSONValue)}, ${hash}, ${prevHash}, ${timestamp}, ${fields.status})
  `;
  return id;
}

// ── Approver identity providers (service administrator only) ─────────────

export interface CreateApproverIdpInput {
  developerId: string;
  issuer: string;
  clientId: string;
  clientSecret?: string;
  acrValues: string[];
  requireVerifiedEmail: boolean;
  displayName: string;
  actor: string;
}

export async function createApproverIdp(sql: Sql, input: CreateApproverIdpInput): Promise<ApproverIdpRow> {
  return sql.begin(async (raw) => {
    const t = tx(raw);
    const developer = await t`SELECT id FROM developers WHERE id = ${input.developerId}`;
    if (developer.length === 0) throw new DecisionError(DecisionSubReason.MALFORMED, 404, 'Developer not found');
    const id = newApproverIdpId();
    let rows: ApproverIdpRow[];
    try {
      await t`SAVEPOINT approver_idp_insert`;
      rows = await t<ApproverIdpRow[]>`
        INSERT INTO decision_approver_idps
          (id, developer_id, issuer, client_id, client_secret_encrypted, acr_values, require_verified_email, display_name, created_by)
        VALUES (${id}, ${input.developerId}, ${input.issuer}, ${input.clientId},
                ${input.clientSecret !== undefined ? encrypt(input.clientSecret) : null}, ${input.acrValues},
                ${input.requireVerifiedEmail}, ${input.displayName}, ${input.actor})
        RETURNING *
      `;
      await t`RELEASE SAVEPOINT approver_idp_insert`;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new DecisionError(DecisionSubReason.CLOSED, 409, 'This identity provider client is already configured for the developer');
      }
      throw err;
    }
    await appendDecisionAudit(t, {
      developerId: input.developerId,
      action: 'decision.approver_idp_added',
      principalId: `admin:${input.actor}`,
      metadata: {
        idp_id: id,
        issuer: input.issuer,
        client_id: input.clientId,
        confidential_client: input.clientSecret !== undefined,
        acr_values: input.acrValues,
        require_verified_email: input.requireVerifiedEmail,
        actor: input.actor,
      },
    });
    return rows[0]!;
  }) as Promise<ApproverIdpRow>;
}

export async function listApproverIdps(sql: Sql, developerId: string): Promise<ApproverIdpRow[]> {
  return sql<ApproverIdpRow[]>`
    SELECT * FROM decision_approver_idps WHERE developer_id = ${developerId} ORDER BY created_at
  `;
}

export async function disableApproverIdp(sql: Sql, developerId: string, idpId: string, actor: string): Promise<ApproverIdpRow | null> {
  return sql.begin(async (raw) => {
    const t = tx(raw);
    const rows = await t<ApproverIdpRow[]>`
      UPDATE decision_approver_idps SET status = 'disabled', updated_at = NOW()
      WHERE id = ${idpId} AND developer_id = ${developerId} AND status = 'active'
      RETURNING *
    `;
    if (!rows[0]) return null;
    // Sessions from a disabled provider end immediately.
    await t`
      UPDATE decision_approver_sessions SET revoked_at = NOW()
      WHERE idp_id = ${idpId} AND revoked_at IS NULL
    `;
    await appendDecisionAudit(t, {
      developerId,
      action: 'decision.approver_idp_disabled',
      principalId: `admin:${actor}`,
      metadata: { idp_id: idpId, issuer: rows[0].issuer, actor },
    });
    return rows[0];
  }) as Promise<ApproverIdpRow | null>;
}

export function toApproverIdp(row: ApproverIdpRow): ApproverIdp {
  return {
    id: row.id,
    issuer: row.issuer,
    clientId: row.client_id,
    ...(row.client_secret_encrypted !== null ? { clientSecret: decrypt(row.client_secret_encrypted) } : {}),
    acrValues: row.acr_values,
  };
}

// ── Browser sign-in ──────────────────────────────────────────────────────

export async function createLoginState(
  sql: Sql,
  input: { developerId: string; idpId: string; requestId: string; state: string; nonce: string; codeVerifier: string; browserBinding: string; ttlSeconds: number },
): Promise<void> {
  await sql`
    INSERT INTO decision_login_states
      (state_hash, developer_id, idp_id, request_id, nonce, code_verifier_encrypted, browser_binding_hash, expires_at)
    VALUES (${sha256Hex(input.state)}, ${input.developerId}, ${input.idpId}, ${input.requestId}, ${input.nonce},
            ${encrypt(input.codeVerifier)}, ${sha256Hex(input.browserBinding)}, NOW() + make_interval(secs => ${input.ttlSeconds}))
  `;
}

export interface LoginState {
  developerId: string;
  idpId: string;
  requestId: string;
  nonce: string;
  codeVerifier: string;
}

/** Consumes a sign-in state once, only for the browser that started it. */
export async function consumeLoginState(sql: Sql, state: string, browserBinding: string | undefined): Promise<LoginState | null> {
  if (typeof state !== 'string' || state.length === 0 || state.length > 128 || !browserBinding) return null;
  const rows = await sql<{ developer_id: string; idp_id: string; request_id: string; nonce: string; code_verifier_encrypted: string }[]>`
    UPDATE decision_login_states SET used_at = NOW()
    WHERE state_hash = ${sha256Hex(state)} AND used_at IS NULL AND expires_at > NOW()
      AND browser_binding_hash = ${sha256Hex(browserBinding)}
    RETURNING developer_id, idp_id, request_id, nonce, code_verifier_encrypted
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    developerId: row.developer_id,
    idpId: row.idp_id,
    requestId: row.request_id,
    nonce: row.nonce,
    codeVerifier: decrypt(row.code_verifier_encrypted),
  };
}

// ── Approver sessions ────────────────────────────────────────────────────

export interface CreateApproverSessionInput {
  developerId: string;
  idp: ApproverIdpRow;
  claims: ApproverClaims;
  nonce: string;
  stepUp: StepUpPolicy;
  nowSeconds: number;
}

/** Creates a session after a verified sign-in; returns the row and the secret for the cookie. */
export async function createApproverSession(sql: Sql, input: CreateApproverSessionInput): Promise<{ session: ApproverSessionRow; secret: string }> {
  assertStepUp(input.claims, input.nowSeconds, input.stepUp);
  if (input.idp.require_verified_email && input.claims.verifiedEmail === undefined) {
    throw new DecisionError(DecisionSubReason.AUTHENTICATION_FAILED, 403, 'This identity provider must supply a verified email for approvers');
  }
  const secret = randomBytes(32).toString('base64url');
  const id = newApproverSessionId();
  const subject = approverSubject(input.idp.issuer, input.claims.subject);
  const expiresAt = new Date((input.claims.authTime + input.stepUp.maxAgeSeconds) * 1000);
  return sql.begin(async (raw) => {
    const t = tx(raw);
    let rows: ApproverSessionRow[];
    try {
      await t`SAVEPOINT approver_session_insert`;
      rows = await t<ApproverSessionRow[]>`
        INSERT INTO decision_approver_sessions
          (id, developer_id, idp_id, issuer, idp_subject, subject, email_hash, name_encrypted, acr, amr, approver_auth,
           auth_time, nonce, session_secret_hash, expires_at)
        VALUES (${id}, ${input.developerId}, ${input.idp.id}, ${input.idp.issuer}, ${input.claims.subject}, ${subject},
                ${input.claims.verifiedEmail !== undefined ? approverEmailHash(input.claims.verifiedEmail) : null},
                ${input.claims.name !== undefined ? encryptApproverName(input.claims.name) : null},
                ${input.claims.acr ?? null}, ${input.claims.amr}, ${approverAuthMethod(input.claims)},
                ${new Date(input.claims.authTime * 1000)}, ${input.nonce}, ${sha256Hex(secret)}, ${expiresAt})
        RETURNING *
      `;
      await t`RELEASE SAVEPOINT approver_session_insert`;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new DecisionError(DecisionSubReason.CONSUMED, 409, 'This sign-in has already been used');
      }
      throw err;
    }
    const session = rows[0]!;
    await appendDecisionAudit(t, {
      developerId: input.developerId,
      action: 'decision.approver_signed_in',
      principalId: subject,
      metadata: {
        session_id: id,
        idp_id: input.idp.id,
        idp: input.idp.issuer,
        approver_auth: session.approver_auth,
        acr: session.acr,
        amr: session.amr,
        auth_time: input.claims.authTime,
        email_hash: session.email_hash,
        expires_at: expiresAt.toISOString(),
      },
    });
    return { session, secret };
  }) as Promise<{ session: ApproverSessionRow; secret: string }>;
}

/** The live session for a cookie secret, or null. */
export async function sessionBySecret(sql: Sql, secret: string | undefined): Promise<ApproverSessionRow | null> {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  const rows = await sql<ApproverSessionRow[]>`
    SELECT s.* FROM decision_approver_sessions s
    JOIN decision_approver_idps i ON i.id = s.idp_id
    WHERE s.session_secret_hash = ${sha256Hex(secret)}
      AND s.revoked_at IS NULL AND s.expires_at > NOW() AND i.status = 'active'
  `;
  return rows[0] ?? null;
}

export async function revokeApproverSession(sql: Sql, sessionId: string): Promise<void> {
  await sql`UPDATE decision_approver_sessions SET revoked_at = NOW() WHERE id = ${sessionId} AND revoked_at IS NULL`;
}

// ── Cases ────────────────────────────────────────────────────────────────

export interface CaseVersionResult {
  caseId: string;
  caseVersion: string;
  previousVersion: string | null;
  supersededRequests: number;
  revokedGrants: number;
}

/** Locks the case row, creating it first when absent (safe under concurrent creation). */
async function lockCase(t: Sql, developerId: string, caseId: string, caseVersion: string): Promise<{ current: string; created: boolean }> {
  const inserted = await t`
    INSERT INTO decision_cases (developer_id, case_id, case_version)
    VALUES (${developerId}, ${caseId}, ${caseVersion})
    ON CONFLICT (developer_id, case_id) DO NOTHING
    RETURNING case_id
  `;
  const rows = await t<{ case_version: string }[]>`
    SELECT case_version FROM decision_cases
    WHERE developer_id = ${developerId} AND case_id = ${caseId}
    FOR UPDATE
  `;
  return { current: rows[0]!.case_version, created: inserted.length > 0 };
}

/**
 * Registers the current version of a case. A different version supersedes
 * the case's open requests and revokes its unconsumed decision grants
 * (`case_changed`).
 */
export async function setCaseVersion(sql: Sql, developerId: string, caseId: string, caseVersion: string): Promise<CaseVersionResult> {
  return sql.begin(async (raw) => {
    const t = tx(raw);
    const { current, created } = await lockCase(t, developerId, caseId, caseVersion);
    const previousVersion = created ? null : current;
    if (!created && current !== caseVersion) {
      await t`
        UPDATE decision_cases SET case_version = ${caseVersion}, updated_at = NOW()
        WHERE developer_id = ${developerId} AND case_id = ${caseId}
      `;
    }
    const superseded = await t`
      UPDATE decision_requests SET status = 'superseded', updated_at = NOW()
      WHERE developer_id = ${developerId} AND case_id = ${caseId}
        AND status IN ('pending', 'approved') AND case_version <> ${caseVersion}
      RETURNING id
    `;
    const revoked = await t`
      UPDATE decision_grants SET revoked_at = NOW(), revoked_reason = 'case_changed'
      WHERE developer_id = ${developerId} AND case_id = ${caseId}
        AND consumed_at IS NULL AND revoked_at IS NULL AND case_version <> ${caseVersion}
      RETURNING jti
    `;
    if (previousVersion !== null && previousVersion !== caseVersion) {
      await appendDecisionAudit(t, {
        developerId,
        action: 'decision.case_changed',
        principalId: 'platform',
        metadata: {
          case_id: caseId,
          previous_case_version: previousVersion,
          case_version: caseVersion,
          superseded_requests: superseded.map((r) => r['id']),
          revoked_decision_grants: revoked.map((r) => r['jti']),
        },
      });
    }
    return {
      caseId,
      caseVersion,
      previousVersion,
      supersededRequests: superseded.length,
      revokedGrants: revoked.length,
    };
  }) as Promise<CaseVersionResult>;
}

// ── Requests ─────────────────────────────────────────────────────────────

export const MAX_MEMO_LENGTH = 65_536;
export const MAX_POLICY_SCORE_BYTES = 32_768;

export interface ReviewContent {
  memo: string;
  memoHash: string;
  policyScore: unknown;
  policyScoreHash: string;
}

/**
 * Validates the memo (text) and policy score (JSON value) a person will
 * review, and computes their hashes: SHA-256 of the memo's UTF-8 and of the
 * policy score's RFC 8785 canonical JSON. A supplied hash must match.
 */
export function reviewContent(memo: unknown, memoHash: unknown, policyScore: unknown, policyScoreHash: unknown): ReviewContent {
  if (typeof memo !== 'string' || memo.length === 0 || memo.length > MAX_MEMO_LENGTH || memo.includes('\u0000')) {
    throw new DecisionError(DecisionSubReason.MALFORMED, 400, `memo.content must be 1-${MAX_MEMO_LENGTH} characters of text`);
  }
  let canonicalScore: string;
  try {
    canonicalScore = canonicalize(policyScore);
  } catch {
    throw new DecisionError(DecisionSubReason.MALFORMED, 400, 'policyScore.content must be a JSON value');
  }
  if (policyScore === null || typeof policyScore !== 'object' || Buffer.byteLength(canonicalScore) > MAX_POLICY_SCORE_BYTES) {
    throw new DecisionError(DecisionSubReason.MALFORMED, 400, `policyScore.content must be a JSON object or array of at most ${MAX_POLICY_SCORE_BYTES} bytes`);
  }
  const computedMemo = contentHash(memo);
  const computedScore = contentHash(canonicalScore);
  if (memoHash !== undefined && memoHash !== computedMemo) {
    throw new DecisionError(DecisionSubReason.MALFORMED, 400, 'memo.hash does not match memo.content');
  }
  if (policyScoreHash !== undefined && policyScoreHash !== computedScore) {
    throw new DecisionError(DecisionSubReason.MALFORMED, 400, 'policyScore.hash does not match policyScore.content');
  }
  return { memo, memoHash: computedMemo, policyScore, policyScoreHash: computedScore };
}

export interface CreateDecisionRequestInput {
  developerId: string;
  action: DecisionAction;
  connector: string;
  caseVersion: string;
  approvalsRequired: 1 | 2;
  expiresInSeconds: number;
  review: ReviewContent;
  memoRef?: string;
  policyScoreRef?: string;
  agentId?: string;
  grantId?: string;
  /**
   * `DECISION_GRANT_AGENT_BINDING`: refuse (`wrong_agent`) to answer with an
   * open request for the same action and case version that names another
   * agent or grant, or names one where this request names none (or the
   * reverse). Off, such a request is returned as it is.
   */
  bindAgent?: boolean;
}

export async function createDecisionRequest(
  sql: Sql,
  input: CreateDecisionRequestInput,
): Promise<{ request: DecisionRequestRow; created: boolean }> {
  const actionHash = computeActionHash(input.action);
  const caseId = input.action.case_id;
  return sql.begin(async (raw) => {
    const t = tx(raw);
    const { current } = await lockCase(t, input.developerId, caseId, input.caseVersion);
    if (current !== input.caseVersion) {
      throw new DecisionError(
        DecisionSubReason.CASE_CHANGED,
        409,
        'caseVersion is not the current version of this case; register the new version first',
      );
    }
    if (input.agentId !== undefined || input.grantId !== undefined) {
      await assertIssuanceOpen(t as unknown as TxSql, {
        developerId: input.developerId,
        ...(input.agentId !== undefined ? { agentIds: [input.agentId] } : {}),
        ...(input.grantId !== undefined ? { grantIds: [input.grantId] } : {}),
      }, { path: 'decision_request', inTransaction: true });
    }
    // Retire any expired open request for the same (developer, action, case_version)
    // so an expired row cannot permanently hold the partial unique index and block
    // re-requesting the action.
    const expiredOpen = await t<{ id: string }[]>`
      UPDATE decision_requests
      SET status = 'superseded', updated_at = NOW()
      WHERE developer_id = ${input.developerId}
        AND action_hash = ${actionHash}
        AND case_version = ${input.caseVersion}
        AND status IN ('pending', 'approved')
        AND expires_at <= NOW()
      RETURNING id
    `;
    if (expiredOpen.length > 0) {
      const expiredIds = expiredOpen.map((r) => r.id);
      await t`
        UPDATE decision_grants
        SET revoked_at = NOW(), revoked_reason = 'expired'
        WHERE developer_id = ${input.developerId}
          AND request_id = ANY(${expiredIds})
          AND consumed_at IS NULL
          AND revoked_at IS NULL
      `;
    }
    const id = newDecisionRequestId();
    const inserted = await t<DecisionRequestRow[]>`
      INSERT INTO decision_requests
        (id, developer_id, case_id, case_version, connector, action, action_hash, approvals_required,
         memo_ref, memo_content, memo_hash, policy_score_ref, policy_score, policy_score_hash, agent_id, grant_id, expires_at)
      VALUES (${id}, ${input.developerId}, ${caseId}, ${input.caseVersion}, ${input.connector},
              ${t.json(input.action as unknown as postgres.JSONValue)}, ${actionHash}, ${input.approvalsRequired},
              ${input.memoRef ?? null}, ${input.review.memo}, ${input.review.memoHash},
              ${input.policyScoreRef ?? null}, ${t.json(input.review.policyScore as postgres.JSONValue)}, ${input.review.policyScoreHash},
              ${input.agentId ?? null}, ${input.grantId ?? null},
              NOW() + make_interval(secs => ${input.expiresInSeconds}))
      ON CONFLICT (developer_id, action_hash, case_version) WHERE status IN ('pending', 'approved') DO NOTHING
      RETURNING *
    `;
    if (inserted[0]) {
      await appendDecisionAudit(t, {
        developerId: input.developerId,
        action: 'decision.requested',
        principalId: 'platform',
        agentId: input.agentId ?? null,
        grantId: input.grantId ?? null,
        metadata: {
          request_id: id,
          action: input.action,
          action_hash: actionHash,
          connector: input.connector,
          case_version: input.caseVersion,
          approvals_required: input.approvalsRequired,
          memo_hash: input.review.memoHash,
          policy_score_hash: input.review.policyScoreHash,
          ...(input.memoRef !== undefined ? { memo_ref: input.memoRef } : {}),
          ...(input.policyScoreRef !== undefined ? { policy_score_ref: input.policyScoreRef } : {}),
        },
      });
      return { request: inserted[0], created: true };
    }
    const existing = await t<DecisionRequestRow[]>`
      SELECT * FROM decision_requests
      WHERE developer_id = ${input.developerId} AND action_hash = ${actionHash}
        AND case_version = ${input.caseVersion} AND status IN ('pending', 'approved')
    `;
    const row = existing[0];
    if (!row) throw new Error('decision request insert conflicted but no open request was found');
    if (row.approvals_required !== input.approvalsRequired || row.connector !== input.connector
        || row.memo_hash !== input.review.memoHash || row.policy_score_hash !== input.review.policyScoreHash) {
      throw new DecisionError(
        DecisionSubReason.CLOSED,
        409,
        'An open decision request for this action exists with a different connector, approval requirement, memo or policy score',
      );
    }
    // The open request belongs to the agent and grant it names: answering it
    // to a platform asking for another agent would hand that agent's approval
    // link to the wrong requester.
    if (input.bindAgent === true
        && (row.agent_id !== (input.agentId ?? null) || row.grant_id !== (input.grantId ?? null))) {
      throw new DecisionError(
        DecisionSubReason.WRONG_AGENT,
        409,
        'An open decision request for this action and case version was made for another agent or grant; cancel it before asking again',
      );
    }
    return { request: row, created: false };
  }) as Promise<{ request: DecisionRequestRow; created: boolean }>;
}

export async function getDecisionRequest(
  sql: Sql,
  developerId: string,
  requestId: string,
): Promise<{ request: DecisionRequestRow; grants: DecisionGrantRow[] } | null> {
  const rows = await sql<DecisionRequestRow[]>`
    SELECT * FROM decision_requests WHERE id = ${requestId} AND developer_id = ${developerId}
  `;
  const request = rows[0];
  if (!request) return null;
  const grants = await sql<DecisionGrantRow[]>`
    SELECT * FROM decision_grants
    WHERE request_id = ${requestId} AND developer_id = ${developerId}
    ORDER BY approval_position
  `;
  return { request, grants };
}

/** The developer a request belongs to, for the sign-in page (no content). */
export async function requestDeveloper(sql: Sql, requestId: string): Promise<string | null> {
  const rows = await sql<{ developer_id: string }[]>`SELECT developer_id FROM decision_requests WHERE id = ${requestId}`;
  return rows[0]?.developer_id ?? null;
}

export async function cancelDecisionRequest(sql: Sql, developerId: string, requestId: string): Promise<DecisionRequestRow | null> {
  return sql.begin(async (raw) => {
    const t = tx(raw);
    const rows = await t<DecisionRequestRow[]>`
      UPDATE decision_requests SET status = 'cancelled', updated_at = NOW()
      WHERE id = ${requestId} AND developer_id = ${developerId} AND status IN ('pending', 'approved')
      RETURNING *
    `;
    const row = rows[0];
    if (!row) return null;
    const revoked = await t`
      UPDATE decision_grants SET revoked_at = NOW(), revoked_reason = 'cancelled'
      WHERE request_id = ${requestId} AND developer_id = ${developerId}
        AND consumed_at IS NULL AND revoked_at IS NULL
      RETURNING jti
    `;
    await appendDecisionAudit(t, {
      developerId,
      action: 'decision.cancelled',
      principalId: 'platform',
      agentId: row.agent_id,
      grantId: row.grant_id,
      metadata: { request_id: requestId, revoked_decision_grants: revoked.map((r) => r['jti']) },
    });
    return row;
  }) as Promise<DecisionRequestRow | null>;
}

// ── Approval (only from the approval page) ───────────────────────────────

export interface ApproveInput {
  session: ApproverSessionRow;
  requestId: string;
  /** The action hash embedded in the page the approver submitted. */
  actionHash: unknown;
  viewId: string;
  stepUp: StepUpPolicy;
  dwellPolicy: DwellPolicy;
}

export interface ApproveResult {
  token: string;
  claims: DecisionGrantClaims;
  request: DecisionRequestRow;
  approvalsReceived: number;
}

function refusalForStatus(status: DecisionRequestRow['status']): DecisionError {
  switch (status) {
    case 'superseded':
      return new DecisionError(DecisionSubReason.CASE_CHANGED, 409, 'The case changed after this decision was requested');
    case 'consumed':
      return new DecisionError(DecisionSubReason.CONSUMED, 409, 'This decision has already been used');
    default:
      return new DecisionError(DecisionSubReason.CLOSED, 409, `This decision request is ${status}`);
  }
}

export async function approveDecisionRequest(sql: Sql, input: ApproveInput): Promise<ApproveResult> {
  const session = input.session;
  return sql.begin(async (raw) => {
    const t = tx(raw);
    const now = new Date();
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const requests = await t<DecisionRequestRow[]>`
      SELECT * FROM decision_requests
      WHERE id = ${input.requestId} AND developer_id = ${session.developer_id}
      FOR UPDATE
    `;
    const request = requests[0];
    if (!request) throw new DecisionError(DecisionSubReason.UNKNOWN_GRANT, 404, 'Decision request not found');
    if (request.agent_id !== null || request.grant_id !== null) {
      await assertIssuanceOpen(t as unknown as TxSql, {
        developerId: session.developer_id,
        ...(request.agent_id !== null ? { agentIds: [request.agent_id] } : {}),
        ...(request.grant_id !== null ? { grantIds: [request.grant_id] } : {}),
      }, { path: 'decision_approve', inTransaction: true });
    }
    const live = await t<(ApproverSessionRow & { idp_acr_values?: string[] })[]>`
      SELECT s.*, i.acr_values AS idp_acr_values FROM decision_approver_sessions s
      JOIN decision_approver_idps i ON i.id = s.idp_id
      WHERE s.id = ${session.id} AND s.revoked_at IS NULL AND s.expires_at > NOW() AND i.status = 'active'
    `;
    if (!live[0]) throw new DecisionError(DecisionSubReason.STEP_UP_REQUIRED, 403, 'Your approver session has ended; sign in again');
    const idpAcrValues = Array.isArray(live[0].idp_acr_values) ? live[0].idp_acr_values : [];
    const effectiveStepUp: StepUpPolicy = idpAcrValues.length > 0
      ? { ...input.stepUp, acrValues: [...new Set([...input.stepUp.acrValues, ...idpAcrValues])] }
      : input.stepUp;
    assertStepUp(
      { ...(session.acr !== null ? { acr: session.acr } : {}), amr: session.amr, authTime: Math.floor(session.auth_time.getTime() / 1000) },
      nowSeconds,
      effectiveStepUp,
    );

    if (request.status !== 'pending') throw refusalForStatus(request.status);
    if (request.expires_at.getTime() <= now.getTime()) {
      throw new DecisionError(DecisionSubReason.EXPIRED, 410, 'This decision request has expired');
    }
    const current = await t<{ case_version: string }[]>`
      SELECT case_version FROM decision_cases WHERE developer_id = ${session.developer_id} AND case_id = ${request.case_id}
    `;
    if (!current[0] || current[0].case_version !== request.case_version) {
      throw new DecisionError(DecisionSubReason.CASE_CHANGED, 409, 'The case changed after this decision was requested');
    }
    if (typeof input.actionHash !== 'string' || input.actionHash !== request.action_hash) {
      throw new DecisionError(
        DecisionSubReason.ACTION_MISMATCH,
        409,
        'The action approved is not the action this request is for; reload the decision and review it again',
      );
    }

    const views = await t<{ rendered_at: Date; now: Date }[]>`
      UPDATE decision_page_views SET submitted_at = NOW()
      WHERE id = ${input.viewId} AND request_id = ${request.id} AND session_id = ${session.id}
        AND submitted_at IS NULL
      RETURNING rendered_at, NOW() AS now
    `;
    const view = views[0];
    if (!view) throw new DecisionError(DecisionSubReason.MALFORMED, 400, 'The approval page was not rendered for this session, or was already submitted');
    // Both timestamps come from the database clock.
    const dwellMs = serverDwellMs(view.rendered_at.getTime(), view.now.getTime(), input.dwellPolicy);

    const existing = await t<DecisionGrantRow[]>`
      SELECT * FROM decision_grants
      WHERE request_id = ${request.id}
      ORDER BY approval_position
      FOR UPDATE
    `;
    const sub = session.subject;
    const sameApprover = existing.find((g) => g.approver_sub === sub
      || (session.email_hash !== null && g.approver_email_hash !== null && g.approver_email_hash === session.email_hash));
    if (sameApprover) {
      throw new DecisionError(
        DecisionSubReason.SAME_APPROVER,
        409,
        'This decision needs a second approver; the same person cannot approve it twice',
      );
    }
    const position = existing.length + 1;
    if (position > request.approvals_required) throw new DecisionError(DecisionSubReason.CLOSED, 409, 'This decision request is already approved');
    const first = existing[0];

    let fourEyes: FourEyesClaim | undefined;
    if (request.approvals_required === 2) {
      fourEyes = position === 1
        ? { approvals_required: 2, position: 1 }
        : { approvals_required: 2, position: 2, first_jti: first!.jti, first_sub: first!.approver_sub };
    }
    const jti = newDecisionGrantId();
    const exp = decisionGrantExpiry(nowSeconds, request.expires_at.getTime());
    if (exp <= nowSeconds) throw new DecisionError(DecisionSubReason.EXPIRED, 410, 'This decision request has expired');
    const token = await signDecisionGrant({
      sub,
      jti,
      iat: nowSeconds,
      exp,
      dev: session.developer_id,
      idp: session.issuer,
      approver_auth: session.approver_auth,
      ...(session.acr !== null ? { acr: session.acr } : {}),
      amr: session.amr,
      auth_time: Math.floor(session.auth_time.getTime() / 1000),
      action: request.action,
      action_hash: request.action_hash,
      connector: request.connector,
      case_version: request.case_version,
      dwell_ms: dwellMs,
      dwell_source: 'server',
      decision_request: request.id,
      memo_hash: request.memo_hash,
      policy_score_hash: request.policy_score_hash,
      ...(request.memo_ref !== null ? { memo_ref: request.memo_ref } : {}),
      ...(request.policy_score_ref !== null ? { policy_score_ref: request.policy_score_ref } : {}),
      ...(fourEyes !== undefined ? { four_eyes: fourEyes } : {}),
    });
    const claims = await verifyDecisionGrantSignature(token);

    try {
      await t`SAVEPOINT decision_grant_insert`;
      await t`
        INSERT INTO decision_grants
          (jti, developer_id, request_id, session_id, approver_sub, approver_email_hash, approver_auth, dwell_ms, dwell_source,
           case_id, case_version, action_hash, approval_position, first_jti, claims, issued_at, expires_at)
        VALUES (${jti}, ${session.developer_id}, ${request.id}, ${session.id}, ${sub}, ${session.email_hash}, ${session.approver_auth},
                ${dwellMs}, 'server', ${request.case_id}, ${request.case_version}, ${request.action_hash}, ${position}, ${first?.jti ?? null},
                ${t.json(claims as unknown as postgres.JSONValue)}, ${new Date(nowSeconds * 1000)}, ${new Date(exp * 1000)})
      `;
      await t`RELEASE SAVEPOINT decision_grant_insert`;
    } catch (err) {
      if (isUniqueViolation(err)) {
        const constraint = (err as { constraint_name?: string }).constraint_name ?? '';
        throw constraint.includes('approver_sub')
          ? new DecisionError(DecisionSubReason.SAME_APPROVER, 409, 'The same person cannot approve this decision twice')
          : new DecisionError(DecisionSubReason.CLOSED, 409, 'This decision request was approved concurrently');
      }
      throw err;
    }
    let updated = request;
    if (position === request.approvals_required) {
      const rows = await t<DecisionRequestRow[]>`
        UPDATE decision_requests SET status = 'approved', updated_at = NOW()
        WHERE id = ${request.id} RETURNING *
      `;
      updated = rows[0] ?? request;
    }
    await appendDecisionAudit(t, {
      developerId: session.developer_id,
      action: 'decision.approved',
      principalId: sub,
      agentId: request.agent_id,
      grantId: request.grant_id,
      metadata: {
        request_id: request.id,
        jti,
        approver: { sub, idp: session.issuer, idp_id: session.idp_id, session_id: session.id, email_hash: session.email_hash },
        approver_auth: session.approver_auth,
        acr: session.acr,
        amr: session.amr,
        auth_time: claims.auth_time,
        dwell_ms: dwellMs,
        dwell_source: 'server',
        action: request.action,
        action_hash: request.action_hash,
        connector: request.connector,
        case_version: request.case_version,
        memo_hash: request.memo_hash,
        policy_score_hash: request.policy_score_hash,
        approval_position: position,
        approvals_required: request.approvals_required,
        ...(first ? { first_jti: first.jti } : {}),
        expires_at: new Date(exp * 1000).toISOString(),
      },
    });
    return { token, claims, request: updated, approvalsReceived: position };
  }) as Promise<ApproveResult>;
}

// ── The requesting agent ─────────────────────────────────────────────────

/**
 * The agent and grant a caller acts for: `agentDid` (the agent's DID),
 * `agentId` (its Grantex agent id) and `grantId`. Where this service checks
 * them against a request, they come from the agent's grant token, which it
 * verified itself (`calling-agent.ts`): when it releases decision grants, and
 * when presented grants are consumed with `DECISION_GRANT_AGENT_BINDING`. The
 * same members sent in a consumption body are only what the caller claims.
 */
export interface DecisionRequester {
  agentId?: string;
  agentDid?: string;
  grantId?: string;
}

/**
 * Whether `did` is the DID of the agent a decision request names. A request
 * names its agent by Grantex agent id; an enforcer reports the DID its grant
 * token carries, so the two are matched through the developer's own agent
 * record (agents.did is unique).
 */
async function isDidOfAgent(sql: Sql, developerId: string, agentId: string, did: string): Promise<boolean> {
  const rows = await sql<{ did: string }[]>`
    SELECT did FROM agents WHERE developer_id = ${developerId} AND id = ${agentId}
  `;
  return rows.some((row) => row.did === did);
}

/**
 * Refuses (`wrong_agent`, 403) unless `requester` is the agent and grant a
 * decision request names. A request that names an agent, a grant or both
 * belongs to that agent: a requester that does not say which agent or grant it
 * acts for is refused like one that names another, since it has not shown it
 * is the requester. Every agent reference given (`agentId`, `agentDid`) must be
 * the named agent. A request that names neither is not checked here; each
 * caller decides what an unbound request allows.
 */
export async function assertRequester(sql: Sql, request: DecisionRequestRow, requester: DecisionRequester): Promise<void> {
  if (request.agent_id !== null) {
    if (requester.agentId === undefined && requester.agentDid === undefined) {
      throw refuse(DecisionSubReason.WRONG_AGENT, 'This decision was requested for an agent; the caller did not say which agent it acts for', 403);
    }
    if (requester.agentId !== undefined && requester.agentId !== request.agent_id) {
      throw refuse(DecisionSubReason.WRONG_AGENT, 'This decision was requested for another agent', 403);
    }
    if (requester.agentDid !== undefined && !(await isDidOfAgent(sql, request.developer_id, request.agent_id, requester.agentDid))) {
      throw refuse(DecisionSubReason.WRONG_AGENT, 'This decision was requested for another agent', 403);
    }
  }
  if (request.grant_id !== null) {
    if (requester.grantId === undefined) {
      throw refuse(DecisionSubReason.WRONG_AGENT, 'This decision was requested under a grant; the caller did not say which grant it acts under', 403);
    }
    if (requester.grantId !== request.grant_id) {
      throw refuse(DecisionSubReason.WRONG_AGENT, 'This decision was requested under another grant', 403);
    }
  }
}

/**
 * With `DECISION_GRANT_AGENT_BINDING`: the agent and grant presented decision
 * grants are consumed for, as the consumption records them, or a refusal
 * (`wrong_agent`, 403). The agent is the one `input.callingAgent` established
 * from its grant token; the body's `agentId`, `agentDid` and `grantId` never
 * name it, they are only compared with it.
 *
 * - A grant token that was presented and is not live (unverifiable, expired,
 *   revoked, another developer's, unknown) refuses the consumption whatever
 *   the request names, as it refuses the release of the grants.
 * - Without a grant token no agent is established. A request that names an
 *   agent or a grant is then refused, since only its agent's credential
 *   shows the caller is the requester. A request that names neither is
 *   consumed as before: `assertRequester` never required an agent for it, and
 *   the binding does not start refusing it. The body's agent members are
 *   unverified there, so they are not recorded as the consuming agent.
 * - With a live grant token, each of `agentDid`, `grantId` and `agentId` the
 *   body gives must be that token's agent and grant (an `agentId` is matched
 *   through the developer's registered agent), and the request is then
 *   checked against the token's agent and grant (`assertRequester`).
 */
async function bindingRequester(t: Sql, request: DecisionRequestRow, input: ConsumePresentedInput): Promise<DecisionRequester> {
  const agent: CallingAgent = input.callingAgent ?? NO_GRANT_TOKEN;
  if (!agent.verified) {
    if (agent.tokenCheck !== 'missing') throw notLiveGrantToken(agent.tokenCheck);
    if (request.agent_id !== null || request.grant_id !== null) {
      throw refuse(
        DecisionSubReason.WRONG_AGENT,
        "This decision was requested for an agent; it is consumed only with that agent's grant token (grantToken)",
        403,
      );
    }
    return {};
  }
  if (input.agentDid !== undefined && input.agentDid !== agent.agentDid) {
    throw refuse(DecisionSubReason.WRONG_AGENT, 'agentDid is not the agent of the presented grant token', 403);
  }
  if (input.grantId !== undefined && input.grantId !== agent.grantId) {
    throw refuse(DecisionSubReason.WRONG_AGENT, 'grantId is not the grant of the presented grant token', 403);
  }
  if (input.agentId !== undefined && !(await isDidOfAgent(t, input.developerId, input.agentId, agent.agentDid))) {
    throw refuse(DecisionSubReason.WRONG_AGENT, 'agentId is not the agent of the presented grant token', 403);
  }
  const verified: DecisionRequester = { agentDid: agent.agentDid, grantId: agent.grantId };
  await assertRequester(t, request, verified);
  return { ...(input.agentId !== undefined ? { agentId: input.agentId } : {}), ...verified };
}

// ── Consumption ──────────────────────────────────────────────────────────
//
// A decision is consumed in one of two ways, each with its own function and
// its own endpoint, so no value a caller sends chooses between them:
//
// - `consumePresentedDecisionGrants` spends the decision grants presented
//   with the call, after verifying their signatures
//   (`POST /v1/decisions/consume`);
// - `consumePlatformDecisionRequest` spends the grants of a request that
//   names no agent, by the request's id
//   (`POST /v1/decisions/requests/:id/consume`).
//
// Both end in `spendDecisionGrants`: the checks common to every consumption,
// made on the locked grant rows, then the consumption and its audit entry,
// in the transaction the caller began.

/**
 * The decision grants presented for one action (`POST /v1/decisions/consume`).
 * `agentId`, `agentDid` and `grantId` are the body's members: what the caller
 * says it acts for.
 */
export interface ConsumePresentedInput extends DecisionRequester {
  developerId: string;
  /** The decision grants presented with the call: one, or two for four eyes. */
  tokens: unknown;
  /** The action the caller is about to perform. */
  action: unknown;
  caseVersion: unknown;
  /**
   * `DECISION_GRANT_AGENT_BINDING`. On, the grants are consumed for
   * `callingAgent`, the agent established from its grant token, and the
   * grants of a request that names an agent or a grant only for that agent
   * and grant (`wrong_agent`); see `bindingRequester`. Off, `agentId` and
   * `grantId` are recorded, not compared, and `callingAgent` is not read.
   */
  bindAgent?: boolean;
  /**
   * With `bindAgent`: the agent the route established from the grant token
   * presented with the call (`calling-agent.ts`). Absent means no token was
   * presented.
   */
  callingAgent?: CallingAgent;
}

/** A platform's own decision, consumed by request id (`POST /v1/decisions/requests/:id/consume`). */
export interface ConsumePlatformRequestInput {
  developerId: string;
  /**
   * The id of a decision request that names no agent: the platform consumes
   * that request's grants without ever holding them.
   */
  requestId: string;
  /** The action the caller is about to perform. */
  action: unknown;
  caseVersion: unknown;
}

export interface ConsumeResult {
  requestId: string;
  jtis: string[];
  /**
   * One entry per consumed grant, each naming the grant it came from. `jtis`
   * carries the same identifiers without the approvers; a platform recording
   * who decided needs the pair, and must not have to assume that two separate
   * arrays line up.
   */
  approvers: { sub: string; approver_auth: string; dwell_ms: number; dwell_source: string; jti: string }[];
  actionHash: string;
}

function refuse(subReason: DecisionSubReason, message: string, status = 409): DecisionError {
  return new DecisionError(subReason, status, message);
}

/** Why a request with no grant at all cannot be consumed by its id. */
function refusalWithoutGrants(request: DecisionRequestRow, now: Date): DecisionError {
  if (request.status === 'superseded') return refuse(DecisionSubReason.CASE_CHANGED, 'The case changed after this decision was requested');
  if (request.status === 'cancelled') return refuse(DecisionSubReason.REVOKED, 'The decision request was cancelled');
  if (request.expires_at.getTime() <= now.getTime()) return refuse(DecisionSubReason.EXPIRED, 'This decision request has expired');
  return refuse(DecisionSubReason.UNKNOWN_GRANT, 'No decision grant has been minted for this request yet');
}

/** The action and case version a consumption is checked against. */
interface ConsumptionTarget {
  expected: DecisionAction;
  expectedHash: string;
  caseVersion: string;
}

/** The action and case version sent with a consumption, or `malformed` (400). */
function consumptionTarget(action: unknown, caseVersion: unknown): ConsumptionTarget {
  let expected: DecisionAction;
  let expectedHash: string;
  try {
    expectedHash = computeActionHash(action as DecisionAction);
    expected = action as DecisionAction;
  } catch {
    throw refuse(DecisionSubReason.MALFORMED, 'action is not a valid semantic action', 400);
  }
  if (typeof caseVersion !== 'string' || caseVersion.length === 0) {
    throw refuse(DecisionSubReason.MALFORMED, 'caseVersion is required', 400);
  }
  return { expected, expectedHash, caseVersion };
}

/** Locks one of the developer's decision requests: the first lock a consumption takes. */
async function lockDecisionRequest(t: Sql, developerId: string, requestId: string): Promise<DecisionRequestRow | undefined> {
  const requests = await t<DecisionRequestRow[]>`
    SELECT * FROM decision_requests
    WHERE id = ${requestId} AND developer_id = ${developerId}
    FOR UPDATE
  `;
  return requests[0];
}

/** The locked grant rows a consumption spends, and what it records about them. */
interface GrantsToSpend {
  developerId: string;
  /** The decision request, locked. */
  request: DecisionRequestRow;
  /** The grants being spent, as the service issued them, locked, in approval order. */
  rows: DecisionGrantRow[];
  /** The same grants' jtis, in the order the answer and the audit entry list them. */
  jtis: string[];
  target: ConsumptionTarget;
  /** The agent and grant recorded; the request's own where not given. */
  requester: DecisionRequester;
  /** When the transaction began. */
  now: Date;
  /** The refusal message when a four-eyes decision is spent with one grant. */
  fourEyesIncomplete: string;
  /** Added to the metadata of the `decision.consumed` audit entry. */
  auditMetadata: Record<string, unknown>;
}

/**
 * The checks every consumption makes on the grant rows it has locked, then the
 * consumption and its audit entry, in the caller's transaction. Both ways of
 * consuming end here, so neither can skip or reorder a check. Order of checks:
 * what the grant is for, then whether it is still usable.
 */
async function spendDecisionGrants(t: Sql, spend: GrantsToSpend): Promise<ConsumeResult> {
  const { developerId, request, rows, jtis, target, requester, now } = spend;
  const nowSeconds = Math.floor(now.getTime() / 1000);
  for (const row of rows) {
    if (row.case_id !== target.expected.case_id) throw refuse(DecisionSubReason.WRONG_CASE, 'The decision grant is for another case');
  }
  for (const row of rows) {
    if (row.action_hash !== target.expectedHash) throw refuse(DecisionSubReason.ACTION_MISMATCH, 'The decision grant approves a different action');
  }
  for (const row of rows) {
    if (row.consumed_at !== null) throw refuse(DecisionSubReason.CONSUMED, 'The decision grant has already been used');
  }
  for (const row of rows) {
    if (row.revoked_at !== null) {
      throw row.revoked_reason === 'case_changed'
        ? refuse(DecisionSubReason.CASE_CHANGED, 'The case changed after the decision was approved')
        : refuse(DecisionSubReason.REVOKED, 'The decision grant has been revoked');
    }
  }
  for (const row of rows) {
    if (row.expires_at.getTime() <= now.getTime()) throw refuse(DecisionSubReason.EXPIRED, 'The decision grant has expired');
  }
  const current = await t<{ case_version: string }[]>`
    SELECT case_version FROM decision_cases WHERE developer_id = ${developerId} AND case_id = ${request.case_id}
  `;
  for (const row of rows) {
    if (row.case_version !== target.caseVersion || current[0]?.case_version !== row.case_version) {
      throw refuse(DecisionSubReason.CASE_CHANGED, 'The case changed after the decision was approved');
    }
  }
  if (request.status === 'superseded') throw refuse(DecisionSubReason.CASE_CHANGED, 'The case changed after the decision was approved');
  if (request.status === 'cancelled') throw refuse(DecisionSubReason.REVOKED, 'The decision request was cancelled');

  if (rows.length < request.approvals_required) {
    throw refuse(DecisionSubReason.FOUR_EYES_INCOMPLETE, spend.fourEyesIncomplete);
  }
  if (rows.length > request.approvals_required) {
    throw refuse(DecisionSubReason.MALFORMED, 'More decision grants were presented than this decision needs', 400);
  }
  if (rows.length === 2) {
    const [a, b] = rows as unknown as [DecisionGrantRow, DecisionGrantRow];
    if (a.approver_sub === b.approver_sub
        || (a.approver_email_hash !== null && a.approver_email_hash === b.approver_email_hash)) {
      throw refuse(DecisionSubReason.SAME_APPROVER, 'Both decision grants were approved by the same person');
    }
    if (a.approval_position !== 1 || b.approval_position !== 2 || b.first_jti !== a.jti) {
      throw refuse(DecisionSubReason.MALFORMED, 'The second approval does not reference the first', 400);
    }
  }

  const consumed = await t<{ jti: string }[]>`
    UPDATE decision_grants SET consumed_at = NOW()
    WHERE jti = ANY(${jtis}) AND developer_id = ${developerId}
      AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()
    RETURNING jti
  `;
  if (consumed.length !== jtis.length) {
    // Unreachable while the rows are locked; kept so a change to the locking
    // can never turn into a partial consumption.
    throw refuse(DecisionSubReason.CONSUMED, 'The decision grant has already been used');
  }
  await t`UPDATE decision_requests SET status = 'consumed', updated_at = NOW() WHERE id = ${request.id}`;
  await appendDecisionAudit(t, {
    developerId,
    action: 'decision.consumed',
    principalId: rows[rows.length - 1]!.approver_sub,
    agentId: requester.agentId ?? request.agent_id,
    ...(requester.agentDid !== undefined ? { agentDid: requester.agentDid } : {}),
    grantId: requester.grantId ?? request.grant_id,
    metadata: {
      request_id: request.id,
      jtis,
      action: request.action,
      action_hash: request.action_hash,
      case_version: target.caseVersion,
      approvers: rows.map((r) => ({ sub: r.approver_sub, approver_auth: r.approver_auth, dwell_ms: r.dwell_ms, dwell_source: r.dwell_source, jti: r.jti })),
      consumed_at_epoch: nowSeconds,
      ...spend.auditMetadata,
    },
  });
  return {
    requestId: request.id,
    jtis,
    approvers: rows.map((r) => ({ sub: r.approver_sub, approver_auth: r.approver_auth, dwell_ms: r.dwell_ms, dwell_source: r.dwell_source, jti: r.jti })),
    actionHash: request.action_hash,
  };
}

/**
 * Verifies and atomically consumes the decision grants presented for one
 * action: one grant, or two with different approvers when the request needs
 * four eyes. Either every grant is consumed or none is.
 *
 * Invariant: a presented token comes from outside the service, so each one's
 * signature is verified, and each must be, claim for claim, a grant row the
 * service issued to this developer, before `spendDecisionGrants` checks and
 * spends those rows. With `bindAgent`, the grants of a request that names an
 * agent or a grant are consumed only for that agent and grant, established
 * from the agent's grant token (`wrong_agent`). This function never consumes
 * by request id; a platform's own request is consumed by
 * `consumePlatformDecisionRequest`.
 */
export async function consumePresentedDecisionGrants(sql: Sql, input: ConsumePresentedInput): Promise<ConsumeResult> {
  if (!Array.isArray(input.tokens) || input.tokens.length < 1 || input.tokens.length > 2) {
    throw refuse(DecisionSubReason.MALFORMED, 'decisionGrants must be an array of one or two tokens', 400);
  }
  const target = consumptionTarget(input.action, input.caseVersion);

  const presented: DecisionGrantClaims[] = [];
  for (const token of input.tokens as unknown[]) {
    try {
      presented.push(await verifyDecisionGrantSignature(token as string));
    } catch (err) {
      if (err instanceof DecisionTokenError) throw refuse(DecisionSubReason.MALFORMED, err.message, 400);
      throw err;
    }
  }
  // A grant of another developer is indistinguishable from an unknown one.
  if (presented.some((c) => c.dev !== input.developerId)) {
    throw refuse(DecisionSubReason.UNKNOWN_GRANT, 'Decision grant not found');
  }
  const presentedJtis = presented.map((c) => c.jti);
  if (new Set(presentedJtis).size !== presentedJtis.length) {
    throw refuse(DecisionSubReason.SAME_APPROVER, 'The same decision grant was presented twice');
  }
  const requestIds = new Set(presented.map((c) => c.decision_request));
  if (requestIds.size !== 1) {
    throw refuse(DecisionSubReason.ACTION_MISMATCH, 'The decision grants belong to different decisions');
  }
  const requestId = presented[0]!.decision_request;

  return sql.begin(async (raw) => {
    const t = tx(raw);
    const now = new Date();
    const request = await lockDecisionRequest(t, input.developerId, requestId);
    if (!request) throw refuse(DecisionSubReason.UNKNOWN_GRANT, 'Decision grant not found');
    // Who may spend the decision is settled before any stored state of its
    // grants is examined, so a caller that is not the requesting agent learns
    // nothing more about them. With the binding the agent recorded is the one
    // its grant token established; without it, what the body says, as before
    // the binding existed.
    const requester: DecisionRequester = input.bindAgent === true ? await bindingRequester(t, request, input) : input;
    const rows = await t<DecisionGrantRow[]>`
      SELECT * FROM decision_grants
      WHERE jti = ANY(${presentedJtis}) AND developer_id = ${input.developerId}
      ORDER BY approval_position
      FOR UPDATE
    `;
    if (rows.length !== presented.length) throw refuse(DecisionSubReason.UNKNOWN_GRANT, 'Decision grant not found');
    for (const token of presented) {
      const row = rows.find((r) => r.jti === token.jti)!;
      if (canonicalize(row.claims) !== canonicalize(token)) {
        throw refuse(DecisionSubReason.MALFORMED, 'Decision grant does not match the grant that was issued', 400);
      }
    }
    return spendDecisionGrants(t, {
      developerId: input.developerId,
      request,
      rows,
      // Presentation order.
      jtis: presentedJtis,
      target,
      requester,
      now,
      fourEyesIncomplete: 'This decision needs two approvals from different people; present both decision grants',
      auditMetadata: {},
    });
  }) as Promise<ConsumeResult>;
}

/**
 * Atomically consumes, for one action, the grants of a decision request that
 * names no agent, by the request's id: the platform that asked for the
 * decision spends it without ever holding its grants. Either every grant is
 * consumed or none is.
 *
 * Invariant: nothing is presented, so there is no signature to verify. The
 * grants spent are the service's own rows, read under lock by request id and
 * developer, and `spendDecisionGrants` holds them to the same checks as
 * presented grants. That is safe only because a request that names an agent
 * or a grant is refused (`wrong_agent`) first, in both states of
 * `DECISION_GRANT_AGENT_BINDING` and before any of its grants is read: such a
 * decision is spent only with the grants its agent presents
 * (`consumePresentedDecisionGrants`), never by the developer API key alone.
 */
export async function consumePlatformDecisionRequest(sql: Sql, input: ConsumePlatformRequestInput): Promise<ConsumeResult> {
  const requestId = input.requestId;
  if (!isDecisionRequestId(requestId)) {
    throw refuse(DecisionSubReason.UNKNOWN_GRANT, 'Decision request not found', 404);
  }
  const target = consumptionTarget(input.action, input.caseVersion);

  return sql.begin(async (raw) => {
    const t = tx(raw);
    const now = new Date();
    const request = await lockDecisionRequest(t, input.developerId, requestId);
    if (!request) throw refuse(DecisionSubReason.UNKNOWN_GRANT, 'Decision request not found', 404);
    // Who may spend the decision is settled before any stored state of its
    // grants is examined. A decision an agent asked for is spent only with the
    // grants that agent presents: consuming it by request id would let the
    // developer API key alone spend it.
    if (request.agent_id !== null || request.grant_id !== null) {
      throw refuse(
        DecisionSubReason.WRONG_AGENT,
        'This decision was requested for an agent; it is consumed only with the decision grants that agent presents',
        403,
      );
    }
    const rows = await t<DecisionGrantRow[]>`
      SELECT * FROM decision_grants
      WHERE request_id = ${request.id} AND developer_id = ${input.developerId}
      ORDER BY approval_position
      FOR UPDATE
    `;
    if (rows.length === 0) throw refusalWithoutGrants(request, now);
    return spendDecisionGrants(t, {
      developerId: input.developerId,
      request,
      rows,
      // Approval order.
      jtis: rows.map((r) => r.jti),
      target,
      requester: {},
      now,
      fourEyesIncomplete: 'This decision needs two approvals from different people',
      auditMetadata: { consumed_by: 'decision_request' },
    });
  }) as Promise<ConsumeResult>;
}

/** What a refused consumption is recorded with (`auditConsumeRefusal`). */
export interface ConsumeAttempt extends DecisionRequester {
  jtis: string[];
  action: unknown;
  caseVersion: unknown;
  requestId?: unknown;
  /**
   * With `DECISION_GRANT_AGENT_BINDING`, when no agent was established from a
   * grant token: `missing`, or why the token presented is not live.
   */
  tokenCheck?: string;
  /**
   * With `DECISION_GRANT_AGENT_BINDING`, the body's agent members, which are
   * then only claims: recorded apart from the agent the token established.
   */
  claimed?: DecisionRequester;
}

/**
 * Records a refused consumption in its own transaction, with what was
 * attempted: the action and its hash when the action was valid, the case
 * version, the jtis of grants whose signature verified, and the agent and
 * grant (with the binding, the ones a grant token established, why none was,
 * and what the body claimed). Throws if the entry cannot be written; the
 * caller must then fail the request.
 */
export async function auditConsumeRefusal(
  sql: Sql,
  developerId: string,
  subReason: string,
  attempt: ConsumeAttempt,
): Promise<void> {
  let action: DecisionAction | undefined;
  let actionHash: string | undefined;
  try {
    actionHash = computeActionHash(attempt.action as DecisionAction);
    action = attempt.action as DecisionAction;
  } catch {
    // Invalid actions are recorded as such.
  }
  await sql.begin(async (raw) => {
    await appendDecisionAudit(tx(raw), {
      developerId,
      action: 'decision.consume_refused',
      principalId: 'platform',
      status: 'blocked',
      agentId: attempt.agentId ?? null,
      agentDid: attempt.agentDid ?? null,
      grantId: attempt.grantId ?? null,
      metadata: {
        sub_reason: subReason,
        jtis: attempt.jtis,
        ...(action !== undefined ? { action, action_hash: actionHash } : { action_valid: false }),
        ...(typeof attempt.caseVersion === 'string' && attempt.caseVersion.length <= 128 ? { case_version: attempt.caseVersion } : {}),
        ...(isDecisionRequestId(attempt.requestId) ? { request_id: attempt.requestId } : {}),
        ...(attempt.tokenCheck !== undefined ? { token_check: attempt.tokenCheck } : {}),
        ...(attempt.claimed?.agentId !== undefined ? { claimed_agent_id: attempt.claimed.agentId } : {}),
        ...(attempt.claimed?.agentDid !== undefined ? { claimed_agent_did: attempt.claimed.agentDid } : {}),
        ...(attempt.claimed?.grantId !== undefined ? { claimed_grant_id: attempt.claimed.grantId } : {}),
      },
    });
  });
}

/** What happened when decision grants were asked for with an agent's grant token. */
export type GrantRelease =
  | { released: true; jtis: string[]; actionHash: string }
  | { released: false; subReason: string; tokenCheck?: string };

/**
 * Records, in its own transaction, that a request's decision grants were
 * handed out to an agent (`decision.grants_released`) or refused to a caller
 * (`decision.release_refused`), like consumption and its refusals: the
 * request, the agent it names, and the agent DID and grant of the presented
 * grant token when that token verified. Throws if the entry cannot be
 * written; the caller must then release nothing.
 */
export async function auditGrantRelease(
  sql: Sql,
  developerId: string,
  request: DecisionRequestRow,
  requester: { agentDid?: string; grantId?: string },
  outcome: GrantRelease,
): Promise<void> {
  await sql.begin(async (raw) => {
    await appendDecisionAudit(tx(raw), {
      developerId,
      action: outcome.released ? 'decision.grants_released' : 'decision.release_refused',
      principalId: 'platform',
      status: outcome.released ? 'success' : 'blocked',
      agentId: request.agent_id,
      agentDid: requester.agentDid ?? null,
      grantId: requester.grantId ?? null,
      metadata: {
        request_id: request.id,
        ...(request.grant_id !== null ? { requested_grant_id: request.grant_id } : {}),
        ...(outcome.released
          ? { jtis: outcome.jtis, action_hash: outcome.actionHash }
          : { sub_reason: outcome.subReason, ...(outcome.tokenCheck !== undefined ? { token_check: outcome.tokenCheck } : {}) }),
      },
    });
  });
}

// ── Page views ───────────────────────────────────────────────────────────

export async function createPageView(sql: Sql, requestId: string, sessionId: string): Promise<string> {
  const id = newPageViewId();
  await sql`INSERT INTO decision_page_views (id, request_id, session_id) VALUES (${id}, ${requestId}, ${sessionId})`;
  return id;
}
