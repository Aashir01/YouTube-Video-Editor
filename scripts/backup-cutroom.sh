#!/usr/bin/env bash
# Nightly backup of what is small and can't be made again: the accounts database (Cutroom Cloud),
# the website's sessions database, and every person's projects and settings (not their media or
# renders: those are large, and Vultr's whole-disk backups cover them). Keeps KEEP_DAYS days.
# Installed by setup-web-server.sh as /usr/local/sbin/cutroom-backup, run by cron as root.
#   restore a database:  systemctl stop cutroom-cloud && cp BACKUP/cloud.db /home/cutroom/cloud.db && systemctl start cutroom-cloud
#   restore projects:    tar -xzf BACKUP/projects.tar.gz -C /home/cutroom/web/users   (as root, keeps owners)
set -euo pipefail
umask 077
CLOUD_DB="${CLOUD_DB:-/home/cutroom/cloud.db}"
HUB_DATA="${HUB_DATA:-/home/cutroom/web}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/cutroom}"
KEEP_DAYS="${KEEP_DAYS:-7}"
DAY="$(date +%F)"
OUT="$BACKUP_DIR/$DAY"
mkdir -p "$OUT"
chmod 700 "$BACKUP_DIR" "$OUT"

# a consistent copy of a live SQLite database (VACUUM INTO is safe while it is in use)
copy_db() {
  [ -f "$1" ] || return 0
  rm -f "$2"
  node --disable-warning=ExperimentalWarning -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    db.exec("VACUUM INTO \x27" + process.argv[2].replace(/\x27/g, "\x27\x27") + "\x27");
    db.close();' "$1" "$2"
  echo "  $(basename "$2"): $(du -h "$2" | cut -f1)"
}

echo "Cutroom backup $DAY -> $OUT"
copy_db "$CLOUD_DB" "$OUT/cloud.db"
copy_db "$HUB_DATA/sessions.db" "$OUT/sessions.db"
if [ -d "$HUB_DATA/users" ]; then
  tar -czf "$OUT/projects.tar.gz" -C "$HUB_DATA/users" \
    --exclude='*/data/projects/*/media' --exclude='*/data/projects/*/renders' --exclude='*/data/projects/*/proxies' \
    --exclude='*/data/cache' --exclude='*/tmp' .
  echo "  projects.tar.gz: $(du -h "$OUT/projects.tar.gz" | cut -f1)"
fi

# keep the last KEEP_DAYS days
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"$((KEEP_DAYS - 1))" -exec rm -rf {} +
echo "Kept: $(ls "$BACKUP_DIR" | tr '\n' ' ')"
