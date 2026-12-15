#!/bin/bash
# Runs ON the EC2 instance (sent by deploy.sh through SSM Run Command).
# Supports isolated per-environment API containers (api-test on :8081, api-prod on :80)
# sharing one PostgreSQL 16 + Redis 7 Docker network with separate databases.
# Arguments: <release-bucket> <release> <region> <env>
set -euo pipefail
BUCKET="$1"; RELEASE="$2"; REGION="$3"; ENV="$4"
APP="/opt/hirerighttt/$ENV"
mkdir -p "$APP" /var/lib/hirerighttt-pgdata
cd "$APP"

# Wait for EC2 UserData (docker + swap) on a brand-new instance before proceeding.
for _ in $(seq 1 60); do
  if command -v docker >/dev/null 2>&1 && systemctl is-active --quiet docker; then
    break
  fi
  sleep 5
done
command -v docker >/dev/null 2>&1 || { echo "Docker did not become ready on EC2"; exit 1; }

aws s3 cp "s3://$BUCKET/backend-$RELEASE.tgz" "/tmp/backend-$ENV.tgz" --region "$REGION" --only-show-errors
rm -rf "$APP/src" && mkdir -p "$APP/src" && tar -xzf "/tmp/backend-$ENV.tgz" -C "$APP/src"
rm -f "/tmp/backend-$ENV.tgz"

# Settings and secrets: every parameter under /hirerighttt/<env>/ becomes NAME=value.
aws ssm get-parameters-by-path --path "/hirerighttt/$ENV/" --with-decryption --recursive --region "$REGION" \
  --query 'Parameters[*].[Name,Value]' --output text \
  | while IFS=$'\t' read -r name value; do printf '%s=%s\n' "${name##*/}" "$value"; done > "$APP/app.env.new"
grep -q '^SESSION_SECRET=' "$APP/app.env.new" || { echo "SESSION_SECRET missing in SSM"; exit 1; }
mv "$APP/app.env.new" "$APP/app.env" && chmod 600 "$APP/app.env"

get_env() { grep -E "^$1=" "$APP/app.env" | head -n1 | cut -d= -f2- || true; }
LOCAL_PG=$(get_env LOCAL_POSTGRES)
DB_PASS=$(get_env DB_PASSWORD)
DB_NAME=$(get_env DB_NAME)
API_PORT=$(get_env API_PORT)
API_WORKERS=$(get_env API_WORKERS)
API_MEMORY=$(get_env API_MEMORY)
DB_NAME="${DB_NAME:-hireright}"
API_PORT="${API_PORT:-80}"
API_WORKERS="${API_WORKERS:-2}"
API_MEMORY="${API_MEMORY:-900m}"
API_CONTAINER="api-$ENV"

docker network create hireright >/dev/null 2>&1 || true

if [ "$LOCAL_PG" = "true" ]; then
  [ -n "$DB_PASS" ] || { echo "DB_PASSWORD missing in SSM"; exit 1; }
  if ! docker ps -a --format '{{.Names}}' | grep -qx postgres; then
    docker run -d --name postgres --network hireright --restart unless-stopped \
      --memory 450m --log-opt max-size=10m --log-opt max-file=3 \
      -v /var/lib/hirerighttt-pgdata:/var/lib/postgresql/data \
      -e POSTGRES_USER=hireright -e POSTGRES_DB=hireright -e POSTGRES_PASSWORD="$DB_PASS" \
      postgres:16-alpine -c shared_buffers=128MB -c max_connections=80 >/dev/null
  else
    docker start postgres >/dev/null 2>&1 || true
  fi
  for _ in $(seq 1 30); do
    docker exec postgres pg_isready -U hireright -d hireright >/dev/null 2>&1 && break
    sleep 2
  done
  docker exec postgres pg_isready -U hireright -d hireright >/dev/null 2>&1 || {
    echo "Postgres did not become ready"; docker logs --tail 30 postgres || true; exit 1;
  }
  DB_EXISTS=$(docker exec -e PGPASSWORD="$DB_PASS" postgres psql -U hireright -d hireright -tAc \
    "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | tr -d '[:space:]')
  if [ "$DB_EXISTS" != "1" ]; then
    docker exec -e PGPASSWORD="$DB_PASS" postgres psql -U hireright -d hireright -c \
      "CREATE DATABASE \"$DB_NAME\" OWNER hireright;" >/dev/null
  fi
fi

if ! docker ps -a --format '{{.Names}}' | grep -qx redis; then
  docker run -d --name redis --network hireright --restart unless-stopped \
    --memory 96m --log-opt max-size=5m --log-opt max-file=2 \
    redis:7-alpine redis-server --maxmemory 64mb --maxmemory-policy allkeys-lru --save "" >/dev/null
else
  docker start redis >/dev/null 2>&1 || true
fi

docker build -q -t "hirerighttt-api-$ENV:$RELEASE" "$APP/src/backend"
docker run --rm --network hireright --env-file "$APP/app.env" "hirerighttt-api-$ENV:$RELEASE" python db_init.py
PREVIOUS=$(docker inspect --format '{{.Config.Image}}' "$API_CONTAINER" 2>/dev/null || true)

# If switching from legacy single-container 'api' on port 80, free the port once new image is built.
if [ "$API_PORT" = "80" ] && docker ps -a --format '{{.Names}}' | grep -qx api; then
  docker rm -f api >/dev/null 2>&1 || true
fi

run() {
  docker rm -f "$API_CONTAINER" >/dev/null 2>&1 || true
  docker run -d --name "$API_CONTAINER" --network hireright --restart unless-stopped \
    --env-file "$APP/app.env" \
    -e "WEB_CONCURRENCY=$API_WORKERS" -e DB_POOL_MAX=5 -e TRUST_PROXY=true -e FORWARDED_ALLOW_IPS='*' \
    -p "${API_PORT}:8787" --memory "$API_MEMORY" --log-opt max-size=10m --log-opt max-file=3 "$1" >/dev/null
}

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS -m 5 "http://127.0.0.1:${API_PORT}/api/health/live" >/dev/null 2>&1 &&
      curl -fsS -m 5 "http://127.0.0.1:${API_PORT}/api/health?deep=1" >/dev/null 2>&1 &&
      return 0
    sleep 3
  done
  return 1
}

run "hirerighttt-api-$ENV:$RELEASE"
if healthy; then
  echo "Deployed $ENV ($RELEASE) on port $API_PORT"
  # Remove legacy single-env container/cron after first per-env deploy succeeds.
  if [ "$ENV" = "test" ] && docker ps -a --format '{{.Names}}' | grep -qx api; then
    docker rm -f api >/dev/null 2>&1 || true
  fi
  rm -f /etc/cron.d/hirerighttt
  cat > "$APP/cron.sh" <<CRON
#!/bin/bash
SECRET=\$(grep '^CRON_SECRET=' "$APP/app.env" | cut -d= -f2-)
[ -n "\$SECRET" ] || exit 0
curl -fsS -m 120 -X POST -H "X-Cron-Secret: \$SECRET" "http://127.0.0.1:${API_PORT}/api/internal/\$1" >/dev/null
CRON
  cat > "$APP/pg-backup.sh" <<PGBAK
#!/bin/bash
set -euo pipefail
export PATH=/usr/local/bin:/usr/bin:/bin
docker ps --format '{{.Names}}' | grep -qx postgres || exit 0
STAMP=\$(date -u +%Y%m%d-%H%M%S)
docker exec postgres pg_dump -U hireright "$DB_NAME" | gzip -c > "/tmp/${DB_NAME}-\$STAMP.sql.gz"
aws s3 cp "/tmp/${DB_NAME}-\$STAMP.sql.gz" "s3://$BUCKET/db-backups/${DB_NAME}-\$STAMP.sql.gz" --region "$REGION" --only-show-errors
rm -f "/tmp/${DB_NAME}-\$STAMP.sql.gz"
PGBAK
  chmod +x "$APP/cron.sh" "$APP/pg-backup.sh"
  cat > "/etc/cron.d/hirerighttt-$ENV" <<TAB
*/15 * * * * root $APP/cron.sh interview-reminders
30 2 * * * root $APP/pg-backup.sh
0 3 * * * root $APP/cron.sh maintenance
TAB
  docker image prune -af --filter "until=72h" >/dev/null 2>&1 || true
else
  echo "New release $RELEASE is not healthy. Last log lines:"; docker logs --tail 40 "$API_CONTAINER" || true
  if [ -n "$PREVIOUS" ]; then run "$PREVIOUS"; echo "Rolled back to $PREVIOUS"; fi
  exit 1
fi
