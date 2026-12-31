"""
The one stream designed in Stream control, kept as an app_settings row (DESIGN_KEY) and checked on the way in as the
stream plugins check their own (live_stream/choices.py there): the grid and its squares, taking turns, the size, the
colours and words' font, the music, the holding screen, the stream delay, and the title and description each site
shows. What only one site has (a stream key, a sign-in, YouTube's privacy or Twitch's category) stays in its plugin.

Each save adds one to `revision`, so a stream plugin asking for the design knows when it has changed.
"""
from __future__ import annotations

import json

from sqlalchemy.orm import Session

from ...timeutil import utc_iso, utc_now
from .. import app_settings
from .constants import (DEFAULT_BACKGROUND, DEFAULT_BORDER, DEFAULT_MUSIC_VOLUME, DEFAULT_RESOLUTION, DEFAULT_TEXT_COLOR, DELAY,
                        HOLDING_DEFAULTS, HOLDING_TEXT_MAX, LAYOUTS, RESOLUTION_LABELS, RESOLUTIONS, SECONDS)
from .design_checks import OWN_MUSIC, apply, music_folders, usable_side, usable_volume
from .fonts import DEFAULT_FONT, FONTS
from .squares import _cell, _color, _named

DESIGN_KEY = "stream_control_design"
SAVED = ("cols", "rows", "cells", "show_status", "layout", "seconds_all", "seconds_each", "resolution", "border_color",
         "background", "font", "color", "music", "music_volume", "music_shuffle", "music_from", "delay", "holding", "title",
         "description")

TRIES = 5  # a save that keeps meeting another one in between gives up after this many goes


class Changed(Exception):
    """Saved from somewhere else (another tab, another person) since the page sending a change read it: nothing was
    overwritten (409)."""

    def __init__(self, what: str = "The stream's design was"):
        super().__init__(f"{what} changed somewhere else (another tab or another person) since this page loaded it, "
                         "so nothing was saved. Reload to see what's saved now, then make your change again.")


def _read(db: Session) -> tuple[str | None, dict]:
    """(the row's text as stored right now, for _write to check it's unchanged; the design kept in it)."""
    text = app_settings.fresh(db, DESIGN_KEY)
    try:
        raw = json.loads(text or "{}")
    except ValueError:
        return text, {}
    return text, raw if isinstance(raw, dict) else {}


def _saved(db: Session) -> dict:
    return _read(db)[1]


def _seconds(raw: dict, name: str) -> int:
    least, most, default = SECONDS[name]
    v = raw.get(name)
    return v if isinstance(v, int) and not isinstance(v, bool) and least <= v <= most else default


def _holding(raw) -> dict:
    """The holding screen as kept: {text, image (a picture of the stream folder's), background, color, font (None: the stream's)}."""
    raw = raw if isinstance(raw, dict) else {}
    text = raw.get("text") if isinstance(raw.get("text"), str) else HOLDING_DEFAULTS["text"]
    return {
        "text": text[:HOLDING_TEXT_MAX],
        "image": _named(raw.get("image")),
        "background": _color(raw.get("background"), None),
        "color": _color(raw.get("color"), None),
        "font": raw.get("font") if raw.get("font") in FONTS else None,
    }


def settings(db: Session) -> dict:
    """
    The design: {cols, rows, cells: [one per square, row by row: a camera {"camera": "printer id:camera name", ...}, a
    card (squares._cell) or None], cameras (the cameras' keys, square by square), show_status (each printer's name and
    print written on its camera), layout: "grid" | "cycle", seconds_all, seconds_each, resolution, border_color,
    background, font, color (the stream's words', every square's unless it has its own), music, music_volume (0 to
    100), music_shuffle, delay (seconds each plugin holds the stream before its site gets it), holding (the holding
    screen), title, description, revision (one more each save), saved_at}.
    """
    return _settings_of(_saved(db))


def _settings_of(raw: dict) -> dict:
    """settings() of the design as kept in the row."""
    text = lambda name: raw.get(name) if isinstance(raw.get(name), str) else ""  # noqa: E731
    if isinstance(raw.get("cells"), list) and usable_side(raw.get("cols")) and usable_side(raw.get("rows")):
        cols, rows = raw["cols"], raw["rows"]
        cells = [_cell(c) for c in raw["cells"][: cols * rows]]
    else:
        cols, rows, cells = 1, 1, []
    cells += [None] * (cols * rows - len(cells))
    return {
        "cols": cols,
        "rows": rows,
        "cells": cells,
        "cameras": [c["camera"] for c in cells if c and "camera" in c],
        "show_status": raw.get("show_status", True) is not False,
        "layout": raw.get("layout") if raw.get("layout") in LAYOUTS else "grid",
        "resolution": raw.get("resolution") if raw.get("resolution") in RESOLUTIONS else DEFAULT_RESOLUTION,
        "seconds_all": _seconds(raw, "seconds_all"),
        "seconds_each": _seconds(raw, "seconds_each"),
        "border_color": _color(raw.get("border_color"), DEFAULT_BORDER),
        "background": _color(raw.get("background"), DEFAULT_BACKGROUND),
        "font": raw.get("font") if raw.get("font") in FONTS else DEFAULT_FONT,
        "color": _color(raw.get("color"), DEFAULT_TEXT_COLOR),
        "music": raw.get("music") is not False,
        "music_volume": raw["music_volume"] if usable_volume(raw.get("music_volume")) else DEFAULT_MUSIC_VOLUME,
        "music_shuffle": raw.get("music_shuffle", True) is not False,
        "music_from": music_folders(raw.get("music_from")) or [OWN_MUSIC],
        "delay": raw["delay"] if type(raw.get("delay")) is int and DELAY[0] <= raw["delay"] <= DELAY[1] else DELAY[2],
        "holding": _holding(raw.get("holding")),
        "title": text("title"),
        "description": text("description"),
        "revision": raw["revision"] if type(raw.get("revision")) is int and raw["revision"] >= 0 else 0,
        "saved_at": raw.get("saved_at") if isinstance(raw.get("saved_at"), str) else None,
    }


def resolutions() -> list[dict]:
    return [{"key": k, "label": RESOLUTION_LABELS[k]} for k in RESOLUTIONS]


def save(db: Session, sent: dict) -> dict:
    """
    Change what's sent (a key left out, or None, stays as it was). The grid comes as cols, rows and cells together;
    or `cameras`, a list of cameras, which makes a grid just big enough for them, in that order. Anything that can't be
    used is refused with why (ValueError).

    `base_revision`, when sent, is the revision the page's copy was read at: if the design has been saved since (another
    tab, another person), nothing is saved and Changed says so (409), rather than putting back what that save changed.
    Two saves at the very same moment can't both write the same next revision (_write lets only one through; the other
    is checked again against what it wrote).
    """
    base = sent.get("base_revision")
    if base is not None and type(base) is not int:
        raise ValueError("The design's revision has to be a whole number.")
    for _ in range(TRIES):
        was, raw = _read(db)
        now = _settings_of(raw)
        if base is not None and base != now["revision"]:
            raise Changed()
        apply(now, sent)
        if _write(db, was, {k: now[k] for k in SAVED}, now["revision"]):
            return settings(db)
    raise Changed()


def _write(db: Session, was: str | None, kept: dict, revision: int) -> bool:
    """Keep `kept` as the design at the next revision, if the row is still `was` (_read): False when another save got
    there first (nothing written; read it again and redo the change)."""
    text = json.dumps({**kept, "revision": revision + 1, "saved_at": utc_iso(utc_now())})
    return app_settings.swap(db, DESIGN_KEY, was, text)


def rename_slideshow(db: Session, old: str, new: str) -> int:
    """A slideshow's folder was renamed: every square showing it, in the design and each saved layout, shows it by its
    new name. How many squares changed."""
    from . import layouts as saved_layouts

    def follow(cells) -> int:
        n = 0
        for c in cells:
            if isinstance(c, dict) and "camera" not in c and c.get("slideshow") == old:
                c["slideshow"] = new
                n += 1
        return n

    changed = 0
    for _ in range(TRIES):
        was, raw = _read(db)
        changed = follow(raw.get("cells") or [])
        if not changed or _write(db, was, {k: v for k, v in raw.items() if k not in ("revision", "saved_at")},
                                 _settings_of(raw)["revision"]):
            break
    in_layouts = 0

    def in_saved(layouts: list[dict]) -> list[dict] | None:
        nonlocal in_layouts
        in_layouts = sum(follow(lay["cells"]) for lay in layouts)
        return layouts if in_layouts else None

    saved_layouts.change(db, in_saved)
    return changed + in_layouts


def rename_slideshow_folder(db: Session, old: str, name: str) -> str:
    """Rename a slideshow's folder in the stream folder (media.rename_slideshow), and every square showing it follows
    (rename_slideshow). Its new name, as the folder has it."""
    from . import media

    new = media.rename_slideshow(db, old, name)
    if new != old:
        rename_slideshow(db, old, new)
    return new


def put_whole(db: Session, raw: dict) -> None:
    """A design brought back by Load all settings: kept as it was written (read through settings() as any other)."""
    if isinstance(raw, dict):
        for _ in range(TRIES):
            was, kept = _read(db)
            if _write(db, was, {k: raw[k] for k in SAVED if k in raw}, _settings_of(kept)["revision"]):
                return
