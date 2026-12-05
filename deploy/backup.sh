#!/bin/sh
# Back up the database (all content, photos, fonts and records) to /root/backups,
# keeping the last 14 days. Run by cron every night; can also be run by hand.
set -eu
cd "$(dirname "$0")"
mkdir -p /root/backups
file="/root/backups/sonxai-$(date +%F).dump"
docker compose exec -T db pg_dump -U sonxai -d sonxai --format=custom > "$file.part"
mv "$file.part" "$file"
find /root/backups -name 'sonxai-*.dump' -mtime +14 -delete
echo "Backup saved: $file"
