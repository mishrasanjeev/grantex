#!/usr/bin/env bash
# deploy/gcp/setup-wif.sh
# One-time setup: Workload Identity Federation for GitHub Actions.
# This removes the need for long-lived service account JSON keys.
# Run AFTER setup.sh (requires the grantex-auth-sa service account to exist).
# Usage: bash deploy/gcp/setup-wif.sh
set -euo pipefail

PROJECT_ID="grantex-prod"
PROJECT_NUMBER=$(gcloud projects describe "${PROJECT_ID}" --format='value(projectNumber)')
RUNTIME_SA_NAME="grantex-auth-sa"
RUNTIME_SA_EMAIL="${RUNTIME_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
DEPLOYER_SA_NAME="grantex-ci-deployer-sa"
DEPLOYER_SA_EMAIL="${DEPLOYER_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
GITHUB_ORG="mishrasanjeev"
GITHUB_REPO="grantex"
POOL_ID="github-pool"
PROVIDER_ID="github-provider"
REPO_FULL="${GITHUB_ORG}/${GITHUB_REPO}"
ALLOWED_REF="refs/heads/main"

echo "==> [1/7] Creating dedicated CI deployer service account: ${DEPLOYER_SA_NAME}..."
gcloud iam service-accounts create "${DEPLOYER_SA_NAME}" \
  --display-name="Grantex CI Deployer" \
  --project="${PROJECT_ID}" 2>/dev/null || echo "    Service account may already exist."

echo ""
echo "==> [2/7] Creating Workload Identity Pool: ${POOL_ID}..."
gcloud iam workload-identity-pools create "${POOL_ID}" \
  --location=global \
  --display-name="GitHub Actions Pool" \
  --project="${PROJECT_ID}" 2>/dev/null || echo "    Pool may already exist."

echo ""
echo "==> [3/7] Creating/updating OIDC provider pinned to ${ALLOWED_REF}: ${PROVIDER_ID}..."
ATTRIBUTE_MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref,attribute.actor=assertion.actor"
ATTRIBUTE_CONDITION="assertion.repository=='${REPO_FULL}' && assertion.ref=='${ALLOWED_REF}'"

if gcloud iam workload-identity-pools providers describe "${PROVIDER_ID}" \
  --location=global \
  --workload-identity-pool="${POOL_ID}" \
  --project="${PROJECT_ID}" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc "${PROVIDER_ID}" \
    --location=global \
    --workload-identity-pool="${POOL_ID}" \
    --attribute-mapping="${ATTRIBUTE_MAPPING}" \
    --attribute-condition="${ATTRIBUTE_CONDITION}" \
    --project="${PROJECT_ID}"
else
  gcloud iam workload-identity-pools providers create-oidc "${PROVIDER_ID}" \
    --location=global \
    --workload-identity-pool="${POOL_ID}" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="${ATTRIBUTE_MAPPING}" \
    --attribute-condition="${ATTRIBUTE_CONDITION}" \
    --project="${PROJECT_ID}"
fi

echo ""
echo "==> [4/7] Binding GitHub Actions main-branch identity to CI deployer service account..."
POOL_RESOURCE="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}"
MEMBER="principalSet://iam.googleapis.com/${POOL_RESOURCE}/attribute.repository/${REPO_FULL}"

gcloud iam service-accounts add-iam-policy-binding "${DEPLOYER_SA_EMAIL}" \
  --role="roles/iam.workloadIdentityUser" \
  --member="${MEMBER}" \
  --project="${PROJECT_ID}"

echo ""
echo "==> [5/7] Granting least-privilege deploy roles to CI deployer SA (never the runtime SA)..."
for ROLE in "roles/run.developer" "roles/artifactregistry.writer"; do
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${DEPLOYER_SA_EMAIL}" \
    --role="${ROLE}" \
    --quiet
done

# Allow CI deployer SA to attach ONLY the runtime SA to Cloud Run revisions,
# never project-wide serviceAccountUser.
gcloud iam service-accounts add-iam-policy-binding "${RUNTIME_SA_EMAIL}" \
  --member="serviceAccount:${DEPLOYER_SA_EMAIL}" \
  --role="roles/iam.serviceAccountUser" \
  --project="${PROJECT_ID}" \
  --quiet

echo ""
echo "==> [6/7] Fetching Workload Identity Provider resource name..."
WIF_PROVIDER="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/providers/${PROVIDER_ID}"

echo ""
echo "==> [7/7] Done. Configure the following GitHub repository secrets:"
echo ""
echo "    Repository: https://github.com/${REPO_FULL}/settings/secrets/actions"
echo ""
echo "    Secret name:  GCP_WORKLOAD_IDENTITY_PROVIDER"
echo "    Secret value: ${WIF_PROVIDER}"
echo ""
echo "    Secret name:  GCP_SERVICE_ACCOUNT"
echo "    Secret value: ${DEPLOYER_SA_EMAIL}"
echo ""
echo "    See docs/runbooks/gcp-iam-split-and-scaling.md before revoking legacy"
echo "    deploy roles from ${RUNTIME_SA_EMAIL} on an existing cluster."
