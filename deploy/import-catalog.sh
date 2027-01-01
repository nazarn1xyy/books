#!/usr/bin/env bash
# Refreshes the local copy of the Flibusta catalog used by search. Installed by cron on the server:
#   30 4 * * * /opt/libify/import-catalog.sh >> /opt/libify/backups/import-catalog.log 2>&1
# Flibusta publishes new dumps around 02:30 UTC. A failed import keeps the previous catalog.
set -euo pipefail
cd /opt/libify
exec 9>/tmp/libify-import-catalog.lock
flock -n 9 || { echo "$(date -Is) already running"; exit 0; }
docker compose run --rm --no-deps -T api node --max-old-space-size=96 dist/import-catalog.js
echo "$(date -Is) catalog import ok"
