# CT193 development preview

- URL: https://dev-kiss.3ld.nl (LAN only, HTTPS and WebSockets via CT111 Nginx Proxy Manager).
- Source: `/srv/dev/kiss-startpage`, user `dev`; native Vite devserver on `192.168.68.161:5180` with strict port selection and hot reload.
- Unit: `dev-kiss.service`, enabled at boot. From CT193: `sudo systemctl restart dev-kiss`; from Jarvis: `ssh ssh10 'pct exec 193 -- systemctl restart dev-kiss'`.
- Private development state: `/var/lib/dev-previews/kiss`. The service has a private HOME and cannot access `/home/dev` or `/root`; production data/configuration and SSH/provider credentials are not copied.
- Unit source: this directory; install the reviewed unit into `/etc/systemd/system/`, run `systemctl daemon-reload`, then enable/start it. This is development infrastructure, independent of the production pull/deploy timer.
- In OpenChamber select this project, open the URL in its browser/preview and select an HTML element with the DOM selector. Edits appear from this checkout before any commit/push.

The companion `dev-kiss-api.service` runs native `go run .` on loopback `8788`, matching the existing Vite API proxy. Restart that unit after Go changes; frontend changes use HMR. First use follows the native account/setup flow.
