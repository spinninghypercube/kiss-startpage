# Contributing to KISS Startpage

KISS means simple code and simple use. Prefer a direct function and an existing
data flow over a new framework, abstraction, compatibility layer, or endpoint.

## Boundaries

- `frontend-svelte/src/App.svelte` composes the page and owns the loaded config,
  active tab, route/session wiring, and shared notifications.
- `frontend-svelte/src/components/` owns focused UI: `StartpageView` keeps search
  state, `DashboardToolbar` renders navigation, `DashboardEditor` owns group/button
  edits and dialogs, `TabSettings` owns tab drafts, and `ThemeEditor` owns theme
  interactions and presets. Existing login/account/icon forms keep their ownership.
- `frontend-svelte/src/lib/config-saves.js` owns save scheduling and revisions,
  not a second config. `sortable.js` owns Sortable's DOM lifecycle, not dashboard data.
- `frontend-svelte/src/lib/theme.js` is the only owner of theme defaults,
  normalization, presets, and CSS-variable mapping.
- `backend-go/` owns authentication, persistence, validation, static serving,
  and remote icon access.
- `backend-go/icon_sources.go` is the icon catalogue; the browser does not keep
  a second provider list.
- `/opt/kiss-startpage/current` is replaceable code. `/var/lib/kiss-startpage`
  is private persistent data.

Keep saved dashboard data backward-compatible. Remove obsolete internal APIs
when every caller is migrated; do not maintain unused aliases indefinitely.

## What belongs in Git

When commit is authorized, include source, tests, documentation, lockfiles,
generic starter data, and installer/workflow definitions. Never commit real
dashboards, users, sessions, private icons, `.env` files, keys, credentials,
backups, dependencies, build output, or generated binaries.

## Before production

```bash
(cd backend-go && gofmt -w *.go && go test ./... && go vet ./...)
(cd frontend-svelte && npm ci --no-fund --no-audit && npm run build && npm test)
bash maintainer/smoke-local.sh
docker build -t kiss-startpage:test .
```

Develop and test in a development checkout, then normally leave changes uncommitted.
Commit, push or deploy only when the user explicitly authorizes it in the current
conversation. A push publishes source only. Production deployment is a separate
operator action through `kiss-startpage-deploy.service`; the production host retains
its staging and activation checks. Do not edit `/opt/kiss-startpage/current` directly.
Persistent data remains in /var/lib/kiss-startpage and is backed up before switching releases.
A failed check retains the current release. Jarvis can still inspect logs and manage the service.

Update `CHANGELOG.md` and the `appVersion` constant for a release candidate.
See `RELEASING.md` for the short release procedure.
