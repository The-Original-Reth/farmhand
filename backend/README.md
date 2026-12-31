# Farmhand backend

Read-only cataloging and versioning system for a 3D print farm's 3MF files.
Stores, analyzes, and catalogs — does not slice, does not talk to printers.

This is the real backend behind the React mockup: FastAPI + SQLAlchemy +
PostgreSQL, with a genuine PrusaSlicer 3MF parser (tested against real
files from the farm, not synthetic ones).

## What's implemented

- **Data model**: Printer (trunk) → SourceModel (branch, with its own
  version history) → Bundle (a 3MF's persistent identity, locked to one
  printer) → BundleVersion (the versioned leaf). Bundle↔SourceModel is
  many-to-many — a single 3MF can be a mixed plate sliced from more than
  one source model, which real uploaded files proved is a real case the
  original 1:1 spec assumption didn't cover.
- **gcode is optional on upload**, not required alongside the 3MF — this
  relaxes the original spec's "3MF and gcode files must be uploaded
  together" rule. A bundle version can exist with just its 3MF; the gcode
  can be added later (not yet wired into the UI as a separate action, but
  the API already supports it via the same "Update" endpoint).
- **Real PrusaSlicer/BOSS parser** (`app/parsers/prusaslicer.py`): unzips a
  `.3mf`, reads `Metadata/Slic3r_PE.config`, extracts every setting
  (~458 keys on the real farm files), the embedded thumbnail, and the
  printer profile it was sliced for. Verified against all three real
  sample files from the mockup phase.
- **OrcaSlicer / Bambu Studio parser** (`app/parsers/orcaslicer.py`): reads
  `Metadata/project_settings.config` (JSON) and tells Orca from Bambu Studio
  by `3D/3dmodel.model`'s metadata. Lists (one value per filament or
  extruder) are kept joined as PrusaSlicer writes them, and any print-host
  login in the file is dropped. `slicer_family` is `orcaslicer` or
  `bambustudio`; the printer preset (`printer_settings_id`) names the printer,
  as Orca has no physical printer in a 3MF. Built against a real OrcaSlicer
  2.4.2 file.
- **Versioning engine** (`app/services/bundle_service.py`): the rolling
  5-version full-file window, monument exemption (version 1 is one), and the locked-printer
  rule (a bundle's printer can't change after creation; uploading an
  "Update" whose embedded profile doesn't match is rejected).
- **Upload flow** matching the UI decisions made in the mockup: creating a
  bundle can either take an explicit `printer_id`, or omit it entirely and
  have the printer read from the 3MF's own embedded profile (must already
  be registered under that exact name).

## What's NOT implemented yet

- Alembic migrations — currently uses `Base.metadata.create_all()` on
  startup, fine for early development, not for a production DB with data
  worth preserving across schema changes
- Users and permissions: there's one password for everyone (`app/access_gate.py`), and whoever has it can do
  everything
- STEP viewer / three.js rendering pipeline (deferred per spec, revisit
  once this core is further along)
- Cloud file storage (currently local disk under `storage/`, behind a
  small interface in `app/storage/` so it can be swapped later)

## Setup — Docker Compose (recommended)

```bash
docker compose up --build
```

That's it — this starts Postgres and the API together, with the API on
**http://localhost:4545**. Interactive API docs (Swagger UI) are at
http://localhost:4545/docs. Data persists in named Docker volumes
(`db_data` for Postgres, `storage_data` for uploaded files) across
restarts; `docker compose down -v` wipes both if you want a clean slate.

Run the test suite inside the running container:

```bash
docker compose exec api pytest
```

Load the real farm data (2 printers, 3 STL source models with auto-generated
thumbnails, 3 real 3MF bundles including the mixed-plate Frog one) so the
frontend has something real to show:

```bash
docker compose exec api python -m app.seed
```

Safe to re-run — it skips anything that already exists.

### Setup — without Docker

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

createdb farmhand   # needs a local Postgres instance

cp .env.example .env
# edit .env if your Postgres isn't at the default localhost:2727 farmhand/farmhand

uvicorn app.main:app --reload --port 4545
```

Then open http://localhost:4545/docs for interactive API docs (FastAPI's
auto-generated Swagger UI) — every endpoint below is browsable/testable
there without writing any client code.

A request that's too big is answered **413** while it's still arriving: more than 1 GB of files at a time, or 64 MB of
anything else (`app/upload_limit.py`).

## Running tests

```bash
pytest
```

The parser tests (`tests/test_parser.py`) and most of the service tests
(`tests/test_bundle_service.py`) run against the **real** sample `.3mf`
files from the mockup phase, expected at `/mnt/user-data/uploads/`. If
those aren't present (e.g. running this outside the original environment),
those tests skip rather than fail — copy the three sample files there, or
point `sample_3mf_paths` in `tests/conftest.py` at wherever you keep them,
to exercise the real parsing/versioning logic end to end.

Service tests use an in-memory SQLite database, so they don't need a real
Postgres instance running.

> **Note on this codebase's provenance**: every file here was written and
> syntax-checked in a sandboxed environment with no network access, so
> `pip install` was never actually run against it here — the parser logic
> itself WAS executed and verified against your three real files (see the
> test assertions, which are real extracted values, not guesses). The
> SQLAlchemy/FastAPI layer is correct as far as careful review can confirm,
> but hasn't been run end-to-end. Running `pytest` after your first
> `pip install` is the way to confirm it before relying on it.

## API overview

Once a password is set, every route but `/health`, `/access`, `/access/sign-in`, `/access/sign-out`, the plugin
API (its own tokens), `/plugins/farmhand-plugin.js` and the stream's fonts answers **401** `{detail, kind: "sign_in"}`
without the sign-in cookie. A new route is behind it by itself (`app/access_gate.py`).

| Method | Path | Purpose |
|---|---|---|
| GET | `/access` | `{password_set, signed_in}`: whether Farmhand has a password, and whether this browser is signed in (always, without one) |
| POST | `/access/sign-in` | `{password}`: signs this browser in with a cookie. **403** for a wrong one, **429** after 5 wrong ones from an address (for 30 s) |
| POST | `/access/sign-out` | Signs this browser out |
| GET | `/access/check` | **204** when signed in, else 401: what the web server asks before passing on a camera's video |
| PUT | `/access/password` | Set, change or (null) take away the password: `{password, current?}`; `current` is needed once there is one (**403** when it's wrong). **422** for one under 8 characters. Signs every other browser out. Forgotten: `python -m app.forget_password` |
| GET | `/projects` | Every project, by name: `{id, name, created_at, doc_files, cad_files, stl_files, threemf_files, source_model_ids, source_models, bundle_ids, printer_ids, parts}`. `doc_files` (its documents: any file), `cad_files`, `stl_files` and `threemf_files` (its own STLs and 3MFs, not in Models) are `[{id, name, created_at, versions: [{version, filename, size_bytes, note, uploaded_at, has_preview}]}]` (a file's `name` is its newest version's; versions newest first). A 3MF also has `printer_id`, and each of its versions `gcode_name`; an STL has `need` and `have`. `source_model_ids`, `bundle_ids` and `printer_ids` are the models, 3MFs and printers from the rest of Farmhand it uses, in the order they were added; `source_models` lists those models with `{id, need, have}`; `parts` is its BOM, `[{id, name, need, have, link, note}]` |
| POST | `/projects` | Make a project: `{name}` (spaces tidied). **409** if it's empty, over 200 characters, or another project's name (any case) |
| GET | `/projects/scan?path=` | The folders inside `path` (under the browse root, and not Farmhand's own project files folder; **422** otherwise), each as the project it would become: `{path, folders: [{name, path, files: {doc, cad, stl, threemf, gcode}, total, in_farmhand, error}]}` |
| POST | `/projects/import` | Make a project from one folder, `{path}`: named after it, its files copied in by kind (`.stl`/`.obj` as its own STLs with the subfolder as sub-component, `.3mf` for the printer it was sliced for, a `.gcode`/`.bgcode` beside a 3MF of the same name as its G-code, CAD extensions as CAD files, the rest as documents). **201** `{project_id, name, files, warnings}` (a file that couldn't come in is a warning); **409** if a project of that name is here; **422** for a folder that isn't allowed; **503** if the project files folder isn't there |
| POST | `/projects/scan-projects-folder` | Scan projects: every folder in the project files folder that isn't one of this Farmhand's projects becomes one, its files used where they are (nothing copied): another Farmhand's, from its `farmhand-project-<id>.json` records (name, files and versions, notes, sub-components, counts, parts, models and printers by name), or one dropped in by hand, sorted by kind. One named like a project here is left out. `{imported: [{project_id, name, files, warnings, repaired?}], skipped: [{name, reason}], models: [names], threemfs: [names], library_skipped: [{name, reason}]}` (the models and 3MFs another Farmhand sharing the folders has are brought in first, from their `farmhand-model-<id>.json` / `farmhand-3mf-<id>.json` records, a 3MF only once its printer is here); Load all settings runs it too, and also adds the files another Farmhand added to a project both have. 503 while the folder isn't there |
| GET | `/projects/check` | Every project file against the disk, changing nothing: `{projects, files_checked, root, error, problems: [{project_id, project, kind, file_id, version, filename, path, problem}], problems_total, unknown: [paths], unknown_total}` (a problem is a file missing, or not the size it was saved at; `unknown` are files in the project files folder no project has on record; at most 500 of each are listed) |
| GET | `/projects/{id}` | One project |
| PATCH | `/projects/{id}` | Rename it: `{name}` (the same rules) |
| DELETE | `/projects/{id}?confirm=true` | Delete a project with its own documents, CAD files, STLs and 3MFs (rows, then files). The models, 3MFs and printers it uses stay |
| POST | `/projects/{id}/doc` | Upload a document, any file (multipart `file`, optional `note`), as version 1 in `.../{project}/docs/{file}/v1/`; a picture gets a preview of itself |
| PUT | `/projects/{id}/doc/order`, `/projects/{id}/cad/order` | Arrange the project's documents (or CAD files): `{ids}`, every one of them, first to last (422 when it isn't exactly those: the list changed since it was shown). Kept in `project_doc_file_positions` / `project_cad_file_positions`; a file never arranged comes after those that were. Answers the project |
| POST | `/projects/{id}/cad` | Upload a CAD file of any kind (multipart `file`, optional `note`) as version 1, kept as `<name> ver 1.<ext>` in the project files folder, with a preview next to it when one can be made (STEP/IGES/BREP through gmsh, STL, OBJ, a Fusion file's own picture). A STEP/IGES/BREP preview that takes over 5 s is finished after the answer: `has_preview` is false until then. **503** if that folder isn't there right now. Answers the project |
| POST | `/projects/{id}/stl` | Upload an STL or OBJ (multipart `file`, required `in_models`, optional `note`, optional `component`: the sub-component it goes in, from the folder it was in, `Body/Fins` for one inside another; spaces tidied, `\` taken as `/`, blank is none, at most 200 characters). `in_models=true`: it becomes a new model in Models (in the STL folder) that the project uses. `false`: the project's own, as version 1 in the project files folder (`.../{project}/stl/{file}/v1/`), with a preview. **422** for another kind of file or without `in_models`. Answers the project |
| POST | `/projects/{id}/threemf` | Upload a 3MF to the project only (multipart `file`, optional `printer_id` and `note`), as version 1 in `.../{project}/threemf/{file}/v1/`; its printer comes into the project. (One also put in Models is uploaded with `POST /bundles`, then used with `PUT .../bundles/{id}`.) **422** for another kind of file; **404** for a printer that isn't there |
| POST | `/projects/{id}/{doc\|cad\|stl\|threemf}/{file_id}/versions` | A newer version of one of its own files (multipart `file`, optional `note`); every version is kept |
| GET | `/projects/{id}/{doc\|cad\|stl\|threemf}/{file_id}/versions/{v}/download` | Download one version |
| GET | `/projects/{id}/{doc\|cad\|stl\|threemf}/{file_id}/versions/{v}/view` | The same file to open in the browser (`inline`, its own type; sandboxed so a web page or SVG can't run anything). A picture (PNG, JPG, GIF, WebP, BMP, AVIF, SVG) is always sent as its picture type, and with `?r=<revision>` may be kept by the browser for good |
| GET | `/projects/{id}/{doc\|cad\|stl\|threemf}/{file_id}/versions/{v}/preview` | Its preview (PNG); **404** when it has none |
| DELETE | `/projects/{id}/{doc\|cad\|stl\|threemf}/{file_id}/versions/{v}?confirm=true` | Delete one version's file; the last one takes the file with it. Answers the project |
| DELETE | `/projects/{id}/{doc\|cad\|stl\|threemf}/{file_id}?confirm=true` | Delete one of its own files with every version. Answers the project |
| PUT | `/projects/{id}/threemf/{file_id}/versions/{v}/gcode` | A G-code for one version of its own 3MF (multipart `gcode`, a .gcode or .bgcode), kept next to the 3MF, replacing one it had |
| GET | `/projects/{id}/threemf/{file_id}/versions/{v}/gcode` | Download it |
| POST | `/projects/{id}/threemf/{file_id}/versions/{v}/print` | Send it to the 3MF's printer and start it, as `/bundles/versions/{id}/print` (**409** while the printer is busy; **422** with no printer; **502** unreachable) |
| POST | `/projects/{id}/parts` | Add a part to the BOM: `{name, need?, have?, link?, note?}` (need 1 or more, default 1; have 0 or more, default 0; link an http(s) address, `https://` added when none is given). **422** without a name, for a bad count or a link that isn't a web address. Answers the project |
| PATCH | `/projects/{id}/parts/{part_id}` | Change a part's `name`, `need`, `have`, `link` or `note` (only the fields sent; a blank or null link or note clears it) |
| DELETE | `/projects/{id}/parts/{part_id}?confirm=true` | Remove a part from the BOM |
| POST | `/projects/{id}/parts/bom` | Upload a BOM: multipart `file` (a CSV whose first row names its columns: Part, Need, Have, Link, Notes in any order, only Part needed; Quantity counts as Need) and `replace` (true: its parts replace the BOM; false: they're added). UTF-8 (with or without Excel's byte-order mark) or Windows-1252, separated by `,` `;` or tab. Every row is checked first: **422** lists each wrong row and nothing changes. Answers `{project, added}` |
| PATCH | `/projects/{id}/source-models/{model_id}`, `/projects/{id}/stl/{file_id}` | How many prints of a model it uses, or of one of its own STLs, the project needs and has, and the sub-component it's in: `{need?, have?, component?}` (only those sent change; a blank or null `component` takes it out of any). The project answers each with `component` (null: in none); a model's is this project's only, and goes when it's taken out |
| POST | `/projects/{id}/stl/move` | Put several of its STLs in one sub-component at once: `{items: [{kind: "model" \| "stl", id}], component}` (`component` as above; blank or null: the project's top level). Everything is checked first: **422** for no items, more than 500, a `kind` that isn't `model` or `stl`, or a bad sub-component name; **404** for a project that isn't there. Then each is moved, or skipped with a plain-language `reason`: not in this project (any more), already there, or another STL of the same name (as shown, without the "ver N", any case) is already there; nothing is replaced. Answers `{project, moved: [{kind, id, name}], skipped: [{kind, id, name, reason}]}`. Only the database changes (the files stay in their own folders), and the project's record is rewritten once |
| PUT | `/projects/{id}/bundles/{bundle_id}` | Use a 3MF in the project; the printer it's for comes too. **404** for a 3MF or project that isn't there. Answers the project |
| DELETE | `/projects/{id}/bundles/{bundle_id}` | Take a 3MF out of the project (it stays, and so does its printer in the project) |
| PUT | `/projects/{id}/printers/{printer_id}` | Put a printer in the project |
| DELETE | `/projects/{id}/printers/{printer_id}` | Take a printer out of the project (it and the project's 3MFs for it stay) |
| PUT | `/projects/{id}/source-models/{model_id}` | Use a model from Models in the project (already in it: no change). **404** for a model or project that isn't there. Answers the project |
| DELETE | `/projects/{id}/source-models/{model_id}` | Take a model out of the project (the model stays in Models; nothing is deleted, so no `confirm`). Answers the project |
| GET | `/printers` | List printers. A Klipper printer's `web_ui` is the page it serves at `mainsail_url` (port 80): `"Mainsail"` or `"Fluidd"`, read from that page's title at each Moonraker sync (and by `GET /printers/{id}/moonraker` when it's 15 minutes old); Mainsail until found. Null for a Prusa |
| POST | `/printers` | Register a printer (name is the unique key). Its connection can be given at once, with the fields PATCH takes, `status_from` included; all or nothing: if any of it is refused (409), no printer is added |
| GET | `/printers/discover/range` | The range Scan network starts with: `{cidr}`, the /24 of the server's own private IPv4 address, or, in a Docker container (which only sees Docker's network), the /24 most printers' IPs are in; `null` when neither is known |
| GET | `/printers/discover?cidr=192.168.1.0/24` | Printers in a private IPv4 range (10.x, 172.16–31.x, 192.168.x; up to a /22; anything else is a 422) that aren't in Farmhand yet: Klipper / Kalico, found by their Moonraker on port 7125, and Prusas, by their PrusaLink on port 80 (its `/api/version`: without the password it turns the question down with its own Digest realm, "Printer API", so it's found as `connection_type: "prusalink"`, `needs_api_key: true`, no hostname). Addresses an active printer already has are skipped; a printer found at a decommissioned one's address is listed with `decommissioned_id` / `decommissioned_name` (null otherwise), so the UI brings that one back (a PATCH of it) instead of adding it again. Each printer's `/machine/system_info` interfaces give `link` (`wired` / `wireless` by interface name, e.g. `eth0` / `wlan0`; null when unknown) and its `wired_ip` / `wireless_ip`. A printer answering on both is listed once, at its wired IP, and one whose other IP is already in Farmhand is skipped. Nothing is added; each answer is `{ip, connection_type, address, web_url, web_ui, hostname, firmware, version, state, needs_api_key, link, wired_ip, wireless_ip, decommissioned_id, decommissioned_name}` |
| POST | `/printers/{id}/webcams/webrtc?name=<camera>` | One message of a camera-streamer WebRTC camera's set-up (its `request`, `answer` or `remote_candidate`s, as JSON), passed on to the stream address Moonraker lists for that camera, with the camera's answer back (`{}` when it sends none). `GET /printers/{id}/webcams` gives such a camera this path as `signal_url`, so the browser never has to POST to the printer itself (a Snapmaker U1's web server refuses a page from another address). Only a camera listed as `webrtc-camerastreamer`: anything else is a 404; a camera that can't be reached, or turns the set-up down, is a 502; one that already has all the viewers it takes (a U1's takes 4) is a 503. Monitor asks for `keepAlive` and answers the camera's pings, so a viewer that's gone is let go within 30 s instead of 15 minutes. The video goes straight from the printer to the browser |
| PATCH | `/printers/{id}` | Edit a printer — partial update (only fields present are changed; `null` clears an IP/type). Renaming is safe: see "Renaming a printer" below. `status_from`: a Prusa printer connected through that plugin (one of `/printers/status-reporters`): its status from the plugin's reports and its prints handed to the plugin, its PrusaLink only read for each printed file's filament price; or `""` for its own PrusaLink again (**409** for a printer not on PrusaLink, or a plugin that can't report). `camera_network`: `"wired"` or `"wireless"`, the IP its cameras are reached at (the Camera switch), or `""` for the default (**409** when it has no IP of that kind); the printer then shows `camera_network` (what the switch shows) and `camera_network_choice` (null: not chosen) |
| GET | `/printers/status-reporters` | The plugins a Prusa printer can take its status from instead of its PrusaLink: `[{id, name}]`, those installed, switched on and granted `printers:report` (the Prusa Connect plugin) |
| DELETE | `/printers/{id}?confirm=true` | Delete a decommissioned printer with its print history, notes, connection, printer profiles, parts, maintenance and the list of its config backups (their files stay on the NAS). 409 while it's active or still has 3MF files (the message says which) |
| GET | `/printers/{id}/as-profile-of/{target_id}` | What making this printer a printer profile of another would do, a plain line each: `{printer, target, moves, lost, blockers}`. With `blockers` it can't be done. Changes nothing |
| POST | `/printers/{id}/as-profile-of/{target_id}?confirm=true` | Make a printer that's really a preset of another a printer profile of it: its 3MFs, printer profiles, notes and places in projects go to that printer, then it's deleted, in one transaction. See "A printer that's really a preset" below. **409** with the reasons when something is in the way. Answers the other printer |
| PUT | `/printers/{id}/notes` | Save the printer's notes. Send the `base_revision` the text was based on; if someone saved since, answers **409** with their current notes and changes nothing (same rules as a model's notes, shared code in `app/notes.py`) |
| GET | `/printers/{id}/bundles` | 3MF bundles locked to a printer |
| GET | `/printers/{id}/progress` | How far along the print running now is, for Monitor's cameras: `{state: "printing" \| "paused" \| null, progress: 0-100 \| null, file, error}`, from Klipper or PrusaLink. Never fails: `error` says why the printer couldn't be asked |
| GET | `/printers/{id}/print-jobs?limit=&offset=&status=&q=&tz=` | The printer's print history as Farmhand has it, newest first: `{total, energy_price_per_kwh, jobs: [{id, job_id, filename, status, start_time, end_time, print_duration, total_duration, filament_used, filament_grams, filament_estimated, filament_cost, filament_cost_detail, energy_kwh, energy_cost, total_cost, ...}]}`. `filament_estimated: true` means `filament_used` (mm), and so its grams and costs, is the slicer's estimate and not a figure the printer measured. That's every PrusaLink print with a figure: it's read from the stored G-code of the 3MF version the printed file matches (or, through Prusa Connect, from the file it sent; failing both, from the printed file itself, read through PrusaLink), scaled by how far the print got. `filament_cost_detail.estimated` says the same |
| GET | `/printers/{id}/config-backups` | A Klipper printer's config backups, newest first (the newest 10 are kept): `{supported, keep, every_days, next_due_at, folder, ssh, backups: [{id, taken_at, trigger, folder, file_count, total_bytes, skipped: [{path, reason}], has_database, previous_id, changes: {added, changed, removed} | null}]}`. Each holds every file in Moonraker's `config` folder (read with GETs only; Klipper's dated `printer-*.cfg` copies, `*.bak`/`*.bkp`/`*.swp`/`*.tmp`/`*.csv`/`*.zip`/`*.gz`, pictures, `config_backups/`, ShakeTune results and files over 5 MB are left out) and Moonraker's database under `moonraker-database/` (`history.json`: every job and the totals; one file per namespace Moonraker hands out). The files are in the printer backups folder (see `config-backups/location`), in `<printer>/<date_time>/`; the database only records what's there. `trigger`: `manual`, `automatic` (every `every_days` days, a preference, 30 to start, 0 = never; taken by the 15-minute sync, never while printing) or `before_restore`. `ssh`: the last good SSH login to the printer, `{tested_at, user, host}` (shown as **Tested** beside Set up SSH), or `null` when it was never tested or a test or backup has failed to log in since. `supported: false` for a PrusaLink printer |
| POST | `/printers/{id}/config-backups` | Back up now. **503** when the printer backups folder can't be written (a share that isn't mounted), **502** when the printer can't be reached. Answers `{id, ...the list}` (201); taking an 11th deletes the oldest (its row, then exactly its files) |
| GET | `/printers/{id}/config-backups/{backup_id}` | One backup with its files: `{...as in the list, files: [{path, size, modified, database, change: added | changed | same | null}]}` |
| GET | `/printers/{id}/config-backups/{backup_id}/file?path=` | One file as text: `{path, size, binary, text}` (`text` null when it isn't text). `/file/download?path=` sends the file itself |
| GET | `/printers/{id}/config-backups/{backup_id}/diff?path=` | How one file differs from the backup before: `{path, change, diff, binary, previous_id, previous_taken_at}` (`diff`: unified diff text) |
| GET | `/printers/{id}/config-backups/{backup_id}/download` | The whole backup as a zip |
| POST | `/printers/{id}/config-backups/{backup_id}/restore` | `{path}`: put one config file of the backup back on the printer (Moonraker upload to `config`), replacing the one there. A `before_restore` backup is taken first. **409** while printing, or for a `moonraker-database/` file. Answers `{path, from_backup_taken_at, safety_backup_id, message, ...the list}`. Klipper isn't restarted: that's left to the person |
| GET | `/printers/{id}/config-backups/{backup_id}/restore-preview` | What Restore would change, reading the printer with GETs only: `{backup_id, taken_at, files: {put_back, over_ssh, same, read_only}, settings: [{namespace, keys}], left_alone}` (`left_alone`: config files on the printer that aren't in the backup; never deleted) |
| POST | `/printers/{id}/config-backups/{backup_id}/restore-all` | Restore: every config file in the backup that differs from the printer's (or is gone from it) is uploaded, and every item of the saved Moonraker namespaces that differs is written back (`POST /server/database/item`; never `history`, `moonraker`, `gcode_metadata`, `update_manager`, `announcements`). Nothing is deleted; read-only files (`over_ssh` in the preview) are written where they really are over SSH, else left alone (`read_only`). A `before_restore` backup is taken first. **409** while printing. Answers `{message, restored, settings_written, failed: [{path, error}], ...the plan, ...the list}`. Klipper isn't restarted |
| DELETE | `/printers/{id}/config-backups/{backup_id}?confirm=true` | Delete a backup: its row, then its files on the NAS. Answers the list |
| GET | `/printers/config-backups/location` | Where new backups go: `{path, is_default, default_path, status}`. The default is `backup` in the Farmhand folder (the one above the STL folder); the save location makes and chooses one there |
| PUT | `/printers/config-backups/location` | `{path}` chooses that folder (it gets Farmhand's marker; 422 says why one can't be used); `{path: null}` goes back to the default. Saved in the settings file (`printer_backups.path`) and put back by Load all settings. Backups already taken stay where they are |
| GET | `/printers/config-backups/ssh-key` | Farmhand's own SSH public key, `{public_key}`: the line to add to each printer's `~/.ssh/authorized_keys` (made the first time it's asked for, kept in Farmhand's storage as `ssh/id_ed25519`). With it, backups hold Moonraker's database file and read-only config files can be restored (see `services/printer_ssh.py`) |
| POST | `/printers/{id}/ssh/test` | Can Farmhand log in to the printer over SSH? `{ok, user, host, error, kind, tested_at}` (`kind`: `no_key`, `unreachable`, `no_ssh`, `failed`). The answer is remembered as the backups list's `ssh`. The user and data folder come from Moonraker's config root (`/home/pi/printer_data/config`) |
| POST | `/printers/{id}/config-backups/{backup_id}/restore-database` | Put Moonraker's whole database back from the backup's `moonraker-database/moonraker-sql.db`: sent over SSH to `<data>/backup/database/`, then `POST /server/database/restore` (Moonraker restarts itself). A `before_restore` backup is taken first. **409** while printing or for a backup without the file; **502** when SSH doesn't work |
| PUT | `/printers/config-backups/schedule` | `{every_days}` (0–365, 0 = never): how often every Klipper printer is backed up on its own. Saved as the `config_backup_days` preference, so it's in the settings file |
| GET | `/printers/{id}/prusalink/password` | A PrusaLink printer's saved password, for the Edit form's **Show**: `{password}` (null when none is saved; 409 for a printer not on PrusaLink). It's never part of the printer itself (`has_prusalink_password` only) |
| POST | `/printers/{id}/sub-printers` | Add a printer profile (one of the printer's presets in PrusaSlicer) by hand: `{name}`. **409** if it already has one by that name. Printer profiles are also added on their own when a 3MF sliced with a new preset (`printer_settings_id`) is uploaded, and each 3MF version says which one it was sliced with (`sub_printer_id`, `sub_printer_name`). Answers the printer, whose `sub_printers` lists them |
| GET | `/printers/{id}/sub-printers/{sub_id}/settings-copy` | A copied printer profile's printer settings, as its original had them when it was copied (from its newest 3MF): `{copied_from, from_file, copied_at, settings}`. Shown in its Printer Settings until a 3MF sliced with it is uploaded. **404** when it has none (it isn't a copy, or nothing had been sliced with the original). A printer profile says `settings_copied_from` when it has them |
| POST | `/printers/{id}/sub-printers/{sub_id}/copy` | A copy of a printer profile, with its parts and its printer settings (a snapshot, see `settings-copy`): `{name?}`. Without a name it's called `<its name> - copy` (`- copy 2`, `- copy 3`... when that's taken). Its 3MFs, its `aliases` and being the default stay with the original. **409** if the printer already has one by that name. Answers the printer |
| PATCH | `/printers/{id}/sub-printers/{sub_id}` | Rename a printer profile: `{name}`. Its 3MFs stay linked, and its old name is kept in its `aliases` (3MFs sliced with that preset still go to it). **409** if another of the printer's has that name |
| DELETE | `/printers/{id}/sub-printers/{sub_id}?confirm=true` | Remove a printer profile and the parts written down for it. Its 3MFs stay, with no printer profile (and if it was the default, there's none) |
| PUT | `/printers/{id}/default-sub-printer` | The printer's default printer profile: `{sub_printer_id}` (one of its own, else **404**), or `{sub_printer_id: null}` for none. The UI picks it for every 3MF uploaded to the printer, whatever its preset (an upload that names no printer profile still goes by the preset). Answers the printer, with `default_sub_printer_id` |
| GET | `/printers/{id}/sub-printers/{sub_id}/parts` | The parts fitted to a printer profile (its Printer parts page), in the order added: `[{id, part, make, model, installed_on, note}]` |
| PUT | `/printers/{id}/sub-printers/{sub_id}/parts` | Save the whole list at once (the Printer parts page's Save): `[{id?, part, make?, model?, installed_on?, note?, in_name?}]`. A part with its `id` is changed, one without is added (after the rest), one left out is removed, which needs `?confirm=true` (409 without). All of it or nothing. Answers the list |
| POST | `/printers/{id}/sub-printers/{sub_id}/parts` | Write down a part: `{part, make?, model?, installed_on? (YYYY-MM-DD), note?}`. Answers the list as it now stands |
| PUT | `/printers/{id}/sub-printers/{sub_id}/parts/{part_id}` | Change a part (every field is replaced; blank clears). Answers the list |
| DELETE | `/printers/{id}/sub-printers/{sub_id}/parts/{part_id}?confirm=true` | Remove a part. Answers the list |
| GET | `/source-models` | List STL/OBJ/STEP source models |
| POST | `/source-models` | Create a new STL folder (file optional at creation) |
| POST | `/source-models/{id}/versions` | Add a new version of a source model's geometry |
| GET | `/source-models/{id}/bundles` | 3MF bundles built from a source model |
| GET | `/source-models/{id}/versions/{v}/thumbnail` | Auto-generated thumbnail (STL only for now). Sent with `Cache-Control: no-cache` so a redrawn preview replaces the browser's copy |
| POST | `/source-models/{id}/versions/{v}/thumbnail` | Redraw this version's preview from its file with the current renderer (`{"updated": bool}`); 422 if the file isn't reachable, so a redraw never replaces a preview with nothing |
| GET | `/settings/storage` | Where STL and 3MF files are stored, whether each location is ready, free space, and how many versions still have files outside the chosen locations. Like save-location, it waits about 2 s for the NAS at most: after that `slow` is "The NAS is slow to answer…" and each location's `status` fields are null (not known yet), while the look goes on in the background |
| PUT | `/settings/storage` | Choose the STL and/or 3MF folder (`stl_path`, `threemf_path`; `null` resets to the default). Validated before anything is written |
| GET | `/settings/storage/save-location` | The save location as typed (`address`, null until set), its `share` as the shares list has one (connected or not, why not, login without the password, SMB version; null until set), `capability` (may this container mount shares), and the folder each kind of file goes to now: `folders: {stl, threemf, project, farm_cost, config, backups}`. Waits about 2 s for the NAS at most: after that `slow` is "The NAS is slow to answer…" and the answer is what's known without the NAS (`share.mounted` null, a default folder null), while the look goes on in the background. Only one look at a time, and the next ask gets what it found (`slow` null) |
| PUT | `/settings/storage/save-location` | One place on the NAS for everything: `{address, username?, password?, domain?, version?}` (a blank password keeps the saved one; a changed username, domain or version is tried on a scratch mount first). Connects to it, reusing the share already there (also for a folder inside it) or adding one, mounted first; then uses or makes `STL`, `3MF`, `Projects`, `farm-cost`, `farmhand-configs` and `backup` inside it (an existing folder of that name is used whatever its capitals) and points every folder setting at them. `config_choice` is set when farmhand-configs already holds saved settings: nothing is written there until the person chooses to load or replace them. 422 with the NAS's reason when it can't connect |
| GET | `/settings/storage/shares` | Saved NAS shares (connected or not, last error, files stored on each, counted by their recorded paths without looking each one up on the NAS) and whether this container is allowed to mount. `slow` works as it does for save-location: `mounted` is null while it isn't known yet |
| POST | `/settings/storage/shares` | Connect a share: `name` plus ONE `location` (`//192.168.1.50/farmhand/Projects`, `\\\\nas\\farmhand`, `smb://…`, `192.168.1.50:/volume1/farmhand`, `nfs://…`) — protocol, server and share are worked out from it — and optional `username`/`password`/`domain`/`version`. (Separate `protocol`/`server`/`share` still work.) Mounted first, saved only if that works |
| PATCH | `/settings/storage/shares/{id}` | Change a share's address (`location`) or login — tried on a scratch mount first. Blank password keeps the saved one |
| POST | `/settings/storage/shares/{id}/connect` | Retry connecting now |
| DELETE | `/settings/storage/shares/{id}?confirm=true` | Disconnect and forget a share. Refused (409) while it's a chosen storage location |
| POST | `/settings/storage/folders` | Create a folder (`parent`, `name`) on a connected share or in Farmhand's storage |
| GET | `/settings/storage/browse?path=` | Sub-folders for the folder picker, confined to the browse root |
| POST | `/settings/storage/migrate` | Move files from previous locations into the chosen ones (verified copy, then delete the original) |
| GET | `/bundles` | Every bundle (powers cross-file compare) |
| POST | `/bundles/inspect` | Read a 3MF without storing it: which printer it was sliced for, whether that printer is registered, and its printer preset (`printer_preset_name`) |
| POST | `/bundles` | Upload a new 3MF bundle; gcode is optional, printer_id optional (auto-detected from the file if omitted). Which printer profile it goes to: `sub_printer_id` (one of the printer's) or `new_sub_printer_name` (a new one, or the printer's one by that name); neither = the one its preset goes to (a printer profile with that preset in its `aliases`, else the one called that, else a new one). A preset put with a printer profile by another name is added to its `aliases`. **422** for another printer's printer profile |
| POST | `/bundles/{id}/versions` | "Update" — new version within an existing bundle; takes the same `sub_printer_id` / `new_sub_printer_name` |
| GET | `/bundles/versions/{id}` | Full detail for one version, including parsed settings (what the compare view fetches) |
| GET | `/bundles/versions/{id}/thumbnail` | The 3MF's own embedded thumbnail (survives pruning) |
| DELETE | `/bundles/versions/{id}?confirm=true` | Permanently delete one 3MF version (files + settings). Deleting a bundle's last version deletes the bundle |
| DELETE | `/bundles/{id}?confirm=true` | Permanently delete a bundle and all its versions |
| DELETE | `/source-models/{id}/versions/{v}?confirm=true` | Delete one STL version's file (the folder stays) |
| DELETE | `/source-models/{id}?confirm=true&cascade=` | Delete an STL folder. Bundles sliced only from it are refused (409) unless `cascade=true`, which deletes them too; mixed-plate bundles that use other models are just unlinked |
| GET | `/bundles/versions/{id}/download/3mf` | Download the original 3MF (404s if pruned) |
| GET | `/bundles/versions/{id}/download/gcode` | Download the gcode (404s if none was uploaded, or if pruned) |
| GET | `/farm-cost?tz=` | The filament each printer used, by month in the viewer's time zone: `{printers: [{printer_id, months: [{key, prints, grams, filament_cost, unweighed, uncosted, estimated}], days, energy_days: [{key, whole, partial}]}], records: {folder, problem, saved}}` (the Farm cost page; `estimated`: how many of the prints counted in `grams` / `filament_cost` have estimated filament, i.e. PrusaLink prints, see `print-jobs`; `days`: the same as `months` per day, key `2026-10-05`; `energy_days`: the power meter's rise per day, for a printer clicked while looking at a month; `records`: the farm cost folder, where each month's CSV is saved once it's over) |
| GET | `/farm-cost/location` | Where each month's Farm cost record is saved: `{path, is_default, default_path, status}` (default: "farm-cost" in the folder above the STL folder; one still called "farm cost" is renamed to it when next written to) |
| PUT | `/farm-cost/location` | `{path}` chooses that folder (it gets Farmhand's marker; 422 says why one can't be used); `{path: null}` goes back to the default |
| GET | `/stats?by=&periods=&period=&tz=` | The Statistics page (read only): the last `periods` (default 12; up to 104 weeks or 60 months) weeks or months (`by`: `week`, Monday on, keys like `2026-W49`, or `month`, the default, keys like `2026-12`) in the viewer's time zone. `{by, period, periods: [{key, start, end, elapsed_hours}] (oldest first, the current one last), farm: [per period], printers: [{printer_id, name, periods: [per period], total}], totals, models, projects}`; a period's figures are `{key, completed, failed, cancelled, running, unknown, printing_hours, utilization}` (prints by the period they started in; printing time shared between the periods a print ran in; utilization 0-1 of the time so far, null with none). `totals`, `models` and `projects` cover `period` (one of the keys) when given, else every period: `totals` adds `prints, filament_mm, grams` (null when no weight is known), `weighed, unweighed, estimated, no_filament, no_start`; `models` / `projects` are `{top: [{id, name, prints, completed, failed, cancelled, running, unknown, print_hours, grams, unweighed}] (the 10 most printed), count, unmatched, no_model / no_project}`, prints matched to a 3MF on their printer by name. Retired printers left out. 422 for a unit, count or period that isn't one |
| GET | `/reports?start=&end=&tz=` | The Reports page (read only): the farm from `start` to `end` (dates like `2026-11-01`, both counted, at most ten years) in the viewer's time zone, with the Statistics, Farm cost and Power figures worked out by their own services. `{start, end, from, to (UTC), elapsed_hours, printers: [{printer_id, name, ...row}] (the Farm cost page's order), farm: row, months: [{key, ...row}] (oldest first; a month only partly covered counts just those days), totals, models, projects}` (`totals`, `models`, `projects` as `/stats` gives them). A row is `{completed, failed, cancelled, running, unknown, prints, printing_hours, utilization, utilization_5000, filament_prints, grams, filament_cost, unweighed, uncosted, estimated, kwh, partial, print_kwh, print_kwh_count, energy_cost, print_energy_cost, unpriced, total_cost}`: `utilization` printing time over every hour, `utilization_5000` over 5,000 hours for a whole calendar year or 13.69 hours a day otherwise (can be over 1), `kwh` the power meter's rise (whole printer), `print_kwh` the prints' own energy by the day they started, each priced at its month's price per kWh (`unpriced`: a month with none), `total_cost` filament + `energy_cost`; null where nothing is known. Retired printers left out. 422 for a date that isn't one, an end before the start, or more than ten years |
| GET | `/plugins` | The plugins added, by name: `{plugins: [{id, name, version, image, farmhand_api, enabled, permissions, permissions_described: [{permission, means}], manifest, created_at, address, only_from_address, needs_token, page, health: {state, last_error, last_seen_at, checked_at}, token_created_at, token_last_used_at, asks: [{permission, means}], backup: {saved_at, received_at, size} | null, can_restore}], builtin: [{id, name, builtin: true, enabled, description, page}], api_version, permissions: [{permission, means}]}` (every permission there is, in plain words). `builtin`: the plugins built into Farmhand (Stream control, `stream-control`), only switched on or off; `GET`/`PATCH /plugins/stream-control` with `{enabled}` answer that shape, and no added plugin may take its id (**422**). `health.state`: `running`, `unwell` (it answered its health check, but not 2xx: `last_error` is what it said), `not_answering`, `unknown` (not asked yet) or `off` (switched off); each switched-on plugin is asked every 30 s. `needs_token`: brought back by Load all settings, with no token yet. `asks`: permissions its newer manifest asks for that it hasn't been given (Allow). `backup`: the copy of its own settings Farmhand keeps (`stream:backup`, never its contents); `can_restore`: its manifest says how to take it back. Never a token |
| POST | `/plugins/preview` | `{address}`: the plugin at that address (e.g. `http://192.168.10.215:8080`; `http://` may be left out), before it's added: `GET <address>/manifest` fetched and checked. `{address (tidied), manifest, permissions_described, installed}`. **422** says what's wrong (nothing answering there, not a plugin, a manifest Farmhand won't take) |
| POST | `/plugins` | Add a plugin: `{address, permissions, only_from_address?}` (its manifest fetched from the address and checked: id, version, `farmhand_api` "1", port, page, paths, known permissions, `send_files`; see `docs/plugins.md`), or `{manifest, permissions, image?}` for a container beside Farmhand, taken to be at `http://<id>:<port>`. The permissions are the ones the operator granted, each one it asks for. `only_from_address` (default yes with an address): its token is taken only from that address. **201** `{plugin, token}`: the token is shown only here (Farmhand keeps its sha256). **422** says what's wrong; **409** if a plugin with that id is added. The settings copy lists added plugins (address, manifest, permissions, on or off), never a token |
| GET | `/plugins/{id}` | One plugin, as listed |
| PATCH | `/plugins/{id}` | `{enabled?, only_from_address?, address?}`: switch it off (its token is refused, its page leaves the menu) or on; take its token only from its address or from anywhere; a new address (it moved: `<address>/manifest` is fetched, **422** unless the same plugin id answers there). The token, permissions and settings are kept; its page, health check and the only-from-its-address check use the new address at once |
| POST | `/plugins/{id}/token` | A new token for the plugin, with the same permissions; the old one stops working at once (and one brought back by Load all no longer needs one). `{plugin, token}` |
| POST | `/plugins/{id}/allow` | Grant what the plugin's newer manifest asks for (its `asks`): the permissions are added to its token, which keeps working, and the new manifest is taken. The plugin. **422** when it asks for nothing new |
| POST | `/plugins/{id}/backup/restore?confirm=true` | Give the plugin back the copy of its own settings Farmhand keeps (`stream:backup`): Farmhand POSTs `{saved_at}` to its manifest's `backup.restore` path and the plugin fetches the copy with `GET /plugin-api/v1/backup`. Its answer, `{restored, saved_at, note}`. **409** without `confirm=true`, **404** with no copy, **422** saying why it couldn't be done |
| PUT | `/plugin-api/v1/backup` | `stream:backup`. Keep the plugin's own copy of its settings, `{format: 1, saved_at, settings: {key: text}}` (at most 2 MB; **413** beyond, **422** for another shape), in place of the last; written to the settings folder as `plugin-backups/<id>.json` (Load all settings reads them back). `{saved_at}` |
| GET | `/plugin-api/v1/backup` | `stream:backup`. The plugin's own copy, as it sent it (`{format, saved_at, settings}`); **404** while there's none |
| DELETE | `/plugins/{id}?confirm=true` | Remove a plugin and its token (its container is left as it is, where it runs) |
| any | `/plugins/{id}/page/{path}` | The plugin's own page, passed on to `<address>/{path}` with its answer streamed back (`X-Forwarded-Prefix: /plugins/{id}`; a redirect to the plugin is pointed back here). nginx serves it to the browser as `/plugins/{id}/{path}`. A small page instead: **404** no such plugin, **403** switched off, **502** "This plugin isn't running" with why. Not websockets |
| GET | `/plugins/farmhand-plugin.js` | The script a plugin's page loads for Farmhand's colours (CSS variables, and `window.farmhand.onTheme`), sent by Farmhand's page whenever they change |
| GET | `/plugin-api/v1/me` | **For plugins' containers**, on any machine on the farm's network (`Authorization: Bearer <token>`; **401** without a valid one or for a plugin switched off, **403** naming the permission a call needs, **403** from somewhere other than the plugin's address when it's to be taken only from there, **429** with `Retry-After` beyond 10 calls a second per token). Which plugin the token is: `{plugin_id, permissions, api_version, boot, address}` (`boot` changes each time Farmhand starts; `address`: where Farmhand reaches it). Every answer below is kept a few seconds. Not passed on by nginx; see `docs/plugins.md` for every shape |
| GET | `/plugin-api/v1/printers` | `printers:read`. `{printers: [{id, name, kind, connection_type, status_from, web_ui, printer_profiles, default_printer_profile, addresses: {wired_ip, wireless_ip, moonraker_url, mainsail_url, prusalink_url, camera_address}}]}`, the printers in service (`status_from`: the plugin a Prusa printer's status comes from, or null; `web_ui`: `"Mainsail"` or `"Fluidd"`, the page a Klipper printer serves at `mainsail_url`, null for a Prusa; `printer_profiles`: its printer profiles' names, the slicer presets its 3MFs were sliced with). No API key or password |
| GET | `/plugin-api/v1/prints/{ticket}/file` | `printers:print`. The G-code of a print Farmhand is handing the plugin (it POSTed `{ticket, printer_id, file, size}` to the manifest's `print` path and waits for `{sent}`); once per ticket, only for that plugin. **404** otherwise |
| PUT | `/plugin-api/v1/printers/{id}/status` | `printers:report`. A Prusa printer's status from the plugin it's switched to (**403** for any other printer), in PrusaLink's words: `{reachable, error, state, temps: {temp_nozzle, target_nozzle, temp_bed, target_bed}, printer_type, firmware, job: {id, state, file, display_name, path, progress, time_printing, time_remaining} \| null, link, extras: {material, nozzle_diameter, nozzle_hardened, nozzle_high_flow, temp_chamber, target_chamber, print_fan_rpm, heatbreak_fan_rpm, speed, flow, odometer_e, dialog: {code, title, text}} \| null}`. `extras` is shown on the printer's page (`GET /printers/{id}/prusalink` answers it, less the odometer); `odometer_e` measures the filament of each print seen from its start. Optional, from a server that keeps its own record of each print (Prusa Connect): `job.started` (used as the print's start), `job.print_id`, `job.filament_used` (mm, measured from its start), `job.slicer: {filament_mm, filament_g, estimated_seconds, material}`, and `recent_prints: [{print_id, id, file, path, started, ended, outcome, progress, filament_used, slicer}]` (ended lately, newest first: each one's end, outcome and filament are put on its record once, and one missed while Farmhand was down is recorded; see docs/plugins.md). Farmhand answers from it wherever it would have asked the printer's PrusaLink and records its prints from it (`services/printer_reports.py`); none for two minutes makes the printer unreachable. `{recorded, error}` |
| GET | `/plugin-api/v1/cameras` | `cameras:read`. `{printers: [{printer_id, printer_name, error, cameras: [{name, kind, url, ffmpeg_input, rotation, flip_horizontal, flip_vertical, ffmpeg_filters, aspect_ratio, target_fps, snapshot_url, error}]}]}`: each camera's address for ffmpeg (`kind` `mjpeg` or `rtsp`, `services/camera_streams.py`; Farmhand runs no ffmpeg itself), or why it can't be streamed |
| GET | `/plugin-api/v1/printers/{id}/print` | `prints:read`. `{state, progress, file, error}`, as `/printers/{id}/progress` |
| GET | `/plugin-api/v1/events` | `prints:read`. Server-sent events: `print.started`, `print.paused`, `print.resumed`, `print.finished` (with `outcome`: `completed`, `cancelled`, `error` or null, and `job_id`), `printer.reachable`, `printer.unreachable`, each `{id, type, at, boot, printer_id, printer_name, ...}`, from what Farmhand sees of its printers (every printer looked at each minute while a plugin listens). The last 500 are kept: `Last-Event-ID` (or `?since=`) replays the ones after it |
| GET | `/plugin-api/v1/prints?ended_since=` | `prints:read`. `{prints: [{printer_id, printer_name, job_id, file, started, ended, outcome}], more}`: the prints that ended since a time, oldest first, at most 200, from the `print_jobs` table (**422** without `ended_since`) |
| GET | `/plugin-api/v1/maintenance` | `maintenance:read`. `{printers: [{printer_id, printer_name, service: {state, enabled, interval_hours, hours_since, started_at}, reminders: [{id, name, state, started_at, checks}], error}]}`: each printer's 1500-hour service and its open maintenance reminders, `ok` or `due` (kept five minutes) |
| GET | `/plugin-api/v1/farm` | `farm:read`. `{scheme, mode, colors, time_zone}`: the colours as the pages show them (scheme and text brightness), and the farm's time zone |
| GET | `/plugin-api/v1/library/files?ref=` | `library:read`. What each file the refs name is (`model:<id>`, `3mf:<version id>`, `project-stl:<project>:<file>`, `project-3mf:<project>:<file>`; `services/plugins/library.py`): `{files: [{ref, kind, name, version, available, sliceable, printer_id, model_ids, bundle_id, project_id, project_name}]}`. **404** for a ref to nothing, **422** for text that isn't a ref |
| GET | `/plugin-api/v1/library/file?ref=` | `library:read`. The file itself (a model's newest version, a 3MF version, a project file's newest version) |
| GET | `/plugin-api/v1/library/sliced/plan?ref=&printer_id=[&name=][&project_name=]` | `library:write`. Where a 3MF sliced from those files for that printer would be filed, and its name: `{action: new_version \| new_3mf \| new_3mf_and_project \| project_3mf \| project_3mf_version, name, printer_id, printer_name, model_ids, bundle_id, project_id, project_name, file_id, says}`. **422** for files from two projects, a taken project name, or nothing to file it under; **404** for a printer that isn't there |
| POST | `/plugin-api/v1/library/sliced` | `library:write`. Multipart `threemf`, optional `gcode`, `refs` (a JSON list), `printer_id`, optional `name` and `project_name`: the 3MF (and its G-code) filed as the plan says. **201** the plan's answer with `bundle_id`, `version_id`, `version`, `filename` (or a project's `project_id`, `file_id`, `version`, `filename`) |
| POST | `/plugin-api/v1/printers/{id}/print` | `prints:send`. Multipart `gcode`: sent to the printer and started, as Farmhand's own Send to (`send_print.send_file`): `{sent, printer}`. **409** while it's busy, **422** for a file that isn't G-code, **502** unreachable |
| GET | `/plugin-api/v1/stream/migrate` | `stream:migrate`. `{available, handed_over_at, has_settings}`: whether the Stream page set-up an older Farmhand saved (from before Stream became a plugin) can still be handed to this plugin (nothing secret) |
| POST | `/plugin-api/v1/stream/migrate` | `stream:migrate`. The Stream page set-up an older Farmhand saved, handed over once, for moving it into the Stream plugin: `{settings (as kept), layouts, stream_key, youtube: {client: {client_id, client_secret}, refresh_token, channel, stream_id}, stream_folder, handed_over_at}` (`layouts` as stored, `stream_folder` the stream folder that page had chosen or null; each part empty or null when there's none). Only read, straight from the rows that page left in `app_settings`, which Farmhand keeps, unused. **410** the second time, until the plugin is removed and added afresh (the `plugin_handover` table) |
| GET | `/plugin-api/v1/stream/design` | `stream:read`. The stream designed in Stream control: `{enabled: true, design, media: {images, slideshows: [{name, images}], music, error}}` (`design` as `GET /stream-control`'s, with its `revision`), or `{enabled: false}` alone while Stream control is switched off |
| GET | `/plugin-api/v1/stream/pictures/{name}`, `/plugin-api/v1/stream/slideshows/{show}/pictures/{name}`, `/plugin-api/v1/stream/music/{name}` | `stream:read`. A file of Stream control's stream folder, not counted against how often a plugin may ask (a stream can show dozens of pictures). **404** while it's switched off, or the file isn't there |
| GET | `/stream-control` | **Stream control**, the plugin built into Farmhand (every `/stream-control` route is **404** while it's switched off): `{design, resolutions, fonts: [{key, label, generic}], media: {path, images, slideshows, music, error}, layouts, layouts_revision, schedule: {on, entries}, schedule_revision, happened, time_zone, streams}` (`layouts_revision`, `schedule_revision`: short names for them as saved now, changing with each save, sent back with a change to them). `design`: `{cols, rows, cells, cameras, show_status, layout, resolution, seconds_all, seconds_each, border_color, background, font, color, music, music_volume, music_shuffle, music_from (the music folders played: "stream-control" and/or stream plugins' ids), delay, holding, title, description, revision, saved_at}. `media.music`: the tracks of the folders chosen (`music_tracks`: with each one's `source`), `own_music`: those in its own folder, `music_sources`: the folders to choose from `[{id, label, chosen, tracks, problem}]``, a square being `{camera: "printer id:camera name", ...}`, a card (as the stream plugins keep them) or null. `streams`: each added plugin whose manifest has `stream_control`, `{id, name, site, enabled, chosen, has_page, can_read_design, live, following, error, watch_url, reachable, links, cameras, viewers, buffer, hardware, music}` (`music`: while live, the music it sends, `{on, playing, track, at}` (`at`: seconds into the track), null otherwise; `buffer`: its delay while live, `{seconds, held, filling, holding}`, as its own page says; `hardware`: while live, where its work is done, `{encoder, cameras: "gpu" | "cpu" | null, note}`, `note` saying why the card isn't used for something it did before) (`chosen`: brought into Stream control) (a switched-off one isn't asked: `reachable` null). `happened`: what the schedule did lately (kept in memory) |
| PUT | `/stream-control` | Save the design: what's sent changes (`cols`, `rows` and `cells` together, or `cameras` for a grid just big enough), the rest stays; `revision` goes up by one (two saves at once each get their own). With `base_revision` (the `revision` the page read): **409** when it's been saved since (another tab), nothing saved, the page offering Reload. **422** says what's wrong. Answers the page. In the settings copy |
| GET | `/stream-control/streams` | `{streams, happened}`, as above (the page asks every few seconds) |
| PUT | `/stream-control/streams` | `{chosen: [plugin ids]}`: the stream plugins Stream control brings in (none ever chosen: all of them). One left out gets `{enabled: false}` from `/plugin-api/v1/stream/design` (it keeps its own layout) and isn't started or stopped from here: **422** from its own start and stop, and passed over by start-all, stop-all and the schedule. `{streams, happened}`. **422** for an id that isn't a stream plugin. In the settings copy |
| POST | `/stream-control/streams/{id}/copy-layout` | **Copy layout**: that stream plugin's own layout (from its own page's `GET /api/stream`: the grid and squares, taking turns, size, colours, words, music choices, holding screen, delay, title and description) made Stream control's, so every stream brought in shows it; the plugin's own layout is left as it is. The pictures and slideshows it shows are copied into the stream folder (one already there by that name is kept; music tracks aren't copied). The page, with `copied` and `problems` (plain words). **422** when it can't be asked or has no layout. In the settings copy |
| POST | `/stream-control/streams/{id}/start`, `/stream-control/streams/{id}/stop` | Tell one stream plugin to go live or stop (`POST <its address><stream_control.path>/start`): its entry as it answered, `error` saying why it didn't. **422** switched off or not a stream plugin, **404** no such plugin |
| GET, PUT | `/stream-control/streams/{id}/clips` | **Clips**: that stream plugin's own (its page's `GET /api/clips`, asked through Farmhand): `{plugin, site, seconds, least, most, held, sources: [{key, label}] ("stream", then each camera), recording, ended, folder: {path, shown_as, problem}, clips: [{name, size, made}]}`. `PUT {seconds}` sets how long a clip is (the plugin checks it). **422** when it can't be asked, isn't brought in or switched on, or doesn't take clips, with its own word; **404** no such plugin. Not in the settings copy |
| POST | `/stream-control/streams/{id}/clips` | `{source: "stream" \| "printer id:camera name", seconds?, tz?}`: the stream's last stretch saved now (`saved: {name, seconds, size}`), or a camera's next stretch recorded by the plugin in the background (`recording`), with `clips` as afterwards (null when the plugin didn't then answer: the clip was taken all the same). **201**; **422** with the plugin's own word (not live yet, that camera recording already, its folder away) |
| GET | `/stream-control/streams/{id}/clips/{name}` | One of that plugin's clips, the MP4, passed on from it as a download. **404** when it hasn't got it |
| POST | `/stream-control/start-all`, `/stream-control/stop-all` | Every switched-on stream plugin at once: `{streams}` |
| POST | `/stream-control/music/{back,play,pause,next}` | The music panel's buttons while a stream is live: each switched-on stream plugin brought in is told (`POST <its address>/api/stream/music/<action>`, its own page's music buttons); those not live are passed over. `{streams, happened}` as afterwards, each one's `music` as it now plays. **422** when none could (none live, or the music off), with what they said. Not in the settings copy |
| PUT | `/stream-control/schedule` | `{on, entries: [{days: [0 (Monday) to 6], start: "HH:MM" or null, stop: "HH:MM" or null, streams: "all" or [plugin ids]}]}` (up to 50), in the farm's time zone; a stop earlier than its start is the next day's. Checked every 30 s while Stream control is on; one missed by more than 5 minutes isn't done late. With `base_revision` (`schedule_revision` as the page read it): **409** when it's been saved since, nothing saved. In the settings copy |
| PUT | `/stream-control/layouts` | The saved layouts, all of them (anything that can't be one is left out). With `?base_revision=` (`layouts_revision` as the page read it): **409** when they've been saved since, nothing saved. In the settings copy |
| POST | `/stream-control/scan` | Read the stream folder again (`stream` beside the STL folder: `images/`, `slideshows/<name>/`, `music/`). Stream control works from a copy of it on Farmhand's own disk, kept in step both ways with the folder on the NAS in the background: Scan folder brings that copy in step first (files copied in or taken out there by hand). `media.copy`: `{working (works from its own copy: false until the first copying from the NAS is done), copied_at, error (why the NAS copy can't be kept now), copying, waiting}`; `media.path` stays the NAS folder. The stream plugins whose music folder is chosen (`music_from`) are told to read theirs again too (`POST <plugin>/api/stream/scan`), so tracks one couldn't see while its NAS was away come back |
| POST | `/stream-control/reconnect` | **Reconnect NAS**: connect the network share the stream folder is on again (one still mounted but not answering is disconnected first), then read the folder again; answers the page. **422** says why the share couldn't be connected. `media.on_share` says the folder is on a share (the page shows the button then) |
| POST, DELETE, GET | `/stream-control/pictures`, `/stream-control/pictures/{name}` | Upload pictures (multipart `files`: PNG, JPEG, WebP or SVG under 10 MB), delete one (`?confirm=true`) or fetch one |
| POST, PUT, DELETE | `/stream-control/slideshows`, `/stream-control/slideshows/{name}` | `{name}`: a new slideshow folder; rename one (squares in the design and saved layouts follow); delete one (`?confirm=true`: its pictures, then its folder when nothing else is in it) |
| POST, PUT, GET, DELETE | `/stream-control/slideshows/{name}/pictures`, `.../blanks`, `.../order`, `.../pictures/{picture}` | A slideshow's pictures (upload), a blank screen at its end, its order (`{order}`), one picture (fetch, delete with `?confirm=true`) |
| POST, GET, DELETE | `/stream-control/music`, `/stream-control/music/{name}` | MP3s (multipart `files`, under 50 MB), one track, delete one (`?confirm=true`) | A track (`GET`) comes from whichever chosen folder has it: a stream plugin's is passed on from its own page API, never copied, with a `Range` header passed on too and the plugin's 206/`Content-Range`/`Content-Length` passed back, so the page's player can start a track mid-way (playing along with a live stream) (also `/plugin-api/v1/stream/music/{name}`, whose `/stream/design` lists the chosen folders' tracks with stamps).
| GET | `/stream-control/fonts/{key}` | A font the stream's words can be written in (the API's image has the stream plugins' fonts), for the page to show them; **404** when it isn't there |

## Project layout

```
app/
  parsers/       # 3MF unzip + slicer-specific config parsing
  models/        # SQLAlchemy ORM models
  schemas/       # Pydantic request/response shapes
  services/      # business logic (versioning rules live here, not in routers)
  routers/       # FastAPI route definitions — thin, delegate to services
  storage/       # local-disk file storage, swappable later
  config.py      # env-based settings
  database.py    # engine/session setup
  access_gate.py # the one password in front of every route
  main.py        # app entrypoint
tests/
```


## Renaming a printer

A printer's name is also how uploads find it: a 3MF's embedded printer profile
is matched to a printer by name. Renaming is safe because matching falls back
to profile names the printer has already received files under
(`printer_service.find_by_profile_name`), and the locked-printer check on
"Update" accepts the printer's current name *or* any profile name that bundle's
earlier versions were sliced under, or any other that finds the same printer. The flip side: picking an existing printer
by hand for a file whose profile name doesn't match it also teaches the match —
later files with that profile name will find that printer. Last, a name that only
one printer in use has as a printer profile (or an old name of one) finds that printer.

## A printer that's really a preset

OrcaSlicer names only the preset in a 3MF, so one from someone else's preset
("Snapmaker U1 (0.4 nozzle) - MattMires") can end up as a printer beside the real one.
`POST /printers/{id}/as-profile-of/{target_id}` (`app/services/printer_to_profile.py`) puts that right:

- Its 3MFs and printer profiles go to the other printer. Versions, dates, stars, notes and which profile each
  version was sliced with stay, and no file moves. The record beside each 3MF is written again.
- With no printer profiles it becomes one, named after it, with its 3MF versions that have none linked to it.
- A printer profile the other printer already has (by name, or by a name it was known by) is joined to it: the 3MFs
  go to that one, and its parts are taken over when nothing was written down there. Different parts on both: refused.
- The other printer's default printer profile stays as it is. Projects use the other printer instead, and the
  notes are added below that printer's.
- Its name is remembered on its printer profile, so later 3MFs sliced for it find the other printer.
- Refused when it has a print history, power meter readings, maintenance or config backups: those belong to a
  real machine. An address, connection or camera is only warned about, and goes with it.

## Deleting

Deletes are permanent and need an explicit `confirm=true` (the web UI shows its
own confirmation first). Database rows go first, then the files on disk, so a
failure in between leaves consistent records and at worst some orphaned files.


## Storage layout

Two independently chosen roots (Storage page, saved in the `app_settings` table):

```
{stl_root}/{source_model_id}/v{n}/{file}        STL / OBJ / STEP
{threemf_root}/{bundle_id}/v{n}/{file}          3MF and gcode
{project_root}/{project_id}/docs/{doc_id}/v{n}/{file}  a project's documents (every version kept)
{project_root}/{project_id}/cad/{cad_id}/v{n}/{file}   a project's CAD files (every version kept)
{project_root}/{project_id}/stl/{stl_id}/v{n}/{file}   its own STLs (not in Models)
{project_root}/{project_id}/threemf/{file_id}/v{n}/{file}  its own 3MFs (not in Models), and their G-code
{file}.png                                      its preview, next to it (and nowhere else)
```

A pruned 3MF version's preview stays where the 3MF was. Previews the app kept itself before
(`{storage_root}/thumbnails/...`) are moved out next to their files by `services/previews.py`.

With nothing chosen they default to `{storage_root}/source_models`,
`{storage_root}/bundles` and `{storage_root}/projects`. No two may overlap. The database stores absolute
paths, so a file stays where it is when a location changes until it is moved.

- A chosen folder must be under `FARMHAND_STORAGE_BROWSE_ROOT` (default: the parent
  of `FARMHAND_STORAGE_ROOT`; `/data` in Docker) — the picker can't browse elsewhere,
  and `..`/symlink escapes are rejected.
- Chosen folders contain a `.farmhand-storage` marker; writes are refused (HTTP 503)
  when it's missing, which is what an unmounted share looks like.
- Uploads are written under a temporary name and renamed, so a share dropping
  mid-write never leaves a truncated file that looks real.
- Deletion removes only the files recorded in the database, plus the empty
  `v{n}`/`{id}` folders made for them — never a recursive delete of a folder.
- STL thumbnails are rendered on an opaque white background, solid-shaded, from every triangle: `app/thumbnails/stl_render.py` is a small depth-buffered rasterizer in numpy (no matplotlib — it needs only numpy and Pillow). Binary and ASCII STL; shading comes from the geometry, not the file's stored normals (often missing or wrong); framing fits the model's own silhouette.


## Network shares (how mounting works)

`app/mounts/` reads a single pasted location into protocol/server/share (`parse_location`), validates what a person typed, builds the `mount` command as an argument
list (never a shell string), and turns `mount`'s errors into plain-language messages.
An SMB login goes in a temporary `0600` credentials file — never on the command line and
never in the comma-separated option string. `app/services/network_shares_service.py` saves
shares in the `network_shares` table (the password is stored as-is and never returned by
the API) and `app/mount_supervisor.py` re-mounts anything unmounted every 30 s from a
background thread, so a slow NAS never delays the API starting.

Shares are mounted at `/data/nas/<name>` inside the container. This requires the
`SYS_ADMIN` capability (plus `DAC_READ_SEARCH` for SMB, which `mount.cifs` insists on) and the `cifs-utils`/`nfs-common` packages (the Dockerfile installs
them). Mounting hasn't been run against a real NAS where this was written — see the main
README.


## Scanning

`POST /source-models/scan` (read-only) lists model files in the STL folder that aren't in the
library; `POST /source-models/scan/import` adds chosen ones, **moving** each into the same layout an
upload uses (`<STL folder>/<model id>/v1/<name>`; previews go to local disk, and the version's note
records the folder it came from). The order is: draw the preview from the original, move the file
(`os.rename` within a filesystem, else a size-verified copy then delete), then save the row; if any step
fails the file is put back and nothing is left behind (`storage.move_file`, `import_scanned_file`). The
paths come from the browser, so every one is re-checked: inside the STL folder, a real non-symlink
STL/OBJ/STEP file, not already known, and a destination path short enough for the database column. The
folders a file came from are never removed. See `app/scanner.py` for what is skipped.

## Notes

`PUT /source-models/{id}/notes` with `{"notes": "...", "base_revision": N}` saves free text about a model
(max 20,000 characters; `base_revision` is the revision the text was written from, 0 if there were none). The
notes and `notes_revision` come back on every source model. If someone else saved since, the answer is
**409** with `{"detail", "current": {"notes", "notes_revision", "notes_updated_at"}}` and nothing is
overwritten. The write is a single conditional `UPDATE ... WHERE revision = base_revision` (or an insert that
collides on the primary key for a first save), so concurrent saves can't both win whatever the isolation
level. Clearing keeps the row with an empty body, so a revision number is never reused. Stored in its own
table, `source_model_notes`, so `create_all` adds it to existing databases without altering any table. NUL
characters (which PostgreSQL can't store) are removed.
