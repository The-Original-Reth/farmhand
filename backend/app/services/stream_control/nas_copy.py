"""
Stream control's pictures, slideshows and music are worked from a copy of Farmhand's own (WORKING, on Farmhand's own
disk), and kept in step with the stream folder beside the STL folder (on the NAS, when that's where the files are),
which stays the copy people see and copy files into by hand. So the page and the stream plugins never wait on the NAS:
a NAS that's slow or away only holds up the copying, never the stream.

Kept in step both ways, in the background (CopyWorker: soon after a change made through Farmhand, else every EVERY
seconds; and when Scan folder is pressed or the design saved):

- a file added, replaced or taken out through Farmhand is copied to the NAS, or taken out of it;
- a file added or replaced on the NAS by hand is copied in, and one taken out there by hand is taken out here too.

Which side changed is told by what each file was when the two were last the same (STATE, in the working copy: each
file's size and modified time on each side). A file changed on both sides since: the newer wins. Only the stream
folder's own files are ever copied or taken out (pictures, slideshows' pictures and their order, music): nothing
else in it is touched, and a slideshow's folder is only taken out once nothing else is left in it. A folder or file that
couldn't be read (the NAS hiccuped) isn't taken as deleted: it's left as it is on both sides, and tried again.

Until the first copying from the NAS has finished (after updating to this, or on a new disk), Stream control goes on
working from the NAS folder itself, as it did before, so the stream plugins never see the folder half there.
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import threading
import time
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from ... import storage
from ...periodic import PeriodicWorker
from .nas_plan import Do, decide

log = logging.getLogger("farmhand")

WORKING = ("stream-control", "stream")  # under Farmhand's own storage folder
STATE = ".farmhand-nas-copy.json"  # in the working copy: {"nas": its path, "files": {rel: [size, here_ns, nas_ns]}, "done": bool}
EVERY = 60  # seconds between looks at the NAS folder when nothing changed through Farmhand
SOON = 3  # seconds after a change through Farmhand that it's copied
# A NAS folder found with none of the files it had, while there were at least this many: taken as one that isn't the
# right folder or isn't all there (not as everything having been deleted by hand), so nothing is taken out here
LOOKS_EMPTIED = 3
COUNTED = {Do.COPY_IN: "copied_in", Do.COPY_OUT: "copied_out", Do.TAKE_OUT_HERE: "taken_out_here", Do.TAKE_OUT_THERE: "taken_out_there"}

_lock = threading.Lock()  # one copying at a time
_status = {"copied_at": None, "error": None, "copying": False}
_wake = threading.Event()


def working_root() -> Path:
    return storage.local_root().joinpath(*WORKING)


def _beside(stl_root: Path) -> Path:
    """The stream folder beside this STL folder."""
    from .media import FOLDER_NAME

    return storage.named_folder(stl_root.parent, FOLDER_NAME)


def nas_root() -> Path:
    """The stream folder beside the STL folder (on the NAS, when that's where the files are): StorageUnavailableError
    while it can't be used (its share unmounted, say)."""
    return _beside(storage.ready_root("stl"))


def nas_root_named() -> Path:
    """Where the NAS folder is, whether or not it can be used now (for the page)."""
    return _beside(storage.effective_root("stl"))


def _state() -> dict:
    try:
        got = json.loads((working_root() / STATE).read_text(encoding="utf-8"))
        return got if isinstance(got, dict) else {}
    except (OSError, ValueError):
        return {}


def ready() -> bool:
    """The working copy has been filled from the NAS folder once: Stream control works from it."""
    return bool(_state().get("done"))


def status() -> dict:
    """{working (Stream control works from Farmhand's own copy), copied_at (when the NAS was last in step), error (why
    it couldn't be, or None), copying, waiting (changes made through Farmhand not on the NAS yet)}."""
    return {"working": ready(), **_status, "waiting": _wake.is_set()}


def changed() -> None:
    """Something was changed through Farmhand: copied to the NAS soon."""
    _wake.set()


# ------------------------------------------------------------------ copying


class Listing:
    """One side's files as found (_list)."""

    def __init__(self) -> None:
        self.files: dict[str, tuple[int, int]] = {}
        self.unread: dict[str, str] = {}  # what couldn't be read ("music/", or one file), and why

    def missed(self, rel: str) -> bool:
        """It may be there: it, or the folder it's in, couldn't be read."""
        return any(rel == u or (u.endswith("/") and rel.startswith(u)) for u in self.unread)


def _list(root: Path) -> Listing:
    """The stream folder's own files: {"images/logo.png": (size, modified ns), "slideshows/Prints/a.jpg": ...,
    "slideshows/Prints/.farmhand-order.json": ..., "music/beat.mp3": ...}, plus each slideshow's folder ("slideshows/Prints/":
    (-1, 0)); and what couldn't be read, which isn't the same as not being there."""
    from .media import IMAGES, MUSIC, ORDER_FILE, PICTURE_TYPES, SLIDESHOWS, TRACK_TYPES

    out = Listing()

    def read(rel: str, look: Callable, nothing):
        try:
            return look()
        except FileNotFoundError:
            return nothing  # (it isn't there)
        except OSError as e:
            out.unread[rel] = e.strerror or str(e)
            return nothing

    def add(prefix: str, types: dict, order: bool = False) -> None:
        for e in read(prefix, lambda: list(os.scandir(root / prefix)), []):
            if not ((Path(e.name).suffix.lower() in types and not e.name.startswith(".")) or (order and e.name == ORDER_FILE)):
                continue
            st = read(prefix + e.name, lambda e=e: e.stat() if e.is_file() else None, None)
            if st:
                out.files[prefix + e.name] = (st.st_size, st.st_mtime_ns)

    add(f"{IMAGES}/", PICTURE_TYPES)
    add(f"{MUSIC}/", TRACK_TYPES)
    slideshows = f"{SLIDESHOWS}/"
    shows = read(slideshows, lambda: [e.name for e in os.scandir(root / SLIDESHOWS) if e.is_dir() and not e.name.startswith(".")], [])
    for name in shows:
        out.files[f"{slideshows}{name}/"] = (-1, 0)
        add(f"{slideshows}{name}/", PICTURE_TYPES, order=True)
    return out


def _copy(source: Path, target: Path) -> None:
    """A file copied whole or not at all (under a temporary name, then renamed), keeping its modified time, so the
    stream plugins' stamps of it stay the same whichever copy they're read from."""
    target.parent.mkdir(parents=True, exist_ok=True)
    with storage.written_whole(target) as part:
        shutil.copyfile(source, part)
        st = source.stat()
        os.utime(part, ns=(st.st_atime_ns, st.st_mtime_ns))


def _take_out(root: Path, rel: str) -> None:
    """One of the stream folder's own files taken out; a slideshow's folder only once nothing at all is left in it."""
    path = root / rel
    if rel.endswith("/"):
        try:
            path.rmdir()
        except OSError:
            pass  # (something else is in it, or it's gone: left as it is)
    else:
        path.unlink(missing_ok=True)


def sync(db: Session | None = None) -> dict:
    """The working copy and the NAS folder brought in step (see the module's notes): {copied_in, copied_out,
    taken_out_here, taken_out_there}. StorageUnavailableError while the NAS folder can't be used; OSError when copying
    failed part-way, or part of a folder couldn't be read (what was copied stays copied, and is remembered)."""
    with _lock:
        _status["copying"] = True
        _wake.clear()
        try:
            done = _sync()
            _status["copied_at"], _status["error"] = datetime.now(timezone.utc).isoformat(), None
            return done
        except (storage.StorageUnavailableError, OSError) as e:
            _status["error"] = str(e) if isinstance(e, storage.StorageUnavailableError) else f"Copying failed: {e.strerror or e}"
            raise
        finally:
            _status["copying"] = False


def _sync() -> dict:
    nas = nas_root()
    here = working_root()
    here.mkdir(parents=True, exist_ok=True)
    state = _state()
    if state.get("nas") != str(nas):  # (first time, or the stream folder is another one now: no deletions either way)
        state = {"nas": str(nas), "files": {}, "done": False}
    last: dict[str, list] = state.get("files") or {}
    state["files"] = last
    _make_folders(here, nas)
    found_here, found_there = _list(here), (_list(nas) if nas.is_dir() else Listing())
    mine, theirs = found_here.files, found_there.files
    emptied = not theirs and len(last) >= LOOKS_EMPTIED
    if emptied:
        log.warning("The NAS stream folder %s has none of the %d files it had: nothing is taken out of Farmhand's copy", nas, len(last))

    def save() -> None:
        storage.write_text_atomically(here / STATE, json.dumps(state))

    counts = dict.fromkeys(COUNTED.values(), 0)
    # (each slideshow's folder after its files, so one emptied is taken out once its files are)
    # (what either side couldn't read may be there all the same: left for the next time)
    for rel in sorted(set(mine) | set(theirs) | set(last), key=lambda r: (r.endswith("/"), r)):
        if found_here.missed(rel) or found_there.missed(rel):
            continue
        do = decide(mine.get(rel), theirs.get(rel), last.get(rel), nas_emptied=emptied)
        if rel.endswith("/"):
            _do_folder(do, rel, here, nas, last)
            continue
        if do is Do.REMEMBER:  # (from the listing: a file that's the same isn't asked about again on the NAS)
            last[rel] = [*mine[rel], theirs[rel][1]]
            continue
        _do_file(do, rel, here, nas, last)
        if do in COUNTED:
            counts[COUNTED[do]] += 1
        if do in (Do.COPY_OUT, Do.COPY_IN):
            save()  # (after each file: copying that fails part-way is picked up where it stopped)
    # the folders the slideshows had, gone from both sides: forgotten
    for rel in [r for r in last if r.endswith("/") and not found_there.missed(r) and not (here / r).is_dir() and not (nas / r).is_dir()]:
        last.pop(rel)
    unread = [("Farmhand's copy", *u) for u in found_here.unread.items()] + [("the NAS", *u) for u in found_there.unread.items()]
    if not unread:
        state["done"] = True
    save()
    if any(counts.values()):
        from . import media

        media.forget(at_once=True)
        log.info("Stream control's folder and the NAS copy brought in step: %s", counts)
    if unread:  # (once the rest is done; a first copying isn't finished until all of it could be read)
        where, rel, why = unread[0]
        more = f", and {len(unread) - 1} more," if len(unread) > 1 else ""
        raise OSError(f"“{rel.rstrip('/')}” on {where}{more} couldn't be read ({why}). It's left as it was, and tried again in a minute.")
    return counts


def _make_folders(here: Path, nas: Path) -> None:
    """The pictures', slideshows' and music's folders on both sides: each there to copy into by hand."""
    from .media import IMAGES, MUSIC, SLIDESHOWS

    for d in (IMAGES, SLIDESHOWS, MUSIC):
        for root in (here, nas):
            try:
                (root / d).mkdir(parents=True, exist_ok=True)
            except OSError:
                pass  # (a read-only share: what's there is still copied in)


def _do_file(do: Do, rel: str, here: Path, nas: Path, last: dict[str, list]) -> None:
    """What was decided for one file done, and `last` (each file when the two were last the same) kept to match."""
    if do is Do.NOTHING:
        return
    if do is Do.COPY_OUT:
        _copy(here / rel, nas / rel)
    elif do is Do.COPY_IN:
        _copy(nas / rel, here / rel)
    elif do is Do.TAKE_OUT_THERE:
        _take_out(nas, rel)
    elif do is Do.TAKE_OUT_HERE:
        _take_out(here, rel)
    if do in (Do.COPY_OUT, Do.COPY_IN):
        mine, theirs = (here / rel).stat(), (nas / rel).stat()
        last[rel] = [mine.st_size, mine.st_mtime_ns, theirs.st_mtime_ns]
    else:
        last.pop(rel, None)


def _do_folder(do: Do, rel: str, here: Path, nas: Path, last: dict[str, list]) -> None:
    """The same for a slideshow's folder ("slideshows/Prints/"): made, or taken out once it's empty."""
    if do is Do.COPY_OUT:
        (nas / rel).mkdir(parents=True, exist_ok=True)
    elif do is Do.COPY_IN:
        (here / rel).mkdir(parents=True, exist_ok=True)
    elif do is Do.TAKE_OUT_THERE:
        _take_out(nas, rel)
    elif do is Do.TAKE_OUT_HERE:
        _take_out(here, rel)
    if (here / rel).is_dir() and (nas / rel).is_dir():
        last[rel] = [-1, 0, 0]
    else:
        last.pop(rel, None)


def sync_quietly() -> dict | None:
    """sync(), what went wrong only remembered (status()) and logged."""
    try:
        return sync()
    except (storage.StorageUnavailableError, OSError) as e:
        log.info("Stream control's folder couldn't be copied to or from the NAS: %s", e)
        return None


class CopyWorker(PeriodicWorker):
    name, failure, log = "stream-nas-copy", "Copying Stream control's folder to or from the NAS failed", log

    def __init__(self):
        super().__init__(interval=SOON, first_wait=5)
        self._last = 0.0

    def run_once(self) -> None:
        # (until the first copying from the NAS is done, tried every few seconds; after it failed, every EVERY seconds
        # like the rest, so a NAS that's away or slow isn't asked again and again)
        if _wake.is_set() or time.monotonic() - self._last >= EVERY or (not ready() and not _status["error"]):
            self._last = time.monotonic()
            sync_quietly()


worker = CopyWorker()
