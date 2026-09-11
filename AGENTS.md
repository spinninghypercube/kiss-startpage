# KISS Startpage rules of the road

These rules apply to the entire repository.

`CONTRIBUTING.md` is the human-facing canonical guide. Keep this file aligned
with it and deliberately short.

## Architecture

- Keep the browser UI in `frontend-svelte/`.
- Keep authentication, persistence, validation, and external icon-provider access in `backend-go/`.
- Add icon providers and Iconify collections through the backend registries and `/api/icons/sources`; the Svelte client only renders the server catalogue and per-user provider preferences.
- Preserve backward compatibility for saved dashboard configuration within minor releases.
- Treat `/opt/kiss-startpage/current` as replaceable application code and `/var/lib/kiss-startpage` as persistent runtime data.

## Repository boundaries

- When commit is authorized, include source, lockfiles, generic starter data, installer scripts, tests, documentation, and workflows.
- Never commit real dashboard configuration, users, sessions, private icons, `.env` files, credentials, keys, backups, build output, or dependencies.
- Publish generated installers and binaries as GitHub Actions artifacts or GitHub Release assets, never as tracked files.

## Required checks

Before publishing a change, run:

```bash
cd backend-go && gofmt -w *.go && go test ./... && go vet ./...
cd ../frontend-svelte && npm ci --no-fund --no-audit && npm run build && npm test
cd .. && bash maintainer/smoke-local.sh
```

Update `CHANGELOG.md` for user-visible changes. Releases must use a lowercase `vX.Y.Z` tag matching `appVersion` in `backend-go/main.go`.

## Development and production
- Develop in a development checkout, including CT193 /srv/dev/kiss-startpage or a Jarvis development checkout.
- Run all required development tests locally and normally leave changes uncommitted. Start Commit & Sync, commit, push or deploy only when the user explicitly requests that action in the current conversation. Never edit active production source.
- The user's manual or explicitly delegated OpenChamber Commit & Sync publishes GitHub `main` and is release authorization. After push success OpenChamber automatically starts the existing `pull-live-container` Project Action, which starts `kiss-startpage-deploy.service`; no second authorization is required. The action remains manually available for recovery. `ops/deploy-main.sh` retains its existing candidate, backup and activation checks.
- Failed preparation leaves production running; failed activation restores the previous release.
- Jarvis may inspect and administer production, but is not part of the deployment path.

## Stable CT193 development URL

Use **https://dev-kiss.3ld.nl** from the LAN for OpenChamber browser/DOM work. Native devserver: `5180`; persistent unit `dev-kiss.service`. Read [development preview](ops/dev/README.md) for isolated data/config, login and restart details. Never point this instance at production state or credentials.

The CT193 preview automatically signs in as native user **dev** (full dashboard
editing; KISS has no separate role tiers). This requires the Go `devpreview`
build tag, the explicit dev-unit flag, canonical private state and the exact
HTTPS host through NPM. Only GET `/api/config` (normal root/iframe load) and `/api/auth/status`
(edit bootstrap) may create a session;
existing valid users keep their sessions. Production builds ignore the flags.
For manual login set `DASH_DEV_AUTOAUTH=0` on `dev-kiss-api.service`, restart and
log out/use a fresh browser. The private fallback is
`/var/lib/dev-previews/kiss/login.json`; never print or commit it.
Keep NPM Force SSL off and preserve the dev Origin guard and unit hardening.
