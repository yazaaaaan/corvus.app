#!/usr/bin/env bash
# One-time Google Cloud Run setup for OPS (Mumbai, asia-south1).
# Run after `gcloud auth login` and `gcloud config set project <id>`.
# Safe to re-run: every step skips what already exists.
# Secrets are read from .env.local and from the ones you created in Secret
# Manager (GEMINI_API_KEY, CALENDLY_TOKEN); nothing secret is printed.
set -euo pipefail
cd "$(dirname "$0")/.."

REGION=asia-south1
SERVICE=ops
REPO=ops
PROJECT=$(gcloud config get-value project 2>/dev/null)
[ -n "$PROJECT" ] || { echo "No project set: gcloud config set project <id>"; exit 1; }
echo "Project: $PROJECT  Region: $REGION"

env_val() { grep -E "^$1=" .env.local | head -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//'; }

echo "1/6 Turning on the Google services OPS needs..."
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com --quiet

echo "2/6 Image storage in Mumbai..."
gcloud artifacts repositories describe "$REPO" --location="$REGION" >/dev/null 2>&1 ||
  gcloud artifacts repositories create "$REPO" --repository-format=docker --location="$REGION" --description="OPS images" --quiet

echo "3/6 Secrets (from .env.local; Gemini/Calendly must already exist in Secret Manager)..."
put_secret() { # name value
  local name=$1 value=$2
  [ -n "$value" ] || return 0
  if gcloud secrets describe "$name" >/dev/null 2>&1; then
    printf '%s' "$value" | gcloud secrets versions add "$name" --data-file=- --quiet >/dev/null
  else
    printf '%s' "$value" | gcloud secrets create "$name" --data-file=- --replication-policy=automatic --quiet >/dev/null
  fi
  echo "   $name saved"
}
put_secret SUPABASE_SERVICE_ROLE_KEY "$(env_val SUPABASE_SERVICE_ROLE_KEY)"
put_secret VAPID_PRIVATE_KEY "$(env_val VAPID_PRIVATE_KEY)"
gcloud secrets describe CRON_SECRET >/dev/null 2>&1 || put_secret CRON_SECRET "$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
for s in GEMINI_API_KEY CALENDLY_TOKEN; do
  gcloud secrets describe "$s" >/dev/null 2>&1 && echo "   $s found" || echo "   !! $s missing in Secret Manager (that feature stays off until it's added)"
done

echo "4/6 Letting Cloud Run and Cloud Build use them..."
NUM=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
RUN_SA="$NUM-compute@developer.gserviceaccount.com"
BUILD_SA="$NUM@cloudbuild.gserviceaccount.com"
for sa in "$RUN_SA" "$BUILD_SA"; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$sa" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
done
for role in roles/run.admin roles/iam.serviceAccountUser roles/artifactregistry.writer roles/logging.logWriter; do
  for sa in "$BUILD_SA" "$RUN_SA"; do
    gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$sa" --role="$role" --quiet >/dev/null
  done
done

echo "5/6 First build + deploy (takes ~6-10 minutes)..."
SUPA_URL=$(env_val NEXT_PUBLIC_SUPABASE_URL)
SUPA_ANON=$(env_val NEXT_PUBLIC_SUPABASE_ANON_KEY)
TAG=setup-$(date +%Y%m%d%H%M%S)
IMAGE="$REGION-docker.pkg.dev/$PROJECT/$REPO/$SERVICE:$TAG"
# Build only (the service doesn't exist yet; later pushes use cloudbuild.yaml,
# which builds AND rolls out).
BUILD_CFG=$(mktemp)
cat > "$BUILD_CFG" <<YAML
steps:
  - name: gcr.io/cloud-builders/docker
    args: [build, --build-arg=NEXT_PUBLIC_SUPABASE_URL=$SUPA_URL, --build-arg=NEXT_PUBLIC_SUPABASE_ANON_KEY=$SUPA_ANON, -t, $IMAGE, .]
images: [$IMAGE]
options: { logging: CLOUD_LOGGING_ONLY }
YAML
gcloud builds submit --region="$REGION" --quiet --config="$BUILD_CFG" .
rm -f "$BUILD_CFG"

SECRETS="SUPABASE_SERVICE_ROLE_KEY=SUPABASE_SERVICE_ROLE_KEY:latest,VAPID_PRIVATE_KEY=VAPID_PRIVATE_KEY:latest,CRON_SECRET=CRON_SECRET:latest"
for s in GEMINI_API_KEY CALENDLY_TOKEN; do
  gcloud secrets describe "$s" >/dev/null 2>&1 && SECRETS="$SECRETS,$s=$s:latest"
done
APP_URL_VALUE=${APP_URL_OVERRIDE:-https://placeholder.invalid}
gcloud run deploy "$SERVICE" --image="$IMAGE" --region="$REGION" --quiet \
  --allow-unauthenticated --port=8080 --memory=512Mi --cpu=1 \
  --min-instances=0 --max-instances=2 --concurrency=80 --timeout=300 \
  --set-env-vars="NEXT_PUBLIC_SUPABASE_URL=$SUPA_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY=$SUPA_ANON,VAPID_PUBLIC_KEY=$(env_val VAPID_PUBLIC_KEY),VAPID_SUBJECT=$(env_val VAPID_SUBJECT),APP_URL=$APP_URL_VALUE" \
  --set-secrets="$SECRETS"

URL=$(gcloud run services describe "$SERVICE" --region="$REGION" --format='value(status.url)')
if [ "$APP_URL_VALUE" = "https://placeholder.invalid" ]; then
  gcloud run services update "$SERVICE" --region="$REGION" --quiet --update-env-vars="APP_URL=$URL" >/dev/null
fi
echo "6/6 Done. OPS on Cloud Run: $URL"
echo "Next: connect GitHub (Cloud Build > Triggers) and switch app.settings app_url + Supabase auth URLs."
