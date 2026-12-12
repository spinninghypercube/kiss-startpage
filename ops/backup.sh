#!/usr/bin/env bash
set -euo pipefail
umask 077

DATA_DIR="/var/lib/kiss-startpage"
OUT_DIR="./backups"
PRINT_PATH=0

usage() {
  cat <<USAGE
Usage: $0 [--data-dir DIR] [--out-dir DIR] [--print-path]

Creates a timestamped tar.gz backup containing:
- dashboard-config.json
- users.json
- sessions.json
- private-icons/ (if present)
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --data-dir) DATA_DIR="${2:-}"; shift 2 ;;
    --out-dir) OUT_DIR="${2:-}"; shift 2 ;;
    --print-path) PRINT_PATH=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done

mkdir -p "$OUT_DIR"
STAMP="$(date +%Y%m%d-%H%M%S-%N)"
ARCHIVE="$OUT_DIR/kiss-startpage-backup-${STAMP}.tar.gz"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

members=()
for file in dashboard-config.json users.json sessions.json; do
  if [[ -f "$DATA_DIR/$file" ]]; then
    cp -a "$DATA_DIR/$file" "$TMP_DIR/$file"
    members+=("./$file")
  fi
done

if [[ -d "$DATA_DIR/private-icons" ]]; then
  cp -a "$DATA_DIR/private-icons" "$TMP_DIR/private-icons"
  members+=(./private-icons)
fi

if [[ ${#members[@]} -eq 0 ]]; then
  echo "No backup files found in $DATA_DIR" >&2
  exit 1
fi

cat > "$TMP_DIR/backup-meta.txt" <<META
Created: $(date -Is)
Source data dir: $DATA_DIR
Files:
$(ls -1 "$TMP_DIR")
META

# Do not archive the 0700 temporary directory itself: extraction must not
# replace the installation's data directory mode or owner.
tar -czf "$ARCHIVE" -C "$TMP_DIR" ./backup-meta.txt "${members[@]}"
chmod 600 "$ARCHIVE"

if ((PRINT_PATH)); then printf '%s\n' "$ARCHIVE"; else echo "Backup created: $ARCHIVE"; fi
