# Releasing

Development takes place in a development checkout on CT193 (`/srv/dev/kiss-startpage`),
Jarvis or another workstation. Agents complete the checks in `CONTRIBUTING.md` and
normally leave changes uncommitted. Commit or start Commit & Sync only when the user
explicitly requests it in the current conversation.

The user's manual or explicitly delegated Commit & Sync publishes main and is release
authorization. After push success OpenChamber automatically runs its existing
`Pull naar live container` Project Action, which starts
`kiss-startpage-deploy.service` on CT105. The action remains manually available for
recovery. `ops/deploy-main.sh` then fetches
GitHub main, builds the exact commit in staging, runs Go and frontend tests and
isolated HTTP smoke tests, backs up persistent data and activates the candidate.
No second production authorization is required. Failed preparation does not stop
production. Failed health checks restore the previous release.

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
