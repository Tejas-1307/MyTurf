#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/turfos}"
TIMESTAMP=$(date -u +"%Y%m%d_%H%M%S")
mkdir -p "$BACKUP_DIR"

echo "Starting TurfOS PostgreSQL backup at $TIMESTAMP..."
docker exec turfos_postgres pg_dump -U turfos -Fc turfos > "$BACKUP_DIR/turfos_${TIMESTAMP}.dump"

# Retain last 14 daily backups
find "$BACKUP_DIR" -name "turfos_*.dump" -type f -mtime +14 -delete
echo "Backup complete: $BACKUP_DIR/turfos_${TIMESTAMP}.dump"
