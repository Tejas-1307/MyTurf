#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <path_to_dump_file>"
  exit 1
fi

DUMP_FILE="$1"
echo "Restoring TurfOS PostgreSQL from $DUMP_FILE..."
cat "$DUMP_FILE" | docker exec -i turfos_postgres pg_restore -U turfos -d turfos --clean --if-exists
echo "Restore complete."
