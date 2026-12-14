/**
 * Cascade revocation and suspension (PRD G-6).
 *
 * One call acts on a grant and every grant delegated beneath it, to any
 * depth, in one transaction per batch of roots: the grants change status, the
 * developer's audit hash chain records one entry per grant, wallet
 * reservations are released, and revocation events are emitted. Suspension is
 * the reversible form — the grant authorises nothing until it is resumed.
 *
 * Tenancy: every statement is scoped by `developer_id`, so a root id belonging
 * to another developer resolves to nothing and no grant of theirs is touched.
 */
import type postgres from 'postgres';
import { getRedis } from '../../redis/client.js';
import { appendPlatformAuditEntries, lockAuditChain, type PlatformAuditEntry } from '../audit-chain.js';
import { emitEvent } from '../events.js';
import { grantsRevokedTotal } from '../metrics.js';
import { releaseWalletReservationsForGrants } from '../prepaid-wallet.js';
import { revokeVCsByGrantIds } from '../vc.js';
import { grantRevocationsTotal } from './metrics.js';
import { withTransactionRetry } from './retry.js';

import type { TxSql } from '../../db/client.js';

type Sql = ReturnType<typeof postgres>;

/**
 * `registry`: the Agent Trust Registry's status reconciliation acting on the
 * grants bound to a passport (lib/registry/status-reconciliation.ts).
 */
export type RevocationCause = 'api' | 'event' | 'emergency_stop' | 'registry';
export type GrantAction = 'revoke' | 'suspend';

/** Longest delegation chain the cascade walks; a defence against bad parent data, not a policy. */
const MAX_CASCADE_DEPTH = 64;
/** Roots per transaction. Keeps one emergency stop from holding a single long transaction. */
const ROOT_BATCH = 200;

export interface CascadeInput {
  developerId: string;
  rootGrantIds: readonly string[];
  action: GrantAction;
  cause: RevocationCause;
  /** Free text recorded in the audit entry (no personal data). */
  reason?: string;
  /** Extra audit metadata: event id, rule id, source id, stop id. */
  context?: Record<string, unknown>;
}

export interface AffectedGrant {
  grantId: string;
  rootGrantId: string;
  depth: number;
  agentId: string;
  principalId: string;
}

export interface CascadeOutcome {
  affected: AffectedGrant[];
  /** Roots that were themselves acted on (a root already revoked is not). */
  roots: string[];
}

interface AffectedRow {
  id: string;
  root_id: string;
  depth: number;
  agent_id: string;
  agent_did: string | null;
  principal_id: string;
  expires_at: Date | string;
}

/**
 * The audit action names. Reserved (`grantex.` prefix), so a tenant cannot
 * write one through POST /v1/audit/log.
 */
export const AUDIT_ACTIONS = {
  revoke: 'grantex.grant.revoked',
  suspend: 'grantex.grant.suspended',
  resume: 'grantex.grant.resumed',
  reEvaluate: 'grantex.grant.re_evaluation_requested',
  emergencyStop: 'grantex.emergency_stop',
  issuanceFrozen: 'grantex.issuance_frozen',
  issuanceUnfrozen: 'grantex.issuance_unfrozen',
} as const;

/** The evidence-package revocation vocabulary (`admin`, `api`, `cascade`, `event`, `expiry`). */
function trigger(cause: RevocationCause, depth: number): string {
  if (depth > 0) return 'cascade';
  if (cause === 'emergency_stop') return 'admin';
  // A flip on an issuer's status list, or an issuer's suspension, is an
  // event from outside the developer's own calls.
  if (cause === 'registry') return 'event';
  return cause;
}

export async function cascadeGrantAction(sql: Sql, input: CascadeInput): Promise<CascadeOutcome> {
  let unique = [...new Set(input.rootGrantIds)];
  if (unique.length > ROOT_BATCH) {
    // Eliminate covered descendants across the full root set before slicing
    // into batches so a parent in batch 1 covers a child in batch 2.
    unique = await dropCoveredRoots(sql as unknown as TxSql, input.developerId, unique);
  }
  const outcome: CascadeOutcome = { affected: [], roots: [] };
  for (let index = 0; index < unique.length; index += ROOT_BATCH) {
    const batch = unique.slice(index, index + ROOT_BATCH);
    const rows = await cascadeBatch(sql, input, batch);
    for (const row of rows) {
      outcome.affected.push({
        grantId: row.id,
        rootGrantId: row.root_id,
        depth: row.depth,
        agentId: row.agent_id,
        principalId: row.principal_id,
      });
      if (row.depth === 0) outcome.roots.push(row.id);
    }
    await announce(input, rows);
  }
  return outcome;
}

/**
 * Drop roots that another root already covers.
 *
 * A target like "every grant of this principal" hands us a parent and its
 * delegated children at once. Every one of them would enter the tree at depth
 * 0 and become its own suspension root, so resuming the top-level grant would
 * restore only that grant and leave the subtree suspended. Keeping only the
 * highest supplied ancestor makes one suspension out of one action.
 */
async function dropCoveredRoots(tx: TxSql, developerId: string, roots: string[]): Promise<string[]> {
  if (roots.length < 2) return roots;
  const covered = await tx<{ root_id: string }[]>`
    WITH RECURSIVE supplied(id) AS (SELECT unnest(${roots}::text[])),
    ancestors AS (
      SELECT s.id AS root_id, g.parent_grant_id AS ancestor_id, 0 AS hops
        FROM supplied s JOIN grants g ON g.id = s.id AND g.developer_id = ${developerId}
      UNION ALL
      SELECT a.root_id, p.parent_grant_id, a.hops + 1
        FROM ancestors a JOIN grants p ON p.id = a.ancestor_id AND p.developer_id = ${developerId}
       WHERE a.ancestor_id IS NOT NULL AND a.hops < ${MAX_CASCADE_DEPTH}
    )
    SELECT DISTINCT root_id FROM ancestors WHERE ancestor_id IN (SELECT id FROM supplied)`;
  if (covered.length === 0) return roots;
  const remove = new Set(covered.map((row) => row.root_id));
  return roots.filter((id) => !remove.has(id));
}

async function cascadeBatch(sql: Sql, input: CascadeInput, rootsIn: string[]): Promise<AffectedRow[]> {
  // A revocation reaches suspended grants too, so a suspended subtree cannot
  // be resumed under a revoked ancestor. A suspension only touches active ones.
  const actOn = input.action === 'revoke' ? ['active', 'suspended'] : ['active'];
  const { developerId } = input;
  let affected: AffectedRow[] = [];

  await withTransactionRetry('cascade', () => sql.begin(async (raw) => {
    const tx = raw as unknown as TxSql;
    // The same lock delegation and DELETE /v1/grants/:id take: a child being
    // delegated while its parent is revoked either loses the race (the parent
    // is gone when it commits) or is included in this cascade.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${developerId}, 4))`;
    const roots = await dropCoveredRoots(tx, developerId, rootsIn);

    // Traverse through every descendant regardless of intermediate status so
    // an active/suspended leaf beneath a revoked/suspended/expired middle node
    // is still reached; apply `status = ANY(actOn)` on the UPDATE target.
    const rows = input.action === 'revoke'
      ? await tx<AffectedRow[]>`
          WITH RECURSIVE tree AS (
            SELECT g.id, g.id AS root_id, 0 AS depth
            FROM grants g
            WHERE g.id = ANY(${roots}) AND g.developer_id = ${developerId} AND g.status = ANY(${actOn})
            UNION
            SELECT c.id, t.root_id, t.depth + 1
            FROM grants c
            JOIN tree t ON c.parent_grant_id = t.id
            WHERE c.developer_id = ${developerId} AND t.depth < ${MAX_CASCADE_DEPTH}
          ),
          picked AS (SELECT DISTINCT ON (id) id, root_id, depth FROM tree ORDER BY id, depth),
          updated AS (
            UPDATE grants g SET status = 'revoked', revoked_at = NOW()
            FROM picked p
            WHERE g.id = p.id AND g.developer_id = ${developerId} AND g.status = ANY(${actOn})
            RETURNING g.id, p.root_id, p.depth, g.agent_id, g.principal_id, g.expires_at
          )
          SELECT u.id, u.root_id, u.depth, u.agent_id, u.principal_id, u.expires_at, a.did AS agent_did
          FROM updated u LEFT JOIN agents a ON a.id = u.agent_id
          ORDER BY u.depth, u.id`
      : await tx<AffectedRow[]>`
          WITH RECURSIVE tree AS (
            SELECT g.id, g.id AS root_id, 0 AS depth
            FROM grants g
            WHERE g.id = ANY(${roots}) AND g.developer_id = ${developerId} AND g.status = ANY(${actOn})
            UNION
            SELECT c.id, t.root_id, t.depth + 1
            FROM grants c
            JOIN tree t ON c.parent_grant_id = t.id
            WHERE c.developer_id = ${developerId} AND t.depth < ${MAX_CASCADE_DEPTH}
          ),
          picked AS (SELECT DISTINCT ON (id) id, root_id, depth FROM tree ORDER BY id, depth),
          updated AS (
            UPDATE grants g SET status = 'suspended'
            FROM picked p
            WHERE g.id = p.id AND g.developer_id = ${developerId} AND g.status = ANY(${actOn})
            RETURNING g.id, p.root_id, p.depth, g.agent_id, g.principal_id, g.expires_at
          )
          SELECT u.id, u.root_id, u.depth, u.agent_id, u.principal_id, u.expires_at, a.did AS agent_did
          FROM updated u LEFT JOIN agents a ON a.id = u.agent_id
          ORDER BY u.depth, u.id`;
    affected = rows;
    if (rows.length === 0) return;

    const ids = rows.map((row) => row.id);
    if (input.action === 'revoke') {
      await releaseWalletReservationsForGrants(tx, developerId, ids);
      // Credentials issued for these grants are revoked in the same
      // transaction. Fire-and-forget would let a status-list bit survive the
      // revocation: the delivery that caused it is finalised, every retry is
      // a duplicate, and the credential stays verifiable.
      await revokeVCsByGrantIds(ids, developerId, tx);
      // A revoked grant is never resumable.
      await tx`DELETE FROM grant_suspensions WHERE developer_id = ${developerId} AND grant_id = ANY(${ids})`;
    } else {
      for (const row of rows) {
        await tx`
          INSERT INTO grant_suspensions (grant_id, developer_id, root_grant_id, cause)
          VALUES (${row.id}, ${developerId}, ${row.root_id}, ${input.cause})
          -- Never move a grant to a different suspension: the one that
          -- suspended it first is the one whose resume restores it.
          ON CONFLICT (grant_id) DO NOTHING`;
      }
    }

    const head = await lockAuditChain(tx, developerId);
    const entries: PlatformAuditEntry[] = rows.map((row) => ({
      action: input.action === 'revoke' ? AUDIT_ACTIONS.revoke : AUDIT_ACTIONS.suspend,
      grantId: row.id,
      agentId: row.agent_id,
      ...(row.agent_did !== null ? { agentDid: row.agent_did } : {}),
      metadata: {
        grant_id: row.id,
        root_grant_id: row.root_id,
        depth: row.depth,
        cascade: row.depth > 0,
        cause: input.cause,
        trigger: trigger(input.cause, row.depth),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
        ...(input.context ?? {}),
      },
    }));
    await appendPlatformAuditEntries(tx, developerId, head, entries);
  }));

  return affected;
}

/** Everything that happens after the transaction commits: cache, credentials, events, metrics. */
async function announce(input: CascadeInput, rows: AffectedRow[]): Promise<void> {
  if (rows.length === 0) return;

  if (input.action === 'revoke') {
    // Redis accelerates the check; the database stays authoritative, so a
    // cache outage must not turn a committed revocation into a failed call.
    const redis = getRedis();
    await Promise.allSettled(rows.map(async (row) => {
      const ttl = Math.max(1, Math.floor((new Date(row.expires_at).getTime() - Date.now()) / 1000));
      await redis.set(`revoked:grant:${row.id}`, '1', 'EX', ttl);
    }));
    grantsRevokedTotal.inc(rows.length);
  }

  grantRevocationsTotal.inc({ action: input.action === 'revoke' ? 'revoked' : 'suspended', cause: input.cause }, rows.length);

  const byRoot = new Map<string, string[]>();
  for (const row of rows) {
    const list = byRoot.get(row.root_id) ?? [];
    list.push(row.id);
    byRoot.set(row.root_id, list);
  }
  await Promise.allSettled([...byRoot].map(([rootGrantId, grantIds]) => emitEvent(
    input.developerId,
    input.action === 'revoke' ? 'grant.revoked' : 'grant.suspended',
    {
      grantId: rootGrantId,
      cascade: grantIds.length > 1,
      cause: input.cause,
      grantIds,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.context ?? {}),
    },
  )));
}

export interface ResumeOutcome {
  status: 'resumed' | 'not_suspended' | 'ancestor_inactive';
  grantIds: string[];
}

/**
 * Restore the grants one suspension suspended. Refused while any ancestor of
 * the root is not active, so a subtree cannot come back under a revoked or
 * suspended parent.
 */
export async function resumeSuspendedGrants(
  sql: Sql,
  developerId: string,
  rootGrantId: string,
  context: Record<string, unknown> = {},
): Promise<ResumeOutcome> {
  let outcome: ResumeOutcome = { status: 'not_suspended', grantIds: [] };

  await withTransactionRetry('resume', () => sql.begin(async (raw) => {
    const tx = raw as unknown as TxSql;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${developerId}, 4))`;

    const roots = await tx<{ id: string; parent_grant_id: string | null }[]>`
      SELECT g.id, g.parent_grant_id
      FROM grants g JOIN grant_suspensions s ON s.grant_id = g.id AND s.developer_id = g.developer_id
      WHERE g.id = ${rootGrantId} AND g.developer_id = ${developerId}
        AND g.status = 'suspended' AND s.root_grant_id = ${rootGrantId}`;
    if (!roots[0]) return;

    if (roots[0].parent_grant_id !== null) {
      const ancestors = await tx<{ status: string }[]>`
        WITH RECURSIVE chain AS (
          SELECT p.id, p.parent_grant_id, p.status, 0 AS hops
          FROM grants p WHERE p.id = ${roots[0].parent_grant_id} AND p.developer_id = ${developerId}
          UNION ALL
          SELECT p.id, p.parent_grant_id, p.status, c.hops + 1
          FROM grants p JOIN chain c ON p.id = c.parent_grant_id
          WHERE p.developer_id = ${developerId} AND c.hops < ${MAX_CASCADE_DEPTH}
        )
        SELECT status FROM chain WHERE status <> 'active' LIMIT 1`;
      if (ancestors[0]) {
        outcome = { status: 'ancestor_inactive', grantIds: [] };
        return;
      }
    }

    const rows = await tx<AffectedRow[]>`
      WITH suspended AS (
        SELECT grant_id FROM grant_suspensions
         WHERE developer_id = ${developerId} AND root_grant_id = ${rootGrantId}
      ),
      updated AS (
        UPDATE grants g SET status = 'active'
        FROM suspended s
        WHERE g.id = s.grant_id AND g.developer_id = ${developerId} AND g.status = 'suspended'
        RETURNING g.id, ${rootGrantId}::text AS root_id, 0 AS depth, g.agent_id, g.principal_id, g.expires_at
      )
      SELECT u.*, a.did AS agent_did FROM updated u LEFT JOIN agents a ON a.id = u.agent_id ORDER BY u.id`;
    if (rows.length === 0) return;

    await tx`DELETE FROM grant_suspensions WHERE developer_id = ${developerId} AND root_grant_id = ${rootGrantId}`;

    const head = await lockAuditChain(tx, developerId);
    await appendPlatformAuditEntries(tx, developerId, head, rows.map((row) => ({
      action: AUDIT_ACTIONS.resume,
      grantId: row.id,
      agentId: row.agent_id,
      ...(row.agent_did !== null ? { agentDid: row.agent_did } : {}),
      metadata: { grant_id: row.id, root_grant_id: rootGrantId, ...context },
    })));
    outcome = { status: 'resumed', grantIds: rows.map((row) => row.id) };
  }));

  if (outcome.status === 'resumed') {
    grantRevocationsTotal.inc({ action: 'resumed', cause: 'api' }, outcome.grantIds.length);
    await emitEvent(developerId, 'grant.resumed', {
      grantId: rootGrantId,
      grantIds: outcome.grantIds,
      ...context,
    }).catch(() => { /* best effort */ });
  }
  return outcome;
}
