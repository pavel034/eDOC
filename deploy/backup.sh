#!/usr/bin/env sh
# Backs up one eDoc installation: the database (pg_dump, custom format) and the uploaded documents volume.
# Run from the folder that holds docker-compose.yml and .env, e.g. nightly from cron:
#   30 1 * * *  cd /opt/edoc && ./deploy/backup.sh >> /var/log/edoc-backup.log 2>&1
# Settings (environment): PROJECT (compose project, default edoc), BACKUP_DIR (default ./backups), KEEP_DAYS (default 30),
# DR_TARGET (optional rsync target such as edoc@dr-host:/opt/edoc/backups, to copy each backup to the DR site).
set -eu
PROJECT="${PROJECT:-edoc}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-30}"
[ -f .env ] && set -a && . ./.env && set +a
DB="${POSTGRES_DB:-edoc}"
USER="${POSTGRES_USER:-edoc}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
ABS_DIR="$(cd "$BACKUP_DIR" && pwd)"

echo "$(date -Is) backing up database $DB"
docker compose -p "$PROJECT" exec -T db pg_dump -U "$USER" -d "$DB" -Fc > "$ABS_DIR/edoc-db-$STAMP.dump"

echo "$(date -Is) backing up uploaded documents"
docker run --rm -v "${PROJECT}_uploads:/data:ro" -v "$ABS_DIR:/backup" alpine \
  tar czf "/backup/edoc-uploads-$STAMP.tgz" -C /data .

( cd "$ABS_DIR" && sha256sum "edoc-db-$STAMP.dump" "edoc-uploads-$STAMP.tgz" > "edoc-$STAMP.sha256" )

find "$ABS_DIR" -name 'edoc-*' -type f -mtime +"$KEEP_DAYS" -delete

if [ -n "${DR_TARGET:-}" ]; then
  echo "$(date -Is) copying to $DR_TARGET"
  rsync -a "$ABS_DIR/edoc-db-$STAMP.dump" "$ABS_DIR/edoc-uploads-$STAMP.tgz" "$ABS_DIR/edoc-$STAMP.sha256" "$DR_TARGET/"
fi
echo "$(date -Is) done: $ABS_DIR/edoc-*-$STAMP.*"
