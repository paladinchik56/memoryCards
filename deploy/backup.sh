#!/bin/sh
# Nightly backup (cron on the server): a consistent copy of the database and
# the pictures into /srv/cards/backups (root only); keeps 14 days.
set -eu
DIR=/srv/cards/backups
STAMP=$(date +%Y-%m-%d)
mkdir -p "$DIR"
chmod 700 "$DIR"
cd /srv/cards/app/deploy
docker compose exec -T web python -c "
import sqlite3
src = sqlite3.connect('/data/db.sqlite3'); dst = sqlite3.connect('/data/backup.sqlite3')
src.backup(dst); dst.close(); src.close()"
tar -czf "$DIR/cards-$STAMP.tar.gz" -C /srv/cards/data backup.sqlite3 media
rm -f /srv/cards/data/backup.sqlite3
chmod 600 "$DIR/cards-$STAMP.tar.gz"
find "$DIR" -name 'cards-*.tar.gz' -mtime +14 -delete
