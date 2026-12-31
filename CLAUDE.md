# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Farmhand catalogs and versions a 3D print farm's files (STL models, the 3MFs sliced from them, G-code) and talks
to the printers (Klipper/Moonraker, Prusa/PrusaLink). Backend: FastAPI + SQLAlchemy + PostgreSQL in `backend/`.
Frontend: React 18 + Vite (plain JSX, no TypeScript, no state library) in `frontend/`. User-facing docs live in
`README.md` and `backend/README.md` (the API table there is the endpoint reference); keep them current when
behaviour changes, since past commits do.

## Commands

```bash
docker compose up --build                 # everything: web :3636, API :4545 (/docs), Postgres :2727
sudo sh update.sh                         # installs/updates: git pull, then pulls the GHCR images of this commit
docker compose exec api python -m app.seed  # load sample farm (needs files in backend/seed_data/)

cd backend && python -m pytest -q         # backend tests (in-memory SQLite, no Postgres needed)
cd backend && python -m pytest tests/test_moonraker.py::test_name -q   # single test
cd backend && uvicorn app.main:app --reload --port 4545                # API without Docker

cd frontend && npm run mock               # real UI on a fake in-memory backend, :3637, no Docker/API
cd frontend && VITE_API_BASE=http://localhost:4545 npm run dev   # UI against a local API
cd frontend && npm test                   # frontend tests: the real page on the mock backend, in jsdom (tests/); `-- -u` updates snapshots
cd frontend && npm run build              # builds it; there is no linter
cd frontend && npm run check:themes       # WCAG AA contrast check of every palette in src/palettes.js
cd frontend && npm run check:mock         # the mock answers every real route (mock/api-routes.json)
cd backend && python -m app.api_routes    # after adding/changing a route: rewrite mock/api-routes.json
cd frontend && npm run export:palettes    # after changing a palette: the backend's copy plugins are given
```

Images: `.github/workflows/images.yml` publishes `ghcr.io/the-original-reth/farmhand-api` and `farmhand-web`
(amd64 + arm64) on each push to main after `tests.yml` (called from it) passes, tagged `sha-<7>`, `main`, `latest`;
`update.sh` writes `FARMHAND_TAG=sha-<7>` of the checkout to `.env` and builds locally when that tag isn't published.
Keep `backend/Dockerfile`'s packages and `requirements.in` installable on arm64 (gmsh is amd64-only, by a marker).
`requirements.txt` is the exact versions, compiled from `requirements.in` (the command is at its top): never edit it by hand.

Some backend tests are POSIX-only (`posix_only` marker in `tests/conftest.py`) and parser tests skip when the
real sample 3MFs aren't present.

## Architecture

**Data model** (`backend/app/models/`): Printer → SourceModel (STL/OBJ/STEP, versioned) → Bundle (a 3MF's
identity, locked to one printer) → BundleVersion. Bundle↔SourceModel is many-to-many (mixed plates). Only the
newest `FARMHAND_FULL_FILE_VERSION_WINDOW` (5) versions keep their files; "monument" versions are exempt.
Notes live in separate `*_note` tables with optimistic revisions (`app/notes.py`, 409 on conflict).

**Schema changes**: no Alembic. `database.create_schema()` runs `create_all` plus missing indexes at startup, so
it can add tables and indexes but never alters existing columns. New data usually goes in a new table for that
reason.

**Layering**: routers are thin; rules live in `app/services/`. Services raise `NotFound` or `ValueError`, and
routers wrap calls in `errors.answer_errors()` to turn them into 404/422 (or a route-specific code like 409).
Checks several routers share live in `routers/common.py`: `require_printer` ("Printer not found" 404),
`require_confirm` (409 when a delete lacks `confirm=true`), `require_readable`, `preview_response` and `sync_state`.
Printer integrations are packages: `services/moonraker/` and `services/prusalink/`, with errors mapped to HTTP
in `main.py`. Background jobs (`mount_supervisor.py`, `printer_poller.py`, `farm_cost_recorder.py`, and the
previews worker) are `periodic.PeriodicWorker`s, started and stopped by `background.py`. What another Farmhand sharing
the folders has is brought in only by Load all settings or Scan projects, never in the background.

**Plugins** (`docs/plugins.md`): other people's containers, on this machine or another on the LAN, read Farmhand only
through the versioned plugin API (`routers/plugin_api.py`, `/plugin-api/v1/` on the API port, Bearer token,
a permission per endpoint, optionally only from the plugin's address, rate-limited per token: those checks are
`routers/plugin_auth.py`, what plugins send `schemas/plugin_api.py`). It only reads, except
a slicer plugin's `library:write` (filing its 3MF) and `prints:send` (a G-code to a printer), in
`services/plugins/library.py` (its manifest's `send_files` puts **Send to <label>** on models, 3MFs and project files,
`src/plugins/sendFiles.jsx`, which opens its page with the files' refs), and
`printers:report` and `printers:print`: a Prusa printer connected through a plugin (`PrinterStatusSource`, a third
**Connection** choice in the printer forms) takes its status from the plugin's reports (`services/printer_reports.py`),
which `prusalink/client.py` answers from in place of asking the printer, and its prints are handed to the plugin (a
one-time ticket POSTed to the manifest's `print` path; the plugin fetches the G-code with it); its PrusaLink is only
read for each printed file's filament price (`prusalink/printed_filament.py`, as Moonraker's G-codes are). `plugins/prusa-connect` is that plugin, through the farm's Prusa Connect server. Farmhand never starts or
stops them: the Plugins page (`routers/plugins.py`, `src/plugins/`) adds one by its address (`remote.py` fetches its
`/manifest`), and `health.py`'s worker asks each every 30 s. Where a plugin runs is the `plugin_connection` table. Its
page is an iframe on `/plugins/<id>/`, which nginx sends to the API's `/plugins/<id>/page/` and `pages.py` passes on to
the plugin; its manifest's `settings_page` is shown the same way on the Settings page, under the plugin's name below
Farmhand's own settings (`src/plugins/PluginSettings.jsx`), as tall as `farmhand-plugin.js` says it is. Rules are in `services/plugins/`. v1 only gains fields and endpoints. Camera addresses for ffmpeg are
`services/camera_streams.py` (handed to plugins as data; Farmhand runs no ffmpeg itself). A plugin may keep a copy of
its own settings with Farmhand's (`stream:backup`, `services/plugins/backups.py`: the `plugin_backup` table, kept by id
so removing and re-adding the plugin keeps it, written to the settings folder as `plugin-backups/<id>.json`; the Plugins
page's Restore settings asks the plugin to fetch it back). A manifest asking for a new permission waits in `plugin_asks`
for the Plugins page's Allow, which adds it to the existing token.

**Stream is only a plugin** (https://github.com/The-Original-Reth/farmhand-youtube-plugin, its own repository and container): Farmhand has no stream
code of its own. Once it's
added, `Sidebar.jsx`'s `STREAM_PLUGINS` puts it in the plugins group of the menu, after Stream control, and
`/stream` opens `plugin/stream`. What the old built-in page saved stays in the database unused (never deleted): the
`stream:migrate` hand-over (`services/plugins/handover.py`, self-contained, reading those `app_settings` rows by key)
gives it to the plugin once, and an older settings copy's stream keys are ignored on load. The Plugins page's
`RunPluginGuide.jsx` shows how to run any plugin with docker compose; the compose files of the plugins are copied in
`src/plugins/compose/<id>.yml` (`plugins/hello/tests/test_compose.py` checks `hello.yml` matches;
`stream.yml` is the YouTube plugin repository's own `docker-compose.yml`, copied by hand, and `twitch.yml` the
Twitch plugin's, https://github.com/The-Original-Reth/farmhand-twitch-plugin, likewise). The Twitch Stream plugin (id
`twitch`, port 8081) is independent of YouTube; `STREAM_PLUGINS` puts it right after YouTube.

**Stream control is a plugin built into Farmhand** (`services/stream_control/`, `routers/stream_control.py`,
`src/streamControl/`): not a container, so it has no address or token, only an on/off switch (an `app_settings` row,
off by default; `GET /plugins`' `builtin`, `PATCH /plugins/stream-control`). Off, every `/stream-control` route is 404
and its menu entry is hidden; on, `STREAM_PLUGINS` puts it first in the plugins group, level with YouTube, Twitch and the rest. It holds one stream design in the stream plugins' own shape (`squares.py`, `layouts.py`,
`media.py` and the editor in `src/streamControl/` are copied from the YouTube plugin: keep them alike, except that
`MusicPanel.jsx` and `StreamPreview.jsx` here leave out what only a stream going out from the page needs), with its files
in a `stream` folder beside the STL folder, worked from a copy on Farmhand's own disk (`nas_copy.py`, kept in step both ways
with the NAS folder by a `PeriodicWorker`, so the page and the plugins never wait on the NAS). Stream plugins read it with `stream:read` (`/plugin-api/v1/stream/...`),
and Stream control starts and stops each through its manifest's `stream_control` path (`streams.py`); its schedule is
a `PeriodicWorker` (`schedule.py`). Still no ffmpeg in Farmhand: each stream plugin encodes the stream itself.

**Storage** (`app/storage/`: roots, writing, deleting, locations): STL and 3MF roots are chosen independently (Storage page, `app_settings` table)
and can sit on NAS shares that Farmhand mounts itself (`mounts/`, needs `SYS_ADMIN` in Docker). The DB stores
absolute paths. Chosen roots must contain a `.farmhand-storage` marker or writes get 503 (that's how an
unmounted share is detected). Writes go to a temp name and are then renamed; deletes only remove recorded files,
never a recursive delete.

**The password** (Settings › Password, `services/access.py`): one for the whole farm, optional. `access_gate.py` is a
middleware in front of every route, so a new one is behind it by itself; `OPEN` / `OPEN_UNDER` there are the exceptions
(the plugin API has its own tokens), and `tests/test_access.py` tries every route. The sign-in is a SameSite=Strict
HttpOnly cookie, so pictures and downloads carry it by themselves; a `fetch` to the API outside `client.js` needs
`credentials: CREDENTIALS`. nginx asks `/access/check` before go2rtc's video, and `plugins/pages.py` strips the cookie
before a plugin sees the request.

**Settings mirror**: a middleware in `change_hooks.py` calls `config_service.request_mirror()` after every successful
mutating request, which writes `farmhand-config.json` plus per-printer/per-model JSON files to a chosen folder, and
writes the project/model/3MF records beside their files (`project_records`, `library_records`, all through
`record_files.py`). `_what_changed()` maps URL paths to what gets rewritten, so a new mutating route under an
unexpected prefix needs an entry there. Share passwords are never written; printer files do hold the printer's
Moonraker API key and PrusaLink password (asked for, so a restore connects straight away).

**Frontend**: `src/api.js` is the single HTTP client: it re-exports `src/api/<area>.js` (client, printers and what's theirs in `printer*.js`, library,
projects, farmCost, storage, settings, plugins), so components always import from `api.js`. It also normalizes API shapes
into the shapes the UI components use. The API host comes from the browser's own hostname at runtime (port 4545), and
`VITE_API_BASE` overrides it. `src/` has one folder per area (models, bundles, printers, power, reports, storage, settings,
monitor, notes, compare, plugins). Colours come from `palettes.js`/`theme.js`; don't hard-code colours, or the
contrast check stops covering them (ones no scheme changes, like the white behind previews, are `fixed` there).
Styles are inline (`styles.js`); `styles.css` holds only what inline can't say (hover, focus, pressed), with its colours
as variables set in `appearance.js`. Dialogs go through `Modal` or `hooks/useDialog.js` (Esc, Tab kept inside), lists whose
rows open something through `hooks/useRowKeys.js`. When the API is away `data.jsx` keeps what's shown and retries; a page
that reads its own data puts `useTryAgain(failed)` among its effect's deps, so what failed is read again.

**Mock backend** (`frontend/mock/`: `server.js` the Vite plugin, `core.js` the in-memory farm and shared helpers,
`routes/<area>.js` the routes, `data.js` the sample farm): serves `/mock-api` in exactly the real API's shapes. Each
`routes/` file gets the helpers of `core.js` and of the files before it in `routes/index.js` from `ctx`, and returns its own. It is never
built into the image (`.dockerignore`). **A new or changed endpoint must be mirrored there** (`python -m app.api_routes`, then `npm run check:mock`), and Moonraker/PrusaLink
behaviour in the backend test stand-ins (`tests/fake_moonraker.py`, `tests/fake_prusalink.py`). A typical feature
commit touches router → service → test → `src/api/` → mock → UI.

## Conventions

- Commit subjects use the form `Area: plain-language outcome` (e.g. `Monitor: every printer's camera in one grid`).
- UI text and error messages are plain language aimed at a print-farm operator. Backend messages are shown
  verbatim in the UI, and printer errors are passed through as the printer's own answer, translated.
- Deletes require `?confirm=true` on the API. DB rows go first, then files.
