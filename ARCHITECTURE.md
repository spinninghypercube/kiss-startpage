# Architecture

KISS Startpage is a small self-hosted application with a replaceable application directory and a separate persistent data directory.

## Runtime

```text
Browser
  │ HTTP
  ▼
Nginx :80
  │ reverse proxy
  ▼
Go service :8788
  ├─ serves the built Svelte application
  ├─ authenticates editor requests
  ├─ reads and atomically writes dashboard JSON
  └─ searches/imports icons from registered providers

Application: /opt/kiss-startpage/current
Persistent data: /var/lib/kiss-startpage
```

The Svelte client owns presentation, edit interactions, and compatibility normalization. The Go service owns trust boundaries: authentication, filesystem writes, external HTTP requests, validation, and provider allowlists.

There is one owner for each cross-cutting concern: `theme.js` owns theme data
and CSS variables, `config.js` owns dashboard compatibility, `api.js` handles
HTTP, and `icon_sources.go` owns the provider catalogue. Keep
components focused on rendering and user interaction; do not duplicate these
registries or defaults in components.

## Frontend composition and lifecycle

`frontend-svelte/src/App.svelte` is the composition root. It owns the loaded
configuration, active-tab/link-mode preferences, initial load/retry, route/session
wiring, shared notifications, and document title/theme application.

- `DashboardToolbar.svelte` renders tabs and link/edit toggles. Tab drops mutate
  the root's dashboard list and use the same save callback as the editor.
- `StartpageView.svelte` owns search/filtering and launcher rendering. It stays
  mounted across edit-mode switches so a search survives returning to the page;
  the root requests focus on initial load and browser navigation back to the launcher.
- `DashboardEditor.svelte` owns group/button CRUD, action/button dialog context,
  and reorder mutations. `editor.js` loads the editor, Sortable and editor CSS
  on first entry. The editor stays mounted, but mounts the editable controls only
  for an authenticated edit session. Its account slot preserves overlay order;
  account/session state still belongs to the root and existing account form.
- `TabSettings.svelte` owns tab-title/link-setting drafts. Entry and explicit tab
  selection synchronize those drafts;
  unrelated reactive updates do not reset input in progress. The editor retains
  the last suggested/submitted preset name across remounts, while an unsubmitted
  preset-name input stays local to `ThemeEditor.svelte`.
- `ThemeEditor.svelte` owns field normalization and preset interactions. It edits
  `config.theme` directly through the shared change callback; there is no separate
  theme snapshot/store. `theme.js` remains the sole owner of defaults, built-in
  presets, normalization rules, swatch contrast, and CSS variables.
- `lib/config-saves.js` owns revision tracking, the 500 ms debounce, one transient
  retry after 300 ms, and serialized writes. Snapshots read root data once per
  save. Acknowledgements advance the revision without replacing live input;
  failed revisions remain pending.
  Exiting edit mode or logging out must successfully flush those writes first.
- `lib/sortable.js` provides Svelte actions that create/update/destroy Sortable
  instances. They report drops; the toolbar/editor owns the data mutation.

`startpage-common.js` derives shared button colors/icon sources for both views
without copying dashboard state. Responsive layout remains CSS-owned; there is
no parallel JavaScript viewport/overflow state.

The focused editor contracts live in `tests/e2e/editor-boundaries.spec.js` and
run with the existing isolated Go server under `npm test`. They cover modal
validation/cancellation, CRUD and icon embedding, settings/search retention,
presets, desktop/mobile ordering, session UI, and failed-save recovery.

## Configuration

`GET /api/config` returns `{config, revision}`. An authenticated editor sends
the same envelope to `POST /api/config` with its edited configuration and the
last acknowledged revision. The server compares SHA-256 revisions and writes
JSON atomically under one lock. A retry of the current content succeeds.
Missing revisions return 428, conflicting edits 409, invalid structure 400,
requests over 10 MiB 413, and an unreadable saved dashboard 503 (also on
`/health`). Older open editor clients must reload before saving.

The frontend must show an explicit retry state when the API cannot be reached. `startpage-default-config.json` seeds a new server-side data directory; it is not a runtime fallback for an existing dashboard.

Tabs, groups, and buttons require stable IDs. Client normalization preserves IDs and deterministically repairs missing or duplicate IDs before keyed rendering.

## Icons

`backend-go/icon_sources.go` is the source of truth for providers, curated Iconify collections, and license metadata. The editor retrieves the non-sensitive catalogue through public `GET /api/icons/sources`. Authenticated provider preferences are stored per user in `users.json`; they are runtime data and never repository content.

One search request queries every relevant enabled provider concurrently and returns independent result groups, so a remote provider failure cannot hide successful results from other providers. Providers without applicable input are omitted: text providers require two search characters and website discovery requires an external or internal URL. Scheme-less external website URLs default to HTTPS; scheme-less internal URLs default to HTTP. The registered providers are Iconify, selfh.st/icons, Dashboard Icons, the private local icon directory, URL favicon discovery, and strictly filtered CC0/public-domain Wikimedia Commons media.

Search and import requests use one generic search endpoint and one generic
import endpoint through the Go service. Remote image sizes and formats are
validated and untrusted SVG content is rejected. Wikimedia imports prefer the
original SVG after conservative validation and fall back to a PNG thumbnail
when needed. Imported image data and optional provenance metadata are embedded
in the saved button configuration, so a rendered dashboard does not depend on
the provider remaining available.

## Deliberate security choices

The default session lifetime is ten years and the minimum password length is
four characters. These are explicit convenience choices for the current
single-user deployment, not accidental defaults. Internet-facing deployments
should override `DASH_SESSION_TTL`, use a strong password, bind to loopback
behind HTTPS, and apply access controls at the reverse proxy or firewall.

## Releases

`main` is expected to stay releasable, but this small project intentionally does not require pull requests or branch protection. GitHub Actions run the same build and regression checks on every pushed branch. Production independently builds and tests the exact new GitHub main commit in staging before activation; tags are optional portable distribution versions.
