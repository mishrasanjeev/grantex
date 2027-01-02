import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { Sql } from 'postgres';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('Wave 0 security containment regressions (GX-H5, GX-H9)', () => {
  it('enforces developer-wide operator override lockout on unbound decision requests without agentId/grantId (GX-H5)', async () => {
    const storeSource = readFileSync(
      join(ROOT, 'apps', 'auth-service', 'src', 'lib', 'decisions', 'store.ts'),
      'utf-8',
    );
    expect(storeSource).not.toMatch(/if\s*\([^)]*(?:agentId|agent_id)[^)]*\)\s*\{\s*await assertIssuanceOpen/);

    const { createDecisionRequest } = await import('../src/lib/decisions/store.js');
    const { IssuanceFrozenError } = await import('../src/lib/revocation/issuance-freeze.js');
    vi.stubEnv('EMERGENCY_STOP_ENABLED', 'true');
    try {
      const calls: string[] = [];
      const tx = vi.fn(async (strings: TemplateStringsArray) => {
        const q = strings.join(' ');
        calls.push(q);
        if (q.includes('FROM decision_cases')) return [{ case_version: 'v1' }];
        if (q.includes('INSERT INTO decision_cases')) return [{ case_id: 'case_01' }];
        if (q.includes('FROM issuance_freezes')) {
          return [{ id: 'frz_dev_01', scope_type: 'developer', scope_id: 'dev_01', stop_id: 'stop_01' }];
        }
        return [];
      });
      const sql = Object.assign(tx, {
        begin: async <T>(fn: (t: unknown) => Promise<T>) => fn(tx),
        json: (v: unknown) => v,
      }) as unknown as Sql;

      await expect(
        createDecisionRequest(sql, {
          developerId: 'dev_01',
          action: { case_id: 'case_01', action: 'case_decision', decision: 'approve', subject: 'gb:00000001' },
          connector: 'test-connector',
          caseVersion: 'v1',
          approvalsRequired: 1,
          expiresInSeconds: 600,
          review: {
            memo: 'test',
            memoHash: `sha256:${'A'.repeat(43)}`,
            policyScore: { score: 0.9 },
            policyScoreHash: `sha256:${'B'.repeat(43)}`,
          },
        }),
      ).rejects.toBeInstanceOf(IssuanceFrozenError);

      expect(calls.some((q) => q.includes('issuance_freezes'))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('prevents bash input interpolation in vvaharness.yml and revocation-release.yml and separates PR scan from publish (GX-H9)', () => {
    const vvah = readFileSync(join(ROOT, '.github', 'workflows', 'vvaharness.yml'), 'utf-8');
    expect(vvah).not.toContain('args+=(--stop-after "${{ inputs.stop_after }}")');
    expect(vvah).toContain('INPUT_STOP_AFTER: ${{ inputs.stop_after }}');

    const revRel = readFileSync(join(ROOT, '.github', 'workflows', 'revocation-release.yml'), 'utf-8');
    expect(revRel).not.toContain('scripts/revocation-release-test.sh "${{ inputs.trials');
    expect(revRel).toContain('INPUT_TRIALS: ${{ inputs.trials');

    const pubImg = readFileSync(join(ROOT, '.github', 'workflows', 'publish-auth-service-image.yml'), 'utf-8');
    expect(pubImg).toMatch(/^\s+scan:\s*$/m);
    expect(pubImg).toMatch(/^\s+publish:\s*$/m);
    expect(pubImg).toContain("if: github.event_name != 'pull_request'");
  });
});
