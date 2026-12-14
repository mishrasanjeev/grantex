#!/usr/bin/env bash
# deploy/gcp/setup.sh
# One-time GCP infrastructure provisioning for Grantex production.
# Run this script once as a GCP project owner (or with sufficient IAM permissions).
# Usage: bash deploy/gcp/setup.sh
set -euo pipefail

# ── Config ────────────────────────────────────────────────────────────────────
PROJECT_ID="grantex-prod"
PROJECT_NAME="Grantex"
REGION="us-central1"
VPC_NAME="grantex-vpc"
SUBNET_NAME="grantex-subnet"
SUBNET_RANGE="10.8.0.0/28"
CONNECTOR_NAME="grantex-connector"
CONNECTOR_RANGE="10.8.1.0/28"
SQL_INSTANCE="grantex-pg16"
SQL_DB="grantex"
SQL_USER="grantex"
REDIS_INSTANCE="grantex-redis"
AR_REPO="grantex-images"
SA_NAME="grantex-auth-sa"
SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
IMAGE="us-central1-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}/auth-service:latest"
CR_SERVICE="grantex-auth"

echo "==> [1/17] Creating GCP project ${PROJECT_ID}..."
gcloud projects create "${PROJECT_ID}" --name="${PROJECT_NAME}" || echo "Project may already exist, continuing."
gcloud config set project "${PROJECT_ID}"

echo ""
echo "==> [2/17] Enabling required APIs (this may take a minute)..."
gcloud services enable \
  run.googleapis.com \
  sqladmin.googleapis.com \
  redis.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  vpcaccess.googleapis.com \
  servicenetworking.googleapis.com \
  dns.googleapis.com \
  cloudresourcemanager.googleapis.com \
  --project="${PROJECT_ID}"

echo ""
echo "┌─────────────────────────────────────────────────────────────────────┐"
echo "│  MANUAL STEP REQUIRED: Billing                                      │"
echo "│                                                                     │"
echo "│  Cloud SQL, Memorystore, and Cloud Run require a billing account.   │"
echo "│  Link one now at:                                                   │"
echo "│  https://console.cloud.google.com/billing/projects                  │"
echo "│                                                                     │"
echo "│  Press ENTER once billing is linked to continue.                    │"
echo "└─────────────────────────────────────────────────────────────────────┘"
read -r

echo ""
echo "==> [3/17] Creating VPC network and subnet..."
gcloud compute networks create "${VPC_NAME}" \
  --subnet-mode=custom \
  --project="${PROJECT_ID}" || echo "VPC may already exist."

gcloud compute networks subnets create "${SUBNET_NAME}" \
  --network="${VPC_NAME}" \
  --region="${REGION}" \
  --range="${SUBNET_RANGE}" \
  --project="${PROJECT_ID}" || echo "Subnet may already exist."

echo ""
echo "==> [4/17] Configuring Private Services Access for Cloud SQL..."
gcloud compute addresses create google-managed-services-"${VPC_NAME}" \
  --global \
  --purpose=VPC_PEERING \
  --prefix-length=16 \
  --network="${VPC_NAME}" \
  --project="${PROJECT_ID}" || echo "Address may already exist."

gcloud services vpc-peerings connect \
  --service=servicenetworking.googleapis.com \
  --ranges=google-managed-services-"${VPC_NAME}" \
  --network="${VPC_NAME}" \
  --project="${PROJECT_ID}" || echo "Peering may already exist."

echo ""
echo "==> [5/17] Creating Cloud SQL instance (postgres16, private VPC only, SSL required)..."
echo "    This can take 5-10 minutes..."
SQL_TIER="${SQL_TIER:-db-custom-1-3840}"
gcloud sql instances create "${SQL_INSTANCE}" \
  --database-version=POSTGRES_16 \
  --edition=ENTERPRISE \
  --tier="${SQL_TIER}" \
  --region="${REGION}" \
  --no-assign-ip \
  --network="projects/${PROJECT_ID}/global/networks/${VPC_NAME}" \
  --ssl-mode=ENCRYPTED_ONLY \
  --storage-size=20GB \
  --storage-auto-increase \
  --project="${PROJECT_ID}" || echo "SQL instance may already exist."

echo ""
echo "==> [6/17] Creating database and user..."
gcloud sql databases create "${SQL_DB}" \
  --instance="${SQL_INSTANCE}" \
  --project="${PROJECT_ID}" || echo "Database may already exist."

SQL_PASSWORD=$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | head -c 32)
if ! gcloud sql users create "${SQL_USER}" \
  --instance="${SQL_INSTANCE}" \
  --password="${SQL_PASSWORD}" \
  --project="${PROJECT_ID}"; then
  echo "    User already exists; rotating its password to keep Secret Manager in sync."
  gcloud sql users set-password "${SQL_USER}" \
    --instance="${SQL_INSTANCE}" \
    --password="${SQL_PASSWORD}" \
    --project="${PROJECT_ID}"
fi

echo ""
echo "==> [7/17] Storing DB password in Secret Manager..."
SQL_INSTANCE_IP=$(gcloud sql instances describe "${SQL_INSTANCE}" \
  --format='value(ipAddresses[0].ipAddress)' --project="${PROJECT_ID}")
DB_URL="postgresql://${SQL_USER}:${SQL_PASSWORD}@${SQL_INSTANCE_IP}:5432/${SQL_DB}?sslmode=require"

echo -n "${DB_URL}" | gcloud secrets create grantex-db-password \
  --replication-policy=automatic \
  --data-file=- \
  --project="${PROJECT_ID}" 2>/dev/null || \
  echo -n "${DB_URL}" | gcloud secrets versions add grantex-db-password \
    --data-file=- \
    --project="${PROJECT_ID}"

echo "    DATABASE_URL stored in Secret Manager: grantex-db-password"

echo ""
echo "==> [8/17] Creating Memorystore Redis (private, redis 7, AUTH + TLS)..."
gcloud redis instances create "${REDIS_INSTANCE}" \
  --tier=BASIC \
  --size=1 \
  --region="${REGION}" \
  --redis-version=redis_7_0 \
  --connect-mode=PRIVATE_SERVICE_ACCESS \
  --network="projects/${PROJECT_ID}/global/networks/${VPC_NAME}" \
  --enable-auth \
  --transit-encryption-mode=SERVER_AUTHENTICATION \
  --project="${PROJECT_ID}" || echo "Redis instance may already exist."

REDIS_HOST=$(gcloud redis instances describe "${REDIS_INSTANCE}" \
  --region="${REGION}" \
  --format='value(host)' \
  --project="${PROJECT_ID}")
REDIS_PORT=$(gcloud redis instances describe "${REDIS_INSTANCE}" \
  --region="${REGION}" \
  --format='value(port)' \
  --project="${PROJECT_ID}")
REDIS_AUTH=$(gcloud redis instances get-auth-string "${REDIS_INSTANCE}" \
  --region="${REGION}" \
  --format='value(authString)' \
  --project="${PROJECT_ID}")
REDIS_URL_SECRET="rediss://:${REDIS_AUTH}@${REDIS_HOST}:${REDIS_PORT}"
echo -n "${REDIS_URL_SECRET}" | gcloud secrets create grantex-redis-url \
  --replication-policy=automatic \
  --data-file=- \
  --project="${PROJECT_ID}" 2>/dev/null || \
  echo -n "${REDIS_URL_SECRET}" | gcloud secrets versions add grantex-redis-url \
    --data-file=- \
    --project="${PROJECT_ID}"
unset REDIS_AUTH REDIS_URL_SECRET

echo ""
echo "==> [9/17] Creating Serverless VPC Access Connector..."
gcloud compute networks vpc-access connectors create "${CONNECTOR_NAME}" \
  --network="${VPC_NAME}" \
  --region="${REGION}" \
  --range="${CONNECTOR_RANGE}" \
  --project="${PROJECT_ID}" || echo "Connector may already exist."

echo ""
echo "==> [10/17] Creating Artifact Registry repository..."
gcloud artifacts repositories create "${AR_REPO}" \
  --repository-format=docker \
  --location="${REGION}" \
  --project="${PROJECT_ID}" || echo "Registry may already exist."

echo ""
echo "==> [11/17] Creating least-privilege Cloud Run runtime service account..."
gcloud iam service-accounts create "${SA_NAME}" \
  --display-name="Grantex Auth Service Runtime" \
  --project="${PROJECT_ID}" || echo "Service account may already exist."

# Runtime SA only needs Cloud SQL client and Artifact Registry reader at the
# project level; Secret Manager access is granted per-secret in step 12, and
# deployment privileges belong exclusively to the separate CI deployer SA
# created in deploy/gcp/setup-wif.sh.
for ROLE in "roles/cloudsql.client" "roles/artifactregistry.reader"; do
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="${ROLE}" \
    --quiet
done

echo ""
echo "==> [12/17] Creating required production secrets and per-secret IAM bindings..."
store_generated_secret_if_missing() {
  local secret_name="$1"
  local secret_value="$2"

  if gcloud secrets describe "${secret_name}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
    echo "    Secret ${secret_name} already exists; leaving its current value unchanged."
    return
  fi

  printf '%s' "${secret_value}" | gcloud secrets create "${secret_name}" \
    --replication-policy=automatic \
    --data-file=- \
    --project="${PROJECT_ID}"
}

# Generate valid startup credentials instead of deploying known placeholders.
# Existing secrets are never rotated by this idempotent setup script.
RSA_PRIVATE_KEY_VALUE="$(openssl genrsa 2048 2>/dev/null)"
store_generated_secret_if_missing grantex-rsa-private-key "${RSA_PRIVATE_KEY_VALUE}"
unset RSA_PRIVATE_KEY_VALUE

ED25519_PRIVATE_KEY_VALUE="$(openssl genpkey -algorithm ED25519 2>/dev/null)"
store_generated_secret_if_missing grantex-ed25519-private-key "${ED25519_PRIVATE_KEY_VALUE}"
unset ED25519_PRIVATE_KEY_VALUE

store_generated_secret_if_missing grantex-admin-api-key "$(openssl rand -hex 32)"
store_generated_secret_if_missing grantex-vault-encryption-key "$(openssl rand -hex 32)"
store_generated_secret_if_missing grantex-metrics-api-key "$(openssl rand -hex 32)"

for SECRET_NAME in \
  grantex-db-password \
  grantex-redis-url \
  grantex-rsa-private-key \
  grantex-ed25519-private-key \
  grantex-admin-api-key \
  grantex-vault-encryption-key \
  grantex-metrics-api-key; do
  gcloud secrets add-iam-policy-binding "${SECRET_NAME}" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/secretmanager.secretAccessor" \
    --project="${PROJECT_ID}" \
    --quiet
done

# Create an optional Stripe placeholder, but do not attach it to Cloud Run until
# the operator replaces it with a real key.
echo -n "REPLACE_ME" | gcloud secrets create grantex-stripe-secret-key \
  --replication-policy=automatic \
  --data-file=- \
  --project="${PROJECT_ID}" 2>/dev/null || \
  echo "    Secret grantex-stripe-secret-key already exists."

echo ""
echo "==> [13/17] Database migrations..."
echo ""
echo "    Grantex auth-service applies forward-only SQL migrations automatically"
echo "    on startup via apps/auth-service/src/db/migrate.ts under a bounded"
echo "    PostgreSQL advisory lock and checksum ledger (schema_migrations)."
echo "    To inspect or run migrations manually over Cloud SQL proxy:"
echo "      cloud-sql-proxy ${PROJECT_ID}:${REGION}:${SQL_INSTANCE} &"
echo "      gcloud sql connect ${SQL_INSTANCE} --user=${SQL_USER} --project=${PROJECT_ID}"

echo ""
echo "==> [14/17] Deploying initial Cloud Run service..."
echo "    Note: First deploy uses :latest tag. GitHub Actions deploys immutable digests."

# Cloud Run sets PORT automatically — do not include it in env vars.
# Secrets use short name:version format (not full resource path).
# --vpc-egress=private-ranges-only routes Cloud SQL & Memorystore through the VPC
# connector while keeping public HTTPS egress (webhooks, OIDC, Stripe, JWKS)
# working without requiring Cloud NAT.
# --min-instances=1 and --no-cpu-throttling keep background workers responsive.
gcloud run deploy "${CR_SERVICE}" \
  --image="${IMAGE}" \
  --region="${REGION}" \
  --port=3001 \
  --cpu=1 \
  --memory=512Mi \
  --min-instances=1 \
  --max-instances=5 \
  --no-cpu-throttling \
  --concurrency=80 \
  --service-account="${SA_EMAIL}" \
  --vpc-connector="${CONNECTOR_NAME}" \
  --vpc-egress=private-ranges-only \
  --set-env-vars="^@^HOST=0.0.0.0@JWT_ISSUER=https://grantex.dev@PUBLIC_BASE_URL=https://grantex.dev@MCP_PUBLIC_BASE_URL=https://api.grantex.dev@AUTO_GENERATE_KEYS=false@TRUST_PROXY=1@ED25519_STABLE_KID=true@CORS_ALLOWED_ORIGINS=https://grantex.dev,https://portal.grantex.dev@SSO_HUMAN_ENFORCEMENT_ENABLED=true@EVENT_STREAM_READY_ENABLED=true" \
  --set-secrets="DATABASE_URL=grantex-db-password:latest,REDIS_URL=grantex-redis-url:latest,RSA_PRIVATE_KEY=grantex-rsa-private-key:latest,ED25519_PRIVATE_KEY=grantex-ed25519-private-key:latest,ADMIN_API_KEY=grantex-admin-api-key:latest,VAULT_ENCRYPTION_KEY=grantex-vault-encryption-key:latest,METRICS_API_KEY=grantex-metrics-api-key:latest" \
  --allow-unauthenticated \
  --project="${PROJECT_ID}" || echo "Cloud Run deploy failed — image may not exist yet. Push a build via GitHub Actions first."

echo ""
echo "==> [15/17] Fetching Cloud Run service URL..."
CR_URL=$(gcloud run services describe "${CR_SERVICE}" \
  --region="${REGION}" \
  --format='value(status.url)' \
  --project="${PROJECT_ID}" 2>/dev/null || echo "NOT YET DEPLOYED")
echo "    Cloud Run URL: ${CR_URL}"

echo ""
echo "==> [16/17] Done provisioning."
echo ""
echo "┌─────────────────────────────────────────────────────────────────────────┐"
echo "│  POST-PROVISIONING CHECKLIST                                            │"
echo "├─────────────────────────────────────────────────────────────────────────┤"
echo "│                                                                         │"
echo "│  1. Startup secrets were generated (RSA + Ed25519 + API/Vault keys).    │"
echo "│     To attach Stripe billing once configured:                           │"
echo "│        echo -n 'sk_live_...' | gcloud secrets versions add \\           │"
echo "│          grantex-stripe-secret-key --data-file=- --project=${PROJECT_ID}│"
echo "│        gcloud secrets add-iam-policy-binding grantex-stripe-secret-key \\│"
echo "│          --member=serviceAccount:${SA_EMAIL} \\                         │"
echo "│          --role=roles/secretmanager.secretAccessor                      │"
echo "│                                                                         │"
echo "│  2. Set up least-privilege Workload Identity Federation for CI:         │"
echo "│        bash deploy/gcp/setup-wif.sh                                    │"
echo "│     (Creates separate grantex-ci-deployer-sa pinned to refs/heads/main) │"
echo "│                                                                         │"
echo "│  3. Push a commit touching apps/auth-service/ to trigger CI/CD.        │"
echo "│                                                                         │"
echo "│  4. Configure Firebase Hosting + DNS:                                   │"
echo "│        firebase deploy --only hosting                                   │"
echo "│        bash deploy/gcp/dns.sh                                           │"
echo "│                                                                         │"
echo "│  Cloud Run URL: ${CR_URL}                                               │"
echo "└─────────────────────────────────────────────────────────────────────────┘"
