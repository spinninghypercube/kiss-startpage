#!/usr/bin/env bash
set -Eeuo pipefail
export PATH=/usr/local/go/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
retry=0
case "$#:${1:-}" in
  0:) ;;
  1:--retry) retry=1 ;;
  *) echo "Usage: $0 [--retry]" >&2; exit 2 ;;
esac
state=/var/lib/kiss-startpage-deploy
root=/opt/kiss-startpage
mkdir -p "$state" "$root/releases"
chmod 700 "$state"
exec 9>"$state/lock"
flock -n 9 || { echo "Deployment lock is busy: $state/lock" >&2; exit 1; }
service_healthy() {
  local attempt
  for attempt in {1..15}; do
    if systemctl is-active --quiet kiss-startpage-api &&
      curl -4 -fsS --max-time 5 http://127.0.0.1:8788/health >/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}
current_is() {
  [[ -L "$root/current" && "$(readlink -f "$root/current")" == "$1" ]] &&
    cmp -s "$root/current/.release-commit" <(printf '%s\n' "$2")
}
prune_completed() {
  local record name candidate
  # Only successful, runtime-only releases receive a receipt. Do not infer
  # ownership from the name of a directory or remove recovery archives.
  mkdir -p "$state/completed" || return 1
  touch "$state/completed/${release##*/}" || return 1
  while IFS= read -r -d '' record; do
    name=${record##*/}
    [[ "$name" =~ ^[0-9a-f]{40}-[a-zA-Z0-9]{6}$ ]] || continue
    candidate="$root/releases/$name"
    [[ "$candidate" != "$release" && "$candidate" != "$previous" && ! -L "$candidate" ]] || continue
    cmp -s "$candidate/.release-commit" <(printf '%s\n' "${name%-*}") || continue
    current_is "$release" "$sha" || return 1
    rm -rf -- "$candidate" && rm -f -- "$record" || return 1
  done < <(find "$state/completed" -maxdepth 1 -type f -mtime +30 -print0)
}
repo="$state/repo.git"
if [[ ! -d "$repo" ]]; then git init --bare "$repo"; git --git-dir="$repo" remote add origin https://github.com/spinninghypercube/kiss-startpage.git; fi
git --git-dir="$repo" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
sha=$(git --git-dir="$repo" rev-parse refs/remotes/origin/main)
active=$(cat "$root/current/.release-commit" 2>/dev/null || true)
printf '%s\n' "$sha" > "$state/desired"
if [[ "$sha" == "$active" ]]; then
  current=$(readlink -f "$root/current")
  if [[ "$(dirname "$current")" == "$root/releases" && "$(basename "$current")" == "$sha-"* ]] &&
    current_is "$current" "$sha" && service_healthy && current_is "$current" "$sha"; then
    if [[ "$sha" == "$(cat "$state/failed" 2>/dev/null || true)" ]]; then
      rm -f "$state/failed"
    fi
    echo "Already active and healthy: $sha"
    exit 0
  fi
  if ((!retry)); then
    echo "Current release identity or health check failed for $sha; use --retry to redeploy." >&2
    exit 1
  fi
fi
if ((!retry)) && [[ "$sha" == "$(cat "$state/failed" 2>/dev/null || true)" ]]; then
  echo "Deployment of $sha previously failed; use --retry to deploy it again." >&2
  exit 1
fi
stage=$(mktemp -d "$root/releases/.staging-$sha-XXXXXX")
switched=0
stopped=0
backup=
previous=$(readlink -f "$root/current")
previous_sha=$active
finish() {
  code=$?
  trap - EXIT
  if ((code)); then
    printf '%s\n' "$sha" > "$state/failed"
    if ((stopped)); then
      if [[ -L "$root/.next" && "$(readlink "$root/.next")" == "$release" ]]; then
        rm -f "$root/.next"
      fi
      rollback_ok=1
      if systemctl stop kiss-startpage-api; then
        if ((switched)); then
          if ! { ln -s "$previous" "$root/.rollback" && mv -Tf "$root/.rollback" "$root/current"; }; then
            rollback_ok=0
            echo "Rollback pointer restoration failed; leaving service stopped and data untouched." >&2
          fi
        fi
        if ((rollback_ok)) && [[ -n "$backup" ]]; then
          if ! tar -xzf "$backup" --no-overwrite-dir --exclude=./backup-meta.txt -C /var/lib/kiss-startpage ||
            ! tar -dzf "$backup" --exclude=./backup-meta.txt -C /var/lib/kiss-startpage; then
            rollback_ok=0
            echo "Rollback data restoration failed; leaving service stopped." >&2
          fi
        fi
        if ((rollback_ok)); then
          if [[ "$(readlink -f "$root/current")" != "$previous" ]] ||
            { [[ -n "$previous_sha" ]] && ! cmp -s "$root/current/.release-commit" <(printf '%s\n' "$previous_sha"); }; then
            echo "Rollback identity verification failed; leaving service stopped." >&2
            rollback_ok=0
          elif ! systemctl start kiss-startpage-api || ! service_healthy; then
            rollback_ok=0
          fi
        fi
      else
        rollback_ok=0
        echo "Rollback stop failed; leaving current release and data untouched." >&2
      fi
      if ((rollback_ok)); then
        echo "Rollback verified healthy: $previous" >&2
      else
        echo "Rollback verification failed: $previous" >&2
      fi
    fi
  fi
  [[ ! -d "$stage" ]] || rm -rf -- "$stage"
  exit "$code"
}
trap finish EXIT
git --git-dir="$repo" archive "$sha" | tar -xf - -C "$stage"
(cd "$stage/backend-go" && go test ./... && go vet ./... && go build -trimpath -o kissdash-go .)
(cd "$stage/frontend-svelte" && npm ci --no-fund --no-audit && npx playwright install chromium && npm run build && npm test)
bash "$stage/maintainer/smoke-local.sh"
runtime="$stage/runtime"
mkdir -p "$runtime/backend-go" "$runtime/frontend-svelte"
mv "$stage/backend-go/kissdash-go" "$runtime/backend-go/"
mv "$stage/frontend-svelte/dist" "$runtime/frontend-svelte/"
mv "$stage/startpage-default-config.json" "$runtime/"
printf '%s\n' "$sha" > "$runtime/.release-commit"
chmod -R a+rX "$runtime"
release="$root/releases/$sha-${stage##*-}"
mv -T "$runtime" "$release"
test -s /var/lib/kiss-startpage/dashboard-config.json
test -s /var/lib/kiss-startpage/users.json
stopped=1
systemctl stop kiss-startpage-api
archive=$(bash "$stage/ops/backup.sh" --data-dir /var/lib/kiss-startpage --out-dir "$state/backups" --print-path)
tar -tzf "$archive" ./dashboard-config.json ./users.json >/dev/null
tar -dzf "$archive" --exclude=./backup-meta.txt -C /var/lib/kiss-startpage
backup=$archive
echo "Verified backup: $backup"
if [[ ! -L "$root/current" ]]; then
  old="$root/releases/pre-pull-${stage##*-}"
  mv -T "$root/current" "$old"
  previous=$old
  switched=1
fi
ln -s "$release" "$root/.next"
mv -Tf "$root/.next" "$root/current"
switched=1
current_is "$release" "$sha"
systemctl start kiss-startpage-api
service_healthy
current_is "$release" "$sha"
install -m 0755 "$stage/ops/deploy-main.sh" /usr/local/libexec/kiss-startpage-deploy
install -m 0755 "$stage/ops/backup.sh" "$stage/ops/restore.sh" "$state/"
printf '%s\n' "$previous" > "$state/previous"
printf '%s\n' "$sha" > "$state/active"
rm -f "$state/failed"
stopped=0
prune_completed || echo "Release cleanup incomplete; inspect $state/completed." >&2
echo "Activated $sha"
