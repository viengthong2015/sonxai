#!/bin/sh
# Put the latest code from GitHub live: download it, rebuild the app and restart it.
# The database and the HTTPS certificate are kept.
set -eu
cd "$(dirname "$0")"
git pull --ff-only
docker compose up -d --build
docker image prune -f > /dev/null
echo "Updated. Check: docker compose ps"
