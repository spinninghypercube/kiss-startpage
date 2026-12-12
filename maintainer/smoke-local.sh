#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_ROOT="$(mktemp -d)"
PORT="${KISS_SMOKE_PORT:-18789}"
PID=""

cleanup() {
  if [[ -n "$PID" ]]; then
    kill "$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
  fi
  rm -rf -- "$TMP_ROOT"
}
trap cleanup EXIT INT TERM

(
  cd "$REPO_ROOT/frontend-svelte"
  npm run build
)

(
  cd "$REPO_ROOT/backend-go"
  go build -buildvcs=false -o "$TMP_ROOT/kissdash-go" .
)

DASH_BIND=127.0.0.1 \
DASH_PORT="$PORT" \
DASH_DATA_DIR="$TMP_ROOT/data" \
DASH_PRIVATE_ICONS_DIR="$TMP_ROOT/data/private-icons" \
DASH_DEFAULT_CONFIG="$REPO_ROOT/startpage-default-config.json" \
DASH_APP_ROOT="$REPO_ROOT/frontend-svelte/dist" \
  "$TMP_ROOT/kissdash-go" >"$TMP_ROOT/server.log" 2>&1 &
PID=$!

before="$(sha256sum "$REPO_ROOT/startpage-default-config.json")"
bash "$REPO_ROOT/ops/smoke-test.sh" --base-url "http://127.0.0.1:$PORT"
kill -0 "$PID"
grep -q '"users": {}' "$TMP_ROOT/data/users.json"
[[ ! -e "$TMP_ROOT/data/sessions.json" ]]

if ! bash "$REPO_ROOT/ops/smoke-test.sh" \
  --base-url "http://127.0.0.1:$PORT" \
  --bootstrap-local \
  --username smokeadmin \
  --password "$(cat /proc/sys/kernel/random/uuid)"; then
  cat "$TMP_ROOT/server.log" >&2
  exit 1
fi

BACKUP_DATA="$TMP_ROOT/data"
BACKUP_OUT="$TMP_ROOT/backups"
mkdir -p "$BACKUP_DATA/private-icons"
kill "$PID"
wait "$PID" || true
PID=""
printf '<svg xmlns="http://www.w3.org/2000/svg"/>\n' > "$BACKUP_DATA/private-icons/test.svg"

bash "$REPO_ROOT/ops/backup.sh" --data-dir "$BACKUP_DATA" --out-dir "$BACKUP_OUT"
BACKUP_ARCHIVE="$(find "$BACKUP_OUT" -maxdepth 1 -type f -name 'kiss-startpage-backup-*.tar.gz' -print -quit)"
[[ -n "$BACKUP_ARCHIVE" ]]
[[ "$(stat -c '%a' "$BACKUP_ARCHIVE")" == "600" ]]
tar -tzf "$BACKUP_ARCHIVE" > "$TMP_ROOT/backup-list.txt"
grep -q 'dashboard-config.json' "$TMP_ROOT/backup-list.txt"
grep -q 'users.json' "$TMP_ROOT/backup-list.txt"
[[ "$before" == "$(sha256sum "$REPO_ROOT/startpage-default-config.json")" ]]
RESTORED="$TMP_ROOT/restored"
mkdir -m 750 "$RESTORED"
bash "$REPO_ROOT/ops/restore.sh" --backup "$BACKUP_ARCHIVE" --data-dir "$RESTORED"
[[ "$(stat -c '%a' "$RESTORED")" == 750 ]]
for item in dashboard-config.json users.json sessions.json private-icons/test.svg; do
  cmp "$BACKUP_DATA/$item" "$RESTORED/$item"
done
