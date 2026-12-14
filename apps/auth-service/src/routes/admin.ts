import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'node:crypto';
import type postgres from 'postgres';
import { getSql } from '../db/client.js';
import { config } from '../config.js';
import { PrepaidWalletError } from '../lib/prepaid-wallet.js';
import { verifyWalletLedger } from '../lib/wallet-ledger-chain.js';

export async function loadAdminStats(sql: ReturnType<typeof postgres>) {
  const [stats] = await sql`
    SELECT
      COUNT(*)::int AS total_developers,
      COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::int AS last_24h,
      COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int AS last_7d,
      COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '30 days')::int AS last_30d,
      COALESCE((
        SELECT jsonb_object_agg(mode, count)
        FROM (SELECT mode, COUNT(*)::int AS count FROM developers GROUP BY mode) modes
      ), '{}'::jsonb) AS by_mode,
      (SELECT COUNT(*)::int FROM agents) AS total_agents,
      (SELECT COUNT(*)::int FROM grants) AS total_grants
    FROM developers
  `;

  return {
    totalDevelopers: stats!['total_developers'],
    last24h: stats!['last_24h'],
    last7d: stats!['last_7d'],
    last30d: stats!['last_30d'],
    byMode: stats!['by_mode'] as Record<string, number>,
    totalAgents: stats!['total_agents'],
    totalGrants: stats!['total_grants'],
  };
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  const adminKey = config.adminApiKey;

  function checkAdmin(request: FastifyRequest, reply: FastifyReply): boolean {
    if (!adminKey) {
      reply.status(503).send({ message: 'Admin API not configured', code: 'SERVICE_UNAVAILABLE', requestId: request.id });
      return false;
    }
    const auth = request.headers.authorization;
    const expected = Buffer.from(`Bearer ${adminKey}`);
    const actual = Buffer.from(auth ?? '');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      reply.status(401).send({ message: 'Unauthorized', code: 'UNAUTHORIZED', requestId: request.id });
      return false;
    }
    return true;
  }

  // GET /v1/admin/stats — aggregate platform stats
  app.get(
    '/v1/admin/stats',
    { config: { skipAuth: true, rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!checkAdmin(request, reply)) return;

      return reply.send(await loadAdminStats(getSql()));
    },
  );

  // GET /v1/admin/prepaid-wallets/:walletId/ledger/verification — recompute
  // one wallet's ledger hash chain (migration 134); failures name each
  // edited, deleted or reordered entry.
  app.get<{ Params: { walletId: string } }>(
    '/v1/admin/prepaid-wallets/:walletId/ledger/verification',
    { config: { skipAuth: true, rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!checkAdmin(request, reply)) return;
      try {
        return reply.send(await verifyWalletLedger(getSql(), request.params.walletId));
      } catch (error) {
        if (error instanceof PrepaidWalletError) {
          return reply.status(error.statusCode).send({ message: error.message, code: error.code, requestId: request.id });
        }
        throw error;
      }
    },
  );

  // GET /v1/admin/developers — paginated developer list
  app.get(
    '/v1/admin/developers',
    { config: { skipAuth: true, rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!checkAdmin(request, reply)) return;

      const sql = getSql();
      const query = request.query as Record<string, string | undefined>;
      const page = Math.max(1, parseInt(query.page ?? '1', 10) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(query.pageSize ?? '50', 10) || 50));
      const offset = (page - 1) * pageSize;

      const [developers, countRows] = await Promise.all([
        sql`
          SELECT id, name, email, mode, created_at
          FROM developers
          ORDER BY created_at DESC
          LIMIT ${pageSize} OFFSET ${offset}
        `,
        sql`SELECT COUNT(*)::int AS count FROM developers`,
      ]);

      return reply.send({
        developers: developers.map((d) => ({
          id: d.id,
          name: d.name,
          email: d.email,
          mode: d.mode,
          createdAt: d.created_at,
        })),
        total: countRows[0]!['count'],
        page,
        pageSize,
      });
    },
  );

  // PATCH /v1/admin/developers/:id/plan — Set developer plan (admin only)
  app.patch<{ Params: { id: string }; Body: { plan: string } }>(
    '/v1/admin/developers/:id/plan',
    { config: { skipAuth: true, rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!checkAdmin(request, reply)) return;

      const { id } = request.params;
      const body = (request.body ?? {}) as Partial<{ plan: string }>;
      const plan = body.plan;

      if (!plan || !['free', 'pro', 'enterprise'].includes(plan)) {
        return reply.status(400).send({ message: "plan must be 'free', 'pro', or 'enterprise'", code: 'BAD_REQUEST', requestId: request.id });
      }

      const sql = getSql();
      const devRows = await sql`SELECT id FROM developers WHERE id = ${id} LIMIT 1`;
      if (!devRows[0]) {
        return reply.status(404).send({ message: 'Developer not found', code: 'NOT_FOUND', requestId: request.id });
      }

      // Upsert subscription and ensure status is active when admin sets plan
      await sql`
        INSERT INTO subscriptions (id, developer_id, plan, status, created_at, updated_at)
        VALUES (${`sub_admin_${id}`}, ${id}, ${plan}, 'active', NOW(), NOW())
        ON CONFLICT (developer_id) DO UPDATE SET plan = ${plan}, status = 'active', updated_at = NOW()
      `;

      return reply.send({ developerId: id, plan });
    },
  );
}
