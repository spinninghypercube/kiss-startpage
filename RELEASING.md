# Releasing

Development takes place in the designated editable checkout for the current environment.
Follow the verification and publication instructions in `CONTRIBUTING.md` and
the applicable `AGENTS.md`. A push to GitHub `main` does not deploy.

Production deployment is a separate explicitly authorized operator action that starts
`kiss-startpage-deploy.service` on CT105. The service remains available for recovery.
`ops/deploy-main.sh` then fetches
GitHub main, builds the exact commit in staging, runs Go and frontend tests and
isolated HTTP smoke tests, backs up persistent data and activates the candidate.
Failed preparation does not stop production. Failed activation restores the previous
release and data backup, verifies its systemd and HTTP health, and still returns
failure. If stopping the failed candidate fails, rollback leaves the current
symlink and data untouched and retains the failed marker, releases and backup.
After a successful stop, pointer restoration must succeed before data restoration;
both must succeed before any restart or health check. A pointer or extraction failure
leaves the service stopped, reports rollback failure and retains recovery evidence.
Logs distinguish verified rollback from failed recovery.

The production service is kiss-startpage-api. Its code is below
/opt/kiss-startpage/current and persistent user data stays in /var/lib/kiss-startpage.
Never edit an active release. Inspect deploy logs with journalctl -u kiss-startpage-deploy.
The manual production unit invokes the deployer with `--retry`, authorizing another
build, validation, backup and activation after a failed deployment or when the
same-SHA release has bad identity or health. An exact, healthy current release is
always a no-op success, including with `--retry`; it is not rebuilt or restarted.
The script accepts only no arguments or `--retry`. Without `--retry`, a previously
failed main commit returns nonzero with a retry diagnostic unless exact identity
and health prove it is already live. Only then may its matching stale failed marker
be cleared; unrelated failed markers are retained by the no-op path. An already-current SHA
returns success only when `current` is a symlink to that SHA's release directory,
its marker matches exactly, and both systemd and HTTP health pass. Unhealthy or
invalid same-SHA releases fail without `--retry`. Lock contention also returns nonzero with a diagnostic.
No deployment state needs to be manually cleared to retry.

Only the backend executable, built frontend, starter configuration and exact
commit marker are installed in each new release. The deployer installs its
successor in `/usr/local/libexec` and the backup/restore tools under
`/var/lib/kiss-startpage-deploy`. `previous` there records the fallback path.
After a successful activation the deployer expires receipted runtimes older
than 30 days, always retaining current and previous. Failed candidates,
untracked older releases and private backups are excluded from automatic
cleanup. Review these separately after recovery; retain the latest verified
backup and all evidence for unresolved failures. Before retiring older
archives, verify a separate recovery copy.

When the installed deployer itself requires a recovery fix for the upcoming
activation, verify the inactive unit, deployment lock and installed checksum.
Back up that executable, atomically install the tested script from the verified
main commit and compare hashes before starting the unit. Confirm the exact
release marker, service and HTTP health, backup contents and service-user
access to the data directory after activation.

Focused deployment-contract verification (isolated fixtures, no live services):

```bash
python3 ops/deploy-main.test.py
bash -n ops/deploy-main.sh
```

When publication of an optional versioned portable distribution is authorized, update
appVersion in backend-go/main.go and CHANGELOG.md, run maintainer/release.sh X.Y.Z,
and push the matching vX.Y.Z tag.
Tags produce distribution assets; production activation is driven exclusively by main.
Generated binaries/installers belong in release assets, never source control.

The production host needs Git, Go, Node/npm, and the Chromium system libraries
required by the repository-locked Playwright version. Provision those libraries once
using `npx playwright install-deps chromium` from an installed frontend dependency
tree. The systemd service sets HOME for Go and browser caches. Browser tests use
isolated test ports and data; they never use the production user database.
