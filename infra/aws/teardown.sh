#!/usr/bin/env bash
# Delete the AWS stack for an environment (test | prod).
set -euo pipefail
export MSYS_NO_PATHCONV=1
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck disable=SC1091
source "$HERE/config.env" "${1:-${ENV:-test}}"

if [ -z "${AWS_ACCESS_KEY_ID:-}" ] && [ -z "${AWS_WEB_IDENTITY_TOKEN_FILE:-}" ]; then
  export AWS_PROFILE
fi
export AWS_REGION AWS_PAGER=""

read -rp "Delete stack $STACK in $AWS_REGION? Type the stack name to confirm: " answer
[ "$answer" = "$STACK" ] || { echo "Cancelled."; exit 1; }

out() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text 2>/dev/null | tr -d '\r' || true
}
for bucket in "$(out SiteBucket)" "$(out ReleaseBucket)"; do
  [ -n "$bucket" ] && [ "$bucket" != "None" ] && aws s3 rm "s3://$bucket" --recursive --only-show-errors || true
done
aws cloudformation delete-stack --stack-name "$STACK"
echo "Deleting (CloudFront takes ~15 min)..."
aws cloudformation wait stack-delete-complete --stack-name "$STACK"
echo "Deleted. Resume/files bucket and SSM parameters under /hirerighttt/$ENV were retained."
