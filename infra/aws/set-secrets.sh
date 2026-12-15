#!/usr/bin/env bash
# Store app secrets in AWS SSM Parameter Store. Usage: bash infra/aws/set-secrets.sh [test|prod]
set -euo pipefail
export MSYS_NO_PATHCONV=1
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck disable=SC1091
source "$HERE/config.env" "${1:-${ENV:-test}}"

if [ -z "${AWS_ACCESS_KEY_ID:-}" ] && [ -z "${AWS_WEB_IDENTITY_TOKEN_FILE:-}" ]; then
  export AWS_PROFILE
fi
export AWS_REGION AWS_PAGER=""
PARAMS="/hirerighttt/$ENV"

exists() { aws ssm get-parameter --name "$PARAMS/$1" >/dev/null 2>&1; }
ask() { # name, description, required(yes/no)
  local name="$1" desc="$2" required="$3" value=""
  if exists "$name"; then printf '%s [set — Enter keeps it]: ' "$desc"; else printf '%s: ' "$desc"; fi
  read -rs value; echo
  if [ -n "$value" ]; then
    aws ssm put-parameter --name "$PARAMS/$name" --type SecureString --value "$value" --overwrite >/dev/null
    echo "  saved $name"
  elif [ "$required" = "yes" ] && ! exists "$name"; then
    echo "  $name is required"; exit 1
  fi
}

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text | tr -d '\r')
echo "Secrets go to SSM $PARAMS in $AWS_REGION (account: $ACCOUNT_ID)."
if ! exists SESSION_SECRET; then
  aws ssm put-parameter --name "$PARAMS/SESSION_SECRET" --type SecureString --value "$(openssl rand -hex 48)" >/dev/null
  echo "  generated SESSION_SECRET"
fi
ask GEMINI_API_KEY "Gemini API key" no
ask GEMINI_API_KEY_2 "Second Gemini key (optional)" no
ask DEEPGRAM_API_KEY "Deepgram API key (optional, streaming STT)" no
if exists DEEPGRAM_API_KEY; then
  aws ssm put-parameter --name "$PARAMS/STT_STREAM_PROVIDER" --type String --value "deepgram" --overwrite >/dev/null
fi
if [ "$LOCAL_POSTGRES" != "true" ] && [ "$CREATE_DATABASE" != "true" ]; then
  ask DATABASE_URL "DATABASE_URL (Neon postgres://...)" yes
fi
ask RESEND_API_KEY "Resend API key (optional, overrides SMTP)" no
ask SMTP_EMAIL "SMTP email (Gmail address, optional)" no
ask SMTP_APP_PASSWORD "SMTP app password (optional)" no
ask EMAIL_FROM "From line, e.g. FynTalent <no-reply@fyntalent.com>" no
ask RAZORPAY_KEY_ID "Razorpay key id (optional)" no
ask RAZORPAY_KEY_SECRET "Razorpay key secret (optional)" no
echo "Done. Re-run 'bash infra/aws/deploy.sh $ENV' (or push to $GITHUB_BRANCH) to reload the API container."
