# Releasing

Development takes place in the designated editable checkout for the current environment.
Agents complete the checks in `CONTRIBUTING.md` and normally leave changes uncommitted.
Commit and push only when the user explicitly authorizes publication in the current
conversation. A push to GitHub `main` does not deploy.

Production deployment is a separate explicitly authorized operator action that starts
`kiss-startpage-deploy.service` on CT105. The service remains available for recovery.
`ops/deploy-main.sh` then fetches
GitHub main, builds the exact commit in staging, runs Go and frontend tests and
isolated HTTP smoke tests, backs up persistent data and activates the candidate.
Failed preparation does not stop production. Failed health checks restore the previous release.

The production service is kiss-startpage-api. Its code is below
/opt/kiss-startpage/current and persistent user data stays in /var/lib/kiss-startpage.
Never edit an active release. Inspect deploy logs with journalctl -u kiss-startpage-deploy.
A failed commit is skipped until a new push or an explicit ops/deploy-main.sh --retry
on the production host.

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
