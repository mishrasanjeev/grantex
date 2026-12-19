# Grantex Deployment Guide

> **Commercial agreement required.** Any organisation must sign a commercial
> agreement with Orchestrum Technologies LLP before using, evaluating,
> self-hosting or deploying the Grantex platform, or using the hosted service
> commercially. Use without one is not licensed under the
> [Orchestrum Personal Use License 1.0](LICENSE) and infringes Orchestrum's
> copyright; your rights under the licence end under its section 5
> (Termination). Individuals' own personal use is free, and the SDKs are
> Apache-2.0. Contact [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in)
> and see [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md).

Complete guide to deploying the Grantex authorization platform in your environment.

---

## System Requirements

| Component | Minimum | Recommended | Purpose |
|-----------|---------|-------------|---------|
| **Node.js (source builds/tests)** | 22.12.0 | 24 LTS | Vitest 5 and repository build tooling; use the pinned Node 26 auth-service Docker image for container deployment |
| **Python** | 3.10 | 3.12+ | Current Python SDK, FastAPI middleware and integration source; Strands requires 3.11+ |
| **Go** | 1.26.1 | 1.26.12+ | Go SDK (the Terraform provider currently requires 1.25+) |
| **PostgreSQL** | 14 | 16 | Primary database |
| **Redis** | 6 | 7+ | Caching, rate limiting, pub/sub, revocation |
| **Docker** | 20.10+ | 24+ | Containerized deployment (optional) |
| **OS** | Linux (Ubuntu 22.04+), macOS 13+, Windows 11 | Ubuntu 24.04 LTS | Any |
| **Memory** | 512MB | 2GB+ | Auth service + DB + Redis |
| **Disk** | 1GB | 10GB+ | Database storage, logs |

---

## Deployment Files

| File | Purpose |
|------|---------|
| `DEPLOYMENT.md` | This guide |
| `requirements.txt` | Python package dependencies |
| `docker-compose.yml` | Dev stack (auth service + PostgreSQL + Redis) |
| `docker-compose.prod.yml` | Production Docker stack |
| `apps/auth-service/Dockerfile` | Auth service container image |
| `apps/auth-service/.env.example` | Baseline environment template; `src/config.ts` is authoritative |
| `apps/auth-service/package.json` | Node.js dependencies |
| `apps/auth-service/package-lock.json` | Pinned Node.js dependencies |
| `apps/auth-service/src/db/migrations/` | Ordered SQL migrations (the directory is the authoritative list) |
| `packages/gateway/Dockerfile` | Gateway reverse proxy container |
| `deploy/gcp/setup.sh` | Google Cloud Run setup (`grantex-auth-sa` runtime SA) |
| `deploy/gcp/setup-wif.sh` | Workload Identity Federation setup (`grantex-ci-deployer-sa` pinned to `refs/heads/main`) |
| `deploy/gcp/dns.sh` | DNS configuration |
| `deploy/helm/grantex/` | Kubernetes Helm chart (19 files) |
| `deploy/helm/grantex/values.yaml` | Helm default values |
| `deploy/nginx/nginx.conf` | Nginx reverse proxy config |
| `deploy/grafana/` | 2 Grafana dashboard JSON files |
| `firebase.json` | Firebase Hosting config (portal + landing page) |
| `.zap/rules.tsv` | OWASP ZAP security scan rules |
| `.github/workflows/deploy.yml` | CI/CD deploy to Cloud Run |
| `.github/workflows/deploy-portal.yml` | CI/CD deploy portal to Firebase |

---

## Quick Start (Docker Compose)

The fastest way to run the full stack:

```bash
git clone https://github.com/mishrasanjeev/grantex.git
cd grantex
docker compose up -d
```

This starts:
- Auth service on port 3001
- PostgreSQL on port 5432
- Redis on port 6379

---

## Manual Deployment

### Step 1: Database

```bash
# PostgreSQL 16
sudo apt install postgresql-16
sudo -u postgres createdb grantex
sudo -u postgres psql -c "CREATE USER grantex WITH PASSWORD 'your-secure-password';"
sudo -u postgres psql -c "GRANT ALL ON DATABASE grantex TO grantex;"
```

### Step 2: Redis

```bash
# Redis 7
sudo apt install redis-server
sudo systemctl enable redis-server
```

### Step 3: Auth Service

```bash
cd apps/auth-service

# Copy and edit environment variables
cp .env.example .env
# Edit .env — set DATABASE_URL, REDIS_URL, RSA_PRIVATE_KEY, JWT_ISSUER
# See "Environment Variables" section below for all options

npm ci
npm run build

# Startup applies all pending idempotent migrations before listening.
# Load the reviewed production environment explicitly.
NODE_ENV=production node --env-file=.env dist/index.js
```

The service starts on port 3001 by default.

#### Prebuilt image

Instead of building from source you can run the published image,
`ghcr.io/mishrasanjeev/grantex-auth-service`, for `linux/amd64` and
`linux/arm64`. It is built by `.github/workflows/publish-auth-service-image.yml`
on every change to `main` (tags `main` and `sha-<commit>`) and on `v*` release
tags, is vulnerability-scanned before it is pushed, and carries a build
provenance attestation, an SBOM attestation and a keyless cosign signature.
The package is public, so pulling it needs no registry login. Pin it by
digest, and verify the signature and provenance before first use:

```bash
cosign verify ghcr.io/mishrasanjeev/grantex-auth-service@sha256:<digest> \
  --certificate-identity-regexp '^https://github.com/mishrasanjeev/grantex/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com

gh attestation verify oci://ghcr.io/mishrasanjeev/grantex-auth-service@sha256:<digest> \
  --owner mishrasanjeev
```

The signature is stored in the Sigstore bundle format, so verification needs
cosign 3.0 or later; cosign 2.x reports `no signatures found`. The SBOM is an
SPDX attestation attached to the image index for each platform; read it with
`docker buildx imagetools inspect <image>@sha256:<digest> --format '{{ json .SBOM }}'`.

The image takes the same environment variables as a source deployment.

### Step 4: Verify

```bash
curl http://localhost:3001/livez
# {"status":"ok"}

curl http://localhost:3001/health
# {"status":"healthy","database":"ok","redis":"ok"}
```

---

## Environment Variables

### Required

| Variable | Description | Example |
|----------|-------------|---------|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@host:5432/grantex` |
| `REDIS_URL` | Redis connection string | `redis://localhost:6379` |
| `JWT_ISSUER` | JWT issuer claim (your domain) | `https://auth.example.com` |
| `MCP_PUBLIC_BASE_URL` | Origin advertised as the MCP endpoint in `/.well-known/grantex-commerce`; set to the API origin when `PUBLIC_BASE_URL` is a static host whose `/mcp` serves a page (defaults to `PUBLIC_BASE_URL`) | `https://api.example.com` |
| `RSA_PRIVATE_KEY` | RSA private key (PKCS#8 PEM) for RS256 signing, the default `JWT_SIGNING_ALG` | `-----BEGIN PRIVATE KEY-----...` |
| `EC_PRIVATE_KEY` | EC P-256 private key (PKCS#8 PEM), required instead when `JWT_SIGNING_ALG=ES256` | Same PEM form as `RSA_PRIVATE_KEY` |
| `ADMIN_API_KEY` | Strong key protecting `/v1/admin/*` endpoints (required in production) | 32+ random bytes |
| `VAULT_ENCRYPTION_KEY` | 32-byte hex or base64 key for credential-vault encryption (required in production) | `openssl rand -hex 32` |
| `METRICS_API_KEY` | Key protecting `/metrics` when `METRICS_ENABLED=true` and `METRICS_REQUIRE_AUTH` is active (`true` in production) | 32+ random bytes |

> **Note:** `SIGNING_KEY_STORE=postgres` stores the signing keys encrypted with `VAULT_ENCRYPTION_KEY`, importing the configured env keys on first start, and rotates them publish-then-sign with `node dist/cli/rotate-signing-key.js`. Tokens issued before 0.6 (kid `grantex-YYYY-MM`) keep verifying. See `docs/self-hosting.md` Section 7.

> **Note:** Set `AUTO_GENERATE_KEYS=true` instead of `RSA_PRIVATE_KEY` for development. The service will generate an ephemeral RSA key pair on startup. **Do not use this in production** — `NODE_ENV=production` rejects `AUTO_GENERATE_KEYS`.

### Optional

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3001` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATABASE_POOL_MAX` | `3` | Maximum PostgreSQL connections per auth-service instance (`1`–`20`); budget across all replicas and rollout overlap |
| `TRUST_PROXY` | `false` | Trusted proxy hop count (`1`–`8`) or comma-separated IP/CIDR allowlist used to derive the client IP |
| `CORS_ALLOWED_ORIGINS` | `https://grantex.dev,https://portal.grantex.dev` (prod) / adds `http://localhost:5173` (non-prod) | Comma-separated exact browser origins allowed to call the API; wildcard `*` and loopback origins are rejected in production; empty disables CORS |
| `FASTIFY_RATE_LIMIT_REDIS_ENABLED` | `false` | Share Fastify pre-auth IP rate-limit counters in Redis across replicas instead of process-local memory |
| `NODE_ENV` | `development` | `production` enforces strict config validation, metrics auth, and HTTPS/non-private outbound defaults |
| `LOG_LEVEL` | `info` | Pino log level: `trace`, `debug`, `info`, `warn`, `error`, `fatal` |
| `STRIPE_SECRET_KEY` | (none) | Stripe billing integration |
| `STRIPE_WEBHOOK_SECRET` | (none) | Stripe webhook signature verification |
| `STRIPE_PRICE_PRO` | (none) | Stripe price ID for pro plan |
| `STRIPE_PRICE_ENTERPRISE` | (none) | Stripe price ID for enterprise plan |
| `BILLING_ENFORCE_ACTIVE_STATUS` | `false` | Require Stripe subscription status in `('active', 'trialing')` before granting paid plan entitlements |
| `BUDGET_DEBIT_IDEMPOTENCY_ENABLED` | `false` | Enforce idempotency keys on `POST /v1/budget/debit` to prevent duplicate debits on retry |
| `FIDO_RP_ID` | `grantex.dev` | WebAuthn Relying Party ID |
| `FIDO_RP_NAME` | `Grantex` | WebAuthn Relying Party name |
| `FIDO_ORIGIN` | `https://grantex.dev` | WebAuthn origin URL |
| `WEBAUTHN_REQUIRE_ACTION_BINDING` | `false` | Require `/v1/webauthn/assert/options` callers to bind assertions to `'approve'`/`'deny'` and enforce single-use consent proofs |
| `IRREGULARITY_RESPONSE_POLICY_ENABLED` | `false` | Enable per-developer automated response policy (`POST /v1/irregularities/response-policy`) |
| `IRREGULARITY_CASCADE_REVOCATION_ENABLED` | `false` | Atomically revoke an irregular agent's grants, descendants, wallet reservations, VCs, and status-list bits. Keep this enabled after any portable evidence rollout, including during a portable-evidence rollback. |
| `PORTABLE_WEBAUTHN_EVIDENCE_STATUS_CHECK_ENABLED` | `false` | Check evidence-bearing VCs against issuer grant and ancestor status. Enable before evidence issuance; keep it enabled during an issuance rollback. |
| `PORTABLE_WEBAUTHN_EVIDENCE_ENABLED` | `false` | Capture assertion evidence on new consent requests and require it on live token exchange. Requires both cascade revocation and evidence status check at startup. Deploy migration 119, reconcile historical revoked-grant VCs, and follow the [WebAuthn rollout guide](docs/features/fido-webauthn.mdx) before enabling. |
| `POLICY_BACKEND` | `builtin` | Policy backend: `builtin`, `opa`, or `cedar` |
| `POLICY_DENY_BEFORE_ALLOW` | `false` | In the built-in policy engine, evaluate all matching `deny` policies before any `allow` policy |
| `OPA_URL` | (none) | Open Policy Agent endpoint for policy evaluation |
| `OPA_FALLBACK_TO_BUILTIN` | `false` | Fall back to built-in policy engine if OPA is unavailable |
| `CEDAR_URL` | (none) | Cedar policy engine endpoint |
| `CEDAR_FALLBACK_TO_BUILTIN` | `false` | Fall back to built-in policy engine if Cedar is unavailable |
| `SSO_STATE_SECRET` | (derived from signing/vault key) | HMAC key for SSO state parameters |
| `SCIM_DEPROVISION_REVOKES_GRANTS` | `false` | Cascade-revoke a principal's active and suspended grants when SCIM deactivates or deletes them (SSO sessions are always revoked) |
| `GRANTEX_V1_REFRESH_REUSE_REVOKES_GRANT` | `false` | Cascade-revoke the underlying grant tree on invalid reuse of an already-rotated `/v1/token/refresh` token |
| `VC_STRICT_REVOCATION_CHECK` | `false` | Fail closed on VC-JWT verification when `credentialStatus` is omitted or its status list row is missing |
| `CONSENT_BUNDLES_REQUIRE_EXISTING_GRANT` | `false` | Require an existing active `grantId` on `POST /v1/consent-bundles` instead of minting a fresh grant directly |
| `DELEGATE_ENFORCE_GRANT_QUOTA` | `false` | Enforce the tenant plan's active grant limit on `POST /v1/grants/delegate` |
| `COMMERCE_ENFORCE_INVENTORY_AND_STALENESS` | `false` | Enforce `stale_price_max_age_seconds`, `allow_unknown_inventory_checkout`, and `out_of_stock` on commerce carts/payment intents |
| `ACP_ALLOWANCE_BIND_REQUESTED_AMOUNT` | `false` | Cap ACP delegate-payment `allowance.max_amount` to the caller's requested `amount` when smaller than the passport cap |
| `RESEND_API_KEY` | (none) | Resend API key for email verification |
| `EMAIL_FROM` | `Grantex <sanjeev@orchestrum.in>` | Sender email address for verification emails |
| `ED25519_PRIVATE_KEY` | (none) | Ed25519 key for DID/VC operations and DPDP consent proofs (optional — auto-generates ephemeral key if unset) |
| `ED25519_STABLE_KID` | `false` | Derive a stable RFC 7638 thumbprint `kid` for `ED25519_PRIVATE_KEY` across restarts and months (recommended with `ED25519_PRIVATE_KEY`) |
| `DID_WEB_DOMAIN` | `grantex.dev` | Domain for `did:web:` identifier |
| `METRICS_ENABLED` | `true` | Enable Prometheus metrics endpoint |
| `METRICS_REQUIRE_AUTH` | `true` in production, `false` otherwise | Require `Authorization: Bearer <METRICS_API_KEY>` on `GET /metrics` |
| `USAGE_METERING_ENABLED` | `false` | Enable Redis usage metering counters and periodic Postgres daily rollup worker |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | (none) | OpenTelemetry collector endpoint |
| `EVIDENCE_EXPORT_ENABLED` | `false` | Enable the evidence record and export endpoints (`/v1/evidence/cases/...`) |
| `EVIDENCE_EXPORT_DEVELOPER_IDS` | (all) | Comma-separated developer ids allowed to use evidence export (staged rollout) |
| `EVIDENCE_DISCLOSURE_DEVELOPER_IDS` | (none) | Developers allowed to export identifiers or content in the clear (`disclose`); nobody else may |
| `EVIDENCE_PSEUDONYMISATION_SECRET` | (none) | Secret (at least 32 characters) from which each tenant's evidence pseudonymisation key is derived; exports need it. A shorter value stops the service at startup |
| `EVIDENCE_PSEUDONYMISATION_KEY_ID` | `v1` | Name of that secret recorded in packages (`A-Z a-z 0-9 . _ : -`, at most 64; anything else stops the service at startup); change it when rotating the secret |
| `SEED_API_KEY` | (none) | Pre-seed a developer API key on first start (dev only; rejected in production) |
| `SEED_SANDBOX_KEY` | (none) | Pre-seed a sandbox API key on first start (dev only; rejected in production) |

### Evidence packages (PRD G-5)

Evidence export is off until `EVIDENCE_EXPORT_ENABLED=true`; roll it out per
developer with `EVIDENCE_EXPORT_DEVELOPER_IDS`.

- **Migrations.** `099_evidence_records.sql` creates new, empty tables only.
  `100_audit_entry_counter_trigger.sql` adds a counter trigger to
  `audit_entries`; creating it takes a brief lock, so the migration waits at
  most two seconds and otherwise skips with a notice and retries on the next
  start. Until the trigger exists, plan limits for evidence writes count with
  `COUNT(*)`. Neither migration scans or rebuilds an existing table.
- **Out-of-band index (before enabling export for large tenants).** Export
  checks that each source audit entry links to an earlier entry by looking
  up hashes. Build this index outside startup, then check it is valid:

  ```sql
  CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_audit_developer_hash ON audit_entries (developer_id, hash);
  SELECT indisvalid FROM pg_index WHERE indexrelid = 'idx_audit_developer_hash'::regclass;
  -- if false: DROP INDEX CONCURRENTLY idx_audit_developer_hash; and create it again
  ```
- **Breaking change.** `POST /v1/audit/log` refuses actions starting with
  `evidence.`, `decision.` or `grantex.` and metadata members starting with
  `grantex:`. Clients that logged such names must rename them.
- **Third-party verification** needs the service signature: export with
  `"sign": true` and give auditors the JWKS from `/.well-known/jwks.json`.

### Startup Validation

The service validates required configuration on startup. If `DATABASE_URL`, `REDIS_URL`, or JWT signing key is missing, or if production invariants fail (`ADMIN_API_KEY`, `VAULT_ENCRYPTION_KEY`, `METRICS_API_KEY`, `AUTO_GENERATE_KEYS`, `SEED_*_KEY`, wildcard/loopback `CORS_ALLOWED_ORIGINS`), the process exits with code 1 and logs which values failed.

### Trusted Proxy Configuration

`TRUST_PROXY` controls whether Fastify may derive `request.ip` from
`X-Forwarded-For`. It is disabled by default, so forwarding headers from direct
clients are ignored. Set it only when the auth service can be reached
exclusively through a proxy chain you control.

The value may be a hop count from `1` to `8` or a comma-separated list of
trusted proxy IP addresses/CIDRs. A numeric value trusts that many closest
network hops. It is safe only when every request follows the same path and a
shorter path cannot reach the service; otherwise a client may supply a
forwarded address that falls inside the trusted distance. Prefer an explicit
IP/CIDR allowlist when proxy addresses are stable. Unrestricted values such as
`true`, `*`, `0.0.0.0/0`, and `::/0` (and hop counts outside `1`–`8`) are rejected.

---

## Database

### Connection Pool

The auth service uses connection pooling:

| Setting | Value | Description |
|---------|-------|-------------|
| `max` | `DATABASE_POOL_MAX` (default 3) | Maximum connections per instance |
| `idle_timeout` | 30s | Close idle connections after 30 seconds |
| `connect_timeout` | 10s | Fail fast on connection issues |
| `max_lifetime` | 30min | Recycle connections every 30 minutes |

Size the pool against the database's actual `max_connections`, not one instance's
traffic. Allow room for migrations, maintenance clients, other services and two
revisions during a rolling deploy. The bundled Cloud Run deployment caps at
five instances: at the default pool size that is 15 connections per revision,
or 30 while old and new revisions overlap. The previous settings allowed
10 instances with pools of 20, a theoretical 200 connections before rollout
overlap against a small shared-core Cloud SQL instance. Query
`SHOW max_connections` and monitor active connections before raising either limit.

### Migrations

Each migration file is applied at most once per database and recorded in the `schema_migrations`
ledger, so a restart with nothing pending issues no DDL and cannot queue a lock in front of live
traffic.

**Upgrading a database that predates the ledger:** it has the full schema but no ledger, so the
first start treats every file as pending and re-runs them. That is safe (all files are
idempotent), but if a transaction is holding a row in `grants` past `MIGRATION_LOCK_TIMEOUT`
(default 2 s) the boot fails — safely, before the service listens, leaving the old instance
serving — and the deploy has to be retried. Baseline the database first, immediately before
deploying the release that carries the ledger:

```bash
# Inside the image you are deploying — dist/ does not exist in a source checkout
docker compose -f docker-compose.prod.yml exec auth-service \
  node dist/cli/migrate-baseline.js --dry-run   # the verdict; writes nothing, exits non-zero if not at head
docker compose -f docker-compose.prod.yml exec auth-service \
  node dist/cli/migrate-baseline.js             # record every file as applied, executing none
```

It checks the precondition itself: every table and column the migration files build must already
exist, or it refuses and names what is missing. Recording a file as applied means no later start
ever applies it, so a partly-migrated database must not be baselined. New databases need nothing —
starting the service applies everything. See `docs/self-hosting.md` section 6.

Migrations otherwise run automatically on startup, before the server listens; there is no
separate migrate step to run. To apply them without serving traffic, run the service's entrypoint
in a one-off container against the same `DATABASE_URL` and stop it once it logs
`Migrations: applied …`.

The ordered migrations create the core, enterprise, offline, trust-registry, commerce,
query-performance, event-bridge and revocation-feed data structures. The migration directory of
the release you deploy is the authoritative list — a range copied into this file goes stale on the
next merge, so there is none here.

### Backup

```bash
pg_dump -U grantex -h localhost grantex > backup.sql
```

---

## Redis

Used for:
- Rate limiting (standard-auth developer/plan counters and explicitly Redis-backed route counters; default Fastify IP/route counters are process-local)
- Token revocation cache (sub-second propagation)
- Event pub/sub (SSE and WebSocket streams)
- Usage metering counters

### Persistence

Enable Redis persistence for revocation data:

```
# redis.conf
appendonly yes
appendfsync everysec
```

### Connection Handling

The service includes error handlers for Redis disconnections and automatic reconnection logging.

---

## Security Checklist

Before deploying to production:

- [ ] Set a real `RSA_PRIVATE_KEY` (do NOT use `AUTO_GENERATE_KEYS` in production)
- [ ] Set `NODE_ENV=production`
- [ ] Set a strong `ADMIN_API_KEY` (required in production)
- [ ] Set a valid 32-byte `VAULT_ENCRYPTION_KEY` (required in production)
- [ ] Set `METRICS_API_KEY`, or explicitly disable metrics with `METRICS_ENABLED=false`
- [ ] Enable TLS termination (via reverse proxy or cloud load balancer)
- [ ] Configure firewall — only expose port 3001 (or your chosen port)
- [ ] Configure `TRUST_PROXY` only for a verified, network-restricted proxy chain
- [ ] Set `CORS_ALLOWED_ORIGINS` to the exact production browser origins that call the API
- [ ] Restrict admin endpoints to internal network / VPN
- [ ] Enable Redis authentication (`requirepass` in redis.conf)
- [ ] Enable PostgreSQL SSL (`sslmode=require` in DATABASE_URL)
- [ ] Set up log aggregation (structured JSON logging via pino)
- [ ] Configure monitoring (Prometheus metrics at `GET /metrics`)
- [ ] Set up alerting on `GET /health` returning 503

### Security Features (built-in)

The auth service includes these security features out of the box:

- Rate limiting: Fastify applies a 5,000/min per-IP default to routes without an override (JWKS exempt; shared via Redis across instances when `FASTIFY_RATE_LIMIT_REDIS_ENABLED=true`, process-local by default), while route-specific Fastify limits replace that default on those routes; Redis additionally enforces Free/Pro/Enterprise budgets of 100/500/2,000 per developer on standard-auth API-key routes, with separate per-developer budgets for revocation and the emergency stop (2,000/min) and for the revocation feed and status reads (6,000/min)
- 8 HTTP security headers (HSTS, X-Frame-Options, X-Content-Type-Options, X-XSS-Protection, Referrer-Policy, Permissions-Policy, Cache-Control, Content-Security-Policy)
- Timing-safe admin and metrics authentication
- HMAC-signed SSO state parameters
- SSRF-safe outbound HTTP (`safeFetch`) for webhooks, OIDC discovery, and JWKS/issuer fetches
- JWT expiry validation
- Scope format validation
- Input sanitization (trimming) on all string fields
- 1MB request body limit
- CORS uses exact production defaults (`https://grantex.dev,https://portal.grantex.dev`; non-production adds `http://localhost:5173`), and production startup rejects wildcard `*` or loopback origins in `CORS_ALLOWED_ORIGINS`

---

## Deployment Options

### Docker Compose (development)

```bash
docker compose up -d
```

### Docker Compose (production)

```bash
docker compose -f docker-compose.prod.yml up -d
```

### Google Cloud Run

```bash
# One-time setup (creates least-privilege runtime SA grantex-auth-sa
# and separate WIF CI deployer SA grantex-ci-deployer-sa pinned to refs/heads/main)
cd deploy/gcp
./setup.sh
./setup-wif.sh

# Deploy
gcloud run deploy grantex-auth \
  --source apps/auth-service \
  --region us-central1 \
  --service-account grantex-auth-sa@<PROJECT_ID>.iam.gserviceaccount.com \
  --memory=512Mi \
  --min-instances=1 \
  --max-instances=5 \
  --no-cpu-throttling \
  --vpc-egress=private-ranges-only \
  --set-env-vars "DATABASE_URL=...,REDIS_URL=...,JWT_ISSUER=https://grantex.dev,PUBLIC_BASE_URL=https://grantex.dev,MCP_PUBLIC_BASE_URL=https://api.grantex.dev,TRUST_PROXY=1,ED25519_STABLE_KID=true,CORS_ALLOWED_ORIGINS=https://grantex.dev,https://portal.grantex.dev" \
  --set-secrets "RSA_PRIVATE_KEY=grantex-rsa-private-key:latest,ADMIN_API_KEY=grantex-admin-api-key:latest,VAULT_ENCRYPTION_KEY=grantex-vault-encryption-key:latest,METRICS_API_KEY=grantex-metrics-api-key:latest"
```

All four referenced secrets must already exist in Secret Manager and contain production values. Keep runtime privileges (`grantex-auth-sa`, `roles/secretmanager.secretAccessor` only) separated from CI deployment privileges (`grantex-ci-deployer-sa`); see `docs/runbooks/gcp-iam-split-and-scaling.md`. Never deploy production with `AUTO_GENERATE_KEYS=true`; an ephemeral key changes after a restart and invalidates signature verification. If metrics are explicitly disabled with `METRICS_ENABLED=false`, the metrics key is not required.

Or use the GitHub Actions deploy workflow (`.github/workflows/deploy.yml`).

### Kubernetes (Helm)

```bash
cd deploy/helm
helm install grantex ./grantex \
  --set-string externalDatabase.url="postgresql://..." \
  --set-string externalRedis.url="redis://..." \
  --set-string config.jwtIssuer="https://your-domain.com" \
  --set-file rsaPrivateKey=private.pem \
  --set-string adminApiKey="$(openssl rand -hex 32)" \
  --set-string vaultEncryptionKey="$(openssl rand -hex 32)" \
  --set-string metrics.apiKey="$(openssl rand -hex 32)"
```

For repeatable production installs, place these values in an encrypted values file or supply `existingSecret`; shell-generated values in an upgrade command would rotate credentials unexpectedly.

The Helm chart includes:
- Deployment with `/livez` liveness and `/health` readiness probes
- HPA (Horizontal Pod Autoscaler)
- PDB (Pod Disruption Budget)
- Service Monitor (Prometheus)
- ConfigMap + Secret management
- Ingress configuration

### Nginx Reverse Proxy

```bash
cp deploy/nginx/nginx.conf /etc/nginx/sites-available/grantex
ln -s /etc/nginx/sites-available/grantex /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

The bundled `docker-compose.prod.yml` uses `TRUST_PROXY=1` because Nginx is the
only published HTTP service and the auth container is attached only to the
internal network. If you add an upstream CDN/load balancer, expose the auth
port directly, or create paths with different proxy counts, replace that value
with the verified chain configuration before deployment.

---

## SDKs

### TypeScript

```bash
npm install @grantex/sdk
```

### Python

```bash
pip install grantex
# Or from requirements.txt:
pip install -r requirements.txt
```

### Go

```bash
go get github.com/mishrasanjeev/grantex-go@latest
```

Resolve and test the current registry version, then commit the resulting lockfile or exact production pin. Do not copy old version numbers from this guide into a deployment manifest.

### SDK Configuration

All SDKs accept these options:

| Option | TS | Python | Go | Default |
|--------|-------|--------|------|---------|
| API Key | `apiKey` | `api_key` | first arg to `NewClient` | `GRANTEX_API_KEY` env |
| Base URL | `baseUrl` | `base_url` | `WithBaseURL()` | `https://api.grantex.dev` |
| Timeout | `timeout` | `timeout` | `WithTimeout()` | 30s |
| Max Retries | `maxRetries` | `max_retries` | `WithMaxRetries()` | 3 |

---

## Integration Packages

### Node.js / TypeScript

```bash
npm install @grantex/sdk                 # Core SDK
npm install @grantex/express             # Express.js middleware
npm install @grantex/gateway             # Zero-code reverse proxy
npm install @grantex/mcp                 # MCP server (17 tools)
npm install @grantex/mcp-auth            # OAuth 2.1 + PKCE for MCP
npm install @grantex/langchain           # LangChain integration
npm install @grantex/anthropic           # Anthropic SDK integration
npm install @grantex/vercel-ai           # Vercel AI SDK integration
npm install @grantex/autogen             # AutoGen integration
npm install @grantex/a2a                 # Google A2A bridge
npm install @grantex/destinations        # Event destinations (Datadog, Splunk, S3, BigQuery, Kafka)
npm install @grantex/conformance         # Conformance test suite
npm install @grantex/gemma              # Gemma offline auth
npm install @grantex/dpdp              # DPDP/EU AI Act compliance
npm install @grantex/mpp               # Machine Payments Protocol
npm install @grantex/x402              # x402 payment protocol
```

### Python

```bash
pip install grantex                      # Core SDK
pip install grantex-fastapi              # FastAPI middleware
pip install grantex-crewai               # CrewAI integration
pip install grantex-openai-agents        # OpenAI Agents SDK
pip install grantex-adk                  # Google ADK
pip install grantex-a2a                  # A2A Protocol Bridge
pip install grantex-gemma               # Gemma offline auth
```

### Go

```bash
go get github.com/mishrasanjeev/grantex-go@latest
```

### Terraform

```hcl
terraform {
  required_providers {
    grantex = {
      source = "mishrasanjeev/grantex"
    }
  }
}
```

### CLI

```bash
npm install -g @grantex/cli
grantex --help
```

---

## Monitoring

### Liveness & Health Checks

```bash
# Process liveness — zero DB/Redis I/O, returns 200 {"status":"ok"}
curl https://your-server/livez

# Dependency readiness — returns 200 when healthy, 503 when degraded (coalesced 2s parallel probe)
curl https://your-server/health
# {"status":"healthy","database":"ok","redis":"ok"}
```

Use `/livez` for:
- Kubernetes `livenessProbe` and Cloud Run startup/liveness probes (prevents CrashLoop restarts during transient DB/Redis blips)

Use `/health` for:
- Load balancer health checks
- Kubernetes `readinessProbe`
- Uptime monitoring (Pingdom, UptimeRobot, etc.)

### Prometheus Metrics

```bash
curl https://your-server/metrics \
  -H "Authorization: Bearer $METRICS_API_KEY"
```

Requires `Authorization: Bearer <METRICS_API_KEY>` in production (`METRICS_REQUIRE_AUTH` defaults to `true` when `NODE_ENV=production`). Exports: HTTP request duration (excluding `/metrics` itself), request counts, active connections, rate-limit decisions, and process metrics.

### Grafana

Import the pre-built dashboards from `deploy/grafana/`:
- `overview-dashboard.json` — system overview
- `per-agent-dashboard.json` — per-agent metrics

### OpenTelemetry

The auth service includes OpenTelemetry tracing. Configure the exporter:

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT="https://your-collector:4318"
export OTEL_SERVICE_NAME="grantex-auth-service"
```

### Structured Logging

All logs are structured JSON via pino:

```json
{"level":30,"time":1712345678,"msg":"token exchanged","reqId":"abc-123","developerId":"dev_1"}
```

Configure log level:
```bash
export LOG_LEVEL=info    # trace, debug, info, warn, error, fatal
```

In development, add `pino-pretty` for human-readable logs (installed as devDependency).

---

## Graceful Shutdown

The service handles `SIGTERM` and `SIGINT` with a single-flight guard and a 25-second hard-exit safety timer:

1. Stops key reload timers and all background workers (webhook delivery, irregularity detection, usage rollup, event-bridge receipt pruning, revocation feed pruning, commerce payment reconciliation, DPDP consent expiry & breach deadlines, and registry status reconciliation)
2. Closes Fastify (`app.close()`) to drain in-flight HTTP, SSE, and WebSocket connections
3. Flushes OpenTelemetry tracing spans
4. Closes Redis connections and drains the PostgreSQL connection pool
5. Exits cleanly

This ensures zero-downtime deployments on Kubernetes, Cloud Run, or any container orchestrator.

---

## Scaling

### Horizontal Scaling

The auth service is stateless — scale by adding instances behind a load balancer. Redis and PostgreSQL are shared, and multi-instance background workers coordinate via PostgreSQL advisory locks (`withWorkerLock`) or `FOR UPDATE SKIP LOCKED` so replicas do not duplicate periodic work.

### Connection Limits

| Resource | Per Instance (Default) | 10 Instances (Default) | Max Configurable (`DATABASE_POOL_MAX=20`) |
|----------|------------------------|------------------------|-------------------------------------------|
| PostgreSQL connections | `3` (`DATABASE_POOL_MAX`) | `30` | `20` per instance (`200` for 10) |
| Redis connections | ~5 (client + pub/sub) | ~50 | ~5 per instance |

Ensure your PostgreSQL `max_connections` and Redis `maxclients` can handle your instance count plus rolling-deploy overlap.

### Rate Limiting

Standard-auth developer/plan counters use Redis and are shared across instances. Commerce, the SCIM Bearer data-plane (`/scim/v2/*`), admin, and other custom-auth routes are outside those plan counters and need an explicit quota policy; the standard-auth `/v1/scim/tokens` route does consume the developer plan budget. Fastify applies its 5,000/min per-IP default (process-local by default, or shared in Redis across replicas when `FASTIFY_RATE_LIMIT_REDIS_ENABLED=true`) to routes without an override, while a route-specific Fastify limit replaces that default for the route. The Redis plan budget is additional to the active Fastify per-IP policy. Revoking (grants, tokens, passports, consent bundles) and the emergency stop draw on a separate per-developer containment budget of 2,000/min, and the revocation feed and status reads on a per-developer status budget of 6,000/min, on every plan; while Redis is unreachable, containment calls are counted in each instance's memory against the same ceiling instead of being refused, and every other budget answers `503 RATE_LIMIT_UNAVAILABLE` (see `docs/guides/rate-limits.mdx`). Every instance must use the same Redis deployment for these budgets, and production ingress limits should stay above the 2,000/min Enterprise and containment ceilings and the 6,000/min status ceiling.

---

## Support

- **Docs:** https://docs.grantex.dev
- **GitHub:** https://github.com/mishrasanjeev/grantex
- **Discord:** https://discord.gg/QuSk7AeBdg
- **Security Hardening Guide:** https://docs.grantex.dev/guides/security-hardening
- **Operations Guide:** https://docs.grantex.dev/guides/operations

## Ownership

Grantex is owned by Orchestrum Technologies LLP. Inventor and owner: Sanjeev Kumar. Ownership contact: [sanjeev@orchestrum.in](mailto:sanjeev@orchestrum.in) or [mishra.sanjeev@gmail.com](mailto:mishra.sanjeev@gmail.com).
