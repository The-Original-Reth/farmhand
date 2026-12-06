"""
Stream control's pictures and music, as files in Farmhand's stream folder: "stream" in the folder above the STL /
OBJ / STEP folder (beside "farm-cost"), so on the NAS when that's where the files are:

    <stream folder>/images/<name>.png                 single pictures, for a square of the grid
    <stream folder>/slideshows/<slideshow>/<name>.jpg  each slideshow a folder of pictures, shown in turn
    <stream folder>/music/<name>.mp3                   the stream's music, played round and round

The same layout as a stream plugin's own stream folder (its stream_media.py, which this is copied from), so a folder
copied from one reads the same here. The stream plugins fetch these files through the plugin API (stream:read).
Pictures dropped in by hand count just the same. Deleting only ever removes files listed here, and a slideshow's
folder once it's empty: never a folder with anything else in it.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from pathlib import Path

from sqlalchemy.orm import Session

from ... import storage
from ...errors import NotFound
from . import nas_copy

FOLDER_NAME = "stream"
IMAGES, SLIDESHOWS, MUSIC = "images", "slideshows", "music"
PICTURE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
                 ".svg": "image/svg+xml"}  # (an SVG is drawn as a PNG for the stream: live_stream/svg.py)
PICTURE_MAX = 10 * 1024 * 1024  # an upload; pictures dropped in by hand can be any size
# The music is MP3s only: ffmpeg plays them one after another as one long track, which needs them all the same kind
TRACK_TYPES = {".mp3": "audio/mpeg"}
TRACK_MAX = 50 * 1024 * 1024  # an upload; tracks copied in by hand can be any size
NAME = re.compile(r"^[^/\\\0]{1,120}$")


def _root() -> Path:
    """Where the stream folder Stream control works from is (made or not): Farmhand's own copy (nas_copy.py), once it
    has been filled from the NAS folder; until then the NAS folder itself."""
    if nas_copy.ready():
        return nas_copy.working_root()
    return _nas_folder()


# Where the stream folder on the NAS is, as last looked up: finding it lists the folder above the STL folder (it may be
# "Stream" or "stream"), which on a slow NAS takes seconds, and the stream plugins ask for the design every few seconds
NAMED_FOR = 60.0
_named: tuple[str, float, Path] | None = None  # (the folder above the STL folder, when looked up, the stream folder)


def _nas_folder() -> Path:
    global _named
    parent = storage.effective_root("stl").parent
    now = time.monotonic()
    if _named and _named[0] == str(parent) and now - _named[1] < NAMED_FOR:
        return _named[2]
    found = storage.named_folder(parent, FOLDER_NAME)
    _named = (str(parent), now, found)
    return found


def folder(db: Session, make: bool = False) -> Path:
    """The stream folder Stream control works from, while it can be used (StorageUnavailableError otherwise: until
    Farmhand's own copy is filled, the NAS folder, whose share may be unmounted); with `make`, it and its folders made."""
    if nas_copy.ready():  # Farmhand's own copy: always there
        root = nas_copy.working_root()
        root.mkdir(parents=True, exist_ok=True)
        if make:
            for d in (IMAGES, SLIDESHOWS, MUSIC):
                (root / d).mkdir(parents=True, exist_ok=True)
        return root
    root = storage.named_folder(storage.ready_root("stl").parent, FOLDER_NAME)
    if make:
        root.mkdir(exist_ok=True)
    elif not root.is_dir():
        raise storage.StorageUnavailableError(
            f"The stream folder ({root}) isn't there yet. Add a picture or a track on Stream control's page and it's made.")
    if make:
        for d in (IMAGES, SLIDESHOWS, MUSIC):
            (root / d).mkdir(parents=True, exist_ok=True)
    return root


def _slideshow_dir(db: Session, name: str, must_be_there: bool = False) -> Path:
    """A slideshow's folder; with `must_be_there`, NotFound when it isn't."""
    d = folder(db) / SLIDESHOWS / checked_name(name, "slideshow")
    if must_be_there and not d.is_dir():
        raise NotFound("That slideshow isn't there.")
    return d


def _pictures_dir(root: Path, slideshow: str | None) -> Path:
    """Where a picture is: the single pictures (`slideshow` None), or a slideshow's folder."""
    return root / IMAGES if slideshow is None else root / SLIDESHOWS / checked_name(slideshow, "slideshow")


def _natural(name: str):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", name)]


def _files_in(d: Path, types: dict) -> list[str]:
    try:
        return sorted((e.name for e in os.scandir(d) if e.is_file() and Path(e.name).suffix.lower() in types and not e.name.startswith(".")),
                      key=_natural)
    except OSError:
        return []


def _pictures_in(d: Path) -> list[str]:
    return _files_in(d, PICTURE_TYPES)


# A slideshow's own order, kept in its folder (so every square showing it, the stream and another Farmhand sharing the
# folder all follow it): its pictures' names in the order chosen. Pictures not in it (added since) come after, in name
# order; names in it no longer there are skipped.
ORDER_FILE = ".farmhand-order.json"
# A blank screen in a slideshow: no picture, just the square's colour and the words written on it. It's Farmhand's own,
# so it lives only in the order, as "blank:1", "blank:2"... (a colon: never a file's name on Windows, so never a picture's).
BLANK = "blank:"


def is_blank(name) -> bool:
    return isinstance(name, str) and name.startswith(BLANK)


def write_order(d: Path, names: list[str]) -> None:
    storage.write_text_atomically(d / ORDER_FILE, json.dumps(names, ensure_ascii=False))


def _slides_in(d: Path) -> list[str]:
    """A slideshow's pictures in its own order."""
    names = _pictures_in(d)
    try:
        order = json.loads((d / ORDER_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return names
    if not isinstance(order, list):
        return names
    have = set(names)
    first = [n for n in dict.fromkeys(order) if isinstance(n, str) and (n in have or is_blank(n))]  # and its blank screens
    return first + [n for n in names if n not in set(first)]


def set_order(db: Session, name: str, order: list[str]) -> list[str]:
    """Put a slideshow's pictures in this order (its pictures' names; any left out keep their place after these).
    ValueError for a name that isn't one of its pictures. Its order, as now kept."""
    d = _slideshow_dir(db, name, must_be_there=True)
    have = set(_slides_in(d))  # its pictures and blank screens
    missing = [n for n in order if n not in have]
    if missing:
        raise ValueError(f"“{missing[0]}” isn't one of the slideshow's pictures (Scan folder, and try again).")
    keep = list(dict.fromkeys(order)) + [n for n in _slides_in(d) if n not in set(order)]
    write_order(d, keep)
    _changed()
    return keep


def add_blank(db: Session, name: str) -> str:
    """A new blank screen at the end of a slideshow: its name in the order ("blank:3")."""
    d = _slideshow_dir(db, name, must_be_there=True)
    slides = _slides_in(d)
    numbers = [int(n[len(BLANK):]) for n in slides if is_blank(n) and n[len(BLANK):].isdigit()]
    blank = f"{BLANK}{max(numbers, default=0) + 1}"
    write_order(d, slides + [blank])
    _changed()
    return blank


# What was last found in the stream folder, which folder that was, and when. It's read again when asked (Scan folder),
# after a change made through Farmhand (the design saved included), or when the folder is another one; never just
# because the page or a stream plugin looked again, so a folder on the NAS isn't read every few seconds. Files copied
# in by hand show within about a minute: Farmhand's own copy (nas_copy.py) brings them in every EVERY seconds and
# then reads this again; while Stream control still works from the NAS folder itself, the listing is read again in
# the background once it's REREAD_AFTER old.
REREAD_AFTER = 60.0
_found: tuple[str, dict, float] | None = None
_stale = False  # read it again: in the background, while what was found last is still answered
_reading = threading.Lock()


def forget(at_once: bool = False) -> None:
    """Read the stream folder again. at_once: the next time it's asked about (files were just added through
    Farmhand: they're shown straight away); else in the background, the last listing answered meanwhile: reading a
    folder on the NAS can take many seconds, and the stream plugins ask for the design every few seconds."""
    global _found, _stale, _named
    if at_once:
        _found = None
        _named = None
    else:
        _stale = True


def _changed() -> None:
    """Something was changed through Farmhand: shown at once, and copied to the NAS soon (nas_copy.py)."""
    forget(at_once=True)
    nas_copy.changed()


def run_in_background(work) -> None:
    """Tests swap this for one that runs the work at once."""
    threading.Thread(target=work, daemon=True, name="stream-folder").start()


def media(db: Session, scan: bool = False) -> dict:
    """{path, images: [names], slideshows: [{name, images: [names]}], music: [the tracks' names], error (why the
    folder can't be used now, or None)}:
    what's in the stream folder, as last found (read now when `scan`, or the first time; read again in the background
    after forget()). While Stream control works from Farmhand's own copy, Scan folder and the reading again in the
    background first bring it in step with the NAS folder (files copied in or taken out there by hand), and `path` is
    the NAS folder (where people copy files in by hand), `copy` how keeping the NAS copy is going (nas_copy.status)."""
    global _found, _stale
    if scan and nas_copy.ready():
        nas_copy.sync_quietly()
    which = str(_root())
    if not scan and _found and _found[0] == which:
        if not _stale and not nas_copy.ready() and time.monotonic() - _found[2] >= REREAD_AFTER:
            _stale = True  # (the NAS folder itself: files may have been copied in by hand)
        if _stale and _reading.acquire(blocking=False):
            _stale = False
            bind = db.get_bind()

            def refresh():
                global _found
                try:
                    if nas_copy.ready():
                        nas_copy.sync_quietly()
                    with Session(bind=bind) as fresh:
                        _found = (which, _read(fresh), time.monotonic())
                finally:
                    _reading.release()

            run_in_background(refresh)
        return _with_copy(_found[1])
    _found = (which, _read(db), time.monotonic())
    return _with_copy(_found[1])


def _with_copy(found: dict) -> dict:
    """A listing with how keeping the NAS copy is going now: the listing is kept until the folder is read again, but
    the copying moves on meanwhile (the first copying from the NAS finishing, an error, or the NAS back), so that's
    always as it is now."""
    return {**found, "copy": nas_copy.status()}


def _read(db: Session) -> dict:
    try:
        try:  # made, with its own folders, so each one is there to open and copy into by hand (a read-only share: left)
            root = folder(db, make=True)
        except OSError:
            root = folder(db)
    except storage.StorageUnavailableError as e:
        return {"path": str(_root()), "windows_path": None, "images": [], "slideshows": [], "music": [], "error": str(e), "stamps": {},
                "on_share": _on_share(db), "copy": nas_copy.status()}
    shows = []
    try:
        for e in sorted(os.scandir(root / SLIDESHOWS), key=lambda e: _natural(e.name)):
            if e.is_dir() and not e.name.startswith("."):
                shows.append({"name": e.name, "images": _slides_in(Path(e.path))})
    except OSError:
        pass
    images, music = _pictures_in(root / IMAGES), _files_in(root / MUSIC, TRACK_TYPES)
    files = [f"{IMAGES}/{n}" for n in images] + [f"{MUSIC}/{n}" for n in music] + [
        f"{SLIDESHOWS}/{s['name']}/{n}" for s in shows for n in s["images"] if not is_blank(n)]
    seen = nas_copy.nas_root_named() if nas_copy.ready() else root  # (where people copy files in by hand)
    return {"path": str(seen), "windows_path": shown_as(db, seen), "images": images, "slideshows": shows, "music": music,
            "error": None, "stamps": _stamps(root, files), "on_share": _on_share(db), "copy": nas_copy.status()}


def _on_share(db: Session) -> bool:
    """The stream folder on the NAS is on a share Farmhand connects itself (so the page offers Reconnect NAS)."""
    from ..network_shares_service import shares_holding  # (not at the top: it reads the storage roots this module does)

    try:
        return bool(shares_holding(db, nas_copy.nas_root_named()))
    except Exception:  # noqa: BLE001 - only decides whether a button is shown
        return False


def shown_as(db: Session, root: Path) -> str | None:
    """The stream folder as Windows reaches it over the network (\\\\server\\share\\...\\stream), when it's on an SMB
    share Farmhand mounts itself (Settings' network shares); None otherwise, or for an NFS share."""
    from ... import mounts
    from ...models import NetworkShare

    for share in db.query(NetworkShare).all():
        if share.protocol != "smb":
            continue
        try:
            rel = Path(root).relative_to(mounts.mount_point_for(share.name))
        except ValueError:
            continue
        parts = [share.server, *[p for p in share.share.replace("\\", "/").split("/") if p], *rel.parts]
        return "\\\\" + "\\".join(parts)
    return None


def _stamps(root: Path, files: list[str]) -> dict[str, str]:
    """Each file's stamp, "<size>-<modified, ns>", by its place in the folder ("images/logo.png",
    "slideshows/Prints/a.png", "music/beat.mp3"): a stream plugin copying them fetches only those whose stamp changed."""
    out = {}
    for rel in files:
        try:
            st = (root / rel).stat()
        except OSError:
            continue
        out[rel] = f"{st.st_size}-{st.st_mtime_ns}"
    return out


def checked_name(raw: str, what: str) -> str:
    """A file or folder name as typed, made sure of (no paths, no hidden files): ValueError for one that can't be."""
    name = (raw or "").strip()
    if not NAME.match(name) or name in (".", "..") or name.startswith("."):
        raise ValueError(f"That isn't a name a {what} can have.")
    return name


def _picture_path(d: Path, name: str) -> Path:
    name = checked_name(name, "picture")
    path = d / name
    if path.suffix.lower() not in PICTURE_TYPES or not path.is_file():
        raise NotFound("That picture isn't there.")
    return path


def picture(db: Session, slideshow: str | None, name: str) -> tuple[bytes, str]:
    """A picture's bytes and type: one of the single pictures, or one in a slideshow. NotFound when it isn't there."""
    path = picture_path(db, slideshow, name)
    return path.read_bytes(), PICTURE_TYPES[path.suffix.lower()]


def picture_path(db: Session, slideshow: str | None, name: str) -> Path:
    return _picture_path(_pictures_dir(folder(db), slideshow), name)


def slideshow_paths(db: Session, name: str) -> list[Path]:
    """A slideshow's pictures, in its own order ([] for one that isn't there); a blank screen as its name ("blank:1")."""
    d = _slideshow_dir(db, name)
    return [n if is_blank(n) else d / n for n in _slides_in(d)]


def _check_picture(filename: str, data: bytes) -> str:
    name = Path(filename or "").name
    if Path(name).suffix.lower() not in PICTURE_TYPES:
        raise ValueError("A picture has to be a PNG, JPEG, WebP or SVG file.")
    if len(data) > PICTURE_MAX:
        raise ValueError("A picture uploaded here has to be under 10 MB. Save it smaller, or copy it into the stream folder yourself.")
    return checked_name(name, "picture")


def _free_name(d: Path, name: str) -> str:
    """name, or "name (2).png" and so on when a file of that name (any case) is there already."""
    taken = {n.lower() for n in os.listdir(d)} if d.is_dir() else set()
    stem, suffix = Path(name).stem, Path(name).suffix
    candidate, n = name, 2
    while candidate.lower() in taken:
        candidate = f"{stem} ({n}){suffix}"
        n += 1
    return candidate


def add_picture(db: Session, slideshow: str | None, filename: str, data: bytes) -> str:
    """Write an uploaded picture into the single pictures, or into a slideshow (made when it isn't there): its name."""
    name = _check_picture(filename, data)
    d = _pictures_dir(folder(db, make=True), slideshow)
    d.mkdir(parents=True, exist_ok=True)
    name = _free_name(d, name)
    storage.write_bytes_atomically(d / name, data)
    _changed()
    return name


def remove_picture(db: Session, slideshow: str | None, name: str) -> None:
    if slideshow and is_blank(name):  # a blank screen: taken out of the order (it has no file)
        d = _slideshow_dir(db, slideshow)
        slides = _slides_in(d)
        if name not in slides:
            raise NotFound("That blank screen isn't there.")
        write_order(d, [n for n in slides if n != name])
    else:
        picture_path(db, slideshow, name).unlink()
    _changed()


def add_slideshow(db: Session, name: str) -> str:
    """A new, empty slideshow folder. ValueError for a name taken (any case) or one a folder can't have."""
    name = checked_name(name, "slideshow")
    d = folder(db, make=True) / SLIDESHOWS
    if any(e.name.lower() == name.lower() for e in os.scandir(d) if e.is_dir()):
        raise ValueError(f"There's already a slideshow called “{name}”.")
    (d / name).mkdir()
    _changed()
    return name


def rename_slideshow(db: Session, name: str, new: str) -> str:
    """Rename a slideshow's folder (its pictures and order go with it): the new name. NotFound when it isn't there;
    ValueError for a name another slideshow has (any case) or one a folder can't have. Only the case can change too."""
    name, new = checked_name(name, "slideshow"), checked_name(new, "slideshow")
    d = folder(db) / SLIDESHOWS
    if not (d / name).is_dir():
        raise NotFound("That slideshow isn't there.")
    if new == name:
        return new
    if new.lower() != name.lower() and any(e.name.lower() == new.lower() for e in os.scandir(d)):
        raise ValueError(f"There's already a slideshow called “{new}”.")
    try:
        os.rename(d / name, d / new)
    except OSError as e:
        raise ValueError(f"Couldn't rename the slideshow's folder: {e.strerror or e}") from None
    _changed()
    return new


def remove_slideshow(db: Session, name: str) -> None:
    """Delete a slideshow: its pictures, then its folder, which is only removed once nothing else is left in it."""
    d = _slideshow_dir(db, name, must_be_there=True)
    for n in _pictures_in(d):
        (d / n).unlink(missing_ok=True)
    (d / ORDER_FILE).unlink(missing_ok=True)  # Farmhand's own: its order
    _changed()
    try:
        d.rmdir()
    except OSError:
        raise ValueError(f"The slideshow's pictures are deleted, but its folder still holds other files, so it was left: {d}") from None


# ------------------------------------------------------------------ the music


def track_path(db: Session, name: str) -> Path:
    """One of the music's tracks. NotFound when it isn't there."""
    path = folder(db) / MUSIC / checked_name(name, "track")
    if path.suffix.lower() not in TRACK_TYPES or not path.is_file():
        raise NotFound("That track isn't there.")
    return path


def track_paths(db: Session) -> list[Path]:
    """The music's tracks, in name order ([] when there are none, or the stream folder can't be used now)."""
    try:
        d = folder(db) / MUSIC
    except storage.StorageUnavailableError:
        return []
    return [d / n for n in _files_in(d, TRACK_TYPES)]


def add_track(db: Session, filename: str, data: bytes) -> str:
    """Write an uploaded MP3 into the music: its name (numbered when one of that name is there)."""
    name = Path(filename or "").name
    if Path(name).suffix.lower() not in TRACK_TYPES:
        raise ValueError("The music has to be MP3 files.")
    if len(data) > TRACK_MAX:
        raise ValueError("A track uploaded here has to be under 50 MB. Copy bigger ones into the stream folder's music folder yourself.")
    name = checked_name(name, "track")
    d = folder(db, make=True) / MUSIC
    name = _free_name(d, name)
    storage.write_bytes_atomically(d / name, data)
    _changed()
    return name


def remove_track(db: Session, name: str) -> None:
    track_path(db, name).unlink()
    _changed()
