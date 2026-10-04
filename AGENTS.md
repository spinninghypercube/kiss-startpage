# KISS Startpage

- Browser UI belongs in `frontend-svelte/`; authentication, persistence, validation and external icon providers in `backend-go/`. Add icon sources through backend registries and `/api/icons/sources`, never a parallel client catalog.
- Preserve saved dashboard compatibility within minor releases. `/opt/kiss-startpage/current` is replaceable code; `/var/lib/kiss-startpage` is private persistent data.
- Never commit dashboards, users, sessions, private icons, secrets, backups or generated bundles. Publish binaries/installers as release artifacts, not tracked files.
- Read the relevant ownership section of `CONTRIBUTING.md` for cross-module changes. Use affected Go tests or scripts from `frontend-svelte/package.json`; select local smoke only for integration/startup behavior. Release/version changes follow `RELEASING.md`, not a default development matrix.
- Production activation uses `kiss-startpage-deploy.service` and its backup/rollback checks. Read the deployment procedure before operating it; a push alone does not deploy.
- CT193 preview: `https://dev-kiss.3ld.nl`. Read `ops/dev/README.md` before preview/auth/proxy operations. Never connect it to production state/credentials; preserve the dev-only build tag, exact HTTPS/Origin boundary and unit isolation.
