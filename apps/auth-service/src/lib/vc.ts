/**
 * W3C Verifiable Credentials (VC-JWT) issuance, verification, and StatusList2021.
 *
 * Uses the platform signing key from crypto.ts. VC-JWTs follow W3C VC Data
 * Model v2.0 with the JWT encoding specified in the VC-JWT specification.
 */

import { SignJWT, jwtVerify, decodeJwt } from 'jose';
import type postgres from 'postgres';
import { gzipSync, gunzipSync } from 'node:zlib';
import { getSql, type TxSql, queries } from '../db/client.js';
import { getKeyPair } from './crypto.js';
import { resolvePlatformVerificationKey, SIGNING_ALGORITHMS } from './signing-keys.js';
import { newVerifiableCredentialId, newStatusListId } from './ids.js';
import { config } from '../config.js';
import {
  verifyPortableWebAuthnEvidence,
  type WebAuthnAssertionEvidence,
} from './webauthn-evidence.js';

// ── Types ───────────────────────────────────────────────────────────────────

export interface IssueVCParams {
  grantId: string;
  agentDid: string;
  principalId: string;
  developerId: string;
  scopes: string[];
  expiresAt: Date;
  delegationDepth?: number;
  fidoEvidence?: WebAuthnAssertionEvidence;
}

export interface VCPayload {
  iss: string;
  sub: string;
  iat: number;
  exp: number;
  jti: string;
  vc: {
    '@context': string[];
    type: string[];
    credentialSubject: Record<string, unknown>;
    credentialStatus?: Record<string, unknown>;
    evidence?: Record<string, unknown>[];
  };
}

export interface VerifyVCResult {
  valid: boolean;
  vcId?: string;
  payload?: VCPayload;
  revoked?: boolean;
  expired?: boolean;
  error?: string;
  webauthnVerified?: boolean;
}

// ── StatusList2021 helpers ──────────────────────────────────────────────────

const STATUS_LIST_SIZE = 131072; // bits
const STATUS_LIST_BYTES = Math.ceil(STATUS_LIST_SIZE / 8); // 16384

function createEmptyBitstring(): Buffer {
  return Buffer.alloc(STATUS_LIST_BYTES, 0);
}

function encodeBitstring(bitstring: Buffer): string {
  const compressed = gzipSync(bitstring);
  return compressed.toString('base64url');
}

function decodeBitstring(encoded: string): Buffer {
  const compressed = Buffer.from(encoded, 'base64url');
  return Buffer.from(gunzipSync(compressed));
}

function setBit(bitstring: Buffer, index: number): void {
  const byteIndex = Math.floor(index / 8);
  const bitIndex = 7 - (index % 8); // MSB-first
  // Out-of-range writes on a Buffer are silently discarded by Node, which would
  // turn "credential revoked" into a no-op that still reports success.
  if (!Number.isInteger(index) || byteIndex < 0 || byteIndex >= bitstring.length) {
    throw new RangeError(`Status list index ${index} is outside the list capacity`);
  }
  bitstring[byteIndex]! |= 1 << bitIndex;
}

function getBit(bitstring: Buffer, index: number): boolean {
  const byteIndex = Math.floor(index / 8);
  const bitIndex = 7 - (index % 8);
  if (!Number.isInteger(index) || byteIndex < 0 || byteIndex >= bitstring.length) {
    return false;
  }
  return ((bitstring[byteIndex]! >> bitIndex) & 1) === 1;
}

// ── StatusList management ───────────────────────────────────────────────────

export interface AllocatedStatusIndex {
  listId: string;
  index: number;
}

/**
 * Claim the next free revocation slot for a developer.
 *
 * The claim is a single UPDATE so that concurrent issuance cannot hand the same
 * index to two credentials — a read-then-increment pair does, and two
 * credentials sharing an index also share a revocation bit, so revoking either
 * one revokes both. Rolls onto a fresh list when the current one is full.
 */
export async function allocateStatusListIndex(
  developerId: string,
  tx?: TxSql,
): Promise<AllocatedStatusIndex> {
  const sql = tx ?? queries(getSql());

  const claimed = await claimIndexFromExistingList(sql, developerId);
  if (claimed) return claimed;

  // No list yet, or the newest one is full. Serialise creation per developer so
  // a burst of concurrent issuance produces one new list rather than N.
  const createList = async (locked: TxSql): Promise<AllocatedStatusIndex> => {
    await locked`SELECT pg_advisory_xact_lock(hashtextextended(${`vcsl:${developerId}`}, 0))`;

    const raced = await claimIndexFromExistingList(locked, developerId);
    if (raced) return raced;

    const listId = newStatusListId();
    const encoded = encodeBitstring(createEmptyBitstring());
    await locked`
      INSERT INTO vc_status_lists (id, developer_id, purpose, encoded_list, size, next_index)
      VALUES (${listId}, ${developerId}, 'revocation', ${encoded}, ${STATUS_LIST_SIZE}, 1)
    `;
    return { listId, index: 0 };
  };
  if (tx) return createList(tx);
  return await getSql().begin(async (locked) => createList(locked as unknown as TxSql));
}

async function claimIndexFromExistingList(
  sql: TxSql,
  developerId: string,
): Promise<AllocatedStatusIndex | null> {
  const rows = await sql`
    UPDATE vc_status_lists
    SET next_index = next_index + 1, updated_at = NOW()
    WHERE id = (
      SELECT id FROM vc_status_lists
      WHERE developer_id = ${developerId}
        AND purpose = 'revocation'
        AND next_index < size
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    )
    RETURNING id, next_index - 1 AS allocated_index
  `;

  const row = rows[0];
  if (!row) return null;
  return {
    listId: row['id'] as string,
    index: Number(row['allocated_index']),
  };
}

/**
 * The pool, if that is what this handle really is.
 *
 * Both the pool and a transaction handle run queries the same way, so these
 * helpers take the narrower type — a transaction handle, which cannot open a
 * transaction of its own. Only the code that genuinely needs to *start* one
 * asks, and only when it was handed the pool.
 */
function asPool(sql: TxSql): ReturnType<typeof postgres> | null {
  return typeof (sql as { begin?: unknown }).begin === 'function'
    ? (sql as unknown as ReturnType<typeof postgres>)
    : null;
}

/**
 * Set revocation bits on one list.
 *
 * `SELECT ... FOR UPDATE` is what makes this safe: the bitstring is gzipped
 * in a text column, so flipping a bit is a read-modify-write. Two
 * unsynchronised revocations would each decode the same snapshot and the
 * second write would discard the first one's bit, leaving a revoked
 * credential valid. The row lock is held until the surrounding transaction
 * commits, so the pair of statements is all that is needed.
 *
 * `sql` may be the pool or a transaction handle. A transaction handle has no
 * `begin` — postgres.js exposes `savepoint` instead — so opening a nested
 * transaction here threw `sql.begin is not a function` and rolled the
 * caller's whole cascade back, leaving the grant active. Inside a
 * transaction the statements therefore run directly, on the caller's
 * transaction, which is also what makes "the credential cannot outlive the
 * grant" true.
 */
async function setRevocationBits(
  sql: TxSql,
  listId: string,
  indices: number[],
): Promise<void> {
  if (indices.length === 0) return;

  const flip = async (tx: TxSql): Promise<void> => {
    const rows = await tx`
      SELECT encoded_list FROM vc_status_lists WHERE id = ${listId} FOR UPDATE
    `;
    const row = rows[0];
    if (!row) {
      throw new Error(`Status list ${listId} not found; cannot record revocation`);
    }

    const bitstring = decodeBitstring(row['encoded_list'] as string);
    for (const index of indices) {
      setBit(bitstring, index);
    }

    await tx`
      UPDATE vc_status_lists
      SET encoded_list = ${encodeBitstring(bitstring)}, updated_at = NOW()
      WHERE id = ${listId}
    `;
  };

  // `begin` exists on the pool and not on a transaction handle; that is the
  // only difference that matters here.
  const pool = asPool(sql);
  if (pool) {
    await pool.begin(async (tx) => flip(tx as unknown as TxSql));
  } else {
    await flip(sql);
  }
}

export { setRevocationBits };

// ── VC-JWT issuance ─────────────────────────────────────────────────────────

export async function issueAgentGrantVC(params: IssueVCParams, tx?: TxSql): Promise<{
  vcId: string;
  vcJwt: string;
  statusListIdx: number;
}> {
  const {
    grantId,
    agentDid,
    principalId,
    developerId,
    scopes,
    expiresAt,
    delegationDepth = 0,
    fidoEvidence,
  } = params;

  const vcId = newVerifiableCredentialId();
  const { privateKey, kid, alg } = getKeyPair();
  const domain = config.didWebDomain;
  const issuerDid = `did:web:${domain}`;

  // Claim a revocation slot (atomic; rolls onto a new list when one fills up)
  const { listId: statusListId, index: statusListIdx } =
    await allocateStatusListIndex(developerId, tx);
  const sql = tx ?? queries(getSql());

  // Build VC payload
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.floor(expiresAt.getTime() / 1000);

  const credentialSubject: Record<string, unknown> = {
    id: agentDid,
    type: 'AIAgent',
    principalId,
    developerId,
    grantId,
    scopes,
    delegationDepth,
  };

  const credentialStatus = {
    id: `${config.publicBaseUrl}/v1/credentials/status/${statusListId}#${statusListIdx}`,
    type: 'StatusList2021Entry',
    statusPurpose: 'revocation',
    statusListIndex: String(statusListIdx),
    statusListCredential: `${config.publicBaseUrl}/v1/credentials/status/${statusListId}`,
  };

  const evidence: Record<string, unknown>[] = [];
  if (fidoEvidence) {
    evidence.push({ ...fidoEvidence });
  }

  const vcClaim: VCPayload['vc'] = {
    '@context': [
      'https://www.w3.org/ns/credentials/v2',
      'https://grantex.dev/ns/credentials/v1',
    ],
    type: ['VerifiableCredential', 'AgentGrantCredential'],
    credentialSubject,
    credentialStatus,
    ...(evidence.length > 0 ? { evidence } : {}),
  };

  // Sign the VC-JWT
  const vcJwt = await new SignJWT({ vc: vcClaim })
    .setProtectedHeader({ alg, kid, typ: 'JWT' })
    .setIssuer(issuerDid)
    .setSubject(agentDid)
    .setJti(vcId)
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(privateKey);

  // Store in database
  await sql`
    INSERT INTO verifiable_credentials (
      id, grant_id, developer_id, principal_id, agent_did,
      credential_type, format, credential_jwt, status,
      status_list_id, status_list_idx, expires_at
    )
    VALUES (
      ${vcId}, ${grantId}, ${developerId}, ${principalId}, ${agentDid},
      'AgentGrantCredential', 'vc-jwt', ${vcJwt}, 'active',
      ${statusListId}, ${statusListIdx}, ${expiresAt}
    )
  `;

  return { vcId, vcJwt, statusListIdx };
}

// ── VC-JWT verification ─────────────────────────────────────────────────────

const VC_JWT_ALLOWED_TYPS = new Set(['JWT', 'vc+jwt', 'application/vc+jwt']);
const VC_ALLOWED_CREDENTIAL_TYPES = new Set(['AgentGrantCredential', 'AgentPassportCredential']);

export interface StatusListCheckResult {
  ok: boolean;
  revoked?: boolean;
  error?: string;
}

/**
 * Verify a StatusList2021Entry revocation bit.
 *
 * Always fails closed on malformed credentialStatus entries, out-of-range bit
 * indexes, corrupt bitstrings, or set revocation bits. When `requirePresent`
 * is true (used for SD-JWTs carrying a status entry and when
 * `VC_STRICT_REVOCATION_CHECK=true`), a missing status list row also fails
 * closed instead of assuming active.
 */
export async function checkCredentialStatusList(
  credentialStatus: unknown,
  options: { requirePresent?: boolean } = {},
): Promise<StatusListCheckResult> {
  if (credentialStatus === undefined || credentialStatus === null) {
    if (options.requirePresent) {
      return { ok: false, error: 'Missing credentialStatus' };
    }
    return { ok: true };
  }
  if (typeof credentialStatus !== 'object' || Array.isArray(credentialStatus)) {
    return { ok: false, error: 'Invalid credentialStatus entry' };
  }
  const statusObj = credentialStatus as Record<string, unknown>;
  const rawIdx = statusObj['statusListIndex'];
  if (typeof rawIdx !== 'string' || !/^\d+$/.test(rawIdx)) {
    return { ok: false, error: 'Invalid statusListIndex' };
  }
  const statusListIdx = Number(rawIdx);
  if (!Number.isSafeInteger(statusListIdx) || statusListIdx < 0) {
    return { ok: false, error: 'Invalid statusListIndex' };
  }

  const statusListUrl = statusObj['statusListCredential'];
  const listIdMatch = typeof statusListUrl === 'string'
    ? statusListUrl.match(/\/status\/([^/#?]+)/)
    : null;
  if (!listIdMatch) {
    return { ok: false, error: 'Invalid statusListCredential URL' };
  }

  const listId = listIdMatch[1]!;
  const sql = getSql();
  const listRows = await sql`
    SELECT encoded_list FROM vc_status_lists WHERE id = ${listId}
  `;

  if (!listRows[0]) {
    if (options.requirePresent) {
      return { ok: false, error: 'Credential status list unavailable' };
    }
    return { ok: true };
  }

  let bitstring: Buffer;
  try {
    bitstring = decodeBitstring(listRows[0]['encoded_list'] as string);
  } catch {
    return { ok: false, error: 'Corrupt credential status list' };
  }

  const byteIndex = Math.floor(statusListIdx / 8);
  if (byteIndex < 0 || byteIndex >= bitstring.length) {
    return { ok: false, error: 'Status list index out of range' };
  }

  if (getBit(bitstring, statusListIdx)) {
    return { ok: false, revoked: true, error: 'Credential has been revoked' };
  }
  return { ok: true };
}

export async function verifyAgentGrantVC(vcJwt: string): Promise<VerifyVCResult> {

  // Decode first to extract claims without full verification (for error reporting)
  let decoded: Record<string, unknown>;
  try {
    decoded = decodeJwt(vcJwt) as Record<string, unknown>;
  } catch {
    return { valid: false, error: 'Invalid JWT format' };
  }

  const vcId = decoded['jti'] as string | undefined;
  const vcIdFields = vcId !== undefined ? { vcId } : {};

  // Verify signature, issuer, and expiry
  let protectedHeader: { typ?: string };
  try {
    const verified = await jwtVerify(vcJwt, resolvePlatformVerificationKey, {
      issuer: `did:web:${config.didWebDomain}`,
      algorithms: [...SIGNING_ALGORITHMS],
    });
    protectedHeader = verified.protectedHeader;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    const message = err instanceof Error ? err.message : 'Verification failed';
    if (code === 'ERR_JWT_EXPIRED' || message.includes('"exp"') || message.includes('expired')) {
      return { valid: false, ...vcIdFields, expired: true, error: 'Credential expired' };
    }
    return { valid: false, ...vcIdFields, error: message };
  }

  // Reject tokens typed for other Grantex surfaces (e.g., stripped SD-JWTs
  // carrying `vc+sd-jwt`, grant tokens carrying `at+jwt`, session tokens).
  if (protectedHeader.typ !== undefined && !VC_JWT_ALLOWED_TYPS.has(protectedHeader.typ)) {
    return { valid: false, ...vcIdFields, error: 'Invalid credential typ header' };
  }

  // Check structure
  const vc = decoded['vc'] as Record<string, unknown> | undefined;
  if (!vc || typeof vc !== 'object' || Array.isArray(vc)) {
    return { valid: false, ...vcIdFields, error: 'Missing vc claim' };
  }
  const vcTypes = vc['type'];
  if (!Array.isArray(vcTypes)
      || !vcTypes.includes('VerifiableCredential')
      || !vcTypes.some((t) => typeof t === 'string' && VC_ALLOWED_CREDENTIAL_TYPES.has(t))) {
    return { valid: false, ...vcIdFields, error: 'Invalid credential type' };
  }

  let webauthnVerified = false;
  const evidence = vc['evidence'];
  if (evidence !== undefined) {
    if (!Array.isArray(evidence)) {
      return { valid: false, ...vcIdFields, error: 'Invalid credential evidence' };
    }
    for (const entry of evidence) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return { valid: false, ...vcIdFields, error: 'Invalid credential evidence' };
      }
      const assertion = entry as Record<string, unknown>;
      if (assertion['type'] !== 'GrantexWebAuthnAssertion') continue;
      if (webauthnVerified
          || typeof assertion['rpId'] !== 'string'
          || typeof assertion['origin'] !== 'string'
          || !await verifyPortableWebAuthnEvidence(assertion, {
            rpId: config.fidoRpId, origin: config.fidoOrigin,
          })) {
        return { valid: false, ...vcIdFields, error: 'Invalid WebAuthn assertion evidence' };
      }
      webauthnVerified = true;
    }
  }

  if (webauthnVerified && config.portableWebAuthnEvidenceStatusCheckEnabled) {
    const sql = getSql();
    const rows = await sql`
      SELECT c.status AS credential_status, g.status AS grant_status,
             g.parent_grant_id, g.developer_id
      FROM verifiable_credentials c
      JOIN grants g ON g.id = c.grant_id
        AND g.developer_id = c.developer_id
      WHERE c.id = ${vcId ?? ''}
        AND c.credential_jwt = ${vcJwt}
    `;
    if (!rows[0]) {
      return { valid: false, ...vcIdFields, error: 'Credential record unavailable' };
    }
    if (rows[0]['credential_status'] !== 'active' || rows[0]['grant_status'] !== 'active') {
      return { valid: false, ...vcIdFields, revoked: true, error: 'Credential grant has been revoked' };
    }
    const parentGrantId = rows[0]['parent_grant_id'] as string | null;
    if (parentGrantId) {
      const ancestors = await sql<{ status: string; parent_grant_id: string | null; cycle: boolean }[]>`
        WITH RECURSIVE ancestry AS (
          SELECT id, parent_grant_id, status, developer_id,
                 ARRAY[id] AS path, false AS cycle FROM grants
          WHERE id = ${parentGrantId} AND developer_id = ${rows[0]['developer_id'] as string}
          UNION ALL
          SELECT parent.id, parent.parent_grant_id, parent.status, parent.developer_id,
                 child.path || parent.id, parent.id = ANY(child.path)
          FROM grants parent
          JOIN ancestry child ON parent.id = child.parent_grant_id
            AND parent.developer_id = child.developer_id
          WHERE NOT child.cycle
        )
        SELECT status, parent_grant_id, cycle FROM ancestry
        ORDER BY cardinality(path) DESC
      `;
      if (ancestors.length === 0
          || ancestors[0]?.parent_grant_id !== null
          || ancestors.some((ancestor) => ancestor.status !== 'active' || ancestor.cycle)) {
        return { valid: false, ...vcIdFields, revoked: true, error: 'Credential ancestor grant has been revoked' };
      }
    }
  }

  // Check revocation via status list
  const statusCheck = await checkCredentialStatusList(vc['credentialStatus'], {
    requirePresent: config.vcStrictRevocationCheck,
  });
  if (!statusCheck.ok) {
    return {
      valid: false,
      ...vcIdFields,
      ...(statusCheck.revoked ? { revoked: true, payload: decoded as unknown as VCPayload } : {}),
      error: statusCheck.error ?? 'Credential status verification failed',
    };
  }

  return {
    valid: true,
    ...vcIdFields,
    payload: decoded as unknown as VCPayload,
    ...(webauthnVerified ? { webauthnVerified } : {}),
  };
}

// ── VC revocation ───────────────────────────────────────────────────────────

export async function revokeVCsByGrantIds(
  grantIds: string[],
  developerId: string,
  /**
   * Run inside the caller's transaction, so a credential cannot stay
   * verifiable after the grant behind it was revoked. Defaults to the pool.
   * Typed as a transaction handle on purpose: it is the caller's `tx`, and
   * nothing reached from here may open a transaction of its own.
   */
  tx?: TxSql,
): Promise<void> {
  if (grantIds.length === 0) return;

  // `queries()` is the one place that says the pool runs these same queries;
  // going around it with a cast is what this sweep is removing.
  const sql: TxSql = tx ?? queries(getSql());

  // Find all active VCs for these grants
  const vcRows = await sql`
    SELECT id, status_list_id, status_list_idx, credential_type FROM verifiable_credentials
    WHERE grant_id = ANY(${grantIds})
      AND developer_id = ${developerId}
      AND status = 'active'
  `;

  if (vcRows.length === 0) return;

  // Flip the status-list bits *before* marking the rows revoked. If the bit
  // write fails, the credential still reads as active everywhere rather than
  // being recorded as revoked while verifiers keep accepting it.
  const byList = new Map<string, number[]>();
  for (const row of vcRows) {
    const listId = row['status_list_id'] as string | null;
    const idx = Number(row['status_list_idx']);
    if (!listId || !Number.isInteger(idx)) continue;
    const indices = byList.get(listId);
    if (indices) indices.push(idx);
    else byList.set(listId, [idx]);
  }

  for (const [listId, indices] of byList) {
    await setRevocationBits(sql, listId, indices);
  }

  // Mark VCs as revoked
  const vcIds = vcRows.map((r) => r['id'] as string);
  await sql`
    UPDATE verifiable_credentials
    SET status = 'revoked', revoked_at = NOW()
    WHERE id = ANY(${vcIds})
  `;

  // Keep mpp_passports in sync when any revoked credential is an MPP passport.
  const passportIds = vcRows
    .filter((r) => r['credential_type'] === 'AgentPassportCredential')
    .map((r) => r['id'] as string);
  if (passportIds.length > 0) {
    await sql`
      UPDATE mpp_passports
      SET status = 'revoked', revoked_at = NOW()
      WHERE id = ANY(${passportIds})
        AND developer_id = ${developerId}
        AND status = 'active'
    `;
  }
}

// ── StatusList2021 credential builder ───────────────────────────────────────

export async function buildStatusListCredential(
  listId: string,
): Promise<Record<string, unknown> | null> {
  const sql = getSql();
  const rows = await sql`
    SELECT id, developer_id, encoded_list, purpose, size, updated_at
    FROM vc_status_lists WHERE id = ${listId}
  `;

  const list = rows[0];
  if (!list) return null;

  const domain = config.didWebDomain;
  const issuerDid = `did:web:${domain}`;

  return {
    '@context': [
      'https://www.w3.org/ns/credentials/v2',
      'https://w3id.org/vc/status-list/2021/v1',
    ],
    id: `${config.publicBaseUrl}/v1/credentials/status/${list['id'] as string}`,
    type: ['VerifiableCredential', 'StatusList2021Credential'],
    issuer: issuerDid,
    issued: (list['updated_at'] as Date).toISOString(),
    credentialSubject: {
      id: `${config.publicBaseUrl}/v1/credentials/status/${list['id'] as string}#list`,
      type: 'StatusList2021',
      statusPurpose: list['purpose'] as string,
      encodedList: list['encoded_list'] as string,
    },
  };
}
