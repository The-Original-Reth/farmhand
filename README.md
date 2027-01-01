# Farmhand

Cataloging and versioning for a 3D print farm: every STL model and every 3MF sliced from it, version by
version, per printer, plus the printers themselves (Klipper/Moonraker and Prusa/PrusaLink): their print
history, maintenance, config backups, energy use, their cameras on one screen, and sending them a G-code to print.

Farmhand runs on one computer on your network (a Raspberry Pi, a mini PC, a NAS that runs Docker…) and is used
from a web browser on any computer, tablet or phone on the same network. On a phone the menu folds away behind
the ☰ button at the top left, and the printer list, each printer's page and Monitor lay out in one column.

## Installing

### What you need

- **A Linux computer that stays on**, on the same network as your printers. A Raspberry Pi 4 or 5 (64-bit
  Raspberry Pi OS), or any PC running Ubuntu or Debian, is plenty.
- **Docker** with its **Compose** plugin, and **git**. Step 1 installs them if you don't have them.
- **Free network ports** on that computer: **3636** (the web page), **4545** (the server the page talks to) and
  **2727** (the database, only for looking at it yourself, and only from that computer). The browser has to be able to
  reach the first two.

Farmhand is made of four parts, each in its own Docker container, which are always started together:

| Container | What it does |
|---|---|
| `web` | The web page, on port 3636 |
| `api` | The server: the archive, the printers, the files, the settings. Port 4545 |
| `db` | The database (PostgreSQL) everything is kept in |
| `go2rtc` | The video relay for cameras Farmhand plays itself (a Prusa's Buddy3D, a Klipper printer's RTSP camera). Opens RTSP on port 8554, where stream plugins read those cameras, so each camera sends its video once; its API stays closed |

### 1. Install Docker and git

Skip this if `sudo docker compose version` and `git --version` already answer. Otherwise, Docker's own install
script sets up Docker and the Compose plugin on Raspberry Pi OS, Ubuntu and Debian:

```bash
curl -fsSL https://get.docker.com -o get-docker.sh
```

```bash
sudo sh get-docker.sh
```

```bash
sudo apt-get install -y git
```

### 2. Download Farmhand

Pick where it should live (here, `/opt/farmhand`) and download it there:

```bash
sudo git clone https://github.com/The-Original-Reth/farmhand.git /opt/farmhand
```

```bash
cd /opt/farmhand
```

If the repository is private, git asks for a username and password: give your GitHub username, and a
**personal access token** (GitHub › Settings › Developer settings › Personal access tokens) as the password.
To have it remembered for later updates (it's saved as plain text on that computer), run this once first:

```bash
sudo git config --global credential.helper store
```

### 3. Start it

In the Farmhand folder:

```bash
sudo sh update.sh
```

It downloads Farmhand's server and web page, ready-made for this exact version (for a 64-bit PC or a Raspberry Pi
alike), and starts everything. The first time takes a few minutes. At the end it lists the containers: all four
should say **running**. To check again later:

```bash
sudo docker compose ps
```

The containers start again by themselves after a power cut or a restart.

### 4. Open it

In a browser on any computer on your network, go to **http://&lt;the computer's IP&gt;:3636**, for example
`http://192.168.10.125:3636`. (On the computer itself, `http://localhost:3636` works too.) To find its IP:

```bash
hostname -I
```

A brand-new Farmhand is empty. Go on with the setup below.

## Setting it up

The first things to do, in this order. Everything is done in the web page; there are no files to edit.

1. **Settings › Save location** (left-hand menu). Type the NAS address of the one folder Farmhand should keep
   everything in (`//192.168.1.50/share/Farmhand`) and its username and password, then **Use this location**.
   Or press **Browse…** to pick the folder on a share that's already connected: it's used straight away, with that
   share's own login.
   Farmhand connects to it and uses a folder inside it for each kind of file, making the ones that aren't there:
   **STL** (the Models library), **3MF** (sliced files and their G-code), **Projects**, **farm-cost** (the
   monthly records), **farmhand-configs** (the settings) and **backup** (the printers' config backups). Folders already there are used as they are, whatever
   their capitals. Out of the box, without a save location, everything stays in Farmhand's own storage on the
   computer it runs on.
2. **Save all**, on the same card. Farmhand writes all its settings and every printer's and model's records to
   farmhand-configs, and keeps that copy up to date, so a lost or rebuilt computer can be brought back with
   **Load all settings** (see "Where settings and records are kept"). If farmhand-configs already holds saved
   settings when you set the save location, Farmhand asks whether to load them or replace them.

   When the share isn't connected, the card says why at the top, with a **Reconnect** button. The card's own
   **Advanced** has the network share's settings: whether it's connected (and why not), **Reconnect**, the domain or workgroup, and the SMB or NFS version. Under **Use this location** each folder is listed as people
   reach it on the network (`\\server\share\folder`, ready to paste into File Explorer; point at it for the path inside
   Farmhand's container), with its own **Change…**, for a farm that keeps one of them somewhere else.
3. **Printers › Add printer**, for each printer: its name, its IP, and how Farmhand reaches it:
   - **Mainsail or Fluidd (Moonraker / Klipper)**: usually just the IP. Farmhand sees which of the two the printer
     runs and names its buttons and links after it. If Moonraker refuses Farmhand, either give its API
     key, or add Farmhand's computer to `[authorization] trusted_clients` in the printer's `moonraker.conf`.
   - **PrusaLink (Prusa Core One, MK4, XL…)**: the IP, and the PrusaLink password shown on the printer
     (Settings › Network › PrusaLink). The username is usually `maker`. A Buddy3D camera's IP goes here too
     (see "Monitor").
   A 3MF upload can also add the printer it was sliced for.
4. **Scan network** (beside Add printer) finds Klipper and Kalico printers, and Prusas running PrusaLink, in a range such
    as `192.168.1.0/24` and adds the ones you tick, named after their hostnames. The range starts as the network
    Farmhand's server is on (in Docker, which can't see the server's own network, the one most of your printers are
    on); change it to scan another. A Prusa that wants its PrusaLink password
    (as a Core One does) doesn't say its name, so it's listed by its IP, marked "needs password": add the password on its
    page afterwards. Each shows whether it answered over a cable or Wi-Fi (judged by its
    interface's name, such as `eth0` or `wlan0`). A printer on both is listed once, at its wired IP, and is added with
    both IPs. Rename them afterwards to match your slicer's printer profiles. A decommissioned printer found again is
    listed under its own name, and ticking it brings it back, with its history and 3MF files, instead of adding a copy. Only your own network can be scanned
    (a range starting 10., 172.16 to 172.31, or 192.168.).
5. **Models**: upload STL models and 3MF files, or copy them onto the NAS and use **Scan STL folder**.
6. **Monitor**: every printer's camera on one screen. Klipper printers' cameras appear by themselves, as set up
   in Mainsail.
7. **Settings › Password**: until you set one, anyone on your network can open Farmhand (see "The password").

## Updating

When there's a new version, run this in the Farmhand folder:

```bash
sudo sh update.sh
```

It downloads the newest version (`git pull`), then the ready-made server and web page images published for exactly
that version (from GitHub's container registry, `ghcr.io/the-original-reth/farmhand-api` and `farmhand-web`), and
starts **all** the containers together (`docker compose up -d --remove-orphans`), so a part added in a new version is
never left out. It lists them at the end: all four should say **running**. Your data is kept. Then reload Farmhand in
the browser. Running it again does no harm.

- A version only just released may not have its images ready yet (they're built in the ten or so minutes after it
  appears on GitHub). Then `update.sh` says so and builds that one here instead, as it always used to, which takes a
  few minutes (longer on a Raspberry Pi). Nothing else is needed: the next update downloads again.
- If you've changed files in `backend/` or `frontend/` yourself, `update.sh` builds both here, so your changes are in.
- The release you're on is under Farmhand's name at the top left (`v1.8.1`). The exact version in use is the `FARMHAND_TAG`
  line in the `.env` file in the Farmhand folder, which `update.sh` writes.
  Older Farmhand images are removed afterwards to save space.

(A Farmhand downloaded before `update.sh` existed needs `sudo git pull` once first.)

## Backups and moving to another computer

- Everything Farmhand knows is in two Docker volumes on its computer: the database (`db_data`) and its own file
  storage (`storage_data`). Files kept on a NAS are on the NAS.
- With a settings folder chosen (see "Setting it up"), the settings, the network shares (without their
  passwords) and every printer's and model's records are also on the NAS, kept up to date after every change;
  **Save all** writes all of it again at once, along with each project's record in its folder (its 3MFs, STLs and
  other files, and its parts list) and each model's and 3MF's record beside its files.
- **To move to a new computer, or after a lost one:** install Farmhand there (steps 1–4), add the same network
  share on the Settings page, then **Load all settings…** and pick the settings folder (or choose the same
  settings folder and pick **Use those settings**). Then type the
  shares' passwords in again: they are never written to the NAS. Printers come back with their Moonraker API keys
  and PrusaLink passwords, ready to connect.

## Stopping and removing

In the Farmhand folder. To stop it (the data is kept, and `sudo docker compose up -d` starts it again):

```bash
sudo docker compose down
```

To remove it **and delete everything it holds** (the database and its own file storage; files on a NAS stay):

```bash
sudo docker compose down -v
```

## When something isn't working

- **See whether every part is running.** All four containers should say *running*:

  ```bash
  sudo docker compose ps
  ```

  If one is missing, `sudo sh update.sh` starts it. To see why one stopped, read its last messages (here, the
  camera relay's; use `api`, `web` or `db` for the others):

  ```bash
  sudo docker compose logs --tail 50 go2rtc
  ```

- **"Reconnecting to Farmhand…" at the top:** the API didn't answer (it's restarting during an update, say). What was
  loaded stays on screen, the page keeps trying by itself, and what couldn't be read is read once it's back.
- **The page says it can't reach Farmhand's API, and stays that way:** the browser has to reach port 4545 on
  the same computer as well as 3636. Check a firewall isn't blocking it.
- **You've forgotten Farmhand's password:** see "The password".
- **A printer says it can't be reached:** its IP, and that the computer running Farmhand can reach it. A Klipper
  printer that answers but refuses needs its Moonraker API key, or Farmhand added to `trusted_clients`.
- **A camera doesn't show on Monitor:** under the cameras, *No camera* lists the printers without one; point at
  a name to see why. Klipper cameras are played straight from the printer, so the *browser* has to be able to
  reach the printer. After changing a camera, press **Resync**.
- **A NAS share won't connect:** the Settings page shows the reason (see "Network storage").

## What's in it

**Models and 3MF files**
- Browsing STL folders and printers, and each 3MF's version history
- Uploading an STL/OBJ/STEP model, or a 3MF to an existing model or a new one. Dropping a 3MF reads its
  embedded printer profile: if that printer is registered it's used automatically; if not, you say whether it's a
  preset of **a printer you already have** (the default, with the likeliest one picked when Farmhand can tell) or
  **a new printer**, named exactly as the profile. Either way, later uploads sliced for it go there by themselves
- **Upload progress.** Every upload (models, 3MFs, G-code, project files, a BOM, a print sent to a Prusa,
  Stream control's pictures and music) shows a progress bar while it goes: the file's name, how much is sent of
  its size and how much is left, and with several files which one of how many and how far along all of them are.
  **Cancel upload** stops it while it's being sent. Once it's all sent the bar says **Processing…** while Farmhand
  saves the file (to the NAS) and draws its previews; if the upload fails, the bar goes and the reason is shown.
  At most 1 GB can be uploaded at a time; bigger files can be copied onto the NAS and scanned in.
- **Version numbers in names.** A new 3MF version is saved as `Goldfish ver 1.3mf`, the next one as
  `Goldfish ver 2.3mf` (a "ver N" the uploaded name already ends with is replaced, not added to). Files
  uploaded before this keep their names.
- **Renaming** a model or a 3MF with the pencil beside its name. The extension can't change (an STL stays
  `.stl`, a 3MF stays `.3mf`); downloads use the new name. The stored file keeps its own name.
- **Stars.** A 3MF's first version has a silver star. Any later version can be starred gold — one per 3MF,
  clicking another moves it, clicking the gold one clears it. When no version is starred, a new version is
  starred gold as it's uploaded, and deleting the gold one moves its star to the newest version left. A star you
  cleared stays cleared until the next version comes in. (3MFs from before this got their newest version starred
  once.)
- **G-code** (see "G-code" below): uploaded for a 3MF, shown under it, downloaded, or sent to the printer
- The 3MF settings viewer, laid out the way the slicer that made the 3MF shows its settings: PrusaSlicer BOSS
  edition's Print / Filament / Printer Settings tabs (pages down the left), or OrcaSlicer's (and Bambu Studio's)
  Process / Filament / Printer settings (pages across the top), each in that slicer's own colours (Prusa orange,
  Orca teal green), dark or light to match your colour scheme. Settings with no place on those pages are on an
  **Other** page, so none is hidden. And the compare/diff between any two versions
- Downloading a 3MF (greyed out once a version's files are pruned by the rolling window), its G-code, and a
  model's file
- **The Models list** is sortable by name, date added, number of 3MF files, number of printers, or type, in
  either direction. Names sort naturally (Part 2 before Part 10), and your choice is remembered.
- **Solid STL previews**, drawn from every triangle; **Redraw previews** on the Models page redraws them all
- **Scan STL folder** (see "Scanning the STL folder")
- **Notes** on every model, printer and 3MF (see "Notes")
- **Search**: the Models search box, and a search box on each printer's page for its 3MF files
- Deleting — always behind a confirmation that says exactly what will go:
  - a single 3MF version, or a whole 3MF with all its versions. Deleting a 3MF's last version removes the
    whole 3MF. Monument versions can be deleted too; the dialog warns first.
  - a single STL version (the folder stays, and can have a file added again), or a whole STL folder
    ("Delete folder"). 3MFs sliced *only* from that model are deleted with it (the dialog lists them);
    mixed-plate 3MFs that also use other models are kept, just unlinked from it.
  - Deleting removes the stored files (and their previews) and parsed settings for good.

**Projects**, under Models in the menu: a piece of work for the farm. A project gathers what that work needs: its
documents, CAD files, STL files, 3MF files, printers and its BOM (the parts it needs that aren't printed). **New project** on the Projects page makes one (a name not already
used, in any case), and its page has **Rename**, the bin to delete it, and its six sections (Documents, CAD, STL
files, BOM, 3MF files, Printers), each folding away with the arrow by its heading (remembered in this browser).
- **Each project is kept on the NAS, with what it is.** Its files are in its own folder in the project files folder
  (the **Projects** folder of the save location), and beside them a record of the project (`farmhand-project-<id>.json`:
  its name, files and versions, notes, sub-components, counts, parts list, and the models and printers it uses),
  rewritten after every change. So a project isn't only in Farmhand's database: if the computer running Farmhand is
  replaced, a new Farmhand pointed at the same save location brings every project back with **Scan projects**.
- **Two Farmhands can share the same NAS folders** (testing on two computers, say). Each writes its own record of a
  project, and each brings in what the other has with **Load all settings** (or **Scan projects**): it never
  happens on its own. Nothing is ever written over: a new file or version goes in
  a folder of its own when the other Farmhand already has files where it would go (`v1-2` beside `v1`, a project
  folder `1-2` beside `1`). The files themselves are shared, so a file deleted in one is gone for the other too
  (**Check projects** then lists it as missing there).
- **Models and 3MF files are kept the same way.** Beside each model's files (in the STL folder) and each 3MF's (in the
  3MF folder) is a record (`farmhand-model-<id>.json`, `farmhand-3mf-<id>.json`): the model's name, type, notes and
  versions; the 3MF's printer, the models it was sliced from, notes, starred version, and every version's 3MF, G-code,
  preview, monument and slicer settings (so a version whose files were pruned comes back too). The other Farmhand
  brings them in, its files used where they are, with **Load all settings** or **Scan projects**. A 3MF comes
  in once its printer (by name) is there too: add it, or **Load all settings** (which brings the printers first). The Models page's scan never offers a
  file another Farmhand keeps, so it can't take one in and move it.
- **Scan projects** (beside **New project** on the Projects page) has three parts:
  - **Projects folder**, done as soon as it opens: every project folder in the
    project files folder that isn't a project here yet comes in, its files used where they are. One another Farmhand
    keeps comes back from its records; a folder you dropped in becomes a project named after it, its files sorted by
    kind (as below). One named like a project already here is left out.
    Another Farmhand's numbered folder (`1`, its files in `docs/`, `stl/`...) with no record in it yet is left out
    until that Farmhand writes one (update it), and a project that came in as its number before this is rebuilt
    from the record once it's there: named as it is there, with its files, pictures, notes, sub-components, counts
    and parts list (only this Farmhand's entries change, not the files).
  - **Another folder**: pick a folder your projects are in elsewhere on the NAS. Each folder inside it is listed with what it
    holds, and each one ticked becomes a project of the same name (one already in Farmhand is left out). Its files are
    copied in, sorted by kind: STL and OBJ files as the project's own STLs (the folders they're in become
    sub-components), 3MF files (for the printer they were sliced for, when that's a printer here), a G-code beside a 3MF
    of the same name as that 3MF's G-code, CAD files (STEP, IGES, Fusion, SolidWorks, OpenSCAD...), and everything else
    as documents. Hidden and system files are left out, and the originals stay where they are. A file that can't be
    brought in is named, and the rest still come in.
  - **Check projects**: looks at every file the projects keep and lists, project by project, any that went missing or
    were changed outside Farmhand, and any file in the project files folder that no project has on record. Nothing is
    changed.
- **Arranging documents and CAD files**: drag one by the grip at its start to where it should go (an amber line
  shows where it lands), or focus the grip and use the up and down arrow keys. The order is kept; a new upload goes
  at the end. A document is one line: its version, name and date on the left; its size, versions, **New version**,
  **Download** and trash can on the right, then the arrow that shows its older versions (they start folded away).
- **Picking several files** (documents, STLs, project-only 3MFs): each pick or drop adds to the ones already picked,
  so they can be gathered one at a time. They're listed under the drop box, each with a trash can to take it off
  before **Upload**.
- **Documents**: **Upload document** takes any file at all (a quote, drawings, instructions, photos, a
  spreadsheet...), one or several at once (each its own document, all with the same notes). Like CAD files, each keeps every version (**New version**, older ones behind the down
  arrow, each with its own notes), each can be downloaded or deleted, and they're deleted with the project. Documents
  other than pictures are listed as text, without a preview. Clicking a document's name (or a version's file name) opens
  it in a new tab: a PDF, picture or text file shows in the browser, anything else downloads. A web page or SVG opened
  that way is shown sandboxed, so nothing in it runs. They're kept in `<project files>/<project number>/docs/`.
- **Pictures among the documents** (PNG, JPG, GIF, WebP, BMP, AVIF, SVG) show a small picture at the start of their
  line. Clicking it, or the name, shows the picture large over the page, with its name, **Download** and a close
  button; with several pictures, the arrows (or the arrow keys, or a swipe on a phone) go through the project's
  pictures. Esc or a click outside the picture closes it. The list only fetches the small preview Farmhand saved
  beside each picture when it was uploaded or scanned (256 px), so a project full of big photos on a slow NAS stays
  quick; the full picture is fetched when it's opened, and the browser keeps it after that. An SVG is shown as itself
  (it has no saved preview), always as a picture, so nothing in it runs. A picture whose file is missing, or whose
  share isn't reachable, keeps its normal line, with *can't show the picture* on it. Ctrl-click still opens it in a
  new tab.
- **CAD files**: **Upload CAD** takes a CAD file of any kind (Fusion, STEP, IGES, SolidWorks, OpenSCAD...), with an
  optional note on what it is. Each CAD file keeps every version, like a 3MF: **New version** adds the next one, named
  `Bracket ver 1.f3d`, `Bracket ver 2.f3d`... (a "ver N" the uploaded name already has is replaced). The newest
  version shows; **Show N older versions** (the down arrow) shows the rest. Each version can be downloaded or deleted;
  deleting the only version deletes the CAD file, and deleting the project deletes its CAD files.
- **Previews**, drawn like an STL's: STEP and IGES files (and BREP) are turned into triangles and drawn; STL and OBJ
  files are drawn from their own triangles; a Fusion file (.f3d) shows the picture Fusion keeps inside it. Other kinds
  (SolidWorks, Inventor, OpenSCAD...) have no preview. Click a preview to open it full size. An upload
  waits at most 5 seconds for a STEP, IGES or BREP file's preview: one that takes longer is drawn after the file is
  saved, and shows the next time the project is opened. A very large file that takes over 90 seconds to draw goes
  without one. On an ARM computer (a Raspberry Pi, an ARM server) STEP,
  IGES and BREP files have no preview, since the tool that draws them isn't made for ARM.
- **Have / need**: each STL in a project (from Models or its own) and each BOM part shows how many the project has
  and how many it needs. An STL's is at the start of its heading, left of its name, and both numbers are changed right
  there (saved when you leave the box or press Enter). A BOM part's have is changed right there too, but its need only
  with its **Edit** button. The have is amber while it's short and green once there are enough. A new one starts at
  0 / 1.
- **STL files** come two ways:
  - **Add from Models** picks models already on the Models page (searchable; each is added at once; ones already in
    the project aren't offered). They show with
    an **In Models** tag, their newest version and its preview (older ones behind the down arrow). Each is the
    model in Models, not a copy: **New version** here uploads its next version, which shows on the Models page and in
    every project that uses it. **Open in Models** opens the model's page, and **Take
    out** takes it out of the project (it stays in Models). Deleting a model takes it out of every project.
    From the other side, a model's page has **Add to project** next to its newest version's **Download** (with how
    many projects it's in): it asks for **a project you have** (those it's already in are greyed out) or **a new
    project**, named there and then.
  - **Upload STL** takes one STL or OBJ file, several at once (pick or drop them together), or a whole folder of them
    (drop it, or **or choose a folder**), and asks **Also put them
    in Models?** (it has to be answered; the answer and the note go for all of them). **Yes**: each becomes a new model
    on the Models page, kept in the STL folder, which the project uses. **No**: each belongs to the project: kept in
    the project files folder with versions like a CAD file (**New version**, older ones behind the down arrow,
    Download, delete) and its preview, and deleted with the project. It has a purple **Project only** tag. Several
    files go up one after another; if one fails, the ones before it are kept and **Upload** carries on from that one.
- A project's STLs are shown as a **grid of tiles**: each with its newest version's preview, name, tag, version and
  date, and prints have / need, plus **Download**, **Move…**, **Versions** (the whole card: older versions, **New
  version**, **Open in Models**; clicking the preview does the same) and a trash can (an uploaded STL) or **X** to
  take a model out of the project.
- **Sub-components** organise a project's STLs (both kinds): each STL can be in one (**Body**, **Fins**...), or one
  inside another (**Body / Fins**). The STLs in none come first, then each sub-component by name, with how many STLs
  it has; click its name to fold it away.
  - Uploading a folder puts each file in the sub-component named by the folder it was in, below the one chosen: from
    `Shark/Fins/Fin left.stl`, *Fin left* goes in **Fins**, from `Shark/Body/Left/Gill.stl` in **Body / Left**, and
    files straight in `Shark` in none. Several folders or files dropped side by side go by their own folders. Before
    uploading, the dialog says which sub-components the files will go in.
  - **Move…** on an STL puts it in another: pick one of the project's sub-components, or type a new name (a `/` puts
    one inside another); left blank, it's in none. A sub-component is there while it has an STL in it.
  - **Moving several at once**: tick the box in an STL's top left corner (shift-click ticks every one between it and
    the last one ticked; a sub-component's own box ticks all of it). The bar above the tiles says **N selected**, with
    **Move to…** and **Clear**; its **Select all** ticks the STLs on view, not those of a folded-away sub-component.
    **Move to…** puts them in one of the project's sub-components, a new one typed, or **The project's top level**. An
    STL already there, or named like one already there ("Fin ver 1.stl" and "FIN ver 3.stl" are the same name), stays
    where it is and the dialog lists it with why; nothing is ever replaced. Only where they're shown changes: the files
    stay where they are on disk, so it's quick even when the project's files are on a slow share.
  - A model from Models is in a sub-component of this project only: in another project it can be somewhere else.
- **3MF files** work the same way, and the printer a 3MF is for always comes into the project with it:
  - **Add existing 3MF** picks 3MFs already in Farmhand (searchable by name, printer or STL; ones already in the project
    aren't offered). Each shows with **In Models**, its printer, its newest version (older ones behind the down arrow)
    with its G-code (Download, Send to the printer), **New version** (the 3MF's next version everywhere), **Open** (its
    printer's page) and **Take out** (the 3MF stays, and so does its printer in the project). Each 3MF's card on the
    Models and Printers pages also has **Add to project**, asking for a project you have or a new one.
  - **Upload 3MF** asks **Also put it in Models?** first. **Yes**: the usual 3MF upload (its STL, its printer read
    from the file), then the project uses it. **No**: it's the project's own (**Project only**, versioned, its preview
    the picture inside the 3MF), for a printer you pick (suggested from the file's printer profile). **No** takes
    several 3MFs at once: each goes to the printer it was sliced for when that's a printer here, and the printer you
    pick is for the rest (the dialog lists which goes where). **Yes** takes one at a time.
  - **G-code**, as on the Models page: **Upload G-code** (or **Replace G-code**) on a 3MF in the project gives its
    newest version a .gcode or .bgcode, shown under that version with **Download** and **Send to <printer>** (it asks
    first, since printing starts straight away, and is refused while the printer is busy). A project-only 3MF's
    G-code is kept next to it in the project files folder.
- **Printers** lists the printers the project uses (brought by its 3MFs, or **Add printer**), each with how many of
  the project's 3MFs are for it, **Open** (its page), **Mainsail** or **Fluidd** (or **PrusaLink** for a Prusa: its own page, inside
  Farmhand, with the arrow beside it for a new window) and **Remove**, which asks first (the printer and the 3MFs for it stay). Deleting a printer
  takes it out of every project.
- **BOM** (bill of materials): the parts the project needs that aren't printed, each with its name, have / need, a link
  to buy it (a **Buy** button that opens it in a new tab; `https://` is added if it's left off) and notes. Beside the
  heading:
  - **BOM Template** downloads "BOM Template.csv" to fill in (in Excel, Google Sheets...): columns Part, Need, Have, Link, Notes, a part
    a row (only Part is needed; a blank Need is 1 and a blank Have is 0; an older BOM's Quantity column counts as Need).
  - **Upload BOM** reads a filled-in CSV. When the BOM already has parts it asks whether to add to them or replace
    them. Every row is checked first: a file with mistakes changes nothing and says which rows ("Row 4: How many are
    needed must be a whole number."). Columns can be in any order; Excel's UTF-8 and older CSVs, and ";"-separated ones, are
    read too.
  - **Add part** adds one by hand; the pencil changes one, and the bin removes it (it asks first).
- Project files are kept in the **Project files** folder chosen on the Settings page (by default Farmhand's own
  storage), one folder per project: `<project files>/<project number>/cad/<CAD file number>/v<n>/` (and `stl/` and
  `threemf/` for its own STLs and 3MFs), each version's preview next to it. It works like the STL and 3MF folders: it can be on a NAS, gets the same safety check, and
  **Move them now** moves files into it when it changes.

**Printers** (see "Printers" below)
- Sortable by name, type, wired IP or wireless IP (remembered); add, edit and decommission. A decommissioned printer
  can be deleted (**Delete** on its page) once it has no 3MF files left; its print history, notes and maintenance go
  with it
- **Move under another printer** (on a printer's page) is for one that's really a preset of another: it becomes a
  printer profile of the printer you pick, with its 3MF files, notes and places in projects, and stops being a printer
  of its own. Farmhand first shows what moves and what's deleted. A printer with a print history, power readings,
  maintenance or config backups can't be moved this way, since those would be lost
- A **Mainsail**, **Fluidd** or **PrusaLink** button on each, showing the printer's own page inside Farmhand, and an arrow
  beside it opening it in a new window
- Each printer page: its details and notes, then its **Moonraker** (or **PrusaLink**), **Energy** and **Maintenance**
  sections, its 3MF files (with a search), its print history and its config **Backups** — each folds away
- **Moonraker (Klipper)**: connection, lifetime statistics, print history, energy, maintenance shared with
  Mainsail, and the 1500-hour service
- **PrusaLink (Prusa Core One, MK4, XL…)**: live status, sending a print, a print history Farmhand records,
  maintenance and the 1500-hour service. A Prusa printer can be connected through the farm's **Prusa Connect** server
  instead, with the Prusa Connect plugin (a third **Connection** choice; see "Plugins")

**Monitor** — every printer's camera on one screen: arranged by dragging, zoomable (see "Monitor")

**YouTube** — the cameras you choose sent live to YouTube, no OBS needed, by the YouTube Stream plugin: once it's added
on the Plugins page, YouTube is in the plugins part of the menu, below Appearance (see "Stream")

**Twitch** — the same for Twitch, by the Twitch Stream plugin, independent of YouTube (both can run at once): once
it's added, Twitch is in the menu right after YouTube (see "Stream")

**Stream control** — a plugin built into Farmhand, off until it's switched on on the Plugins page: one stream designed
in Farmhand that the YouTube and Twitch plugins both send out, with Go live and Stop for each or all at once, and a
schedule (see "Stream control")

**Power** — the whole farm's energy use (see "Power")

**Farm cost** — what the farm costs to run: filament and electricity, in total and per printer (see "Farm cost")

**Statistics** — what the printers did, week by week or month by month: utilization, how prints ended, printing time,
filament, and the most printed models and projects (see "Statistics")

**Reports** — the farm over one month, one year or any dates: Statistics, Farm cost and Power side by side, by
printer and by month, with a CSV or a PDF to download (see "Reports")

**Tools** — a list of websites you use around the farm, each opening in a new tab. **Add** puts a new one at the end
(an address without `https://` gets it added); each line has **Edit** and **Delete** at its end, and its handle on
the left drags it to another place. Each change is saved at once. The list is kept on the server
with the other settings, so every browser sees the same one. It starts out with Klipper guides and tools (the
Kalico documentation, the Esoterical USB and CANBus guides, TMC Autotune, Shake&Tune, A better print_start macro,
Klippy Detective, energy usage monitoring, go2rtc camera streaming, KIAUH, the Klipper, KlipperScreen and Mainsail
documentation, Moonraker Timelapse, Cartographer3D, and Farmhand's example plugin); change them like any other.

**Settings** — under the **Farmhand** heading: connecting a NAS (SMB or NFS) and choosing where STL, 3MF and project
files go (see "Network storage"), and where a copy of Farmhand's settings and records is kept. Then a heading for each
plugin, its name, with that plugin's own settings under it (such as where the YouTube plugin saves its stream pictures
and clips), as the plugin shows them; one that has none, is switched off or isn't answering says so.

## Versions

A newer file becomes a **new version** of the entry it replaces, shown **above** the older ones.
Farmhand recognises a re-upload the way you'd expect — by its **file name** — so the ordinary
upload buttons just work:

- **Upload STL** with a name that's already in the library asks whether it's a newer version
  of that model (the default) or a separate one. A new version can carry a short "what changed"
  note.
- **Upload 3MF**: if the printer the file was sliced for already has a 3MF with the **same file
  name**, the form offers "New version of …" (the default) — even before you've picked a model,
  and whichever model it belongs to. A re-sliced file under a *new* name is also offered as a
  new version of the model's entry on that printer. Say "A separate 3MF" if it really is a
  different file.
- Naming a **new STL folder** after one that already exists is flagged, with one click to use
  the existing folder instead.
- Every 3MF entry also has a **New version** button (model page and printer page), and the
  Model file card has one for the STL, for when the new file has a different name.

Notes:
- An entry is locked to its printer. A file sliced for a different printer is refused, with
  the reason, rather than quietly filed in the wrong place.
- Only the most recent versions keep their full files (the 3MF and G-code); older ones keep
  their parsed settings and preview — and anything flagged as a monument is kept in full.
- A new version is not a monument; the first one an entry ever had is.
- A 3MF version's name gets its version number: `Goldfish ver 2.3mf` (see "What's in it").

**What you see.** Versions run newest to oldest, top to bottom, whatever order the server
returns them in. Entries on a model page are grouped by printer, and under each printer the most
recently updated comes first; a printer's own page lists its entries newest first.

**Collapsing the versions.** Older versions start hidden: each entry shows its **most recent 3MF**, and a
**Show 3 older versions** / **Hide 3 older versions** button beside **New version** opens them. Clicking the
entry's header does the same. **Collapse all versions / Expand all versions** (beside *Upload 3MF*) does every
entry on the page at once, on both the model page and the printer page.
- Once you've opened or closed an entry that choice is **remembered in this browser** — across reloads, and
  between the model page and the printer page — even if the entry later gains versions.
- A version you've picked for compare stays picked while its entry is collapsed (the tray still
  lists it, and the entry keeps its highlight).

## G-code

- **Upload G-code** sits next to **Upload 3MF** (on the Models list and on a model's page). Pick the 3MF it was
  sliced from and drop in the `.gcode` or `.bgcode`: it goes with that 3MF's **newest version**, replacing a
  G-code that version already had. A G-code can also come with a 3MF when the 3MF is uploaded.
- It's named after its 3MF: `Goldfish ver 2.3mf` has `Goldfish ver 2.gcode`, whatever the slicer called it.
- Each version that has one shows it on a line under the version, with **Download** and **Send to
  &lt;printer&gt;** (the printer the 3MF was sliced for).
- **Sending** asks first (it starts printing straight away), then:
  - a **PrusaLink** printer gets the file on its USB drive and starts it; the print is added to its history
    at once
  - a **Klipper/Moonraker** printer gets it uploaded through Moonraker and started. A `.bgcode` (Prusa's binary
    G-code) is refused for it, saying to slice a plain `.gcode`.
  - A printer that's busy (printing, paused, waiting for someone) is refused and sent nothing.

## Printers

The **Printers** list sorts by **Name**, **Type**, **Wired IP** or **Wireless IP**: click a heading's arrow, and
again to reverse it (IPs sort as numbers; printers without that IP go last). The choice is remembered in this
browser. Its **Mainsail**, **Fluidd** or **PrusaLink** button shows the printer's own page inside Farmhand (see "A printer's
own page inside Farmhand" below), and the arrow beside it opens it in a new window. A printer with notes
has a note icon, and one whose 1500-hour service is due says so. Each printer page has its details
and notes, then sections that each fold away: **Moonraker** (or **PrusaLink** for a Prusa; folded, it still shows
whether the printer is connected or printing), **Energy** (Moonraker printers only) and **Maintenance** (folded, it
still shows how many are due), which start open; then its **3MF files** (with a search box — every word must match a file name, a model, the slicer or the
notes, or a printer profile), its **print history** and its **Backups** (Klipper printers' config, see below), which
start folded.

**Printer profiles.** In PrusaSlicer (and its BOSS edition) the Printers tab lists each physical printer with its
printer presets under it, for example a 0.4 and a 0.6 nozzle. Farmhand calls those presets the printer's **sub
printers**. Each 3MF says which one it was sliced with. When you upload one (a new 3MF or a new version), the
**Printer profile** box shows Farmhand's guess: the printer profile that preset's 3MFs went to before, else the one called
that, else a new one named after it. Change it to another of the printer's printer profiles, or **Create a new sub
printer…** with any name; Farmhand remembers the choice, so the next 3MF with that preset is guessed to go there
too (renaming a printer profile does the same for its old name). Each 3MF version shows its printer profile under its note. 3MFs uploaded before this are linked once when Farmhand starts.
On the printer page, **Printer profiles** lists them with how many 3MF files use each: click that count to show only
those 3MF files. **Add printer profile** adds one by hand, the pencil renames one (its 3MF files stay linked), the copy
button makes a new one with the same printer settings and parts, named "<its name> - copy" to start with (change it
before you press **Copy**; "- copy 2" and so on when that name's taken; its 3MF files and the default stay with the
original). The copy's **Printer Settings** show the original's, as its newest 3MF had them, "copied from" it, until a 3MF
sliced with the copy itself is uploaded; changing or removing the original later leaves the copy's as they were. The
bin removes one (its 3MF files stay, with no printer profile). The star makes one the printer's **default** (marked "default"
in orange; click the star again for none): every 3MF uploaded to that printer then starts on it instead of Farmhand's
guess, and can still be changed on the upload. They're kept in the settings copy on the NAS too.

Click a printer profile's **name** to open its **Printer Settings**, laid out like PrusaSlicer BOSS edition's Printer
Settings tab (General, Custom G-code, Machine limits, Extruder 1…, Notes, Dependencies). They're read from the newest
3MF sliced with it, or another picked under **Settings from**, and can't be changed here. The last page, **Printer
parts**, is Farmhand's own: write down the parts fitted to that printer profile (the part, its make, its model, when it was
installed, a note). Every part on the page can be typed into at once: change any of them, add others with **Add
part**, remove some with the bin, then **Save**, next to Add part, to keep the whole list in one go (nothing is
kept until then, and a part added and left empty is dropped). Close the window with changes not saved and Farmhand
asks whether to **Save** them, close and lose them (**Don't save**), or **Keep editing**. Every new printer profile starts
with **Toolhead, Hotend, Nozzle, Extruder, Gantry** and **XY motor** listed, ready to fill in. The default parts'
names can't be changed (their make, model, date and note can, and they can be removed); a part you added can be
renamed.

Each part has an **Add to name** tick box (all the default parts but the XY motor start ticked). The ticked parts'
models make a name: the printer's name without spaces, then each model in list order, with spaces turned into
underscores, for example `VT1190_Stealthburner_Rapido_UHF_0.5_WC_Galileo_2`. A part with no model yet is left out,
and the Gantry is only added when its make or model says AWD, 4WD or quad. The page shows the name as it stands. When
you close the Printer Settings window after saving changes to its parts, Farmhand asks whether to rename the printer profile to
it (only if it's different). Rename the preset in PrusaSlicer to match, or 3MFs sliced with the old name will add a
printer profile by the old name again. Parts are kept in the settings copy on the NAS as well.

**Connection.** In **Add printer** or **Edit**, choose **Mainsail or Fluidd (Moonraker / Klipper)** or **PrusaLink
(Prusa Core One, MK4, XL…)**. Whether a Klipper printer runs Mainsail or Fluidd isn't asked: Farmhand reads the
title of the page on its port 80 at each sync (and when the Printers page has it open, every 15 minutes), and its
buttons, links and wording follow. It counts as Mainsail until that page has been read. A printer on both a cable and Wi-Fi answers at both its IPs: give its **Wired IP**
and **Wireless IP** and leave the address below blank, and everything Farmhand does with it goes over the cable, and
over Wi-Fi only when the wired IP can't be reached: its status, prints, history and maintenance, its cameras on
**Monitor** (and in Mainsail, a camera written out with the printer's wired IP is moved to its Wi-Fi one too), and its
**Mainsail** / **Fluidd** / **PrusaLink** button. Farmhand remembers which IP answered, so a dead one isn't waited on each time, and
after two minutes on Wi-Fi it tries the cable first again, so it's back on the cable soon after it's plugged back in.
It only switches when a request never got through: one the printer took and then went quiet on is never sent twice,
so a print can't start twice. An address typed in is the only one used. (A Prusa's Buddy3D camera has one IP of its
own, so it has nothing to switch to.)
- Moonraker: the address defaults to port 7125 of the printer's IP; an API key is only needed if Moonraker asks
  for one.
- PrusaLink: the address defaults to the printer's IP. The username is usually `maker`, and the password is shown on the printer (Settings › Network › PrusaLink). **Show** beside the password box shows it, the saved one too on a printer's Edit page. A **Buddy3D camera IP** can be given too (see "Monitor").
API keys and passwords are stored as-is (they're needed for every call). A printer's are written to its file in the
copy on the NAS, so keep that folder private; a share's password never is. A saved PrusaLink password is sent to the
browser only when **Show** asks for it; a Moonraker API key never is.

### A printer's own page inside Farmhand

The **Mainsail**, **Fluidd** or **PrusaLink** button (on the Printers list, a printer's page and its Moonraker or
PrusaLink section, a project's printers, and a camera's corner on **Monitor**) shows the printer's own web page inside
Farmhand, filling the page under the top bar: the path reads *Printers / VT 1190 / Mainsail*, and clicking the
printer's name goes back to its page. A printer connected through Prusa Connect shows its page there instead. Above it
are the page's address, **Reload**, and **Open in new window**, which is always there; the arrow beside each button
opens it in a new window straight away.

When it can't be shown there:
- **The printer refuses to be shown inside another page** (its web server sends X-Frame-Options or a Content Security
  Policy saying so): the browser shows its own error, or nothing, in the frame. The browser doesn't tell Farmhand
  when this happens, so the line above the frame always says to use **Open in new window** if the page stays blank or
  shows an error.
- **It doesn't load** (the printer is off or starting up, or not on this network): after 20 seconds the page says so,
  with **Open in new window** and **Try again**. If something comes back later
  (the printer's page, or the browser's own page saying it can't reach it: Farmhand can't tell which), **Show what
  came back** shows it.
- **Farmhand is open over https:// and the printer is on plain http://** (behind a reverse proxy with a certificate,
  for example): browsers refuse to show a plain page inside a secure one, so Farmhand says so straight away and offers
  **Open in new window** instead. Open Farmhand over http:// on the LAN, or give the printer an https:// address, to
  see it inside.

### Moonraker (Klipper) printers

- **Moonraker:** whether Klipper is ready, the printer's lifetime totals, and **Mainsail** (or **Fluidd**: inside
  Farmhand, or in a new window with the arrow). **Sync now** copies the latest print history; Farmhand also syncs every printer by itself every
  15 minutes, so nobody has to open its page.
- **The print running now:** while the printer is printing or paused, its file, a progress bar, the time
  printed and the time left, as Mainsail shows them (progress through the file; time left estimated from it). The
  page looks every 10 seconds while it's open, and syncs the history when a print starts or ends.
- **Print history:** Farmhand's own copy (kept even if the printer forgets it), searchable and filterable by
  completed / failed / cancelled, with each print's energy if the printer has a power meter.
  **Filament** is shown in grams: the length the printer used, turned into grams with the filament's diameter and
  density (below), or else with the slicer's own grams-per-metre estimate from the G-code. Hover it for the length;
  a print with neither shows its length in metres.
  **Filament cost:** the filament the printer says it used (what Mainsail shows as "Filament used"), turned into
  grams with the filament's diameter and density, times its price per kg (`filament_cost` in the slicer's filament
  profile, taken to be in $). Those come from the printed G-code itself: on each sync
  Farmhand reads the settings block at the end of G-codes it hasn't read yet (only that part of the file, a few
  files per sync, each file once). For a G-code that's no longer on the printer, they come from the 3MF on this
  printer with the printed file's name (PrusaSlicer's own "name-printer-filament" G-code names count, and spaces
  and underscores are treated as the same): the exact version for a G-code Farmhand sent ("Frog ver 2"),
  otherwise the version there was when the print started. Hover a cost to see where it came from; "—" means no
  price was found (yet).
  **Energy cost:** the print's energy at the average cost per kWh filled in on the **Power** page ("—" when the
  printer has no power meter, or no price is filled in). **Total cost:** filament cost + energy cost; the
  filament cost alone when there's no energy cost, and "—" when there's no filament cost.
- **Energy:** from a Moonraker `[sensor]` with an energy value (e.g. a smart plug): the whole printer
  (idle included, from meter readings Farmhand takes) and each print's own energy, **by month or by year**,
  each with its cost: **Prints cost** and **Electrical cost** (whole printer), each month at its price per kWh from
  the **Power** page, a year being its months added up.
- **Maintenance:** kept in Moonraker's own database in Mainsail's format, so Mainsail shows the same list (Fluidd
  has no maintenance list of its own, so on a Fluidd printer it shows only in Farmhand).
  Reminders by print time, filament and/or days, once or repeating; **Done** closes one (a repeating one starts
  its next round). Each item says when it was added (date and time) and at how many of the printer's print
  hours; a done one also says when it was done, at how many print hours, and how many it printed in between.
- **Backups:** below the print history. Each backup holds every file in the printer's config folder (printer.cfg,
  moonraker.conf, macros, includes...) and what its Moonraker keeps in its database (the whole print history and
  totals, Mainsail's settings, maintenance...), read from Moonraker with nothing installed on the printer. They're
  kept in the printer backups folder, `<folder>/<printer>/<date_time>/`: by default **backup** in the Farmhand folder
  (the one above the STL folder, beside farm-cost and farmhand-configs, so on the NAS once a save location is set);
  to keep them somewhere else, press **Change…** beside it on the **Settings** page, like the other folders. The
  newest **10** per printer are kept and the oldest is deleted when an 11th is taken. **Back up now** takes one; every printer is also backed up on its own every 30 days (change it in the
  section; 0 = never), never while it's printing. Each backup says what changed since the one before; open it to
  view any file, see its changes, download it, or download the whole backup as a zip. **Restore** puts the whole
  backup back on the printer: it first shows what it would change (read from the printer, nothing written), then puts
  back every config file that differs and every Moonraker setting that differs (Mainsail's settings, maintenance...).
  Nothing is deleted: files added since stay. Read-only files (mainsail.cfg, a link into Mainsail's own
  mainsail-config package) are written where they really are over SSH, the link staying (Mainsail's Update Manager then
  shows mainsail-config as modified); without SSH they're left as they are.
  **Moonraker's database, over SSH:** Moonraker won't hand its database file out over the network, so Farmhand copies
  it over SSH. **Set up SSH** in the section shows Farmhand's own key and the one command to add it on the printer's Pi
  (no password is ever stored), and **Test SSH** checks it (once it works, a green **Tested** shows beside the button, until a test or a backup can't log in). Then each backup also holds `moonraker-database/moonraker-sql.db`
  (Moonraker makes a safe copy, Farmhand fetches it and removes it from the Pi), and **Database** on a backup puts
  Moonraker's whole database back as it was (print history, Mainsail's settings, maintenance): Farmhand sends the copy
  and Moonraker restores it, then restarts itself. Without SSH, backups go ahead without that file. The database holds
  Moonraker's own logins and API keys, so keep the backup folder private. **Put back** beside a file does
  the same for one config file. Neither runs while the printer is printing; each first takes a backup of how things
  are, so it can be undone by restoring that one; and Klipper only reads its config after a restart, which is left to
  you (Restart in Mainsail). Klipper's dated
  `printer-*.cfg` copies, `.bak`/`.bkp`/temporary files, CSVs, zips and other archives, pictures, ShakeTune results and files over 5 MB are left
  out. PrusaLink printers have no config folder to back up.

### PrusaLink printers (Prusa Core One…)

- **Live status:** printing / idle / error, nozzle and bed temperatures, the running print's file, progress,
  time printed and time left. The page looks every 10 seconds while it's open.
- **Send a print:** a sliced `.bgcode`/`.gcode` from your computer, onto the printer's USB drive, started
  straight away (asked first; refused while the printer is busy). G-code kept with a 3MF can be sent the same
  way (see "G-code").
- **Print history:** PrusaLink keeps none, so Farmhand records each print while it runs — every minute in the
  background, and every few seconds while the page is open. A print that starts and ends between two looks is
  missed; one whose end wasn't seen is recorded as completed if it was last seen at 99 % or more, else as
  unknown. The printer's total print time is what Farmhand has recorded.
- **Filament and filament cost, estimated:** PrusaLink doesn't say how much filament a print uses, so Farmhand
  estimates it from the slicer. It finds the 3MF on this printer that the printed file was sliced from: the version
  whose stored G-code has the printed file's name, or else one whose name matches (PrusaSlicer's Core One names such
  as `Sloth_0.4n_0.16mm_PLA_COREONE_8h59m.bgcode` count). If more than one version matches, it uses the newest one
  uploaded before the print started. It reads the slicer's **filament used** from that version's stored G-code
  (once per print; nothing more is asked of the printer). A completed print gets all of it, and a print that
  stopped part way gets the share it reached. For an older print that didn't record how far it got, the share is its
  print time out of the time the printer expected. The print is then weighed and costed from that 3MF, as above.
  These figures show as **≈ … estimated** in the print history and on the Farm cost page. A print has no filament
  figure when no 3MF matches, when the matching 3MF has no G-code kept, or when the kept G-code is a different
  slicing (e.g. `…_3h0m` printed but `…_8h59m` kept). A 3MF added later is picked up at the next look.
  When no 3MF has a figure, Farmhand reads the slicer's **filament used** from the printed file itself, through
  PrusaLink (read only, once per file, only for a print it is following), and estimates from that the same way.
- **Maintenance:** kept in Farmhand (PrusaLink has nowhere to keep it), counted against the recorded print
  time. No filament reminders: PrusaLink doesn't report filament use.

### The 1500-hour service

Every printer has a service reminder kept in Farmhand: due once 1500 print hours have been added since the
count started (the first sync) or since it was last marked **Done**; **Last done** gives the date and time, the
printer's print hours then, and how many hours that service came after. It has its own notes, and can be turned off
for a printer.

While any printer's service is due, the middle of the top bar on every page says **Maintenance Required on Printer(s):** followed
by their names, separated by commas (below the page's path on a phone). Click a name to open that printer; marking
its service **Done** takes it off the list. Printers it's turned off for, and decommissioned ones, aren't listed. The
list is checked again every five minutes while the page is open.

## Monitor

**Monitor** (in the left-hand menu) shows every printer's camera on one screen.

- **Which cameras:** a Klipper printer's cameras are the ones set up in Mainsail (Settings › Webcams) or Fluidd
  (Settings › Cameras): both keep them in Moonraker. They're played
  the way Mainsail plays them (MJPEG, WebRTC through go2rtc or camera-streamer, snapshots at the frame rate set
  there). A camera-streamer WebRTC camera is set up through Farmhand, so one whose printer won't take that from
  another page (a Snapmaker U1's) plays too; its video still comes straight from the printer. A Prusa's **Buddy3D
  camera** is added by its IP, and a Klipper printer's camera can be given by its RTSP address instead (both below). Printers without a camera are listed
  underneath; point at a name to see why.
- **Moved to go2rtc, found by itself:** a printer whose Crowsnest is stopped (as Moonraker reports it) while go2rtc runs
  on it (port 1984) has its camera played from go2rtc, with nothing to change in Mainsail. The camera keeps the
  name, rotation and flips Mainsail gives it, so the Monitor layout and the YouTube Stream plugin's squares keep
  finding it. A go2rtc stream named like the camera is taken first, the rest in order; a printer with no camera in
  Mainsail gets one per go2rtc stream. While Crowsnest runs, Mainsail's cameras are used as they are. The corner says
  *go2rtc (found)* for such a camera; setting it up in Mainsail as WebRTC (go2rtc) works too, and is what other
  programs reading Mainsail's cameras see.
- **Same-size tiles** that fill the window and resize with it. A camera of another shape sits in its tile with
  black bars. Click a camera to see it on its own, filling the window; click again (or **Esc**) to go back.
- **Arranging:** drag a camera onto another to move it there, then **Save layout**. The order is kept on the
  server, so every browser shows the same. **Discard** goes back to the saved order; leaving the page with an
  unsaved layout asks first.
- **Leaving a camera off:** a printer with two or more cameras gets a tick box for each under the grid
  (*Cameras shown*). Untick one to leave it off the wall, then **Save layout**; tick it again to bring it back where it
  was. Each printer keeps at least one camera on the wall.
- **Zoom:** scroll over a camera to zoom in toward the pointer, drag a zoomed camera to look around, and click
  the badge in its corner (e.g. *2.6× ✕*) to see the whole picture again. **Max zoom** (2× to 8×, beside Save
  layout) limits how far, for everyone. Zoom only enlarges the picture the camera sends, so it gets softer the
  further in you go.
- **Picture-in-picture:** the button in a camera's top left corner floats it in a small window that stays on top
  of every other window, for any kind of camera; its tile says so while it's out there. Click the button again,
  or close the small window, to bring it back. Chrome and Edge only (Firefox and Safari don't show the button).
- **Mainsail / Fluidd / PrusaLink:** the button in a camera's bottom right corner shows its printer's own web page
  inside Farmhand, and the arrow beside it opens it in a new window: Mainsail or Fluidd, or PrusaLink for a Prusa reached that way. The bottom left corner names the printer as it's named
  in Printers.
- **Resync** asks every printer for its cameras again and connects to each anew: for a frozen picture, or after
  changing a camera in Mainsail.
- **On a phone or tablet:** one camera per row; tap one to see it on its own, tap again to go back. Dragging and
  scroll-to-zoom need a mouse, so the layout is arranged (and Max zoom chosen) from a computer.
- **Board:** the top right corner names the computer a Klipper printer runs on, as the printer itself reports it:
  *Pi 4*, *CM4*, *Pi 5*... Point at it for the full model and its memory. A Prusa's camera says *Prusa*.
- **What the camera sends:** in the top left corner, beside the picture-in-picture button, each camera says what it runs on and what it is sending right now, e.g.
  *go2rtc · 1280×720 · 15 fps*: **Crowsnest** (its ustreamer's own report of what it captures, asked every 3 seconds),
  **go2rtc** or **camera-streamer** (WebRTC) and **Buddy3D RTSP** (measured in your browser from the video itself: its
  size, and the frames arriving each second), or **MJPEG** / **Snapshots** for other cameras (size, and for snapshots
  how many arrive each second). These are measured, not the settings in Mainsail, and a value that can't be read yet is
  left out. Point at it to see where the numbers come from.
- **Progress:** while a printer is printing, left of the board shows how far along the print is (*42%*, or
  *Paused 42%*), as Mainsail or the Prusa itself shows it. It updates by itself every 5 seconds as the print goes on; point at it for the file.
- **Fast start:** each printer's cameras show as soon as that printer answers, so one that's switched off doesn't
  hold up the rest. Your browser also remembers each printer's cameras from last time, so they start connecting the
  moment Monitor opens, and change only if a printer now has different ones.

### A Prusa's Buddy3D camera

The Buddy3D only streams over RTSP (`rtsp://<camera IP>/live`), which browsers can't play, so Farmhand passes it
through **go2rtc** (its fourth container), and the page reaches that through the web page's own address.
1. In the **Prusa app**, turn on local streaming for the camera (camera firmware 3.1.0 or newer).
2. In Farmhand, open the printer's **Edit** (its connection set to **PrusaLink**) and put the camera's IP in
   **Buddy3D camera IP**, e.g. `192.168.10.131`. A whole `rtsp://…` address works too, for another RTSP camera.
3. Open **Monitor** (or press **Resync**).

Anyone on your network can watch a Buddy3D's stream: the camera itself has no password on it, and nor has go2rtc's
RTSP on port 8554, where the stream plugins read Farmhand's relayed cameras. Farmhand's web page only passes through
its own camera streams, never the rest of go2rtc.

### A Klipper printer's camera over RTSP (a Snapmaker U1's)

A Klipper printer's camera that offers RTSP can be played through Farmhand's go2rtc too, in place of the first camera
set up in Mainsail (keeping its name and turn). The printer then sends its video once, to Farmhand, however many pages
show it: for a camera that takes few viewers, or a printer on a busy Wi-Fi link. A Snapmaker U1 on the extended firmware
takes 4 WebRTC viewers, and its Wi-Fi struggles with several 1080p streams.
1. Turn RTSP on at the printer (the U1's firmware-config page, Camera section). The U1's internal camera is then at
   `rtsp://<printer IP>:8554/stream`.
2. In Farmhand, open the printer's **Edit** and put that address in **Camera RTSP address**.
3. Open **Monitor** (or press **Resync**). Stream plugins read it from Farmhand's go2rtc too (port 8554 on Farmhand's
   address), so the printer still sends it only once.

Farmhand's go2rtc reads such a camera with ffmpeg piping it in (the video copied as it comes, not re-encoded): go2rtc's own RTSP
reader gets only a few seconds at a time from the U1's camera server, though the stream itself is steady.

### Which IP a printer's camera is reached at

A printer with both a wired and a wireless IP has a **Camera** switch on its **Edit** form, under the two IPs: **Wired**
on the left, **Wireless** on the right. A side whose IP isn't filled in is greyed out and can't be chosen. Not chosen, it
shows Wired (or the one IP there), and the cameras follow the IP the printer answers at: the cable, or its Wi-Fi while
the cable is out. Choosing a side keeps every camera there: Mainsail's cameras, its own go2rtc, and its Camera RTSP
address when that is on one of its IPs. Monitor, Stream control and the stream plugins all get the camera on that IP.

## Stream

Streaming the printers' cameras live to **YouTube Live** is the **Stream plugin**'s job
([FarmHand - YouTube Plugin](https://github.com/The-Original-Reth/farmhand-youtube-plugin), a repository of its own): the grid of cameras, cards, slideshows and music, taking turns, the
YouTube sign-in or a pasted stream key, and the NVIDIA card. It runs in a Docker container of its own, on this machine
or another one, so a Farmhand update, restart or crash never stops the stream. Farmhand itself no longer has a Stream
page of its own and runs no ffmpeg.

To set it up, open **Plugins** and unfold **Run a plugin in its own container**, choose **Stream**, and follow the
steps: its folder, its docker-compose file (Copy, Download, or the `curl` line that fetches it), its port, and its
`stream.env`. Once the plugin is added, **Stream** appears in the plugins part of the menu (below Appearance, after Stream control) and opens the
plugin's page; an old `/stream` bookmark opens it too.

A Farmhand that had its own Stream page keeps what that page had saved (its settings and layouts, the stream key and
the YouTube sign-in) in its database, untouched. The first time the Stream plugin starts with the `stream:migrate`
permission, it takes a copy of all that once, so nothing needs setting up again (see "Plugins"). The pictures,
slideshows and music stay in the stream folder on the NAS: give the plugin's container that same folder.

Streaming to **Twitch** is a separate plugin, **Twitch Stream**
([farmhand-twitch-plugin](https://github.com/The-Original-Reth/farmhand-twitch-plugin), a repository of its own): the
same grid of cameras, cards, slideshows and music, with its own layout, cameras, pictures, music and Twitch stream key,
so the two never get in each other's way and can run on the same machine at once (Twitch on port 8081, YouTube on
8080). Under **Run a plugin in its own container**, choose **Twitch Stream** for its steps (`/opt/farmhand-twitch`,
`twitch.env`). Once it's added, **Twitch** is in the menu right after YouTube.

### Stream control

**Stream control** is a plugin built into Farmhand itself (not a container added by address): one stream designed in
Farmhand, which the YouTube and Twitch stream plugins each send to their own site. It's off until it's switched on: on
the **Plugins** page its card (marked "built into Farmhand") has an on/off slider. Switched on, **Stream
control** is first in the plugins part of the menu (below Appearance), level with YouTube, Twitch and the other plugins; switched off, its page and menu entry are hidden (YouTube and Twitch stay where they are), the schedule rests,
and what it saved is kept for when it's switched on again.

Its page is the stream plugins' own editor, moved into Farmhand:

- **The stream**: the grid of squares (1×1 to 5×5), each a camera, a card (its colour, a picture or a slideshow, and
  words, with more pictures and pieces of text placed on it) or nothing; the whole grid or taking turns; the size
  (720p, 1080p or 2K), border, background, the words' font and colour, each printer's name and print on its camera
  (on every camera, or on those whose square's editor ticks it; low on the left, or dragged onto the picture there), and pieces of text written over a camera (Add text in its square's editor: each dragged into place, with its own size,
  font, colour and dark band, shown whenever that camera is, in the grid or on its own turn);
  the music (its volume and shuffling, and which music folders play: Stream control's own, YouTube's own, Twitch's own,
  any or all at once, a stream's tracks played from its own folder, never copied); the holding screen; and saved layouts to switch between. The preview
  plays it in the browser; **Save** saves what was changed on the page, and each stream plugin following it picks the
  change up itself. If the design, the saved layouts or the schedule were saved from another tab (or by someone else)
  since the page loaded them, nothing is overwritten: the page says so and offers **Reload** (changes not saved yet
  stay, except ones to something the other save changed). The music's **Back**, **Play/Pause** and **Next** work on the music going out while a stream is live (the track and time
  shown as "On the stream", and with **Autoplay music** the page plays along with it); not live, they play the tracks
  in the browser.
- **Title, description and delay**: what each site shows with the stream, and how long each plugin holds the stream
  before its site gets it. What only one site has (its stream key, sign-in, YouTube privacy or Twitch category) stays on
  that plugin's own page.
- **Streams**: each stream plugin added to Farmhand (one whose manifest says it can be started from here, and the
  YouTube and Twitch plugins as they are now), with how its stream is doing, **Go live** and **Stop**, and **Go live
  everywhere** / **Stop all**. Each has a tick box: Stream control brings in only the streams ticked (all of them until
  any is unticked). A ticked one sends Stream control's layout in place of its own (its own is kept, and comes back
  when it's unticked or Stream control is switched off), and its own page says **"Controlled by Stream control"**
  where its layout editor was. One left out keeps its own layout, and goes live and stops only from its own page: Go
  live everywhere, Stop all and the schedule pass it over. The YouTube and Twitch plugins as they are now go live and
  stop from here but still send their own layout (the page says they need an update), and a plugin that wasn't
  granted `stream:read` says so. **Copy layout** takes one stream's own layout (as set on its own page) and makes it
  Stream control's, so every stream brought in shows it: the pictures and slideshows it uses are copied into the stream
  folder (not its music tracks). It changes only Stream control's layout: YouTube's and Twitch's own layouts are never
  overwritten. Under each stream's name: its **<site> settings** button (its stream key, sign-in and the rest, in its
  own settings window), the links its own page has (YouTube: Watch, and Chat and analytics in YouTube Studio; Twitch:
  Watch, Chat, Stream Manager, Analytics), how many are watching (YouTube), and while it's live which cameras are live
  or down.
- **Clips**: as on the YouTube and Twitch plugins' own pages, of the one stream designed here. Choose what to
  **Clip**: **Stream** saves the last stretch of what went out at once (go live first), or a printer's camera records
  the next stretch from it in the background (the panel counts it down and says how it ended). Type the length,
  1 second to 5 minutes. Every stream sends the same picture, so Farmhand has one stream plugin take the clip: a live
  one (the one holding the most footage), else the first one brought in. A line says which, and its clips folder
  (YouTube's "YouTube clips" in its save location); that plugin keeps the clip and the length, and its newest clips
  are listed to download.
- **Schedule**: times on the days chosen when all the streams, or only some, go live and stop by themselves, in the
  farm's time zone (a stop earlier than its start is the next morning's). Farmhand has to be running then: a time it
  misses isn't done late.

Its pictures, slideshows and music are files in Farmhand's **stream folder**: `stream` beside the STL folder (beside
`farm-cost`), so on the NAS when the STL folder is. Uploaded on the page, or copied in by hand and found with **Scan
folder**, laid out as a stream plugin's own stream folder (`images/`, `slideshows/<name>/`, `music/`). Files copied
in by hand also show up without **Scan folder**, within about a minute (that's how often Farmhand looks at the folder on
the NAS; the stream plugins asking for the design every few seconds never make it look more often). **Open folder** shows it
as Windows reaches it (`\\server\share\...\stream`) when it's on a share Farmhand mounts, to paste into File Explorer. The design,
saved layouts and schedule are in the settings copy, and Load all puts them back on a Farmhand that has none of its own.

A stream plugin sends this stream only once it supports Stream control (it reads the design through the plugin API's
`stream:read` permission, and says where Farmhand starts and stops it): see "Stream control" in
[docs/plugins.md](docs/plugins.md).

## Power

**Power** (in the sidebar, under Storage) is the whole farm's energy use: every printer's power meter and print
energy (the same figures as each printer's Energy section), added up.
- **By month / By year**, a row per month or year: a bar split by printer (each in its own colour; hover for
  each one's kWh), the farm's print energy and its total.
- **Look at any month or year:** click its row, or use the **‹ ›** arrows and the list at the top. The tiles and
  the **By printer** table follow it: the whole farm's use, print energy and number of prints, and for each
  printer its meter reading, its use, its share of the farm's, and its print energy.
- "≥" marks a period in which a meter's readings began part-way through. Printers with no figures say why
  (e.g. PrusaLink doesn't report energy). Retired printers aren't counted.
- **Average cost** beside the heading: what a kWh of electricity costs you on average, in $. It's saved as you
  type (a number from 0 to 100, up to 5 decimal places, more are rounded; empty clears it) and kept with the other
  settings, so the settings copy on the network folder has it too. "Saving…" / "Saved" beside the box says when a
  typed price has been stored. The first price set counts for every month, past ones included. A price set later
  counts from the month it's set in on: earlier months keep the price they had, so changing it never changes a
  past month's cost.
- **$ / kWh** in each month's row (By month): the price that month is costed at. Empty, it shows the average cost
  that counted then; type a price to give that month its own (its box turns teal), empty it to go back. A year's
  row shows its months' price, or "varies"; a year is its months added up, so it's changed month by month.
- The **electrical cost** tile and the **Electrical cost** columns are each month's use at that month's price: the
  whole farm's, and in **By printer** each printer's own; a year adds up its months ("—" until a price is filled
  in). In each printer's **Print history**, a print's **Energy cost** uses the price of the month it started in.

## Farm cost

**Farm cost** (in the sidebar, after Power) adds up what the farm costs to run, **by month** or **by year** (pick
a month or year with the **‹ ›** arrows or the list):
- Tiles for the whole farm: **filament used** (grams), **filament cost**, **electricity used** (kWh),
  **electricity cost** and **total cost** (filament + electricity).
- **By printer**: each printer's prints, filament, filament cost, electricity, electricity cost and total, with a
  **Whole farm** row at the bottom. **Drag a printer** onto another to move it there (or **Alt+↑ / Alt+↓** on one);
  the order is kept on the server for every browser, and the monthly records list the printers the same way.
  **Click a printer** to see its figures for the month shown **day by day**, or for
  the year shown **month by month** (click it again or **Close** to hide them; they follow the month or year you
  pick). **Download CSV** saves the printer table (for the month or year shown) as a file to open in Excel, named
  after it: `farmhand - farm cost - nov 2026.csv` or `farmhand - farm cost - year 2026.csv`. Plain numbers in grams,
  kWh and $, blank where the page shows "—".
- Filament: every print in the printers' histories that used filament, in the month it started, weighed and costed
  as in its print history row. Prints with no known weight or price are left out of those figures (hover to see
  how many). A PrusaLink printer's filament is the slicer's estimate (see "PrusaLink printers"), so figures that
  include it show **≈** and **estimated**, or **partly estimated** when they also include measured prints. The CSV
  has a **Prints with estimated filament** column.
- Electricity: each printer's power meter, idle time included, at each month's price per kWh from the **Power**
  page. Retired printers aren't counted.
- **Monthly records:** when a month ends, its table is saved on the server as a CSV (the same as **Download CSV**
  for that month, e.g. `farmhand - farm cost - oct 2026.csv`) in the farm cost folder: by default a **farm cost**
  folder in the folder above the STL / OBJ / STEP folder, or one chosen in **Settings** (**Farm cost records** →
  **Change…**, **Use default** to go back; records already saved stay where they are). Each month is saved once and never replaced. Farmhand looks every hour, so a month that
  ended while it was off is saved once it's back; and only while the model folder is available, so nothing is
  written to the local disk under a network share that isn't mounted (the page says so, and it's tried again the
  next hour). Months end in the farm's time zone, which the browser tells the server.

## Statistics

**Statistics** (in the sidebar, after Farm cost) adds up Farmhand's copy of the print histories for the last 12
weeks (**By week**, Monday to Sunday) or 12 months (**By month**), in the browser's time zone. It records nothing new:
it's worked out from the prints Farmhand already keeps.
- Tiles: **prints started**, the share **completed**, **printing time**, **utilization**, and the **filament** used
  (length, and weight where it's known).
- **Prints by outcome**: a bar per week or month, stacked as completed, failed (hatched), cancelled, outcome not
  known (an outline) and still printing, in the week or month each print started. Hover a bar for its figures.
- **The farm's utilization**: printing time (pauses left out) as a share of every active printer's time. A print
  that runs across the end of a week or month is shared between them; the current one counts the time gone so far.
- **By printer**: each printer's utilization in every period (small bars), then its utilization, printing time,
  prints and completed / failed / cancelled rates.
- **Most printed models** and **projects** (the top 10).
- **Click a bar** to look at only that week or month: the tiles, the printer table and the most printed lists follow
  it (click it again, or **Show all**, to go back).

What it can't know, it says rather than guesses:
- Rates are out of the prints that ended as completed, failed or cancelled. Failed covers errors and Klipper shutting
  down or losing the printer. Prints still going, and PrusaLink prints whose outcome Farmhand couldn't tell, are counted
  but left out of the rates.
- Filament weight is worked out as in the print history (see "Farm cost"). The page says how many prints have no
  known weight, how many have no filament recorded at all (a Prusa printer with nothing to estimate it from), and how
  many are the slicer's estimate (**≈**).
- A print has no link to the file it came from, so it's matched to a 3MF **on the same printer** by name, the same way
  its filament is costed. A 3MF in Models counts for every model it was sliced from (a plate of several models counts
  once for each) and every project that uses it; a 3MF kept only in a project counts for that project. The page says
  how many prints matched no 3MF, and how many matched one with no model or no project.
- Retired printers aren't counted, as on Farm cost.

## Reports

**Reports** (in the sidebar, just above Settings) puts the Statistics, Farm cost and Power figures together for one
stretch of time, in the browser's time zone: **Month** (arrows or a list, back five years), **Year** (back ten years)
or **Dates** (any From and To, both counted, up to ten years). It records nothing new: each figure is worked out the
way its own page works it out, for just those days.
- Tiles: **prints started**, the share **completed** and **failed**, **printing time**, **utilization** (on 8,766 and on 5,000
  hours, below), **filament** and its cost, **electricity** and its cost, and the **total cost** (filament and electricity).
- **By printer**: each printer's prints, completed and failed rates, printing time, utilization, filament and its
  cost, electricity and its cost, and total cost, with the whole farm last.
- **Utilization** comes twice, in the tiles and both tables:
  - **Utilization (8,766 h)**: printing time as a share of every hour (a year has 8,766), as on Statistics.
  - **Utilization (5,000 h)**: printing time as a share of 5,000 hours for a whole calendar year, or 13.69 hours for each
    day otherwise (so 30 days have 410.7 hours). A year still going counts 13.69 hours for each day so far. It can be
    over 100%: that printer is ahead of a 5,000-hour year. The whole farm counts every printer's hours.
- **By month** (for a year, or dates across more than one month): the same for the whole farm, month by month; a month
  the dates only partly cover counts just those days.
- **Most printed models** and **projects** (the top 10), as on Statistics.
- **Download CSV** saves the printer and month tables as a spreadsheet, named for the period
  (`farmhand - report - nov 2026.csv`, `... - year 2026.csv`, `... - 2026-10-15 to 2026-11-20.csv`).
- **Download PDF** saves the whole report as a document to print or send on: the period, the totals, what isn't
  known, by printer, by month, and the most printed models and projects, on A4 landscape pages numbered "Page
  1 of 3". It's made in the browser, like the CSV, and named the same way (`farmhand - report - nov 2026.pdf`). A
  long printer list carries on over pages with its column headings repeated; a name too long for its column is cut
  short with "…" (the CSV has it whole). Its fonts are the ones every PDF reader has built in, so an estimated figure
  shows **~** rather than **≈**, and letters outside Western European ones print as "?".

As on the other pages, what isn't known is said rather than guessed: prints without a known weight or filament price,
filament that's the slicer's estimate (**≈**), months with no price per kWh (set one on the Power page), and a power
meter whose first reading falls in the period. Retired printers aren't counted.

## Appearance and settings

**Appearance** is its own item in the left-hand menu, the last one, just below **Settings**. The **Settings
location** (where a copy of the settings is kept on the network) is on the Settings page itself,
since it's about where things are stored.

### The password

**Settings › Password** sets one password for the whole farm. Each browser is asked for it once and then stays signed
in, for a year from when it last opened Farmhand (or until **Sign out this browser**). Without a password Farmhand is open to
everyone on your network, as a new one is, and as one updated from an older version stays until you set it.

- **Changing it** asks for the current one, and signs every other browser out. **Remove password…** opens Farmhand up again.
- **Plugins and streams keep working:** they read Farmhand with their own tokens, never with the password.
- **Forgotten it?** On the computer Farmhand runs on, in the Farmhand folder:

  ```bash
  sudo docker compose exec api python -m app.forget_password
  ```

  That takes the password away. Set a new one in Settings straight after.
- After 5 wrong passwords, a computer has to wait 30 seconds before it can try again.
- The password is kept only as a hash in Farmhand's database: never in the copy of the settings on the NAS, so a
  Farmhand brought back with **Load all settings** has none until you set it.

What it doesn't do: it keeps people out of Farmhand, not out of the printers, cameras and plugins themselves, whose own
addresses still answer on your network, as do go2rtc's cameras on port 8554. A plugin's page runs inside Farmhand as
you, so only add plugins you trust. And Farmhand is served over plain `http`, so someone able to listen in on your
network could read the password as it's typed: use one you use nowhere else, and don't open Farmhand's ports to the
internet. [SECURITY.md](SECURITY.md) has the rest of what to know about keeping Farmhand safe.

### Appearance

- **Colour scheme:** *Farmhand* (the default, with brighter, whiter text), *Classic grey* (the
  original softer greys), *High contrast* (pure white on black), *Midnight blue*, *Violet* and
  *Light* (dark text on a light background). Each card previews the scheme in its own colours.
- **Text brightness:** pulls all the text toward white (or, on Light, toward black) — from the
  scheme's own text at 0% to as bright as it goes at 100%.
- **Font:** Archivo, your system's font, Verdana, Arial, **Play**, or monospace. Play is bundled
  with the app (served by Farmhand itself, open-source OFL licence), so it needs no internet.
- **Text size:** Small, Default, Large or Extra large (up to 25% bigger).
- **3MF file name colour:** 3MF names are shown bold in a box; their colour is the scheme's own, a preset, or
  any colour you pick.
- **Reset to defaults** puts everything back. A preview shows the text and colours side by side.

Changes are a **live preview**: the whole page takes on the new look the moment you choose it, but
nothing is kept until you press **Save**. **Discard changes** goes back to the saved look, and
the page says "Not saved yet" while there's a difference. Leaving the page (or reloading)
without saving undoes the preview. **Reset to defaults** is also a preview until saved. Nothing
you've selected elsewhere (like versions picked for compare) is lost.

The schemes are checked for legibility: `npm run check:themes` measures the contrast of every
text colour on every surface it's drawn on (WCAG AA, 4.5:1) and fails if any scheme falls short.
The original grey is kept exactly as it was and isn't held to the check — its quietest text
measures about 2.6:1, which is why the default changed. The colours live in
`frontend/src/palettes.js`, if you want to add a scheme.

### Where settings and records are kept

Farmhand's settings are: the look of the site (above); display preferences (the Models and Printers sort
orders, the Monitor layout and zoom, the Farm cost page's printer order, the Tools page's links, and the Power
page's electricity prices: the average cost, its history and each month's own price); and your storage setup (the
STL, 3MF and project files folders, the farm cost records folder, and the network shares with their SMB or NFS
locations).

- **On the server, always.** They're kept in Farmhand's database, so every browser and device
  shows the same look and order — change it on one, it changes on all.
- **Plus a copy on the network folder you choose.** At the top of the Settings page, under **Save and load all
  settings**, press **Save all**: with no folder chosen yet, Farmhand uses a **farmhand-configs** folder beside
  the STL folder (or press **Choose folder…**, jump to a share and pick or make one). Farmhand writes
  `farmhand-config.json` there, with the printers' and models' files beside it, and again **after every change**,
  so the settings survive a rebuild or a lost database. **Save all** writes all of it again whenever you like.
- **Printers and models are copied there too:** a file per printer in `printers/` (its setup, notes, print
  history, energy readings, the 1500-hour service and Farmhand-kept maintenance) and a file per model in
  `models/` (its notes, and each of its 3MF files' notes and starred version). **Load all settings** brings back
  what's missing and never overwrites what's already there.
- **A copy from when Farmhand had its own Stream page** still loads: its stream folder, saved stream layouts
  (`streams/`) and `stream-setup.json` are left as they are and passed over, since streaming is the Stream plugin's now.
- **A printer's file holds its Moonraker API key and PrusaLink password**, so a restored printer connects straight
  away (a printer missing its key or password gets it back from its file). Keep the settings folder private.
  **A share's password is never written to it**: a restored share comes back saved but not connected and says it
  needs its password (use **Edit** on it).
- **A folder that already holds settings is never overwritten without asking.** Pointing at one
  asks: *Use those settings* (restore them), or *Replace with current settings*. Until you
  choose, nothing is changed. A damaged file can only be replaced.
- **Load all settings…** loads the file back (from the settings folder, asked first; with none chosen, from a
  folder you pick where they were saved): the look, the display preferences and arrangements, the electricity
  prices, the STL/3MF/project folders (even if their share hasn't reconnected yet — uploads stay refused until it's
  really there), the farm cost records folder, any shares not already present, and the printer and model records.
  Then it **brings in every file it doesn't have** from the records beside the files on the NAS: the models, 3MF
  files and projects another Farmhand keeps there, and the files that Farmhand added to a project both have (a 3MF
  uploaded there, say, or a new version). "Has" means the same file on the NAS: nothing is copied, nothing comes in
  twice, and nothing already here is changed or removed. It says what it brought in, and what it left out and why
  (a 3MF for a printer that isn't here). It's safe to run twice. The Farm cost page's printer order and the Monitor page's camera order are matched by
  printer name, so they come back right on a Farmhand that numbers its printers differently (another computer, or a
  fresh install); a printer that isn't there is left out. The Tools page's links come back in the order you put them.
- **If the share is down** the settings are still saved on the server, the page says the copy
  couldn't be updated and why, and nothing is written into the empty folder underneath. **Save all**
  catches it up once the share is back.
- **Use the server only** stops the copying; nothing on the network is ever deleted.

The folder must be on a connected share or in Farmhand's own storage — the same rule as the file
folders. After a total loss: re-add the share, choose the same settings folder, and pick *Use
those settings*.

## Notes

Every **model**, **printer** and **3MF** has a **Notes** section, and so does each printer's **1500-hour
service** — for anything worth remembering: print settings that work, where a model came from, its licence,
a printer's nozzle and bed, what the service involves. It's plain text (up to 20,000 characters); what you
type is shown exactly as typed and never treated as HTML. A 3MF's notes belong to the 3MF, shared by all its
versions.

- **Write, then press Save** (or **Ctrl/⌘ + S**). **Discard changes** goes back to what's saved.
  The box has an amber outline and says *Unsaved changes* while they're pending. Emptying the box
  and saving clears the notes.
- **Typing isn't lost.** If you leave the page, or reload, what you'd typed is kept as a draft in
  that browser and restored (*Restored your unsaved draft*). The browser also asks before you
  close a tab that has unsaved notes.
- **Two people can't silently overwrite each other.** Every save says which version of the notes
  it started from. If someone else saved in the meantime, nothing is overwritten: you see their
  version beside yours and choose *Use their version* or *Keep mine and overwrite theirs*. This
  holds even if two saves arrive at the very same instant — the database lets exactly one through.
- **Notes start folded** to their **first line** (with a "…" when there's more); **Expand** (or clicking the
  line) opens the editor, **Collapse** folds it again. Each choice is remembered for that model, printer or
  3MF in that browser. Folding never loses anything: unsaved edits are kept, and a restored draft is flagged in
  the folded view so it can't be missed.
- Models and printers with notes have a small note icon in their lists. **Model and 3MF notes are searched**
  by the Models search box (a printer's 3MF search looks at 3MF notes too).
- A model's notes stay put when you upload a new version of its file. This is separate from the short note
  you can add to each file *version* when uploading, which describes that one file.
- Every kind of notes follows the same rules, kept in one place: `backend/app/notes.py` on the server and
  `frontend/src/notes/` in the page.

## Searching models

The **search box** at the top of **Models** narrows the list as you type. Press **/** anywhere on
the page to jump to it, and **Esc** to clear it (a second **Esc** leaves the box). The **down arrow** goes from the box
into the list, the arrow keys, **Home** and **End** from model to model, and **Enter** opens one. The Printers and
Projects lists work the same way: **Tab** to the list, then the arrow keys. **Esc** closes a dialog, except one that
only its own buttons close.

- **Every word must match** — in any order, upper or lower case, and not necessarily next to each
  other: `great white` finds *GreatWhiteShark*; `frog shark` finds nothing.
- **A word matches the model's own name first.** If not, it can match the name of one of its **3MF
  files**, a **printer** it's sliced for, the **slicer** (so `vt 1190`, `prusa` or `2.9.5` are
  useful searches too), or its **notes**. A model found that way says why under its name —
  *Matched: printer VT 1190*, or *Matched: note “…keep supports off…”* — so a result is
  never a mystery.
- The matched text is highlighted, the count reads *2 of 3 models*, and the search works together
  with the sort order.
- Opening a result and coming back keeps your search; leaving the Models section starts afresh.

## Comparing 3MF versions

Every version row of a 3MF has its own **Compare** button. Tick any two versions and press
**Compare** in the bar at the bottom: **v1 against v2 of the same 3MF**, two versions of
different entries, or versions on different printers — any pair. The diff names exactly the
two versions it's showing and says how many settings differ. It opens in one of two views:

- **Slicer view** (the default): the two files side by side, each laid out as its slicer shows its settings, the
  same as a version's **Settings** button, in that slicer's colours. When both came from the same kind of slicer, their tabs and
  pages turn together: choose **Infill** on either side and both show their Infill page. A setting that differs
  has a bar down its edge on both sides (amber left, teal right), and each page shows how many of its settings
  differ. *Only show differences* leaves just those settings and their pages. A PrusaSlicer file against an
  OrcaSlicer one can be compared too, but their pages don't line up, so each side turns on its own.
- **List**: every setting by name, as described below.

- **Differences are highlighted** (List). A differing row has a tinted background and an amber bar down
  its edge, and identical rows fade back so the changes stand out. Both values sit in a chip in
  their column's colour (amber left, teal right) with the part that actually changed picked out —
  the `18` in `0.18`, the `_rear` in `aligned_rear`, one edited character inside a long start
  G-code. A setting only one file has says "not in this file". Each category shows "N of M
  differ", and **Previous / Next difference** step through the changes (wrapping round, scrolling
  each into view) from a header that stays visible as you scroll. *Only show differences* hides
  everything else.
- Variable names are shown exactly as in the 3MF, underscores and all.
- Values are compared **exactly**, in full.
- A version whose files were pruned ("params only") can still be compared: its settings are
  kept even when its 3MF and G-code are not.
- Compare is between two: ticking a third replaces the oldest pick.
- Deleting a version that's ticked removes it from the selection.

## Scanning the STL folder

Copy STL, OBJ or STEP files onto the NAS from another computer, then press
**Scan STL folder** on the Models page. Farmhand looks through the STL folder
(including sub-folders) and lists what isn't in the library yet. Everything is
ticked to start with; untick what you don't want and press **Move … into the
library**.

- **Each file is moved into Farmhand's own folder layout**, filed exactly the way
  an upload is: `<STL folder>/<number>/v1/<file name>`. A new model is made for it,
  named after the file, with a preview (STL only) next to it. It's a
  *move*, not a copy: the file is no longer where you left it, so there's only
  ever one copy. The dialog says so before you press the button.
- **Your folders are left exactly as they are** — even if moving a file empties
  one. Farmhand never removes a folder it didn't make. The version's note records
  where each file came from (*moved here from Animals/Frogs*), so you can still
  tell.
- **It's safe to interrupt, or for something to go wrong.** The move is an instant
  rename within the folder (or a checked copy, then delete, if the folder spans
  disks). If a file can't be moved — no permission to take it out of its
  folder, a read-only share, a failure saving its record — it **stays exactly
  where it was**, nothing is left half-done (no stray copy, no empty folder, no
  orphaned preview), and the failure is named. Files never end up in two places.
- **Skipped:** hidden folders, `@eaDir`, `#recycle` and similar housekeeping
  folders, unfinished uploads (`*.part`), and symlinks. A file already in the
  library never shows up again, so scanning twice is harmless.
- **Look for the "name already in library" tag.** It marks a file whose name
  matches an existing model — usually a duplicate you'll want to untick. Two
  files with the same name in different folders are kept as two models and
  never overwrite each other.
- Large imports go in batches of 10 with progress. If one file can't be moved
  (it vanished, its name is too long, …) the rest still are, and the failure is
  named. At most 500 files are listed per scan; move them and scan again for more.
- If the STL folder is on a share that isn't connected, the scan says so rather
  than reporting "no new files".
- **Deleting a model deletes its file** (and its preview), as for any model in the library, and
  tidies away the `<number>/v1` folders Farmhand made for it — but still never the
  folders it was originally in.
- Files that an earlier version of Farmhand imported *in place* keep working where
  they are, and deleting them still never tidies the folders around them. Moving
  to a new storage location (**Move them now**) brings them into the layout.

## Network storage

Everything is done from **Settings** in the sidebar — nothing to set up on the
computer running Farmhand, no files to edit. The **Save location** card does it all from one address (see
"Setting it up"): it adds the share (or uses the one already connected there, also when the address is a folder
inside it) and sets every folder.

1. **Paste the NAS folder's full address into the NAS address box** — Farmhand works out the type, server, share
   and sub-folder from it. Any of these work:
   ```
   //192.168.1.50/farmhand/Projects       SMB
   \\nas\farmhand\Projects                SMB, as copied from Windows Explorer
   smb://nas.local/farmhand               SMB
   192.168.1.50:/volume1/farmhand         NFS
   nfs://nas/volume1/farmhand             NFS
   ```
   Add a username and password if it's an SMB share that needs them (they stay out of the address). Farmhand
   connects straight away and **only saves the share if that works** — if not, it says why (can't reach it, wrong
   password, no share by that name, …). The domain or workgroup and the SMB / NFS version are under the card's
   **Advanced**; a change there is tried on a test connection first.
2. Each kind of file goes in its own folder inside it (STL, 3MF, Projects, farm-cost, farmhand-configs, backup). With no
   project files folder chosen, project files go in a **Projects** folder beside the STL folder (a `projects` folder
   already there is used), so they're on the NAS too; only while the STL folder is Farmhand's own do they stay in
   its storage. To keep one somewhere else, press **Change…** beside that folder (in the list under **Use this location**),
   open the folder you want (or make one with **New folder**) and press **Use this folder**.
3. Files you already have stay where they are and keep working. The page shows
   how many are in a previous location and offers **Move them now** (copy → check
   the size → update → delete the original). Each file's preview moves with it.

Farmhand remembers its shares and **re-mounts them after every restart**, and
checks every 30 seconds — so a NAS that was switched on a little after the
computer is picked up on its own. A share shows as *not connected*, with the
reason, until it is; **Reconnect** (at the top of the Save location card) retries immediately. A refused login is
treated carefully, so it can't lock the NAS account: if that same saved login has connected before (a NAS that is still
starting after a power cut can refuse a good login for a while), Farmhand tries again by itself after 2, 5, 10, 20, 40
and 60 minutes, then stops and leaves it for Reconnect; a login that has never worked, or was edited since it last did,
isn't retried at all.

**A NAS that's slow to answer never freezes Settings.** Settings waits about two seconds for the NAS. If it hasn't
answered by then, Settings says *The NAS is slow to answer* at the top, shows what Farmhand already knows (the share
is *checking…*, and a folder that is the default says *waiting for the NAS…*), and fills in on its own once the NAS
answers. Opening Settings again while the NAS is still busy doesn't send it any more work.

### Previews live next to their files

Every preview image is saved **next to its file, and only there**, so it's on the NAS with the file: `Frog.stl`
has `Frog.stl.png`, `Goldfish ver 2.3mf` has `Goldfish ver 2.3mf.png`. A preview is written when its file arrives
(upload, scan, Redraw previews), deleted with it, and moved with it when the folder changes. When an old 3MF
version is pruned, its preview stays where the 3MF was, so the version still shows its picture.

Farmhand keeps **no copy of its own**: the page shows the one next to the file, so while a share is offline its
previews don't show. Previews Farmhand kept itself before are moved out next to their files a minute after it
starts, then hourly (for shares that come back later), and deleted from Farmhand's own storage once they're
there. A folder that can't be written to just goes without a preview; the upload isn't affected.

### What this needs, and what it costs

**Two permissions for the container.** Mounting a share from inside a container
needs the `SYS_ADMIN` capability, and SMB needs `DAC_READ_SEARCH` as well:
`mount.cifs` keeps just those two while it drops every other privilege, and stops
with *"Unable to apply new capability set"* if the container wasn't given both.
So `docker-compose.yml` gives the `api` service
`cap_add: [SYS_ADMIN, DAC_READ_SEARCH]` (plus `apparmor:unconfined`, which only
matters on hosts running AppArmor, like Ubuntu). That is a real widening of what
the container may do — acceptable for a trusted home/workshop server, worth
knowing before you put this anywhere shared. NFS needs only `SYS_ADMIN`. The
Settings page checks for these and says exactly which one is missing. After changing `cap_add`, run
`docker compose up -d` so the container is recreated with them. If you'd rather
not grant them, you can mount the share on the host yourself and add a bind
mount for it under `/data/nas/<name>` in `docker-compose.yml`; the Settings page
will still let you pick folders on it.

**Your NAS's side:** the account needs write access to the share. Farmhand runs as
root inside its container, so an NFS export must allow it (often `no_root_squash`,
or allowing this machine's IP). If SMB won't connect, try a specific version
under the Save location card's *Advanced* (3.0 or 2.1 for older NAS).

**Your login is stored** in Farmhand's database, as is, so it can reconnect after
a restart. It's never shown again or sent back to the browser, but anyone who can
read the database can read it — use a NAS account that only has access to this
share.

### Settings endpoints

| Method | Path | |
|---|---|---|
| GET | `/settings/config` | The settings the server holds (look, display preferences) and where their copy is kept |
| PUT | `/settings/config` | Save settings (only the parts given); refreshes the settings file in the network copy (and plugin backups), never the printer or model files there, so it doesn't wait on a slow share; Save now / Save all check those |
| GET | `/settings/config/location/inspect?path=` | Look at a folder before choosing it: usable? already holds settings? |
| PUT | `/settings/config/location` | Choose the network folder (`null` = none); `if_exists`: `ask` (default), `restore`, `overwrite` |
| POST | `/settings/config/save-now` | Write the copy again now |
| POST | `/settings/config/save-all` | Save all: everything written to the settings folder now, and every project's, model's and 3MF's record beside its files (`records`: how many); with none chosen, `farmhand-configs` beside the STL folder (`if_exists` as above when it already holds settings) |
| POST | `/settings/config/restore` | Load the settings file (and printer and model records) in the chosen folder, then bring in every model, 3MF and project from the records beside the files that isn't here, and the files another Farmhand added to a project both have (`brought_in`: `{models, threemfs, projects: [{name, files, added}]}`) |

The full API, with every route, is described at **http://localhost:4545/docs** (with a password set, sign in to
Farmhand in the same browser first).

### Safety checks

- A folder can only be chosen if it's actually on a connected share or in
  Farmhand's own storage. The empty folder a *disconnected* share is mounted
  over lives in the container's throwaway filesystem, and is refused.
- Chosen folders get a small `.farmhand-storage` marker. If a share drops and
  leaves an empty folder behind, the marker is missing and uploads are refused
  with a clear message instead of quietly filling the local disk.
- Browsing keeps working while the NAS is off, but without previews: they're only kept on the NAS, next to their
  files. Previews, downloads, new uploads and sending G-code need it online.
- Deleting only ever removes the exact files Farmhand recorded — never a folder.

### What has been verified

Mounting has been confirmed on a real NAS: SMB and NFS shares connect from the Settings page, and
they come back by themselves after `docker compose restart`. Not exercised on real hardware yet:
a share dropping and coming back while Farmhand keeps running, and **Move them now** over a slow
network. Both are covered against a stand-in `mount` and NAS. If a connection fails, the message
on the Settings page is the real output of `mount`, translated.

## Plugins

Plugins are programs other people write that add something to Farmhand (the live stream is the first),
each running in its own Docker container with its own storage, on Farmhand's machine or another one on the farm's
network, so a Farmhand update or crash doesn't touch them and they can't touch Farmhand's files. A plugin reads what
it needs through Farmhand's **plugin API**, with a token of its own, and only what the operator allowed when adding it
(its printers, their cameras, what they're printing, Farmhand's colours, the files sent to it). The only changes a
plugin can make are the ones it's granted separately: a slicer filing a 3MF it sliced and sending a G-code to a
printer, and how a Prusa printer connected through it is doing and starting the prints sent to it (see the Prusa
Connect plugin, below).
Writing one: see [docs/plugins.md](docs/plugins.md), and start from [plugins/hello](plugins/hello/README.md), a small
example plugin (each printer and its print's progress, live) made to be copied.

**The Stream plugin** ([FarmHand - YouTube Plugin](https://github.com/The-Original-Reth/farmhand-youtube-plugin), its own repository) is how Farmhand streams to YouTube: Farmhand's own
Stream page is gone, and the plugin, in a container of its own, has it all (grid, cards, slideshows, music, taking
turns, YouTube sign-in or a pasted key), so Farmhand's updates and restarts never stop the stream. Each camera is read
on its own (one that stops shows a "Camera down" square with the printer's name until it's back); it goes live again
by itself after its own restart and carries on while Farmhand is down (the words under the cameras are then just the
printers' names). It reads only the cameras' addresses and what's printing. Once it's added, **YouTube** is
in the plugins part of the menu (below Appearance). Given the `stream:migrate` permission, it takes a copy of
the Stream page set-up an older Farmhand saved (settings, layouts, stream key and YouTube sign-in) once, the first time
it starts. **The Twitch Stream plugin** ([farmhand-twitch-plugin](https://github.com/The-Original-Reth/farmhand-twitch-plugin),
its own repository) does the same for Twitch, independently of the YouTube one; both can run on one machine. Once it's
added, **Twitch** is in the menu right after YouTube.

**The Prusa Connect plugin** ([plugins/prusa-connect](plugins/prusa-connect/README.md)) gives Farmhand its Prusa
printers through the farm's own **Prusa Connect** server (Prusa's self-hosted printer server) instead of each
printer's PrusaLink. Once the plugin is added (and paired with Prusa Connect, if Prusa Connect asks for sign-in: its
page shows a short code to approve there; nobody types a password), **Prusa Connect** is a third **Connection** choice,
beside Mainsail and PrusaLink, when adding or editing a printer. A printer connected that way takes its status from
Prusa Connect (its page, Monitor, plugins' events and the print history Farmhand records), its prints are sent through
Prusa Connect, which starts them. Its PrusaLink is asked for one thing only, given its password: reading the start of
each printed file (read only) for the filament price the slicer wrote, so its prints are costed as Mainsail's are (a
print sent from Farmhand is read from Farmhand's own copy). Its page has a **Prusa Connect** button (its page there, inside Farmhand or in a new window),
and shows what PrusaLink never said: the loaded material, the nozzle, the chamber temperature, fans, speed and flow,
and any message on the printer's screen. A print it sees start has its filament measured by the printer instead of
estimated from the slicer, notes the material loaded, and is weighed from that material when its 3MF isn't in Farmhand
(prints recorded before keep their figures). The printer's own filament counter is its **Filament used**, and its
maintenance reminders can be "every so many metres of filament".
With our build of Prusa Connect, which keeps its own record of each print, Farmhand takes each print's real start from
it (a paused print isn't put hours early), the filament Prusa Connect measured from the start, and when a print ends,
its real end and outcome. Prints that ran while Farmhand was down are added to the history from that record. A print
nobody measured gets the slicer's estimate: Prusa Connect's (from a file it sent), else the 3MF's, else the printed
file's, read through PrusaLink.
A Prusa printer can be paired with one Connect server at a time, so pairing it with your own takes it off Prusa's
cloud Connect. Removing the plugin puts its printers back on PrusaLink.

**The Plugins page** (in the menu, under Settings) lists the plugins added and how each is doing (Farmhand asks each one
every 30 seconds: running, running with a problem the plugin names, or not answering and why). Farmhand doesn't start or stop a plugin's container: start it the
way the plugin's instructions say (**Run a plugin in its own container**, on the same page, has the steps with docker
compose, filled in for YouTube Stream, Twitch Stream, Prusa Connect and Hello), then type its address (e.g. `http://192.168.10.215:8080`) under **Add a plugin**.
Farmhand asks the plugin what it is and shows what it wants to read in plain words; untick anything you'd rather it
didn't see, and say yes. Farmhand then shows the plugin's `FARMHAND_URL` and `FARMHAND_TOKEN` once, as two lines to
put in the env file beside its docker-compose.yml (`stream.env` for Stream), before starting it again. From the page
you can switch a plugin off (its token is refused and its page leaves the menu), make it a new token (the old one stops
working), or remove it (its container stays where it runs). When a plugin's container moves (a new IP from DHCP, another
port), **Change…** beside its address takes the new one: Farmhand asks the new address what plugin is there and saves it
only if it's the same plugin, keeping its token, permissions and settings; its page, health check and "only from its
address" follow it at once.

**Stream control** is listed first, marked "built into Farmhand": it's part of Farmhand, so it has no address, token or
Remove, only an on/off slider (see "Stream control").

A plugin with a page of its own gets an entry in the menu, below Farmhand's own pages (Stream control, YouTube and Twitch first,
then the rest by name); its page shows inside Farmhand, in Farmhand's colours,
passed on from wherever the plugin runs. When the plugin isn't running, the page says so, with why.

**Sending files to a slicer plugin** ([Prusaslicer - Web Boss](https://github.com/The-Original-Reth/Prusaslicer-Web-Boss),
PrusaSlicer BOSS in a web page, is one). Once one is added, **Send to Slicer** (the plugin names the button) is on a
model's page, on each 3MF version that still has its file, and on a project's own STLs and 3MFs; **Send to Slicer…** on
the Models list and on a project's page asks which ones (every model; or a project's own STLs and 3MFs and the models and
3MFs it uses). STEP models aren't offered. Sending opens the plugin's page with those files, where you pick the printer
(an STL needs one; a 3MF brings its own) and open the slicer. From there:
- **Send to <printer>**: the plugin hands Farmhand the G-code, and Farmhand sends it and starts it as it does its own
  (never while the printer is busy; a PrusaLink print is added to its history).
- **Save to Farmhand**: the 3MF (with its G-code, when it's sliced and up to date) is filed next to what it was sliced
  from, named the Farmhand way (`Frog ver 1.3mf`, its G-code `Frog ver 1.gcode`): re-sliced from a 3MF for the printer
  it's on, it's that 3MF's next version; from one model (or a 3MF, for another printer), a new 3MF of that model; from
  several models, one 3MF sliced from all of them plus a **new project** (named as you choose) with those models and
  the 3MF; from a project's own files, a 3MF of that project's own (its next version when re-sliced from one for the
  same printer). Files from two projects at once can't be saved: the plugin says so. The plugin shows where it will
  go before it's saved.

The plugin API is answered on the API's port 4545 (a plugin may be on another machine), never through the web page's
port 3636. Every call needs a plugin's token, and by default a plugin's token is taken only from the plugin's own
address, so a copied token is no use elsewhere; each token may also only ask so often. The settings copy keeps the list
of plugins (never their tokens): Load all settings on a new Farmhand puts them back, each needing a new token.

## For developers

Backend (FastAPI/SQLAlchemy/PostgreSQL) in `backend/`, frontend (React/Vite) in `frontend/`.

### Running it on your own computer

```bash
docker compose up --build
```

`--build` builds the server and web page from your copy of the code (under the published images' names, so the
newest build is what runs); without it, `docker compose up` downloads the published images instead (see "Images"
below).

- Frontend: **http://localhost:3636**
- API: **http://localhost:4545** (docs at `/docs`)
- Postgres: `localhost:2727` (user/pass/db all `farmhand`). Inside Docker the API reaches it at `db:5432`.
- go2rtc: no ports of its own; the browser reaches it through the frontend's `/go2rtc/` address.

### Sample data

A brand-new database is an empty archive. To try Farmhand on the farm data it was built against
(the sample STL/3MF files aren't in the repository — copy them into
`backend/seed_data/` first; that folder's README lists them):

```bash
docker compose exec api python -m app.seed
```

Then refresh the frontend — 2 printers, 3 STL source models (with real
auto-generated thumbnails), and 3 real 3MF bundles (including the
mixed-plate Frog case) should appear.

### Mockup mode (the real web UI on sample data)

```bash
cd frontend
npm run mock
```

Opens **http://localhost:3637**: the real web interface, running on a built-in sample farm (printers including
a Core One, models, 3MF files with versions and G-code, print history, energy, maintenance, notes). No backend,
database or Docker is needed, and changes to the code show up live. To see how the page copes while the API is away, run
`curl -X POST "http://localhost:3637/mock-api/__outage?seconds=20"`. Changes you make in the page (notes, stars,
maintenance…) last until the mockup restarts; **Reset sample data** (in the sidebar) starts afresh. The sample
printers' own web pages are stand-ins the mockup serves (`frontend/mock/printerPages.js`): VT 1190's Mainsail and the
Core One's PrusaLink show inside Farmhand, V2 BOG's Fluidd refuses to be shown inside another page, and MK4 Shelf's
never answers. Things that
need real files or hardware (uploading, mounting a NAS) answer "not available in the mockup". Uploads are read
slowly (about 4 MB a second, then a moment's "processing"; `frontend/mock/server.js`) so the upload progress bar can
be seen: pick a file of 20 MB or more (smaller ones are sent at once). The fake backend
lives in `frontend/mock/` and is never part of a build or the Docker image. `npm run check:mock` checks it answers
every route the real API has (listed in `frontend/mock/api-routes.json`, which `python -m app.api_routes` in
`backend/` rewrites, and a backend test keeps current).

### Project layout

```
backend/     FastAPI + SQLAlchemy + the 3MF parser — see backend/README.md
frontend/    React + Vite, talks to the backend over HTTP
  src/       the app: one folder per area (models, bundles, printers, power, storage, notes, compare, …)
  mock/      the fake backend for mockup mode
docker-compose.yml   brings up all four containers together
update.sh            pulls the newest version and its images, and restarts every container
.github/workflows/   tests.yml (every pull request), images.yml (the published images)
```

### Images

`.github/workflows/images.yml` builds the server (`backend/`) and the web page (`frontend/`) for linux/amd64 and
linux/arm64 and publishes them as `ghcr.io/the-original-reth/farmhand-api` and `ghcr.io/the-original-reth/farmhand-web`:

- On every push to main, once the tests (`tests.yml`, run from it) pass: tagged `sha-<first 7 characters of the
  commit>`, `main` and `latest`. `update.sh` pulls the `sha-` tag of the commit it has checked out, so the images
  always match the code, the compose file and the settings beside them; `latest` is only what a plain
  `docker compose up` gets before `update.sh` has ever run.
- On a version tag `v1.2.3`, also `1.2.3` and `1.2`.
- On a pull request that changes either image, both are built for both architectures as a check, and not published.

`docker-compose.yml` names each image and keeps its `build:`, so the same file either pulls (`docker compose pull`) or
builds here (`docker compose build`, `up --build`).

### Local dev without Docker

Backend: see `backend/README.md`'s non-Docker instructions (remember to
pass `--port 4545`).

Frontend:
```bash
cd frontend
npm install
VITE_API_BASE=http://localhost:4545 npm run dev
```
Open it at the same host name as `VITE_API_BASE` (both `localhost`): the sign-in is a cookie, which a browser
doesn't send to another host. Vite's dev server also runs on 3636 (configured in `vite.config.js`). For working on the interface without a
backend at all, use mockup mode (above).

### Testing

- **Backend:** `cd backend` then `python -m pytest -q`. A handful of tests check Linux-only behaviour (POSIX
  file permissions, symlinks, real mounts); on Windows they're skipped, saying why, and they run in the API's
  Docker image (Linux). Printers are tested against stand-ins for Moonraker and PrusaLink
  (`tests/fake_moonraker.py`, `tests/fake_prusalink.py`). `ruff check .` (`pip install ruff`) looks for plain mistakes,
  such as a name that doesn't exist.
- **Frontend:** `npm test` opens every page on the mockup's sample farm and checks what it shows, and what the page
  sends to the API; `npm run build` builds it; `npm run check:themes` checks every colour scheme's contrast;
  `npm run check:mock` checks the mockup answers every route of the real API.
- **On GitHub:** every pull request, and every push to `main`, runs both of the above on Linux
  (`.github/workflows/tests.yml`): **Backend tests** (all of them, the Linux-only ones included) and **Frontend
  build and checks**, the **Plugin tests** of `plugins/hello` and `plugins/prusa-connect`, and a **Code check** (ruff)
  of the backend and those plugins. The backend tests also fail when they reach less than 90% of the code. Their
  results show in the pull request's checks.
- **Dependencies:** every Monday `.github/workflows/audit.yml` looks for known security problems in the packages used,
  and Dependabot opens pull requests with newer versions. The backend's exact versions are in
  `backend/requirements.txt`, worked out from `backend/requirements.in`.
- **Real hardware:** NAS mounting (SMB and NFS), Moonraker history/maintenance, Mainsail cameras (MJPEG and
  WebRTC through go2rtc) and a Buddy3D camera through Farmhand's go2rtc have been used against real devices. The PrusaLink connection and sending G-code to a Klipper printer follow the printers' published APIs
  but haven't been tried against a real printer yet; if one fails, its message on the page is the printer's own
  answer, translated.
