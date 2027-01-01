"""
Previews that can take long to draw (a STEP assembly: up to a minute and a half) are drawn after the upload is saved, on a
thread of their own, so the upload never waits for one longer than a few seconds. The page shows such a preview the next
time it loads the project. One is drawn at a time: turning an assembly into triangles takes a processor to itself.
"""
from __future__ import annotations

import logging
import threading

from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.orm.exc import StaleDataError

from .. import storage
from ..thumbnails.cad_preview import render_cad_preview

log = logging.getLogger("farmhand.cad_preview")

WAIT_S = 5  # how long an upload waits for its preview: most are ready by then, and shown straight away
_drawing = threading.Lock()


def draw(db: Session, version_cls: type, version_id: int, path: str) -> threading.Thread:
    """
    Draw the preview of a version that's just been saved (committed) and record it, waiting for it WAIT_S at most.
    Fails soft, like every preview. Returns the thread drawing it.
    """
    sessions = sessionmaker(bind=db.get_bind(), future=True)
    thread = threading.Thread(target=_draw, args=(sessions, version_cls, version_id, path), name="slow-preview", daemon=True)
    thread.start()
    thread.join(WAIT_S)
    return thread


def _draw(sessions: sessionmaker, version_cls: type, version_id: int, path: str) -> None:
    try:
        with _drawing:
            png = render_cad_preview(path)
            if png:
                with sessions() as db:
                    _record(db, version_cls, version_id, png)
    except Exception:  # noqa: BLE001 - the file is saved; it just goes without a preview
        log.exception("Couldn't draw the preview of %s", path)


def _record(db: Session, version_cls: type, version_id: int, png: bytes) -> None:
    v = db.get(version_cls, version_id)
    if v is None:
        return  # deleted while it was being drawn
    thumb = storage.save_preview_beside(v.file_path, png)  # (where the file is now: it may have been moved meanwhile)
    if thumb is None:
        return
    v.thumbnail_path = thumb
    try:
        db.commit()
    except StaleDataError:  # deleted just now
        db.rollback()
        storage.delete_files([thumb])
