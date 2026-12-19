---
title: "GCP IAM Split, Sizing, and Persistent Ed25519 Rollout"
sidebarTitle: "GCP IAM Split & Scaling"
description: "Zero-downtime runbook for separating CI deployer and Cloud Run runtime service accounts, attaching persistent Ed25519 keys, and sizing Cloud SQL."
---

This runbook upgrades an existing Grantex GCP production deployment provisioned with earlier versions of `deploy/gcp/setup.sh` and `deploy/gcp/setup-wif.sh` without downtime.

## 1. Split CI Deployer Service Account from Runtime Service Account

1. Run the updated WIF script to create `grantex-ci-deployer-sa`, pin the OIDC provider to `refs/heads/main`, and grant scoped `roles/iam.serviceAccountUser` on `grantex-auth-sa`:

   ```bash
   bash deploy/gcp/setup-wif.sh
   ```

2. Update the GitHub Actions repository secret `GCP_SERVICE_ACCOUNT` to:

   ```text
   grantex-ci-deployer-sa@grantex-prod.iam.gserviceaccount.com
   ```

3. Run a `workflow_dispatch` on **Deploy to Cloud Run** to confirm deployments succeed using `grantex-ci-deployer-sa`.
4. After confirming the deploy succeeds, remove the legacy project-wide deployment roles from the runtime service account (`grantex-auth-sa`):

   ```bash
   for ROLE in roles/run.developer roles/artifactregistry.writer roles/iam.serviceAccountUser roles/secretmanager.secretAccessor; do
     gcloud projects remove-iam-policy-binding grantex-prod \
       --member="serviceAccount:grantex-auth-sa@grantex-prod.iam.gserviceaccount.com" \
       --role="${ROLE}"
   done
   ```

   Ensure per-secret `roles/secretmanager.secretAccessor` bindings are granted on each secret mounted by `grantex-auth` **before** removing the project-wide `roles/secretmanager.secretAccessor` binding.

## 2. Attach Persistent Ed25519 Signing Key (`ED25519_PRIVATE_KEY`)

1. Generate and store an Ed25519 PKCS#8 PEM key if `grantex-ed25519-private-key` does not exist:

   ```bash
   openssl genpkey -algorithm ED25519 | \
     gcloud secrets create grantex-ed25519-private-key \
       --replication-policy=automatic --data-file=- --project=grantex-prod
   gcloud secrets add-iam-policy-binding grantex-ed25519-private-key \
     --member="serviceAccount:grantex-auth-sa@grantex-prod.iam.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor" --project=grantex-prod
   ```

2. Mount the secret on Cloud Run (`ED25519_STABLE_KID=true` is already set by `.github/workflows/deploy.yml`):

   ```bash
   gcloud run services update grantex-auth \
     --region=us-central1 --project=grantex-prod \
     --update-secrets="ED25519_PRIVATE_KEY=grantex-ed25519-private-key:latest"
   ```

## 3. Cloud SQL Tier, Connection Pool, and Worker Continuity

- `db-f1-micro` caps PostgreSQL connections at ~25 (~20 usable). Scaling to `db-custom-1-3840` raises connection headroom cleanly for `--max-instances=5` + rolling deployments:

  ```bash
  gcloud sql instances patch grantex-pg16 \
    --tier=db-custom-1-3840 --ssl-mode=ENCRYPTED_ONLY --project=grantex-prod
  ```

- To prevent background workers (webhook delivery, DPDP breach deadlines, status reconciliation, irregularity detection) from pausing during idle intervals, enable always-allocated CPU on at least one instance (or run a dedicated worker service with `--min-instances=1 --no-cpu-throttling`):

  ```bash
  gcloud run services update grantex-auth \
    --region=us-central1 --project=grantex-prod \
    --min-instances=1 --no-cpu-throttling --vpc-egress=private-ranges-only
  ```

## 4. Enable Redis-Backed Pre-Auth Rate Limiting (Optional Staged Flip)

After verifying Memorystore Redis connectivity and latency under load, enable shared pre-auth IP rate limiting across all instances:

```bash
gcloud run services update grantex-auth \
  --region=us-central1 --project=grantex-prod \
  --update-env-vars="FASTIFY_RATE_LIMIT_REDIS_ENABLED=true"
```

Rollback immediately by setting `FASTIFY_RATE_LIMIT_REDIS_ENABLED=false`.
