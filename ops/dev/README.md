# CT193 development preview

- URL: https://dev-kiss.3ld.nl (LAN only, HTTPS and WebSockets via CT111 Nginx Proxy Manager).
- Source: `/srv/dev/kiss-startpage`, user `dev`; native Vite devserver on `192.168.68.161:5180` with strict port selection and hot reload.
- Unit: `dev-kiss.service`, enabled at boot. From CT193: `sudo systemctl restart dev-kiss`; from Jarvis: `ssh ssh10 'pct exec 193 -- systemctl restart dev-kiss'`.
- Private development state: `/var/lib/dev-previews/kiss`. The service has a private HOME and cannot access `/home/dev` or `/root`; production data/configuration and SSH/provider credentials are not copied.
- Unit source: this directory; install the reviewed unit into `/etc/systemd/system/`, run `systemctl daemon-reload`, then enable/start it. This is development infrastructure, independent of the manually activated production deployment service.
- In OpenChamber web select this project and open the URL in Browser (an iframe). The web Browser has no DOM selector; use the native desktop inspector for element selection. Edits appear from this checkout before any commit/push.

The companion `dev-kiss-api.service` runs native `go run -tags devpreview .` on loopback `8788`, matching the existing Vite API proxy. Restart that unit after Go changes; frontend changes use HMR.

## Native development login

Open **https://dev-kiss.3ld.nl** without an explicit port. Plain HTTP must never
set a session cookie; the proxy may redirect it to the same HTTPS path. Vite listens on
5180 and its native API proxy reaches Go on loopback 8788.

The fixed native username **dev** has full dashboard editing (KISS has no role
tiers). Guarded startup initializes a native password record and stable random
fallback at `/var/lib/dev-previews/kiss/login.json` (0600). Existing accounts and
passwords are never reset. Never print or commit credentials or sessions.

Autoauth requires the Go `devpreview` build tag, `DASH_DEV_PREVIEW=1`,
`DASH_DEV_AUTOAUTH=1`, exact HOME `/var/lib/dev-previews/kiss` and canonical
private data/icon paths. An existing session file must be a canonical regular
file; a missing file is permitted only under the canonical data directory.
Existing or dangling session symlinks fail closed. Only the existing read-only GUI
bootstraps, GET `/api/config` (normal root/iframe load) and GET
`/api/auth/status` (entering edit mode), are eligible. Both require exact Host
`dev-kiss.3ld.nl`, exact forwarded HTTPS scheme,
loopback API peer and NPM socket peer `192.168.68.86`. Vite overwrites
`X-KISS-Dev-Proxy-Peer` from its incoming socket, defeating client spoofing.

Existing valid alternate-user sessions are preserved. Native persisted sessions
and Secure/HttpOnly/SameSite=Strict cookies remain authoritative. Unsafe preview
requests additionally require the exact HTTPS Origin and trusted proxy metadata.
A fresh unauthenticated mutation cannot obtain a session or editing privileges.
Ordinary production binaries contain no implementation and ignore the dev flags.

## Manual login and Jarvis operations

Create `/etc/systemd/system/dev-kiss-api.service.d/manual-login.conf`:

```ini
[Service]
Environment=DASH_DEV_AUTOAUTH=0
```

Run `systemctl daemon-reload` and restart `dev-kiss-api`, then log out or use a
fresh browser. Existing sessions are deliberately retained. Use the private
fallback above; the Origin guard remains active. Remove only that named
drop-in, reload and restart to restore autoauth. Preserve other overrides.

From Jarvis, prefix CT193 commands with `ssh ssh10 'pct exec 193 -- ...'`.
Run source commands as `dev`, `PATH=/usr/local/bin:/usr/bin:/bin`, inside
`/srv/dev/kiss-startpage`. Install/restart only the scoped dev units and preserve
all sandbox directives. Never alter production source/state/units or NPM.
KISS's existing page headers permit the OpenChamber iframe without changes.

## Verification

Run the repository's full native checks from AGENTS.md. Also run Go tests/vet
with `-tags devpreview`, `node ops/dev/smoke.mjs` and
`node ops/dev/manual-smoke.mjs` while automatic auth is disabled. The browser
checks assert a native session immediately after ordinary root and fresh iframe
loading, before any explicit auth-status fetch. They use the actual HTTPS/NPM
preview and native sessions, including a harmless
config save, denied writes, alternate sessions and proxy spoofing.

After an untagged `(cd backend-go && go build -o kissdash-go .)`, run
`python3 ops/dev/production-negative.py`: even canonical dev bindings and all
dev flags must not enable automatic production authentication. Production
builds must remain untagged. Large rejected POST bodies may surface as Vite 502
when Go closes the unread body; they remain denied.
