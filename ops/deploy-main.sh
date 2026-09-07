#!/usr/bin/env bash
set -Eeuo pipefail
export PATH=/usr/local/go/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
state=/var/lib/kiss-startpage-deploy
root=/opt/kiss-startpage
mkdir -p "$state" "$root/releases"
chmod 700 "$state"
exec 9>"$state/lock"
flock -n 9 || exit 0
repo="$state/repo.git"
if [[ ! -d "$repo" ]]; then git init --bare "$repo"; git --git-dir="$repo" remote add origin https://github.com/spinninghypercube/kiss-startpage.git; fi
git --git-dir="$repo" fetch --quiet origin refs/heads/main:refs/remotes/origin/main
sha=$(git --git-dir="$repo" rev-parse refs/remotes/origin/main)
active=$(cat "$root/current/.release-commit" 2>/dev/null || true)
printf '%s\n' "$sha" > "$state/desired"
[[ "$sha" != "$active" ]] || exit 0
[[ "${1:-}" == --retry || "$sha" != "$(cat "$state/failed" 2>/dev/null || true)" ]] || exit 0
stage=$(mktemp -d "$root/releases/.staging-$sha-XXXXXX")
switched=0
stopped=0
backup=
previous=$(readlink -f "$root/current")
finish() {
 code=$?
 trap - EXIT
 if ((code)); then
   printf '%s\n' "$sha" > "$state/failed"
   if ((stopped)); then
     systemctl stop kiss-startpage-api
     if ((switched)); then ln -s "$previous" "$root/.rollback"; mv -Tf "$root/.rollback" "$root/current"; fi
     if [[ -n "$backup" ]]; then
       tar -xzf "$backup" --exclude=backup-meta.txt -C /var/lib/kiss-startpage
     fi
     systemctl start kiss-startpage-api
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
release="$root/releases/$sha-$(date +%s)"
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
healthy=0
for attempt in {1..15}; do
 if curl -4 -fsS --max-time 5 http://127.0.0.1:8788/health >/dev/null; then healthy=1; break; fi
 sleep 1
done
((healthy))
systemctl is-active --quiet kiss-startpage-api
install -m 0755 "$release/ops/deploy-main.sh" /usr/local/libexec/kiss-startpage-deploy
stopped=0
printf '%s\n' "$sha" > "$state/active"
rm -f "$state/failed"
echo "Activated $sha"
