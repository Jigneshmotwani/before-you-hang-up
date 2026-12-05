#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/share/google-cloud-sdk/bin:$HOME/google-cloud-sdk/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

SERVICE_NAME="${1:-before-you-hang-up}"
REGION="${2:-asia-southeast1}"

if ! command -v gcloud >/dev/null 2>&1; then
  echo "Error: gcloud CLI not found on PATH." >&2
  exit 1
fi

ACTIVE_ACCOUNT="$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null || true)"
if [ -z "$ACTIVE_ACCOUNT" ]; then
  echo "No active gcloud account. Please run: gcloud auth login" >&2
  exit 1
fi

PROJECT_ID="$(gcloud config get-value project 2>/dev/null || true)"
if [ -z "$PROJECT_ID" ] || [ "$PROJECT_ID" = "(unset)" ]; then
  echo "No GCP project selected. Please run: gcloud config set project YOUR_PROJECT_ID" >&2
  exit 1
fi

echo "Deploying '$SERVICE_NAME' to Cloud Run ($REGION) in project '$PROJECT_ID' as $ACTIVE_ACCOUNT..."

# Enable required APIs if not already enabled
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com --quiet

# Build a temporary YAML env-vars file from .env (excluding PORT and ELEVENLABS_API_KEY)
TMP_ENV="$(mktemp /tmp/byhu-env.XXXXXX.yaml)"
trap 'rm -f "$TMP_ENV"' EXIT

if [ -f .env ]; then
  node -e '
    const fs = require("fs");
    const lines = fs.readFileSync(".env", "utf8").split(/\r?\n/);
    const keep = new Set([
      "GEMINI_API_KEY",
      "GEMINI_FAST_MODEL",
      "GEMINI_BUILD_MODEL",
      "GEMINI_REASON_MODEL",
      "GEMINI_LIVE_MODEL",
      "GEMINI_TTS_MODEL"
    ]);
    const out = [];
    for (const line of lines) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m || !keep.has(m[1])) continue;
      let val = m[2].trim();
      if (!val.startsWith("\"") && !val.startsWith("'\''")) {
        val = val.replace(/\s+#.*$/, "").trim();
      }
      val = val.replace(/^["'\'']|["'\'']$/g, "");
      if (val) out.push(`${m[1]}: ${JSON.stringify(val)}`);
    }
    fs.writeFileSync(process.argv[1], out.join("\n") + "\n");
  ' "$TMP_ENV"
fi

gcloud run deploy "$SERVICE_NAME" \
  --source . \
  --region "$REGION" \
  --allow-unauthenticated \
  --min-instances=1 \
  --max-instances=1 \
  --session-affinity \
  --timeout=3600 \
  --no-cpu-throttling \
  --memory=1Gi \
  --cpu=2 \
  --env-vars-file="$TMP_ENV" \
  --quiet

URL="$(gcloud run services describe "$SERVICE_NAME" --region "$REGION" --format='value(status.url)')"
echo ""
echo "Live Cloud Run URL: $URL"
echo "Health check:       $URL/api/health"
