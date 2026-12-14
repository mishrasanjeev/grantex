import type { FastifyInstance } from 'fastify';
import type { McpAuthConfig } from '../types.js';
import { serverContext } from '../context.js';
import { ClientMetadataError } from '../lib/client-metadata.js';
import { createGrantexTokenVerifier, parseBasicAuth, secretMatches } from '../lib/verify.js';
import { readGrantTokenClaims } from '../lib/grant-token.js';
import { grantexCurrentGrantVerifier } from '../resource/grantex-current-grant.js';

interface IntrospectBody {
  token?: string;
  token_type_hint?: string;
}

export function registerIntrospectEndpoint(
  app: FastifyInstance,
  config: McpAuthConfig,
): void {
  const ctx = serverContext(config);
  const { storage } = ctx;
  const getClient = (clientId: string) => ctx.getClient(clientId).catch((err: unknown) => {
    if (err instanceof ClientMetadataError) return undefined;
    throw err;
  });
  // Tokens are issued by Grantex, not by this server: verify them against
  // the Grantex JWKS with iss/aud pinned. Fail closed when unconfigured.
  const verifier = createGrantexTokenVerifier(config);
  const currentGrant = config.introspectionCurrentGrant ?? grantexCurrentGrantVerifier(config.grantex);

  // Rate limited via @fastify/rate-limit plugin config (20 req/min)
  app.post<{ Body: IntrospectBody }>(
    '/introspect',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      if (!verifier.configured) {
        return reply.status(503).send({
          error: 'server_error',
          error_description: 'grantexIssuer is not configured; token introspection is disabled',
        });
      }

      const body = request.body ?? {};
      const token = body.token;

      if (!token || typeof token !== 'string') {
        return reply.status(400).send({
          error: 'invalid_request',
          error_description: 'token parameter is required',
        });
      }

      // Protected introspection defaults to authenticated confidential clients.
      const basicCreds = parseBasicAuth(
        request.headers.authorization,
      );
      if (!basicCreds && (config.allowUnauthenticatedIntrospection !== true || request.headers.authorization !== undefined)) {
        return reply.status(401).header('www-authenticate', 'Basic realm="mcp-introspection"').send({
          error: 'invalid_client', error_description: 'Client authentication is required for introspection',
        });
      }
      if (basicCreds) {
        const [clientId, clientSecret] = basicCreds;
        const client = await getClient(clientId);
        if (!client || !secretMatches(client.clientSecretHash, clientSecret)) {
          return reply.status(401).send({
            error: 'invalid_client',
            error_description: 'Invalid client credentials',
          });
        }
      }

      try {
        // Signature + alg allow-list + iss + aud (when configured).
        const payload = await verifier.verify(token);

        // A token revoked through this server is inactive even though its
        // signature is still valid. A storage failure throws into the catch
        // below and the token is reported inactive (fail closed).
        if (typeof payload.jti !== 'string' || await storage.isTokenRevoked(payload.jti)) {
          return reply.send({ active: false });
        }
        if (currentGrant !== 'none' && await currentGrant.verify(token) !== true) {
          return reply.send({ active: false });
        }

        // Build RFC 7662 introspection response supporting both 0.6/0.7 (`scope` +
        // `urn:grantex:grant`) and pre-0.6 (`scp` + legacy alias) grant tokens.
        const claims = readGrantTokenClaims(payload as Record<string, unknown>);
        const scopes = claims.scopes.length > 0 ? claims.scopes.join(' ') : undefined;

        const response: Record<string, unknown> = {
          active: true,
          ...(scopes !== undefined ? { scope: scopes } : {}),
          ...(payload.sub !== undefined ? { sub: payload.sub } : {}),
          ...(payload.exp !== undefined ? { exp: payload.exp } : {}),
          ...(payload.iat !== undefined ? { iat: payload.iat } : {}),
          ...(payload.jti !== undefined ? { jti: payload.jti } : {}),
          ...(payload.iss !== undefined ? { iss: payload.iss } : {}),
          ...(payload.aud !== undefined ? { aud: payload.aud } : {}),
          token_type: 'bearer',
        };

        // Grantex extension claims
        if (claims.agentDid) {
          response['grantex_agent_did'] = claims.agentDid;
        }
        if (claims.developerId) {
          response['client_id'] = claims.developerId;
        }
        if (claims.grantId) {
          response['grantex_grant_id'] = claims.grantId;
        }
        response['grantex_delegation_depth'] = claims.delegationDepth ?? 0;

        const grantRecord = payload['urn:grantex:grant'] as Record<string, unknown> | undefined;
        const parentAgent = typeof grantRecord?.['parent_agent_did'] === 'string'
          ? grantRecord['parent_agent_did']
          : typeof payload['parentAgt'] === 'string'
            ? payload['parentAgt']
            : undefined;
        if (parentAgent) {
          response['grantex_parent_agent'] = parentAgent;
        }
        if (payload['bdg'] !== undefined) {
          response['grantex_budget_remaining'] = payload['bdg'];
        }

        return reply.send(response);
      } catch {
        // Any error (expired, malformed, signature invalid) => inactive
        return reply.send({ active: false });
      }
    },
  );
}
