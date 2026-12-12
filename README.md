# KISS Startpage

Your homelab start page, built in the browser.

## Features

- WYSIWYG layout and theming
- Drag-and-drop tabs, groups, and buttons
- Search across six icon providers, including fourteen curated Iconify collections, Dashboard Icons, local icons, website favicons, and strictly filtered Wikimedia Commons media
- Local auth and local data storage
- Docker or systemd install on Linux
- One-click EXE installer on Windows
- Mobile friendly

Type to filter the current tab, or choose **Search all tabs**. Press Enter to
open a single matching link. In Edit, use Alt+Left/Right on a tab, Alt+Up/Down
on a group handle or button, and Alt+Shift+Up/Down to move a button between
groups. Escape closes the top dialog. The theme applies to all tabs.

The editor shows whether changes are saved. If another window saved first,
download your draft before reloading the server version. Embedded icons can
be up to 2 MiB each; the total JSON request, including base64, is limited to
10 MiB. Configure the same limit on any reverse proxy.

![KISS2](https://github.com/user-attachments/assets/ac51d41b-fb4f-454e-acee-7e43b74cd556)

## Quick Start

Requirements by method:

- Windows: Windows 10/11 or Windows Server with `winget` when Git, Node.js,
  Go, or NSSM still needs to be installed.
- Linux systemd: Debian or Ubuntu; the installer installs its build tools.
- Linux Docker: Git, curl, Docker, and Docker Compose must already work for
  the current user (or through `sudo`).

### Windows

[Download Windows installer (.exe)](https://github.com/spinninghypercube/kiss-startpage/releases/download/windows-installer-latest/kiss-startpage-bootstrap.exe)

- Run as Administrator.
- Opens on `http://<your-server-ip>:8788`.
- Installs a Windows service, Start Menu shortcuts, and an uninstaller (Settings → Apps).

Optional PowerShell one-shot:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/spinninghypercube/kiss-startpage/main/ops/bootstrap-windows.ps1 | iex"
```

### Linux (One-shot)

Docker:

```bash
curl -fsSL https://raw.githubusercontent.com/spinninghypercube/kiss-startpage/main/ops/bootstrap-docker.sh | bash
```

Debian/Ubuntu systemd:

```bash
curl -fsSL https://raw.githubusercontent.com/spinninghypercube/kiss-startpage/main/ops/bootstrap.sh | sudo bash
```

The systemd one-shot command is for first installation. See [Updating](#updating)
for existing services.

## Installer Options

| Installer | Main Script | Useful Flags |
|---|---|---|
| Windows | `ops/bootstrap-windows.ps1` | `-Port`, `-Bind`, `-InstallRoot`, `-DataDir`, `-Branch`, `-NoService`, `-NoAutoStart`, `-SkipDependencyInstall` |
| Linux systemd | `ops/bootstrap.sh` | `--port`, `--bind`, `--install-dir`, `--data-dir`, `--branch` |
| Linux Docker | `ops/bootstrap-docker.sh` | `--port`, `--dir`, `--branch` |

### Sample Commands (Defaults)

Windows EXE (default install/update):

- Download and run: `kiss-startpage-bootstrap.exe` as Administrator

Windows PowerShell (default install):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/spinninghypercube/kiss-startpage/main/ops/bootstrap-windows.ps1 | iex"
```

Linux Debian/Ubuntu systemd (default install):

```bash
curl -fsSL https://raw.githubusercontent.com/spinninghypercube/kiss-startpage/main/ops/bootstrap.sh | sudo bash
```

Linux Debian/Ubuntu systemd (local reverse proxy on same host):

```bash
curl -fsSL https://raw.githubusercontent.com/spinninghypercube/kiss-startpage/main/ops/bootstrap.sh | sudo bash -s -- --bind 127.0.0.1
```

Linux Docker (default install):

```bash
curl -fsSL https://raw.githubusercontent.com/spinninghypercube/kiss-startpage/main/ops/bootstrap-docker.sh | bash
```

Linux Docker from a downloaded checkout:

```bash
cp .env.example .env
docker compose up -d --build
curl -fsS http://127.0.0.1:8788/health
```

## Updating

### Standalone Debian/Ubuntu systemd

From a clean source checkout of the desired version, with the service running:

```bash
sudo bash ops/install.sh --update
```

For non-default paths, supply the original `--install-dir`, `--data-dir` and
`--service-name`. The update reads the configured bind address and port, builds
before stopping the service, saves a backup and the old runtime under
`recovery.*` in the install directory, and checks startup. On failure it
restores the previous runtime. Keep recovery directories until the update and
an independent backup have been verified.

### Docker Compose

Rerun the Docker one-shot as the original user with the same `--dir`, `--repo`
and `--branch` if customized. It requires a clean fast-forward and preserves the
saved port unless `--port` is supplied. For a manually managed checkout, update
that checkout and run `docker compose up -d --build` in the same project.

### Windows

Rerun the EXE or PowerShell installer as Administrator, with the original
`-InstallRoot` and `-ServiceName` for custom installations. The rolling EXE
tracks `main`; a versioned EXE defaults to its release tag. Service updates
preserve the existing bind address, port and data path unless overridden, and
keep the service startup policy and running/stopped state. `-NoAutoStart`
sets startup policy at first installation. The original source checkout from
older installers is retained in `stage-*-old-checkout` after migration.

### Managed CT105 production

Only the authorized operator starts `kiss-startpage-deploy.service` to build,
test and activate GitHub `main`. A push alone does not deploy. See
[RELEASING.md](RELEASING.md) for rollback and verification.

### Linux backup, restore and read-only checks

- For a consistent manual snapshot, stop the API, run `sudo bash ops/backup.sh --out-dir /var/backups/kiss-startpage`, then start the API.
- Restore a complete backup with `sudo bash ops/restore.sh --backup <file> --restart-service` (Python 3 required). This validates the archive, stops the service and keeps the previous files in `.pre-restore.*`. On a failed replacement, inspect the reported directory before restarting.
- Test reachability without creating an account: `bash ops/smoke-test.sh --base-url http://127.0.0.1:8788`.

## Security Notes

- First visit creates the first admin account. No default shared credentials for new installs.
- For same-host reverse proxy setups, use loopback bind:
  - Linux systemd: `--bind 127.0.0.1`
  - Windows: `-Bind 127.0.0.1`
- Nginx example config is in `ops/nginx/`.
- Icon source/license metadata is public; provider preferences, icon search, and import remain restricted to an authenticated editor session.

## Where Things Live

- Linux systemd: app `/opt/kiss-startpage/current`, data `/var/lib/kiss-startpage`
- Linux Docker: persistent data in `startpage_data` volume
- Windows: app/data under `C:\ProgramData\KissStartpage` by default

## Repo Layout

- `backend-go/` API + auth + config storage + static file serving
- `frontend-svelte/` UI source and build
- `ops/` install/backup/restore/smoke-test and one-shot scripts
- `.github/workflows/windows-bootstrap-exe.yml` EXE build + release publishing

## Development

Development requires Go 1.24+ and Node.js 20.19+.

Use two terminals for live development:

```bash
cd backend-go
DASH_DATA_DIR="$(mktemp -d)" DASH_APP_ROOT="../frontend-svelte/dist" go run .
```

```bash
cd frontend-svelte
npm ci --no-fund --no-audit
npm run dev
```

Before publishing a change, run backend tests, frontend tests, and the local smoke test:

```bash
(cd backend-go && go test ./... && go vet ./...)
(cd frontend-svelte && npm ci --no-fund --no-audit && npm test)
bash maintainer/smoke-local.sh
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the maintenance rules,
[ARCHITECTURE.md](ARCHITECTURE.md) for component and data boundaries, and
[RELEASING.md](RELEASING.md) for the production-owned main deployment procedure.

## License

KISS Startpage is available under the [MIT License](LICENSE). Imported icon libraries keep their own licenses; the editor shows source-specific license information.
