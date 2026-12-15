#!/usr/bin/env bash
# Deploy HireRighttt to AWS. Usage: bash infra/aws/deploy.sh [test|prod]
set -euo pipefail
export MSYS_NO_PATHCONV=1
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck disable=SC1091
source "$HERE/config.env" "${1:-${ENV:-test}}"

if [ -z "${AWS_ACCESS_KEY_ID:-}" ] && [ -z "${AWS_WEB_IDENTITY_TOKEN_FILE:-}" ]; then
  export AWS_PROFILE
fi
export AWS_REGION AWS_PAGER=""
PARAMS="/hirerighttt/$ENV"
say() { printf '\n==> %s\n' "$*"; }
clean() { tr -d '\r'; }
native_path() {
  if command -v cygpath >/dev/null 2>&1; then
    cygpath -w "$1" | clean
  else
    printf '%s' "$1"
  fi
}

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text | clean)
say "Env: $ENV ($CUSTOM_DOMAIN, port $API_PORT) | Account: $ACCOUNT_ID | Region: $AWS_REGION"

# Ensure account-wide GitHub OIDC provider exists for CI/CD (safe to re-run).
OIDC_ARN="arn:aws:iam::$ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com"
if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$OIDC_ARN" >/dev/null 2>&1; then
  say "Creating GitHub OIDC provider in IAM"
  aws iam create-open-id-connect-provider \
    --url https://token.actions.githubusercontent.com \
    --client-id-list sts.amazonaws.com >/dev/null
fi

# Auto-generate required internal secrets in SSM if not set yet.
put() { aws ssm put-parameter --name "$PARAMS/$1" --type "${3:-String}" --value "$2" --overwrite >/dev/null; }
put_if_missing() {
  if ! aws ssm get-parameter --name "$PARAMS/$1" >/dev/null 2>&1; then
    put "$1" "$2" "${3:-String}"
    echo "  generated $PARAMS/$1"
  fi
}
put_if_missing SESSION_SECRET "$(openssl rand -hex 48)" SecureString
put_if_missing CRON_SECRET "$(openssl rand -hex 32)" SecureString

# Resolve shared EC2 instance when running test + prod on the same server.
SHARED_INSTANCE_ID=""
SHARED_API_IP=""
if [ -n "${SHARED_EC2_STACK:-}" ]; then
  stack_out() {
    aws cloudformation describe-stacks --stack-name "$SHARED_EC2_STACK" \
      --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text | clean
  }
  SHARED_INSTANCE_ID=$(stack_out InstanceId)
  SHARED_API_IP=$(stack_out ApiPublicIp)
  say "Sharing EC2 from $SHARED_EC2_STACK -> $SHARED_INSTANCE_ID ($SHARED_API_IP)"
  if ! aws ssm get-parameter --name "$PARAMS/DB_PASSWORD" >/dev/null 2>&1; then
    SHARED_DB_PASS=$(aws ssm get-parameter --name "/hirerighttt/test/DB_PASSWORD" \
      --with-decryption --query Parameter.Value --output text | clean)
    put DB_PASSWORD "$SHARED_DB_PASS" SecureString
    echo "  synced $PARAMS/DB_PASSWORD from /hirerighttt/test/DB_PASSWORD"
  fi
else
  put_if_missing DB_PASSWORD "$(openssl rand -hex 24)" SecureString
fi

# Look up an ISSUED ACM certificate in us-east-1 for CustomDomainName; leave blank until validated in DNS.
ACM_ARN=$(aws acm list-certificates --region us-east-1 --certificate-statuses ISSUED \
  --query "CertificateSummaryList[?DomainName=='$CUSTOM_DOMAIN']|[0].CertificateArn" --output text | clean)
if [ "$ACM_ARN" = "None" ] || [ -z "$ACM_ARN" ]; then
  ACM_ARN=""
  CF_CUSTOM_DOMAIN=""
  say "ACM certificate for $CUSTOM_DOMAIN is not ISSUED yet — deploying CloudFront default HTTPS first"
else
  CF_CUSTOM_DOMAIN="$CUSTOM_DOMAIN"
  say "Found ISSUED ACM cert for $CUSTOM_DOMAIN: $ACM_ARN"
fi

say "Stack $STACK"
PREFIX_LIST=$(aws ec2 describe-managed-prefix-lists \
  --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing \
  --query 'PrefixLists[0].PrefixListId' --output text | clean)
TEMPLATE_FILE=$(native_path "$HERE/template.yaml")
aws cloudformation deploy \
  --stack-name "$STACK" \
  --template-file "$TEMPLATE_FILE" \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
    Env="$ENV" InstanceType="$INSTANCE_TYPE" CloudFrontPrefixListId="$PREFIX_LIST" \
    ResumeBucketName="$RESUME_BUCKET" CreateDatabase="$CREATE_DATABASE" \
    CustomDomainName="$CF_CUSTOM_DOMAIN" AcmCertificateArn="$ACM_ARN" \
    GitHubRepo="$GITHUB_REPO" GitHubBranch="$GITHUB_BRANCH" \
    BudgetEmail="$BUDGET_EMAIL" BudgetAmountUsd="$BUDGET_AMOUNT_USD" \
    ApiPort="$API_PORT" SharedInstanceId="$SHARED_INSTANCE_ID" SharedApiPublicIp="$SHARED_API_IP"

out() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text | clean
}
SITE_URL=$(out SiteUrl)
DIST_DOMAIN=$(out DistributionDomainName)
DIST_ID=$(out DistributionId)
SITE_BUCKET=$(out SiteBucket)
RELEASE_BUCKET=$(out ReleaseBucket)
FILES_BUCKET=$(out FilesBucketName)
INSTANCE_ID=$(out InstanceId)
DEPLOY_ROLE=$(out GitHubDeployRoleArn)

DEFAULT_CF_URL="https://$DIST_DOMAIN"
CORS_LIST="$DEFAULT_CF_URL"
if [ -n "$CUSTOM_DOMAIN" ]; then
  CORS_LIST="https://$CUSTOM_DOMAIN,$CORS_LIST"
fi
if [ -n "${EXTRA_CORS_ORIGINS:-}" ]; then
  CORS_LIST="${EXTRA_CORS_ORIGINS},$CORS_LIST"
fi

say "Settings in SSM ($PARAMS)"
put ENVIRONMENT "$APP_ENVIRONMENT"
put NODE_ENV "$APP_ENVIRONMENT"
put ALLOW_DEMO_ACCOUNTS false
put TRUST_PROXY true
put LOCAL_POSTGRES "$LOCAL_POSTGRES"
put API_PORT "$API_PORT"
put DB_NAME "$DB_NAME"
put API_WORKERS "$API_WORKERS"
put API_MEMORY "$API_MEMORY"
put PUBLIC_APP_URL "$SITE_URL"
put CORS_ORIGINS "$CORS_LIST"
put S3_BUCKET "$FILES_BUCKET"
put AWS_REGION "${RESUME_BUCKET_REGION:-$AWS_REGION}"
put REDIS_URL "redis://redis:6379/$REDIS_DB"
if [ "$LOCAL_POSTGRES" = "true" ]; then
  DB_PASS_VAL=$(aws ssm get-parameter --name "$PARAMS/DB_PASSWORD" --with-decryption --query Parameter.Value --output text | clean)
  put DATABASE_URL "postgresql://hireright:${DB_PASS_VAL}@postgres:5432/${DB_NAME}?sslmode=disable" SecureString
elif [ "$CREATE_DATABASE" = "true" ]; then
  put DB_HOST "$(out DbHost)"; put DB_PORT 5432; put DB_NAME "$DB_NAME"; put DB_USER hireright
fi

say "Backend -> $INSTANCE_ID ($ENV on port $API_PORT)"
RELEASE="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo manual)-$(date +%Y%m%d%H%M%S)"
BUILD=$(mktemp -d)
trap 'rm -rf "$BUILD"' EXIT
BUILD_NATIVE=$(native_path "$BUILD")
tar -czf "$BUILD/backend.tgz" -C "$ROOT" \
  --exclude='backend/tests' --exclude='*/__pycache__' --exclude='backend/.pytest_*' \
  --exclude='backend/.ruff_cache' --exclude='backend/.venv' backend
aws s3 cp "$BUILD_NATIVE/backend.tgz" "s3://$RELEASE_BUCKET/backend-$RELEASE.tgz" --only-show-errors

echo "Waiting for the instance to come online in SSM..."
for _ in $(seq 1 60); do
  COUNT=$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$INSTANCE_ID" \
    --query 'length(InstanceInformationList)' --output text | clean)
  [ "$COUNT" = "1" ] && break
  sleep 10
done
SCRIPT_B64=$(base64 -w0 "$HERE/remote-deploy.sh" 2>/dev/null || base64 "$HERE/remote-deploy.sh" | tr -d '\n')
CMD="echo $SCRIPT_B64 | base64 -d > /tmp/hr-deploy-$ENV.sh && bash /tmp/hr-deploy-$ENV.sh $RELEASE_BUCKET $RELEASE $AWS_REGION $ENV"
COMMAND_ID=$(aws ssm send-command --instance-ids "$INSTANCE_ID" --document-name AWS-RunShellScript \
  --timeout-seconds 1200 --comment "hirerighttt $ENV $RELEASE" \
  --parameters "commands=[\"$CMD\"],executionTimeout=[\"1200\"]" --query Command.CommandId --output text | clean)
echo "Building and starting api-$ENV on EC2..."
STATUS=InProgress
while [ "$STATUS" = "InProgress" ] || [ "$STATUS" = "Pending" ] || [ "$STATUS" = "Delayed" ]; do
  sleep 10
  STATUS=$(aws ssm get-command-invocation --command-id "$COMMAND_ID" --instance-id "$INSTANCE_ID" \
    --query Status --output text 2>/dev/null | clean || echo Pending)
done
aws ssm get-command-invocation --command-id "$COMMAND_ID" --instance-id "$INSTANCE_ID" \
  --query '[StandardOutputContent,StandardErrorContent]' --output text | tail -30
[ "$STATUS" = "Success" ] || { echo "Backend deploy failed ($STATUS)."; exit 1; }

say "Website -> s3://$SITE_BUCKET"
(
  cd "$ROOT"
  if [ "${CI:-}" = "true" ] || [ ! -d "$ROOT/node_modules" ]; then
    npm ci --no-audit --no-fund
  fi
  VITE_API_URL="" VITE_PUBLIC_APP_URL="$SITE_URL" VITE_AUTH_PROVIDER="api" VITE_ENABLE_DEMO_ACCOUNTS="false" npm run build
)
DIST="$ROOT/frontend/dist"
DIST_NATIVE=$(native_path "$DIST")
aws s3 sync "$DIST_NATIVE/assets" "s3://$SITE_BUCKET/assets" --delete --only-show-errors \
  --cache-control "public,max-age=31536000,immutable"
aws s3 sync "$DIST_NATIVE" "s3://$SITE_BUCKET" --delete --only-show-errors --exclude "assets/*" --exclude "index.html" \
  --cache-control "public,max-age=3600"
aws s3 cp "$DIST_NATIVE/index.html" "s3://$SITE_BUCKET/index.html" --only-show-errors --cache-control "no-cache"
aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/" "/index.html" \
  --query Invalidation.Id --output text >/dev/null

say "Deploy summary ($ENV)"
echo "  Site URL          : $SITE_URL"
echo "  CloudFront Domain : $DIST_DOMAIN"
echo "  API Port on EC2   : $API_PORT"
echo "  Files S3 Bucket   : $FILES_BUCKET"
echo "  GitHub OIDC Role  : $DEPLOY_ROLE"
curl -s -m 30 -o /dev/null -w "  Live check        : HTTP %{http_code}\n" "$DEFAULT_CF_URL/api/health/live" || true
curl -s -m 30 -o /dev/null -w "  Deep DB check     : HTTP %{http_code}\n" "$DEFAULT_CF_URL/api/health?deep=1" || true
