// SPDX-License-Identifier: LicenseRef-Orchestrum-Personal-Use-1.0
/**
 * Attestations in the registry (PRD §5 Attestation, §7 Attestation, §8.3,
 * Appendix A): ingestion, withdrawal, refresh and the recheck of an issuer's
 * status list. The routes are in routes/registry-attestations.ts; the checks
 * that need no database are in attestation-jws.ts; levels and flags are in
 * trust-level.ts.
 *
 * An attestation is posted by nobody but its issuer's signature: the route
 * has no API key, and the registry accepts it only when, in this order (each
 * step refusing with its Appendix C code, spec/attestation-1.0.md §5):
 *
 *   1. it is a compact JWS;
 *   2. its header has typ grantex-attestation+jwt, alg ES256 (EdDSA only
 *      when REGISTRY_ATTESTATION_EDDSA_ENABLED=true) and a kid;
 *   3. its issuer is accredited for its type and not suspended now;
 *   4. it verifies with that issuer's key for kid, from the registry's
 *      static record only (owner decision 7);
 *   5. every payload member has its Appendix A type;
 *   6. its sub is a registered agent (agent.* types) or provider (provider.*);
 *   7. for an agent, key_thumbprint is a key of that agent whose possession
 *      has been proven (possession before attestation);
 *   8. external_credential_hash follows the hash rule;
 *   9. it has not expired, and exp is after iat;
 *  10. its status list URI is under the issuer's status_list_base (owner
 *      decision 8) and the issuer's list, fetched now and signed by the same
 *      issuer's keys, is fresh and shows the entry VALID.
 *
 * Before step 2, a post whose bytes equal a record already stored for the
 * same issuer and id is answered with that record and not verified again:
 * those bytes were verified when first accepted, and an issuer retrying
 * after a timeout must not be refused because its list is briefly
 * unreachable. Any other post goes through every step; then a transaction
 * checks for a duplicate (the same issuer and id with other bytes is a
 * conflict), stores the JWS exactly as received, allocates the registry's
 * acceptance entry (VALID), audits the change on the registry chain and
 * recomputes the provider's stored level. Nothing is written for a refusal,
 * and the network fetch happens before the transaction opens, so a slow
 * issuer never holds a registry lock.
 *
 * The issuer's list is read at acceptance and then again before each read
 * goes stale (issuer_status_fresh_until, workers/registryIssuerStatusRecheck.ts,
 * or, with REGISTRY_STATUS_RECONCILIATION_ENABLED=true, status-reconciliation.ts,
 * which reads each list once for all its attestations and cascades what it
 * reads to the acceptance entries and the bound grants). A read past its
 * freshness no longer counts toward a level.
 */
import type postgres from 'postgres';
import { config } from '../../config.js';
import { queries, type TxSql } from '../../db/client.js';
import { appendPlatformAuditEntries, lockAuditChain, type AuditChainHead } from '../audit-chain.js';
import { newRegistryAttestationId } from '../ids.js';
import { acceptanceListIdFromUri, allocateAcceptanceEntry, setAcceptance } from './acceptance-status.js';
import {
  AttestationError,
  CLOCK_SKEW_SECONDS,
  REQUEST_MAX_AGE_SECONDS,
  checkAttestationHeader,
  checkAttestationTimes,
  checkExternalCredentialHash,
  evaluateAttestationKey,
  parseAttestationPayload,
  parseCompactJws,
  readIssuerAndType,
  readStatusListEntries,
  readStatusListEntry,
  statusUriUnderBase,
  verifyAttestationRequest,
  verifyJwsSignature,
  type AttestationClaims,
  type SchemeAgentId,
  type AttestationRequestAction,
} from './attestation-jws.js';
import { IssuerFetchError, fetchIssuerStatusList } from './issuer-fetcher.js';
import { TOKEN_STATUS } from './status-list-codec.js';
import {
  REGISTRY_AUDIT_CHAIN,
  getAccreditedIssuer,
  isAccreditedFor,
  issuerReadStillInForce,
  issuerVerificationKey,
  type IssuerRecord,
} from './issuers.js';
import { recomputeProviderTrustLevel } from './trust-level.js';

type Sql = ReturnType<typeof postgres>;

export type IssuerStatus = 'valid' | 'revoked' | 'suspended';

/** Who asked for a withdrawal or refresh. */
export type RegistryActor =
  | { kind: 'operator'; requestedBy: string }
  | { kind: 'issuer'; request: string };

export interface AttestationRecord {
  id: string;
  issuerId: string;
  issuerEntityId: string;
  attestationId: string;
  jws: string;
  receivedAt: Date;
  sub: string;
  subjectKind: 'agent' | 'provider';
  agentId: string | null;
  providerId: string | null;
  type: string;
  keyThumbprint: string | null;
  externalCredentialId: string;
  externalCredentialHash: string;
  level: string;
  declaredLimits: Record<string, unknown> | null;
  iat: Date;
  exp: Date;
  statusListUri: string;
  statusListIdx: number;
  acceptanceListUri: string;
  acceptanceListIdx: number;
  state: 'accepted' | 'withdrawn' | 'superseded';
  issuerStatus: IssuerStatus;
  /** Scheme-scoped agent identifiers the attestation carries (G51). */
  schemeAgentIds: SchemeAgentId[];
  /** When the registry last tried to read the issuer's list, successfully or not. */
  issuerStatusCheckedAt: Date;
  /** Until when the last successful read may be relied on. */
  issuerStatusFreshUntil: Date;
  supersedes: string | null;
  supersededBy: string | null;
  withdrawnAt: Date | null;
  supersededAt: Date | null;
}

function toDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function optionalDate(value: unknown): Date | null {
  return value === null || value === undefined ? null : toDate(value);
}

/** The stored scheme agent ids (G51), [] when the column is absent or empty. */
function parseStoredSchemeAgentIds(value: unknown): SchemeAgentId[] {
  const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value;
  return Array.isArray(parsed) ? parsed as SchemeAgentId[] : [];
}

function toRecord(row: Record<string, unknown>): AttestationRecord {
  const limits = typeof row['declared_limits'] === 'string'
    ? JSON.parse(row['declared_limits']) as Record<string, unknown>
    : (row['declared_limits'] as Record<string, unknown> | null) ?? null;
  return {
    id: row['id'] as string,
    issuerId: row['issuer_id'] as string,
    issuerEntityId: row['issuer_entity_id'] as string,
    attestationId: row['attestation_id'] as string,
    jws: row['jws'] as string,
    receivedAt: toDate(row['received_at']),
    sub: row['sub'] as string,
    subjectKind: row['subject_kind'] as 'agent' | 'provider',
    agentId: (row['agent_id'] as string | null) ?? null,
    providerId: (row['provider_id'] as string | null) ?? null,
    type: row['type'] as string,
    keyThumbprint: (row['key_thumbprint'] as string | null) ?? null,
    externalCredentialId: row['external_credential_id'] as string,
    externalCredentialHash: row['external_credential_hash'] as string,
    level: row['level'] as string,
    declaredLimits: limits,
    iat: toDate(row['iat']),
    exp: toDate(row['exp']),
    statusListUri: row['status_list_uri'] as string,
    statusListIdx: Number(row['status_list_idx']),
    acceptanceListUri: row['acceptance_list_uri'] as string,
    acceptanceListIdx: Number(row['acceptance_list_idx']),
    state: row['state'] as AttestationRecord['state'],
    issuerStatus: row['issuer_status'] as IssuerStatus,
    issuerStatusCheckedAt: toDate(row['issuer_status_checked_at']),
    issuerStatusFreshUntil: toDate(row['issuer_status_fresh_until']),
    supersedes: (row['supersedes'] as string | null) ?? null,
    supersededBy: (row['superseded_by'] as string | null) ?? null,
    withdrawnAt: optionalDate(row['withdrawn_at']),
    supersededAt: optionalDate(row['superseded_at']),
    schemeAgentIds: parseStoredSchemeAgentIds(row['scheme_agent_ids']),
  };
}

/** The record as the routes return it: the registry's vocabulary, snake_case; never the JWS itself. */
export function toPublicAttestation(record: AttestationRecord) {
  return {
    id: record.id,
    iss: record.issuerEntityId,
    attestation_id: record.attestationId,
    sub: record.sub,
    type: record.type,
    level: record.level,
    key_thumbprint: record.keyThumbprint,
    external_credential_id: record.externalCredentialId,
    external_credential_hash: record.externalCredentialHash,
    declared_limits: record.declaredLimits,
    iat: record.iat.toISOString(),
    exp: record.exp.toISOString(),
    status: { status_list: { uri: record.statusListUri, idx: record.statusListIdx } },
    acceptance: { status_list: { uri: record.acceptanceListUri, idx: record.acceptanceListIdx } },
    state: record.state,
    issuer_status: record.issuerStatus,
    received_at: record.receivedAt.toISOString(),
    supersedes: record.supersedes,
    superseded_by: record.supersededBy,
    withdrawn_at: record.withdrawnAt?.toISOString() ?? null,
  };
}

async function selectRecord(q: TxSql, id: string, forUpdate = false): Promise<AttestationRecord | null> {
  const rows = forUpdate
    ? await q`SELECT * FROM registry_attestations WHERE id = ${id} FOR UPDATE`
    : await q`SELECT * FROM registry_attestations WHERE id = ${id}`;
  return rows[0] ? toRecord(rows[0] as Record<string, unknown>) : null;
}

/** A registry attestation by its registry id, or null. */
export async function getAttestation(sql: Sql, id: string): Promise<AttestationRecord | null> {
  if (typeof id !== 'string' || !/^ratt_[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) return null;
  return selectRecord(queries(sql), id);
}

// --- Verification ------------------------------------------------------------------------

interface Subject {
  kind: 'agent' | 'provider';
  agentId: string | null;
  providerId: string | null;
}

export interface VerifiedAttestation {
  compact: string;
  kid: string;
  claims: AttestationClaims;
  issuer: IssuerRecord;
  subject: Subject;
  /** Until when the issuer's VALID, read during verification, may be relied on. */
  issuerStatusFreshUntil: Date;
}

async function resolveSubject(q: TxSql, claims: AttestationClaims): Promise<Subject> {
  if (claims.subjectKind === 'agent') {
    const rows = await q`SELECT id FROM agents WHERE did = ${claims.sub}`;
    if (rows[0]) return { kind: 'agent', agentId: rows[0]['id'] as string, providerId: null };
  } else {
    const rows = await q`SELECT id FROM trust_registry WHERE organization_did = ${claims.sub}`;
    if (rows[0]) return { kind: 'provider', agentId: null, providerId: rows[0]['id'] as string };
  }
  throw new AttestationError('attestation_mismatch', 'subject_not_registered',
    `sub is not a registered ${claims.subjectKind === 'agent' ? 'agent' : 'provider'}`);
}

/**
 * Possession before attestation: the key must be in this agent's history,
 * proven and usable now. A key of another agent reads exactly like an
 * unknown one, so the answer does not say who holds it.
 */
async function checkAttestedKey(q: TxSql, agentId: string, thumbprint: string, now: Date, lock = false): Promise<void> {
  const rows = lock
    ? await q`SELECT status, possession_proved_at, valid_from, valid_to FROM agent_keys
              WHERE thumbprint = ${thumbprint} AND agent_id = ${agentId} FOR SHARE`
    : await q`SELECT status, possession_proved_at, valid_from, valid_to FROM agent_keys
              WHERE thumbprint = ${thumbprint} AND agent_id = ${agentId}`;
  const row = rows[0];
  const result = evaluateAttestationKey(row ? {
    status: row['status'] as string,
    possessionProvedAt: optionalDate(row['possession_proved_at']),
    validFrom: toDate(row['valid_from']),
    validTo: optionalDate(row['valid_to']),
  } : null, now);
  if (!result.usable) {
    throw new AttestationError(result.denial, result.denial, result.denial === 'key_unproven'
      ? 'key_thumbprint is not a key of this agent whose possession has been proven'
      : 'key_thumbprint names a key that is compromised or no longer active');
  }
}

/**
 * Read the issuer's Token Status List entry now, whatever its value. Every
 * way of failing to read it is status_stale.
 */
async function readIssuerStatusList(
  sql: Sql,
  issuer: IssuerRecord,
  uri: string,
  idx: number,
  now: Date,
): Promise<{ value: number; freshUntil: Date }> {
  if (!statusUriUnderBase(uri, issuer.statusListBase)) {
    throw new AttestationError('status_stale', 'status_list_not_under_base',
      'status.status_list.uri is not under the issuer\'s status_list_base');
  }
  // The same string as `uri`, since it starts with the base; built from the
  // registry's own record of the base so the host fetched never comes from
  // the attestation.
  const fetchUri = issuer.statusListBase + uri.slice(issuer.statusListBase.length);
  let token: string;
  try {
    token = await fetchIssuerStatusList(fetchUri);
  } catch (err) {
    // An unreadable list is a refusal, never an accepted attestation.
    if (err instanceof IssuerFetchError) throw new AttestationError('status_stale', 'unreachable', err.message);
    throw err;
  }
  return readStatusListEntry(token, {
    uri,
    idx,
    now,
    resolveKey: (kid) => issuerVerificationKey(sql, issuer.entityId, kid),
    eddsaEnabled: config.registryAttestationEddsaEnabled,
  });
}

/**
 * readIssuerStatusList for every attestation pointing into one list: one
 * fetch, one verification, every entry read from the same token. Every way
 * of failing to read the list is status_stale, with the IssuerFetchError
 * reason as the AttestationError's reason for a failed fetch; an index the
 * list does not have is null for that index alone.
 */
export async function readIssuerStatusListEntries(
  sql: Sql,
  issuer: IssuerRecord,
  uri: string,
  idxs: readonly number[],
  now: Date,
): Promise<{ values: Map<number, number | null>; freshUntil: Date; kid: string }> {
  if (!statusUriUnderBase(uri, issuer.statusListBase)) {
    throw new AttestationError('status_stale', 'status_list_not_under_base',
      'status.status_list.uri is not under the issuer\'s status_list_base');
  }
  let token: string;
  try {
    token = await fetchIssuerStatusList(uri);
  } catch (err) {
    // An unreadable list is reported as such, never read as any status.
    if (err instanceof IssuerFetchError) throw new AttestationError('status_stale', err.reason, err.message);
    throw err;
  }
  return readStatusListEntries(token, {
    uri,
    idxs,
    now,
    resolveKey: (kid) => issuerVerificationKey(sql, issuer.entityId, kid),
    eddsaEnabled: config.registryAttestationEddsaEnabled,
  });
}

/** What the registry records for an entry's value. Anything but VALID or SUSPENDED is revoked: fail closed. */
export function issuerStatusOf(value: number): IssuerStatus {
  if (value === TOKEN_STATUS.VALID) return 'valid';
  if (value === TOKEN_STATUS.SUSPENDED) return 'suspended';
  return 'revoked';
}

/**
 * readIssuerStatusList, requiring the entry to be VALID: otherwise
 * passport_revoked. Returns until when the read stays fresh.
 */
async function checkIssuerStatusList(sql: Sql, issuer: IssuerRecord, uri: string, idx: number, now: Date): Promise<Date> {
  const read = await readIssuerStatusList(sql, issuer, uri, idx, now);
  const status = issuerStatusOf(read.value);
  if (status === 'valid') return read.freshUntil;
  if (status === 'suspended') throw new AttestationError('passport_revoked', 'suspended', 'the issuer has suspended this attestation');
  if (read.value === TOKEN_STATUS.INVALID) throw new AttestationError('passport_revoked', 'invalid', 'the issuer has revoked this attestation');
  throw new AttestationError('passport_revoked', 'not_valid',
    `the issuer's status for this attestation is 0x${read.value.toString(16)}, not VALID`);
}

/** Steps 1 to 10 of the module comment. Reads only; throws AttestationError for every refusal. */
export async function verifyAttestation(sql: Sql, compact: unknown, now: Date = new Date()): Promise<VerifiedAttestation> {
  const q = queries(sql);
  const parsed = parseCompactJws(compact);
  const { alg, kid } = checkAttestationHeader(parsed.header, { eddsaEnabled: config.registryAttestationEddsaEnabled });
  const { iss, type } = readIssuerAndType(parsed.payload);
  const accreditation = await isAccreditedFor(sql, iss, type, now);
  if (!accreditation.accredited) {
    throw new AttestationError(accreditation.code, accreditation.code, `the issuer is not accredited for ${type} now`);
  }
  await verifyJwsSignature(compact as string, await issuerVerificationKey(sql, iss, kid), alg);
  const claims = parseAttestationPayload(parsed.payload, { schemeAgentIds: config.registrySchemeAgentIdsEnabled });
  const subject = await resolveSubject(q, claims);
  if (subject.kind === 'agent') await checkAttestedKey(q, subject.agentId!, claims.keyThumbprint!, now);
  checkExternalCredentialHash(claims.externalCredentialHash);
  checkAttestationTimes(claims, now);
  const issuer = await getAccreditedIssuer(sql, iss);
  // isAccreditedFor has just read it; a record that vanished since is a refusal.
  if (!issuer) throw new AttestationError('issuer_not_accredited', 'issuer_not_accredited', 'the issuer is not in the registry');
  const issuerStatusFreshUntil = await checkIssuerStatusList(sql, issuer, claims.statusListUri, claims.statusListIdx, now);
  return { compact: compact as string, kid, claims, issuer, subject, issuerStatusFreshUntil };
}

/**
 * Re-verify inside the write transaction that the issuer is still accredited
 * for the attestation type and that the signing key `kid` has not been revoked
 * while the status list was being fetched over the network.
 */
async function recheckIssuerAndKeyInTx(tx: TxSql, verified: VerifiedAttestation, now: Date): Promise<void> {
  const txSql = tx as unknown as Sql;
  const at = new Date(Math.max(now.getTime(), Date.now()));
  const stillInForce = await issuerReadStillInForce(tx, verified.issuer.id, verified.kid, at);
  const accreditation = await isAccreditedFor(txSql, verified.claims.iss, verified.claims.type, at);
  if (!accreditation.accredited) {
    throw new AttestationError(
      accreditation.code,
      accreditation.code,
      `the issuer is not accredited for ${verified.claims.type} now`,
    );
  }
  if (!stillInForce) {
    throw new AttestationError(
      'passport_invalid_signature',
      'key_revoked',
      'the issuer key that signed this attestation is no longer active',
    );
  }
}

// --- Writes ------------------------------------------------------------------------------

async function insertRecord(tx: TxSql, verified: VerifiedAttestation, supersedes: string | null, now: Date): Promise<AttestationRecord> {
  const { claims, issuer, subject } = verified;
  const acceptance = await allocateAcceptanceEntry(tx);
  const id = newRegistryAttestationId();
  await tx`
    INSERT INTO registry_attestations (
      id, issuer_id, issuer_entity_id, attestation_id, jws, sub, subject_kind, agent_id, provider_id, type,
      key_thumbprint, external_credential_id, external_credential_hash, level, declared_limits, iat, exp,
      status_list_uri, status_list_idx, acceptance_list_uri, acceptance_list_idx, supersedes,
      issuer_status_checked_at, issuer_status_fresh_until
    ) VALUES (
      ${id}, ${issuer.id}, ${claims.iss}, ${claims.id}, ${verified.compact}, ${claims.sub}, ${subject.kind},
      ${subject.agentId}, ${subject.providerId}, ${claims.type}, ${claims.keyThumbprint}, ${claims.externalCredentialId},
      ${claims.externalCredentialHash}, ${claims.level},
      ${claims.declaredLimits === null ? null : tx.json(claims.declaredLimits as postgres.JSONValue)},
      ${new Date(claims.iat * 1000)}, ${new Date(claims.exp * 1000)},
      ${claims.statusListUri}, ${claims.statusListIdx}, ${acceptance.uri}, ${acceptance.idx}, ${supersedes},
      ${now}, ${verified.issuerStatusFreshUntil}
    )`;
  if (claims.schemeAgentIds.length > 0) {
    // Only an attestation that carries scheme agent ids (accepted only with
    // REGISTRY_SCHEME_AGENT_IDS_ENABLED) writes the column of migration 136.
    await tx`UPDATE registry_attestations
             SET scheme_agent_ids = ${tx.json(claims.schemeAgentIds as unknown as postgres.JSONValue)}
             WHERE id = ${id}`;
  }
  const record = await selectRecord(tx, id);
  if (!record) throw new Error('attestation vanished inside its own transaction');
  return record;
}

function auditMetadata(record: AttestationRecord, requestedBy: string): Record<string, unknown> {
  return {
    attestationId: record.id,
    issuerEntityId: record.issuerEntityId,
    issuerAttestationId: record.attestationId,
    sub: record.sub,
    type: record.type,
    requestedBy,
  };
}

async function recompute(tx: TxSql, record: AttestationRecord, now: Date): Promise<void> {
  if (record.providerId !== null) await recomputeProviderTrustLevel(tx, record.providerId, now);
}

/**
 * The stored record whose JWS is exactly these bytes, found by the payload's
 * iss and id; null for anything else. The bytes are not verified here: only
 * an exact match with bytes the registry verified and stored is answered,
 * and everything else goes on to full verification, which reports the
 * refusal. So nothing is accepted on this path that was not accepted before.
 */
async function findReplay(sql: Sql, compact: unknown): Promise<AttestationRecord | null> {
  if (typeof compact !== 'string') return null;
  let payload: Record<string, unknown>;
  try {
    payload = parseCompactJws(compact).payload;
  } catch (err) {
    // Not a compact JWS, so not a replay; verifyAttestation refuses it with its code.
    if (err instanceof AttestationError) return null;
    throw err;
  }
  const iss = payload['iss'];
  const id = payload['id'];
  if (typeof iss !== 'string' || typeof id !== 'string') return null;
  const rows = await queries(sql)`
    SELECT * FROM registry_attestations WHERE issuer_entity_id = ${iss} AND attestation_id = ${id}`;
  const record = rows[0] ? toRecord(rows[0] as Record<string, unknown>) : null;
  return record !== null && record.jws === compact ? record : null;
}

/** Accept a posted attestation. `created` is false for a replay of the same bytes. */
export async function ingestAttestation(
  sql: Sql,
  compact: unknown,
  now: Date = new Date(),
): Promise<{ record: AttestationRecord; created: boolean }> {
  const replay = await findReplay(sql, compact);
  if (replay) return { record: replay, created: false };
  const verified = await verifyAttestation(sql, compact, now);
  return sql.begin(async (tx) => {
    // The registry chain's lock also serialises registry writes, so two
    // posts of one (iss, id) cannot both pass the duplicate check.
    const head = await lockAuditChain(tx, REGISTRY_AUDIT_CHAIN);
    const existing = await tx`
      SELECT * FROM registry_attestations
      WHERE issuer_entity_id = ${verified.claims.iss} AND attestation_id = ${verified.claims.id}`;
    if (existing[0]) {
      const record = toRecord(existing[0] as Record<string, unknown>);
      if (record.jws === verified.compact) return { record, created: false };
      throw new AttestationError('attestation_conflict', 'id_reused',
        'the issuer already registered a different attestation with this id');
    }
    await recheckIssuerAndKeyInTx(tx, verified, now);
    // The key may have changed since it was read outside the transaction.
    if (verified.subject.kind === 'agent') {
      await checkAttestedKey(tx, verified.subject.agentId!, verified.claims.keyThumbprint!, now, true);
    }
    const record = await insertRecord(tx, verified, null, now);
    await appendPlatformAuditEntries(tx, REGISTRY_AUDIT_CHAIN, head, [{
      action: 'grantex.registry.attestation_accepted',
      metadata: auditMetadata(record, `issuer:${record.issuerEntityId}`),
    }]);
    await recompute(tx, record, now);
    return { record, created: true };
  }) as Promise<{ record: AttestationRecord; created: boolean }>;
}

interface Authenticated {
  requestedBy: string;
  nonce: { iss: string; nonce: string; expiresAt: Date } | null;
  request: { iss: string; id: string } | null;
}

async function authenticate(sql: Sql, actor: RegistryActor, action: AttestationRequestAction, now: Date): Promise<Authenticated> {
  if (actor.kind === 'operator') return { requestedBy: actor.requestedBy, nonce: null, request: null };
  const verified = await verifyAttestationRequest(actor.request, {
    action,
    audience: config.jwtIssuer,
    now,
    // Suspension does not stop an issuer withdrawing its own attestation;
    // a withdrawn issuer, or a revoked kid, has no key and cannot.
    resolveKey: (iss, kid) => issuerVerificationKey(sql, iss, kid),
    eddsaEnabled: config.registryAttestationEddsaEnabled,
  });
  return {
    requestedBy: `issuer:${verified.iss}`,
    nonce: {
      iss: verified.iss,
      nonce: verified.nonce,
      expiresAt: new Date((verified.iat + REQUEST_MAX_AGE_SECONDS + CLOCK_SKEW_SECONDS) * 1000),
    },
    request: { iss: verified.iss, id: verified.id },
  };
}

function requireRecord(record: AttestationRecord | null): AttestationRecord {
  if (!record) throw new AttestationError('attestation_not_registered', 'unknown_attestation', 'the registry has no such attestation');
  return record;
}

function checkRequestNamesRecord(auth: Authenticated, record: AttestationRecord): void {
  if (auth.request && (auth.request.iss !== record.issuerEntityId || auth.request.id !== record.attestationId)) {
    throw new AttestationError('attestation_mismatch', 'request_for_other_attestation',
      'the signed request names another attestation or another issuer');
  }
}

/** Record a request nonce, refusing one already used. Old nonces are pruned in passing. */
async function consumeNonce(tx: TxSql, auth: Authenticated): Promise<void> {
  if (!auth.nonce) return;
  await tx`
    DELETE FROM registry_attestation_request_nonces
    WHERE ctid IN (SELECT ctid FROM registry_attestation_request_nonces WHERE expires_at < NOW() LIMIT 100)`;
  const inserted = await tx`
    INSERT INTO registry_attestation_request_nonces (issuer_entity_id, nonce, expires_at)
    VALUES (${auth.nonce.iss}, ${auth.nonce.nonce}, ${auth.nonce.expiresAt})
    ON CONFLICT (issuer_entity_id, nonce) DO NOTHING
    RETURNING nonce`;
  if (inserted.length === 0) {
    throw new AttestationError('request_signature_invalid', 'replay', 'this signed request has already been used');
  }
}

/**
 * Withdraw an attestation, on its issuer's signed request or the operator's
 * key: its record becomes `withdrawn` and its acceptance entry INVALID, which
 * is final. Withdrawing a withdrawn attestation answers the record again; a
 * superseded one is refused (its acceptance already ended with the refresh).
 */
export async function withdrawAttestation(
  sql: Sql,
  id: string,
  actor: RegistryActor,
  now: Date = new Date(),
): Promise<AttestationRecord> {
  const auth = await authenticate(sql, actor, 'withdraw', now);
  checkRequestNamesRecord(auth, requireRecord(await getAttestation(sql, id)));
  return sql.begin(async (tx) => {
    const head = await lockAuditChain(tx, REGISTRY_AUDIT_CHAIN);
    await consumeNonce(tx, auth);
    const record = requireRecord(await selectRecord(tx, id, true));
    if (record.state === 'withdrawn') return record;
    if (record.state !== 'accepted') {
      throw new AttestationError('attestation_not_accepted', record.state, `the attestation is ${record.state}`);
    }
    await tx`
      UPDATE registry_attestations
      SET state = 'withdrawn', withdrawn_at = ${now}, updated_at = NOW()
      WHERE id = ${id}`;
    await setAcceptance(record.acceptanceListUri, record.acceptanceListIdx, 'invalid', tx);
    await appendPlatformAuditEntries(tx, REGISTRY_AUDIT_CHAIN, head, [{
      action: 'grantex.registry.attestation_withdrawn',
      metadata: auditMetadata(record, auth.requestedBy),
    }]);
    await recompute(tx, record, now);
    return requireRecord(await selectRecord(tx, id));
  }) as Promise<AttestationRecord>;
}

/**
 * Renew an attestation: a new JWS from the same issuer, for the same subject
 * and type, naming a new external credential. The new attestation is checked
 * like any posted one; the old record becomes `superseded` and its acceptance
 * entry INVALID, in the same transaction as the new record and its entry.
 */
export async function refreshAttestation(
  sql: Sql,
  id: string,
  compact: unknown,
  actor: RegistryActor,
  now: Date = new Date(),
): Promise<{ record: AttestationRecord; superseded: AttestationRecord }> {
  const auth = await authenticate(sql, actor, 'refresh', now);
  const current = requireRecord(await getAttestation(sql, id));
  checkRequestNamesRecord(auth, current);
  if (current.state !== 'accepted') {
    throw new AttestationError('attestation_not_accepted', current.state, `the attestation is ${current.state}`);
  }
  const verified = await verifyAttestation(sql, compact, now);
  const { claims } = verified;
  if (claims.iss !== current.issuerEntityId || claims.sub !== current.sub || claims.type !== current.type) {
    throw new AttestationError('attestation_mismatch', 'subject_or_type_changed',
      'a refresh keeps the issuer, the subject and the type of the attestation it renews');
  }
  if (claims.externalCredentialId === current.externalCredentialId) {
    throw new AttestationError('attestation_mismatch', 'same_external_credential',
      'a refresh names a new external_credential_id');
  }
  return sql.begin(async (tx) => {
    const head = await lockAuditChain(tx, REGISTRY_AUDIT_CHAIN);
    await consumeNonce(tx, auth);
    const old = requireRecord(await selectRecord(tx, id, true));
    if (old.state !== 'accepted') {
      throw new AttestationError('attestation_not_accepted', old.state, `the attestation is ${old.state}`);
    }
    const clash = await tx`
      SELECT 1 FROM registry_attestations
      WHERE issuer_entity_id = ${claims.iss} AND attestation_id = ${claims.id}`;
    if (clash.length > 0) {
      throw new AttestationError('attestation_conflict', 'id_reused', 'the issuer already registered an attestation with this id');
    }
    await recheckIssuerAndKeyInTx(tx, verified, now);
    if (verified.subject.kind === 'agent') {
      await checkAttestedKey(tx, verified.subject.agentId!, claims.keyThumbprint!, now, true);
    }
    const record = await insertRecord(tx, verified, old.id, now);
    await tx`
      UPDATE registry_attestations
      SET state = 'superseded', superseded_by = ${record.id}, superseded_at = ${now}, updated_at = NOW()
      WHERE id = ${old.id}`;
    await setAcceptance(old.acceptanceListUri, old.acceptanceListIdx, 'invalid', tx);
    await appendPlatformAuditEntries(tx, REGISTRY_AUDIT_CHAIN, head, [
      { action: 'grantex.registry.attestation_superseded', metadata: { ...auditMetadata(old, auth.requestedBy), supersededBy: record.id } },
      { action: 'grantex.registry.attestation_accepted', metadata: { ...auditMetadata(record, auth.requestedBy), supersedes: old.id } },
    ]);
    await recompute(tx, record, now);
    return { record, superseded: requireRecord(await selectRecord(tx, old.id)) };
  }) as Promise<{ record: AttestationRecord; superseded: AttestationRecord }>;
}

/**
 * Read the issuer's status list for one attestation again and record what it
 * says in issuer_status (valid, revoked for INVALID or any other value, or
 * suspended) with until when the read stays fresh. A list that cannot be
 * read, verified or trusted records only the attempt (issuer_status_checked_at)
 * and throws: the recorded status is not overwritten by a guess, and its
 * freshness is not extended, so it stops counting once it runs out.
 */
export async function recheckIssuerStatus(sql: Sql, id: string, now: Date = new Date()): Promise<IssuerStatus> {
  const record = requireRecord(await getAttestation(sql, id));
  let read: { value: number; freshUntil: Date };
  try {
    const issuer = await getAccreditedIssuer(sql, record.issuerEntityId);
    if (!issuer) throw new AttestationError('issuer_not_accredited', 'issuer_not_accredited', 'the issuer is not in the registry');
    read = await readIssuerStatusList(sql, issuer, record.statusListUri, record.statusListIdx, now);
  } catch (err) {
    // Record the attempt so the worker moves on to other rows, then report
    // the failure: nothing about the status itself is written.
    await queries(sql)`UPDATE registry_attestations SET issuer_status_checked_at = ${now} WHERE id = ${id}`;
    throw err;
  }
  const status = issuerStatusOf(read.value);
  return sql.begin(async (tx) => {
    const head = await lockAuditChain(tx, REGISTRY_AUDIT_CHAIN);
    const current = requireRecord(await selectRecord(tx, id, true));
    if (current.issuerStatus === 'revoked' && status !== 'revoked') {
      // INVALID is final (draft-ietf-oauth-status-list-21 §7.1): never resurrect a revoked attestation.
      return 'revoked';
    }
    await writeIssuerStatus(tx, head, current, status, read.freshUntil, now);
    return status;
  }) as Promise<IssuerStatus>;
}

/** Record one read of the issuer's list for one attestation; audit a change of status. */
async function writeIssuerStatus(
  tx: TxSql,
  head: AuditChainHead,
  current: AttestationRecord,
  status: IssuerStatus,
  freshUntil: Date,
  now: Date,
): Promise<AuditChainHead> {
  // INVALID is final (draft-ietf-oauth-status-list-21 §7.1): a stale or
  // modified status list must never resurrect a revoked attestation.
  if (current.issuerStatus === 'revoked' && status !== 'revoked') {
    return head;
  }
  await tx`
    UPDATE registry_attestations
    SET issuer_status = ${status}, issuer_status_checked_at = ${now},
        issuer_status_fresh_until = ${freshUntil}, updated_at = NOW()
    WHERE id = ${current.id}`;
  let next = head;
  if (current.issuerStatus !== status) {
    next = (await appendPlatformAuditEntries(tx, REGISTRY_AUDIT_CHAIN, head, [{
      action: 'grantex.registry.attestation_issuer_status_changed',
      metadata: { ...auditMetadata(current, 'registry'), from: current.issuerStatus, to: status },
    }])).head;
  }
  await recompute(tx, current, now);
  return next;
}

export interface IssuerStatusFlip {
  id: string;
  from: IssuerStatus;
  to: IssuerStatus;
}

/**
 * Record what one read of an issuer's list said for each attestation
 * pointing into it (status reconciliation), in one transaction under the
 * registry chain's lock: issuer_status, until when the read stays fresh, the
 * attempt, and an audit entry for each change. Returns the changes, or null
 * when the read is discarded.
 *
 * `source` is the issuer whose list was read and the kid it was verified
 * with. The list is fetched outside any transaction, so an operator may have
 * suspended or withdrawn the issuer, or revoked that kid, while it was in
 * flight: inside the transaction, with the issuer row locked
 * (issuerReadStillInForce), the read is discarded, and nothing at all is
 * written, unless the issuer is still active (at `now` and at the time of
 * writing) and the kid still one of its keys in force. A suspension exists
 * to stop acting on a faulty list, so a read that started before it never
 * lands after it.
 *
 * A record that is no longer accepted, or whose issuer status is already
 * revoked, is left alone: INVALID is final (draft-ietf-oauth-status-list-21
 * §7.1, "revoked, annulled, taken back, recalled or cancelled"), so a list
 * that later shows the entry VALID again does not bring it back.
 */
export async function recordIssuerStatusReads(
  sql: Sql,
  reads: ReadonlyArray<{ id: string; value: number }>,
  freshUntil: Date,
  now: Date,
  source: { issuerId: string; kid: string },
): Promise<IssuerStatusFlip[] | null> {
  if (reads.length === 0) return [];
  return sql.begin(async (tx) => {
    let head = await lockAuditChain(tx, REGISTRY_AUDIT_CHAIN);
    // Fail closed: judged at the later of the run's time and the clock now.
    const at = new Date(Math.max(now.getTime(), Date.now()));
    if (!await issuerReadStillInForce(tx, source.issuerId, source.kid, at)) return null;
    const flips: IssuerStatusFlip[] = [];
    for (const read of reads) {
      const current = await selectRecord(tx, read.id, true);
      if (!current || current.state !== 'accepted' || current.issuerStatus === 'revoked') continue;
      const status = issuerStatusOf(read.value);
      head = await writeIssuerStatus(tx, head, current, status, freshUntil, now);
      if (current.issuerStatus !== status) flips.push({ id: current.id, from: current.issuerStatus, to: status });
    }
    return flips;
  }) as Promise<IssuerStatusFlip[] | null>;
}

/**
 * Record an attempt to read the issuer's list that failed: only
 * issuer_status_checked_at moves. The recorded status is not overwritten by
 * a guess, and its freshness is not extended, so it stops counting (and a
 * bound grant's refresh refuses with status_stale) once it runs out.
 */
export async function recordIssuerStatusAttempts(sql: Sql, ids: readonly string[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  await queries(sql)`
    UPDATE registry_attestations SET issuer_status_checked_at = ${now}
    WHERE id = ANY(${ids as string[]})`;
}

/**
 * The kid in the protected header of an attestation's JWS: the key of its
 * issuer that signed it. The registry stores the JWS byte for byte, so this
 * is read from the stored bytes rather than kept in a column of its own.
 * Null for bytes that do not parse, which ingestion never stores.
 */
export function attestationSigningKid(jws: string): string | null {
  try {
    const kid = parseCompactJws(jws).header['kid'];
    return typeof kid === 'string' ? kid : null;
  } catch (err) {
    if (err instanceof AttestationError) return null;
    throw err;
  }
}

/**
 * Withdraw an accepted attestation because the issuer key that signed it has
 * been revoked (PATCH /v1/registry/issuers/:id with revoke_kids): its record
 * becomes `withdrawn` and its acceptance entry INVALID, which is final, with
 * an audit entry on the registry chain. False when it is no longer accepted.
 */
export async function withdrawForRevokedKey(sql: Sql, id: string, kid: string, now: Date = new Date()): Promise<boolean> {
  return sql.begin(async (tx) => {
    const head = await lockAuditChain(tx, REGISTRY_AUDIT_CHAIN);
    const record = await selectRecord(tx, id, true);
    if (!record || record.state !== 'accepted') return false;
    await tx`
      UPDATE registry_attestations
      SET state = 'withdrawn', withdrawn_at = ${now}, updated_at = NOW()
      WHERE id = ${id}`;
    await setAcceptance(record.acceptanceListUri, record.acceptanceListIdx, 'invalid', tx);
    await appendPlatformAuditEntries(tx, REGISTRY_AUDIT_CHAIN, head, [{
      action: 'grantex.registry.attestation_withdrawn',
      metadata: { ...auditMetadata(record, 'registry:key_revoked'), kid },
    }]);
    await recompute(tx, record, now);
    return true;
  }) as Promise<boolean>;
}

export interface AcceptanceDecision {
  status: 'valid' | 'suspended' | 'invalid';
  /** Why, for the audit entry and the metric: issuer_status, issuer or key_revoked. */
  cause: string;
}

/**
 * Bring one accepted attestation's acceptance entry in line with the
 * registry's decision (status reconciliation), in one transaction under the
 * registry chain's lock: the record and its issuer are read again inside
 * it, `decide` is asked on what they say now, and a change is written with
 * setAcceptance (which opens the cascade window) and audited as
 * grantex.registry.attestation_acceptance_changed. INVALID is final; a
 * record that is no longer accepted, or whose entry is already where the
 * decision puts it, or for which the decision is null (leave it as it is),
 * is left alone. Returns the change, or null.
 */
export async function applyAcceptanceDecision(
  sql: Sql,
  id: string,
  decide: (record: AttestationRecord, issuer: IssuerRecord) => AcceptanceDecision | null,
  now: Date = new Date(),
): Promise<{ from: number; to: AcceptanceDecision } | null> {
  return sql.begin(async (tx) => {
    const head = await lockAuditChain(tx, REGISTRY_AUDIT_CHAIN);
    const record = await selectRecord(tx, id, true);
    if (!record || record.state !== 'accepted') return null;
    const issuer = await getAccreditedIssuer(tx as unknown as Sql, record.issuerEntityId);
    // An attestation whose issuer record is gone cannot be relied on: suspend it.
    const decision = issuer ? decide(record, issuer) : { status: 'suspended' as const, cause: 'issuer' };
    if (decision === null) return null;
    const listId = acceptanceListIdFromUri(record.acceptanceListUri);
    if (listId === null) {
      throw new AttestationError('attestation_not_registered', 'acceptance_entry_missing',
        'the attestation\'s acceptance entry is not one of this registry\'s lists');
    }
    const [entry] = await tx`
      SELECT status FROM registry_acceptance_entries WHERE list_id = ${listId} AND idx = ${record.acceptanceListIdx}`;
    if (!entry) {
      throw new AttestationError('attestation_not_registered', 'acceptance_entry_missing', 'the attestation has no acceptance entry');
    }
    const from = Number(entry['status']);
    const to = ACCEPTANCE_VALUE[decision.status];
    if (from === to || from === TOKEN_STATUS.INVALID) return null;
    await setAcceptance(record.acceptanceListUri, record.acceptanceListIdx, decision.status, tx);
    await appendPlatformAuditEntries(tx, REGISTRY_AUDIT_CHAIN, head, [{
      action: 'grantex.registry.attestation_acceptance_changed',
      metadata: {
        ...auditMetadata(record, 'registry'),
        from: ACCEPTANCE_NAME[from] ?? String(from),
        to: decision.status,
        cause: decision.cause,
      },
    }]);
    await recompute(tx, record, now);
    return { from, to: decision };
  }) as Promise<{ from: number; to: AcceptanceDecision } | null>;
}

const ACCEPTANCE_VALUE: Record<AcceptanceDecision['status'], number> = {
  valid: TOKEN_STATUS.VALID,
  invalid: TOKEN_STATUS.INVALID,
  suspended: TOKEN_STATUS.SUSPENDED,
};
const ACCEPTANCE_NAME: Record<number, string> = {
  [TOKEN_STATUS.VALID]: 'valid',
  [TOKEN_STATUS.INVALID]: 'invalid',
  [TOKEN_STATUS.SUSPENDED]: 'suspended',
};
