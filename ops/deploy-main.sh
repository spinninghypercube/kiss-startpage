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
      rollback_ok=1
      if systemctl stop kiss-startpage-api; then
        if ((switched)); then
          if ! { ln -s "$previous" "$root/.rollback" && mv -Tf "$root/.rollback" "$root/current"; }; then
            rollback_ok=0
            echo "Rollback pointer restoration failed; leaving service stopped and data untouched." >&2
          fi
        fi
        if ((rollback_ok)) && [[ -n "$backup" ]]; then
          if ! tar -xzf "$backup" --exclude=backup-meta.txt -C /var/lib/kiss-startpage; then
            rollback_ok=0
            echo "Rollback data restoration failed; leaving service stopped." >&2
          fi
        fi
        if ((rollback_ok)); then
          systemctl start kiss-startpage-api || rollback_ok=0
          service_healthy || rollback_ok=0
          [[ "$(readlink -f "$root/current")" == "$previous" ]] || rollback_ok=0
          cmp -s "$root/current/.release-commit" <(printf '%s\n' "$previous_sha") || rollback_ok=0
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
printf '%s\n' "$sha" > "$stage/.release-commit"
chmod -R a+rX "$stage"
release="$root/releases/$sha-${stage##*-}"
mv "$stage" "$release"
stopped=1
systemctl stop kiss-startpage-api
bash "$release/ops/backup.sh" --data-dir /var/lib/kiss-startpage --out-dir "$state/backups"
backup=$(find "$state/backups" -maxdepth 1 -name 'kiss-startpage-backup-*.tar.gz' | sort | tail -1)
test -n "$backup"
tar -tzf "$backup" >/dev/null
if [[ ! -L "$root/current" ]]; then
 previous="$root/releases/pre-pull-$(date +%s)"
 mv "$root/current" "$previous"
fi
ln -s "$release" "$root/.next"
mv -Tf "$root/.next" "$root/current"
switched=1
systemctl start kiss-startpage-api
service_healthy
current_is "$release" "$sha"
install -m 0755 "$release/ops/deploy-main.sh" /usr/local/libexec/kiss-startpage-deploy
stopped=0
printf '%s\n' "$sha" > "$state/active"
rm -f "$state/failed"
echo "Activated $sha"
