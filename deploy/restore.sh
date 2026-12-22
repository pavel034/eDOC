#!/usr/bin/env sh
# Restores an eDoc backup made by backup.sh into this installation, replacing its data.
#   ./deploy/restore.sh backups/edoc-db-20270101-013000.dump backups/edoc-uploads-20270101-013000.tgz
# Used for DR (bring the standby site up from the latest copy) and for restore drills on Test/UAT.
set -eu
PROJECT="${PROJECT:-edoc}"
DUMP="${1:?give the database .dump file}"
UPLOADS="${2:-}"
[ -f .env ] && set -a && . ./.env && set +a
DB="${POSTGRES_DB:-edoc}"
USER="${POSTGRES_USER:-edoc}"

SUM="$(dirname "$DUMP")/edoc-$(basename "$DUMP" .dump | sed 's/^edoc-db-//').sha256"
if [ -f "$SUM" ]; then ( cd "$(dirname "$DUMP")" && sha256sum -c "$(basename "$SUM")" ) || { echo "Checksum does not match; stopping"; exit 1; }; fi

printf 'This replaces ALL eDoc data in project "%s" with %s. Type RESTORE to go on: ' "$PROJECT" "$DUMP"
read -r answer
[ "$answer" = "RESTORE" ] || { echo "Stopped"; exit 1; }

docker compose -p "$PROJECT" up -d db
docker compose -p "$PROJECT" stop api worker web || true
docker compose -p "$PROJECT" exec -T db pg_restore -U "$USER" -d "$DB" --clean --if-exists --no-owner < "$DUMP"

if [ -n "$UPLOADS" ]; then
  # Let Compose create the uploads volume (if new), so `docker compose down -v` removes it again.
  docker compose -p "$PROJECT" create api
  ABS="$(cd "$(dirname "$UPLOADS")" && pwd)"
  docker run --rm -v "${PROJECT}_uploads:/data" -v "$ABS:/backup:ro" alpine \
    sh -c "find /data -mindepth 1 -delete && tar xzf /backup/$(basename "$UPLOADS") -C /data && chown -R 1000:1000 /data"
fi

docker compose -p "$PROJECT" up -d
echo "Restored. Sign in and check the dashboard and a few documents."
