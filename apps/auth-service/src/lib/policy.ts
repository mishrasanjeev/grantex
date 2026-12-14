/**
 * Policy evaluation logic.
 *
 * Policies are evaluated highest-priority first. The first matching policy
 * wins. If no policy matches, the caller continues with the normal consent
 * flow.
 */

export interface PolicyRow {
  id: string;
  effect: 'allow' | 'deny';
  priority: number;
  agent_id: string | null;
  principal_id: string | null;
  scopes: string[] | null;
  time_of_day_start: string | null;
  time_of_day_end: string | null;
}

export interface PolicyContext {
  agentId: string;
  principalId: string;
  scopes: string[];
  /** Current UTC time as "HH:MM" — injectable for testing. */
  nowUtcHHMM?: string;
}

export interface PolicyEvalOptions {
  /**
   * When true, evaluate all matching `deny` policies (highest priority first)
   * before evaluating any `allow` policy, matching SPEC.md §11.4. Defaults to
   * false (strict priority-first order).
   */
  denyBeforeAllow?: boolean;
}

/**
 * Return the first matching policy, or `null` if none match.
 *
 * Policies must be provided in priority order (highest first). When
 * `options.denyBeforeAllow` is true, matching `deny` rules are checked first
 * (in priority order) before matching `allow` rules.
 *
 * Callers that report *which* policy decided a request must use this rather
 * than re-deriving it — picking the first row in the list instead attributes
 * every decision to the highest-priority policy whether or not it matched.
 */
export function findMatchingPolicy(
  policies: PolicyRow[],
  ctx: PolicyContext,
  options?: PolicyEvalOptions,
): PolicyRow | null {
  const time = ctx.nowUtcHHMM ?? utcHHMM(new Date());

  if (options?.denyBeforeAllow) {
    for (const policy of policies) {
      if (policy.effect === 'deny' && matchesPolicy(policy, ctx, time)) return policy;
    }
    for (const policy of policies) {
      if (policy.effect === 'allow' && matchesPolicy(policy, ctx, time)) return policy;
    }
    return null;
  }

  for (const policy of policies) {
    if (matchesPolicy(policy, ctx, time)) return policy;
  }

  return null;
}

/**
 * Return the effect of the first matching policy, or `null` if none match.
 *
 * Policies must be provided in priority order (highest first).
 */
export function evaluatePolicies(
  policies: PolicyRow[],
  ctx: PolicyContext,
  options?: PolicyEvalOptions,
): 'allow' | 'deny' | null {
  return findMatchingPolicy(policies, ctx, options)?.effect ?? null;
}

function matchesPolicy(
  policy: PolicyRow,
  ctx: PolicyContext,
  nowHHMM: string,
): boolean {
  // Agent condition
  if (policy.agent_id !== null && policy.agent_id !== ctx.agentId) return false;

  // Principal condition
  if (policy.principal_id !== null && policy.principal_id !== ctx.principalId)
    return false;

  // Scope condition. The two effects need opposite tests:
  //
  //   allow — every requested scope must be covered, otherwise the policy
  //           would grant scopes it never listed.
  //   deny  — any overlap is enough. Requiring containment here let a caller
  //           slip past a deny rule by tacking an unrelated scope onto the
  //           request: a deny on ['payments:transfer'] stopped matching as
  //           soon as 'calendar:read' was requested alongside it.
  if (policy.scopes !== null) {
    const policyScopes = new Set(policy.scopes);
    const matches = policy.effect === 'deny'
      ? ctx.scopes.some((s) => policyScopes.has(s))
      : ctx.scopes.every((s) => policyScopes.has(s));
    if (!matches) return false;
  }

  // Time-of-day condition
  if (policy.time_of_day_start !== null && policy.time_of_day_end !== null) {
    if (!isInTimeWindow(nowHHMM, policy.time_of_day_start, policy.time_of_day_end))
      return false;
  }

  return true;
}

/** Returns true if `now` is within [start, end) (handles midnight wrap). */
function isInTimeWindow(now: string, start: string, end: string): boolean {
  if (start <= end) {
    return now >= start && now < end;
  }
  // Wraps midnight: e.g. start=22:00, end=06:00
  return now >= start || now < end;
}

function utcHHMM(date: Date): string {
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
