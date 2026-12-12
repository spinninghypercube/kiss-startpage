#!/usr/bin/env bash
set -euo pipefail
umask 077

BACKUP_FILE=""
DATA_DIR="/var/lib/kiss-startpage"
RESTART_SERVICE=0
SERVICE_NAME="kiss-startpage-api"

usage() {
  cat <<USAGE
Usage: $0 --backup FILE [--data-dir DIR] [--restart-service] [--service-name NAME]

Restores dashboard-config.json, users.json, sessions.json, and private-icons/ from a backup archive.
Existing files are kept in a pre-restore directory. Stop the service first or pass --restart-service.
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup) BACKUP_FILE="${2:-}"; shift 2 ;;
    --data-dir) DATA_DIR="${2:-}"; shift 2 ;;
    --restart-service) RESTART_SERVICE=1; shift ;;
    --service-name) SERVICE_NAME="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ -z "$BACKUP_FILE" ]]; then
  echo "--backup is required" >&2
  usage >&2
  exit 1
fi

if [[ ! -f "$BACKUP_FILE" ]]; then
  echo "Backup file not found: $BACKUP_FILE" >&2
  exit 1
fi

mkdir -p "$DATA_DIR"
TMP_DIR="$(mktemp -d "$DATA_DIR/.restore.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

# Read both archive formats without ever applying the old "." metadata.
python3 - "$BACKUP_FILE" "$TMP_DIR" <<'PY'
import json, pathlib, shutil, sys, tarfile
root = pathlib.Path(sys.argv[2])
with tarfile.open(sys.argv[1], 'r:gz') as archive:
    for member in archive:
        path = pathlib.PurePosixPath(member.name)
        if (path == pathlib.PurePosixPath('.') and member.isdir()) or str(path) == 'backup-meta.txt':
            continue
        if path.is_absolute() or '..' in path.parts or not path.parts:
            raise SystemExit("Invalid archive path")
        dest = root / path
        if path.parts[0] == 'private-icons' and member.isdir():
            dest.mkdir(parents=True, exist_ok=True)
            continue
        if not member.isfile() or not (str(path) in ('dashboard-config.json', 'users.json', 'sessions.json')
                or (len(path.parts) > 1 and path.parts[0] == 'private-icons')):
            raise SystemExit("Unexpected archive member")
        dest.parent.mkdir(parents=True, exist_ok=True)
        with archive.extractfile(member) as src, dest.open("xb") as out:
            shutil.copyfileobj(src, out)
cfg = json.loads((root / 'dashboard-config.json').read_bytes())
users = json.loads((root / 'users.json').read_bytes())
sessions = root / 'sessions.json'
if not sessions.exists():
    sessions.write_text('{}')
if not isinstance(users.get("users"), dict) or not isinstance(json.loads(sessions.read_bytes()), dict):
    raise SystemExit("Invalid accounts or sessions")
tabs = cfg.get("dashboards", [])
if not isinstance(tabs, list) or not all(isinstance(t.get("groups"), list) and
        all(isinstance(g.get("entries"), list) and all(isinstance(e, dict) for e in g["entries"])
            for g in t["groups"]) for t in (tabs or [cfg])):
    raise SystemExit("Invalid dashboard")
PY
if ((EUID == 0)); then
  chown -R --reference="$DATA_DIR" "$TMP_DIR"
fi

previous=$(mktemp -d "$DATA_DIR/.pre-restore.XXXXXX")
echo "Previous files: $previous"
if ((RESTART_SERVICE)); then
  systemctl stop "$SERVICE_NAME"
elif [[ "$(realpath "$DATA_DIR")" == /var/lib/kiss-startpage ]] && systemctl is-active --quiet "$SERVICE_NAME"; then
  echo "Stop $SERVICE_NAME first or use --restart-service." >&2
  exit 1
fi
replaced=()
finish_restore() {
  local code=$? item
  if ((code)); then
    echo "Restore failed. Recovering prior files; inspect $previous before restarting." >&2
    if ((RESTART_SERVICE)); then systemctl stop "$SERVICE_NAME"; fi
    for item in "${replaced[@]}"; do
      if [[ ! -e "$TMP_DIR/$item" ]]; then mv -T "$DATA_DIR/$item" "$TMP_DIR/$item"; fi
      if [[ -e "$previous/$item" || -L "$previous/$item" ]]; then
        mv -T "$previous/$item" "$DATA_DIR/$item"
      fi
    done
  fi
  rm -rf -- "$TMP_DIR"
  exit "$code"
}
trap finish_restore EXIT
for item in dashboard-config.json users.json sessions.json private-icons; do
  [[ -e "$TMP_DIR/$item" ]] || continue
  if [[ -e "$DATA_DIR/$item" || -L "$DATA_DIR/$item" ]]; then
    mv -T "$DATA_DIR/$item" "$previous/$item"
  fi
  replaced+=("$item")
  mv -T "$TMP_DIR/$item" "$DATA_DIR/$item"
done
if ((RESTART_SERVICE)); then systemctl start "$SERVICE_NAME"; fi
