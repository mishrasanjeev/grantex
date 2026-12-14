import { describe, expect, it, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type postgres from 'postgres';
import { deriveAcpDelegatePaymentEnvelope } from '../src/lib/commerce/acp-delegate-payment.js';
import type { VerifiedPassport } from '../src/lib/commerce/passport.js';
import { renderUcpBusinessProfile, type UcpBackingArtifact } from '../src/lib/commerce/ucp-profile.js';
import {
  envServiceTenants,
  invalidateServiceTenantAccess,
  serviceTenantAccess,
} from '../src/lib/commerce/oacp-service-tenants.js';
import {
  createWalletPaymentApproval,
  decideWalletPaymentApproval,
  evaluateWalletSpendPolicies,
  WalletSpendPolicyError,
} from '../src/lib/wallet-spend-policy.js';
import { recordArbiterDecision } from '../src/lib/commerce/oacp-arbiter-decisions.js';

type Sql = ReturnType<typeof postgres>;

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const MIGRATION_145_PATH = join(TEST_DIR, '../src/db/migrations/145_oacp_mandate_arbiter_integrity.sql');

function createMockSql(handler: (query: string, values: unknown[]) => unknown) {
  const calls: Array<{ query: string; values: unknown[] }> = [];
  const fn = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join(' ? ');
    calls.push({ query, values });
    return Promise.resolve(handler(query, values));
  });
  (fn as unknown as Record<string, unknown>)['json'] = (val: unknown) => val;
  (fn as unknown as Record<string, unknown>)['unsafe'] = vi.fn((query: string, values: unknown[] = []) => {
    calls.push({ query, values });
    return Promise.resolve(handler(query, values));
  });
  (fn as unknown as Record<string, unknown>)['begin'] = async (cb: (tx: unknown) => Promise<unknown>) => cb(fn);
  return { sql: fn as unknown as Sql, calls };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  invalidateServiceTenantAccess();
});

describe('PR-8 OACP mandates, arbiter, UCP, and prepaid wallet hardening', () => {
  describe('migration 145 (C-17, H-14)', () => {
    it('defines composite arbiter PK, active payment mandate uniqueness, and ACP allowances table', () => {
      const sqlText = readFileSync(MIGRATION_145_PATH, 'utf8');
      expect(sqlText).toContain('PRIMARY KEY (tenant_id, decision_id)');
      expect(sqlText).toContain('uq_oacp_mandates_active_payment_per_cart');
      expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS commerce_acp_allowances');
      expect(sqlText).toContain('uq_commerce_acp_allowances_session');
      expect(sqlText).not.toMatch(/CONCURRENTLY/i);
    });
  });

  describe('C-17 ACP delegate-payment remainingCap and bindRequestedAmount', () => {
    const basePassport: VerifiedPassport = {
      jti: 'cpp_01TEST',
      kid: 'kid_1',
      passportType: 'checkout',
      tenantId: 'cten_1',
      merchantId: 'mch_1',
      agentId: 'shopper-01',
      consentRecordId: 'ccr_1',
      subject: 'buyer_1',
      scopes: ['commerce:checkout.create', 'commerce:payment.initiate'],
      maxAmount: 10000,
      currency: 'INR',
      policyVersion: 'v1',
      presence: 'human_not_present',
      amr: ['consent'],
      environment: 'sandbox',
      issuedAt: 1_700_000_000,
      notBefore: 1_700_000_000,
      expiresAt: 1_700_003_600,
    };

    it('enforces remainingCap across multiple checkout sessions and optionally binds requested amount', () => {
      const bound = deriveAcpDelegatePaymentEnvelope(basePassport, {
        checkout_session_id: 'csn_1',
        amount: 4000,
        remainingCap: 10000,
        bindRequestedAmount: true,
      });
      expect(bound.allowance.max_amount).toBe(4000);

      expect(() => deriveAcpDelegatePaymentEnvelope(basePassport, {
        checkout_session_id: 'csn_2',
        amount: 7000,
        remainingCap: 6000,
      })).toThrow(/exceeds the passport amount cap/i);
    });
  });

  describe('H-09 & L-2 UCP profile suspended artifact exclusion and valid_until discovery expiry', () => {
    const NOW = '2026-10-20T10:00:00.000Z';
    const LATER = '2026-10-20T16:00:00.000Z';
    const SOONER = '2026-10-20T10:15:00.000Z';
    const baseFamilies = [
      'merchant_profile', 'seller_agent_card', 'connector_evidence', 'catalog_snapshot', 'offer_price_snapshot',
      'inventory_snapshot', 'policy_scope', 'public_discovery_state', 'mandate_capability', 'protocol_adapter',
      'authority_request_status',
    ];

    function buildArtifacts(overrides: Record<string, Partial<UcpBackingArtifact>> = {}): UcpBackingArtifact[] {
      return baseFamilies.map((family, i) => ({
        artifact_id: `oacp_art_${String(i).padStart(26, '0')}`,
        family,
        status: 'issued',
        expires_at: LATER,
        suspended_at: null,
        payload: family === 'mandate_capability'
          ? { mandate_capability_status: 'verified' }
          : family === 'public_discovery_state'
            ? {
                public_discovery_state: 'enabled',
                public_discovery_publication_allowed: true,
                serving_host: 'merchant.example',
                namespace_attestation_ref: 'nsatt_01',
              }
            : {},
        ...overrides[family],
      }));
    }

    it('withholds capabilities backed by a suspended artifact (H-09)', () => {
      const rendered = renderUcpBusinessProfile({
        version: '2026-04-08',
        artifacts: buildArtifacts({ inventory_snapshot: { suspended_at: NOW } }),
        served: ['dev.ucp.shopping.checkout', 'dev.ucp.shopping.catalog.search'],
        rest_endpoint: 'https://merchant.example/ucp/v1',
        now_iso: NOW,
      });
      expect(rendered.profile.ucp.capabilities['dev.ucp.shopping.checkout']).toBeUndefined();
      expect(rendered.withheld).toContainEqual({
        name: 'dev.ucp.shopping.checkout',
        reason: 'missing_backing_artifact',
        missing_families: ['inventory_snapshot'],
      });
    });

    it('caps valid_until by enabled public_discovery_state expiry (L-2)', () => {
      const rendered = renderUcpBusinessProfile({
        version: '2026-04-08',
        artifacts: buildArtifacts({ public_discovery_state: { expires_at: SOONER } }),
        served: ['dev.ucp.shopping.catalog.search'],
        rest_endpoint: 'https://merchant.example/ucp/v1',
        now_iso: NOW,
      });
      expect(rendered.publication_allowed).toBe(true);
      expect(rendered.valid_until).toBe(SOONER);
    });
  });

  describe('H-14 tenant-scoped arbiter decision lookup and conflict', () => {
    it('scopes stored decision SELECT and ON CONFLICT to (tenant_id, decision_id)', async () => {
      const { sql, calls } = createMockSql((query, values) => {
        if (query.includes('INSERT INTO commerce_arbiter_decisions')) {
          return [{
            decision_id: values[0],
            outcome: values[7],
            request_hash: values[13],
            grant_jti: values[14],
            grant_claims: values[15],
          }];
        }
        return [];
      });

      const res = await recordArbiterDecision(sql, {
        decision_id: 'arb_shared_01',
        tenant_id: 'cten_TENANT_A',
        merchant_id: 'mch_1',
        seller_agent_id: 'seller-01',
        buyer_agent_id: 'shopper-01',
        action: 'purchase_handoff',
        action_hash: 'a'.repeat(64),
        outcome: 'refuse',
        rules_evaluated: ['mandate_present'],
        failing_rule: 'mandate_present',
        evidence: {
          mandate_ref: null, mandate_hash: null, consent_ref: null, consent_status: null, passport_ref: null, artifact_ids: [],
        },
        decided_at: new Date().toISOString(),
        policy_version: 'v1',
      }, 'svc_1');

      expect(res.status).toBe(201);
      const selectCall = calls.find((c) => c.query.includes('FROM commerce_arbiter_decisions'));
      expect(selectCall?.query).toContain('tenant_id =');
      expect(selectCall?.query).toContain('decision_id =');
      const insertCall = calls.find((c) => c.query.includes('INSERT INTO commerce_arbiter_decisions'));
      expect(insertCall?.query).toContain('ON CONFLICT (tenant_id, decision_id) DO NOTHING');
    });
  });

  describe('M-14 OACP service-tenant UUID case normalization', () => {
    it('matches mixed-case UUIDs against envServiceTenants case-insensitively', async () => {
      const lower = '123e4567-e89b-12d3-a456-426614174000';
      const upper = lower.toUpperCase();
      vi.stubEnv('COMMERCE_C6Z_AUTHORITY_SERVICE_TENANTS', upper);
      expect(envServiceTenants().has(lower)).toBe(true);

      const { sql } = createMockSql(() => []);
      const access = await serviceTenantAccess(sql, lower);
      expect(access.allowed).toBe(true);
      expect(access.env_listed).toBe(true);
      expect(access.tenant_id).toBe(lower);
    });
  });

  describe('H-06, H-07, M-07 prepaid wallet spend-policy and approval hardening', () => {
    it('isolates principal-owned policies and normalizes mixed-case 0x EVM recipient/asset in usageForPolicy', async () => {
      const { sql, calls } = createMockSql((query) => {
        if (query.includes('FROM wallet_spend_policies')) {
          return [{
            id: 'wsp_1',
            name: 'Principal A Agent Cap',
            version: 1,
            developer_id: 'dev_1',
            principal_id: 'principal_A',
            scope_type: 'agent',
            scope_id: 'ag_1',
            effect: 'limit',
            window_type: 'calendar_day',
            window_seconds: null,
            max_amount: '1000',
            max_count: null,
            on_exceed: 'deny',
            require_verified_merchant: false,
            recipients: ['0xAbCdEf0123456789aBcDeF0123456789AbCdEf01'],
            resource_origins: [],
            action_scopes: [],
            assets: ['0x1111111111111111111111111111111111111111'],
            networks: ['eip155:1'],
            merchant_ids: [],
            purposes: [],
            project_ids: [],
            cost_centers: [],
          }];
        }
        if (query.includes('FROM wallet_payment_reservations')) {
          return [{ amount: '600', count: 1 }];
        }
        return [];
      });

      const res = await evaluateWalletSpendPolicies(sql as never, {
        developerId: 'dev_1',
        principalId: 'principal_A',
        agentId: 'ag_1',
        grantId: 'grnt_1',
        walletId: 'wal_1',
        assignmentId: 'wasg_1',
        budgetGroup: null,
        requestHash: 'hash_1',
        amount: '500',
        asset: '0x1111111111111111111111111111111111111111',
        network: 'eip155:1',
        recipient: '0xabcdef0123456789abcdef0123456789abcdef01',
        resource: 'https://merchant.example/pay',
        scope: 'wallet:spend',
        merchantId: null,
        purpose: null,
        projectId: null,
        costCenter: null,
      });

      expect(res.decision).toBe('denied');
      const usageCall = calls.find((c) => c.query.includes('FROM wallet_payment_reservations'));
      expect(usageCall?.query).toContain('r.principal_id =');
      expect(usageCall?.values).toContain('principal_A');
      expect(usageCall?.query).toContain("CASE WHEN r.recipient ~ '^0x[0-9a-fA-F]{40}$' THEN lower(r.recipient)");
      expect(usageCall?.query).toContain("CASE WHEN r.asset ~ '^0x[0-9a-fA-F]{40}$' THEN lower(r.asset)");
    });

    it('expires stale approval rows before insert and commits expiration before throwing 409 (M-07)', async () => {
      const { sql, calls } = createMockSql((query) => {
        if (query.includes('INSERT INTO wallet_payment_approval_requests')) {
          return [{
            id: 'wapr_new',
            wallet_id: 'wal_1',
            assignment_id: 'wasg_1',
            agent_id: 'ag_1',
            amount: '500',
            asset: 'USDC',
            network: 'eip155:8453',
            recipient: '0x0000000000000000000000000000000000000001',
            resource: 'https://merchant.example/pay',
            scope: 'wallet:spend',
            policy_ids: ['wsp_1'],
            status: 'pending',
            expires_at: new Date(Date.now() + 600_000).toISOString(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }];
        }
        return [];
      });

      await createWalletPaymentApproval(sql, {
        developerId: 'dev_1',
        principalId: 'user_1',
        agentId: 'ag_1',
        grantId: 'grnt_1',
        walletId: 'wal_1',
        assignmentId: 'wasg_1',
        budgetGroup: null,
        requestHash: 'reqhash_1',
        amount: '500',
        asset: 'USDC',
        network: 'eip155:8453',
        recipient: '0x0000000000000000000000000000000000000001',
        resource: 'https://merchant.example/pay',
        scope: 'wallet:spend',
        merchantId: null,
        purpose: null,
        projectId: null,
        costCenter: null,
      }, {
        decision: 'approval_required',
        matchedPolicyIds: ['wsp_1'],
        requiredApprovalPolicyIds: ['wsp_1'],
        approvalPolicyIds: ['wsp_1'],
        evaluations: [],
      });

      const expireIdx = calls.findIndex((c) => c.query.includes("SET status = 'expired'") && c.query.includes('expires_at <= NOW()'));
      const insertIdx = calls.findIndex((c) => c.query.includes('INSERT INTO wallet_payment_approval_requests'));
      expect(expireIdx).toBeGreaterThan(-1);
      expect(expireIdx).toBeLessThan(insertIdx);

      // Verify decideWalletPaymentApproval commits inside tx (does not throw inside tx)
      let committed = false;
      const decideSql = createMockSql((query) => {
        if (query.includes('SELECT * FROM wallet_payment_approval_requests')) {
          return [{
            id: 'wapr_expired',
            status: 'pending',
            expires_at: new Date(Date.now() - 60_000).toISOString(),
          }];
        }
        return [];
      });
      (decideSql.sql as unknown as Record<string, unknown>)['begin'] = async (cb: (tx: unknown) => Promise<unknown>) => {
        const out = await cb(decideSql.sql);
        committed = true;
        return out;
      };

      await expect(decideWalletPaymentApproval(decideSql.sql, { developerId: 'dev_1', principalId: 'user_1' }, 'wapr_expired', 'approved'))
        .rejects.toThrow(WalletSpendPolicyError);
      expect(committed).toBe(true);
    });
  });

  describe('static contract guards for C-17, H-08, H-09, M-08', () => {
    it('verifies mandates non-malleable passkey hash + FOR UPDATE parent lock, settlement suspended/expiry filter, and wallet lock order', () => {
      const mandatesSrc = readFileSync(join(TEST_DIR, '../src/lib/commerce/mandates.ts'), 'utf8');
      expect(mandatesSrc).toContain('isCanonicalBase64Url');
      expect(mandatesSrc).toContain('sha256b64url(authData)');
      expect(mandatesSrc).toContain('FOR UPDATE');
      expect(mandatesSrc).toContain('payment_mandate_already_issued');

      const artifactStoreSrc = readFileSync(join(TEST_DIR, '../src/lib/commerce/oacp-artifact-store.ts'), 'utf8');
      expect(artifactStoreSrc).toContain('suspended_at IS NULL');

      const settlementSrc = readFileSync(join(TEST_DIR, '../src/lib/commerce/settlement-evidence-store.ts'), 'utf8');
      expect(settlementSrc).toContain("suspended_at IS NULL AND expires_at > NOW() AND family <> 'revocation'");

      const walletSrc = readFileSync(join(TEST_DIR, '../src/lib/prepaid-wallet.ts'), 'utf8');
      expect(walletSrc).toContain("input.network.startsWith('eip155:')");
      expect(walletSrc).toContain('FROM prepaid_wallets');
      expect(walletSrc).toContain('FOR UPDATE OF w, a');
      expect(walletSrc).toContain('releasedExpired > 0');
    });
  });
});
