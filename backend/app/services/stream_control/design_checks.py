"""
A change to the stream's design (design.py) checked before it's kept: each setting by its own check, which answers what
to keep or says why not (ValueError, in words the page shows).
"""
from __future__ import annotations

import math
from collections.abc import Callable

from .constants import (CAMERA_KEY, COLOR, DELAY, DESCRIPTION_MAX, HOLDING_TEXT_MAX, LAYOUTS, MAX_CAMERAS, MAX_SIDE, RESOLUTIONS,
                        SECONDS, TITLE_MAX)
from .fonts import FONTS
from .squares import MAX_LAYERS, SLIDE_SECONDS, TEXT_MAX, _cell, _named

# Where the music comes from (music_from): Stream control's own music folder, and/or stream plugins' own (their ids):
# their tracks are listed and passed on from where they are, never copied (music_sources.py)
OWN_MUSIC = "stream-control"
MUSIC_FROM_MAX = 10
# the stream's own colours, as a refusal names them
COLOURS = {"border_color": "the border's colour", "color": "the colour of the stream's words", "background": "the stream's background colour"}


# ------------------------------------------------------------------ what's usable, sent or kept


def usable_side(v) -> int | None:
    return v if type(v) is int and 1 <= v <= MAX_SIDE else None


def usable_volume(v) -> bool:
    return type(v) is int and 0 <= v <= 100


def auto_grid(n: int) -> tuple[int, int]:
    """(columns, rows) of the smallest near-square grid that holds n squares (1x1 for none)."""
    cols = min(MAX_SIDE, max(1, math.ceil(math.sqrt(n))))
    return cols, min(MAX_SIDE, max(1, math.ceil(n / cols)))


def music_folders(raw) -> list[str]:
    """The music folders chosen, as kept: OWN_MUSIC and/or plugin ids, each once ([] for anything unusable)."""
    if not isinstance(raw, list):
        return []
    out = [x for x in dict.fromkeys(raw) if isinstance(x, str) and 0 < len(x) <= 40]
    return out[:MUSIC_FROM_MAX]


# ------------------------------------------------------------------ the grid and its squares


def check_cells(cols, rows, cells) -> list[dict | None]:
    """
    The squares as sent, made sure of: one per square of a cols x rows grid, each camera once, a card's words that fit,
    pictures and slideshows by names a file can have, a picture or a slideshow but not both, seconds in range. (A
    picture or slideshow not in the stream folder (yet) is allowed: the square shows its colour until it's there.)
    """
    if usable_side(cols) is None or usable_side(rows) is None:
        raise ValueError(f"The grid can be 1 to {MAX_SIDE} squares across and 1 to {MAX_SIDE} down.")
    if not isinstance(cells, list) or len(cells) != cols * rows:
        raise ValueError(f"Say what's in each of the grid's {cols * rows} squares.")
    out, seen = [], set()
    for raw in cells:
        cell = _cell(raw) if raw is not None else None
        if cell is None and raw is not None:
            raise ValueError("A square can hold a camera, a colour, a picture or a slideshow with words over it, or nothing.")
        if cell and "camera" in cell:
            if cell["camera"] in seen:
                raise ValueError("A camera can only be in one square.")
            seen.add(cell["camera"])
            _check_camera(cell)
        elif cell:
            _check_card(cell, raw)
        out.append(cell)
    return out


def _trim(piece: dict, too_long: Callable[[int], str]) -> None:
    """Its text without the spaces round it, when it fits; too_long(its length) says so when it doesn't."""
    piece["text"] = piece["text"].strip()
    if len(piece["text"]) > TEXT_MAX:
        raise ValueError(too_long(len(piece["text"])))


def _check_camera(cell: dict) -> None:
    layers = cell.get("layers") or []
    if len(layers) > MAX_LAYERS:
        raise ValueError(f"Up to {MAX_LAYERS} pieces of text can go on a camera; there are {len(layers)}.")
    for layer in layers:
        _trim(layer, lambda n: f"A piece of text on a camera can be up to {TEXT_MAX} characters; one has {n}.")


def _check_card(cell: dict, raw: dict) -> None:
    """A card (its colour, picture or slideshow, and words) as made sense of (cell), and as it was sent (raw)."""
    if raw.get("image") and raw.get("slideshow"):
        raise ValueError("A square shows a picture or a slideshow, not both.")
    for key, what in (("image", "picture"), ("slideshow", "slideshow")):
        if raw.get(key) and not cell[key]:
            raise ValueError(f"That isn't a name a {what} can have.")
    _trim(cell, lambda n: f"A square's text can be up to {TEXT_MAX} characters; this one has {n}.")
    for name, caption in cell["captions"].items():
        _trim(caption, lambda n, name=name: f"The text on “{name}” can be up to {TEXT_MAX} characters; it has {n}.")
    _check_card_layers(cell["layers"], "the square")
    for name, layers in cell["slide_layers"].items():
        _check_card_layers(layers, f"“{name}”")
    least, most, _ = SLIDE_SECONDS
    if raw.get("seconds") is not None and not _whole(raw["seconds"], least, most):
        raise ValueError(f"A slideshow shows each picture for {least} to {most} seconds.")


def _check_card_layers(layers: list[dict], where: str) -> None:
    if len(layers) > MAX_LAYERS:
        raise ValueError(f"Up to {MAX_LAYERS} more pictures and pieces of text can go on {where}; there are {len(layers)}.")
    for layer in layers:
        if layer["type"] == "text":
            _trim(layer, lambda n: f"A piece of text on {where} can be up to {TEXT_MAX} characters; one has {n}.")


def _camera_grid(cameras) -> dict:
    """A grid just big enough for these cameras, in that order (each once): {cols, rows, cells}."""
    keys: list[str] = []
    for k in cameras:
        if not isinstance(k, str) or not CAMERA_KEY.match(k):
            raise ValueError(f"That isn't a camera Farmhand knows: {str(k)[:60]}")
        if k not in keys:
            keys.append(k)
    if len(keys) > MAX_CAMERAS:
        raise ValueError(f"A stream can show up to {MAX_CAMERAS} cameras at once.")
    cols, rows = auto_grid(len(keys))
    return {"cols": cols, "rows": rows, "cells": [{"camera": k} for k in keys] + [None] * (cols * rows - len(keys))}


def _grid(now: dict, sent: dict) -> dict:
    """The grid as it's to be, when any of it is sent: cols, rows and cells (what's left out stays), or `cameras`."""
    new = {k: sent[k] if sent.get(k) is not None else now[k] for k in ("cols", "rows", "cells")}
    if any(sent.get(k) is not None for k in new):
        return {**new, "cells": check_cells(new["cols"], new["rows"], new["cells"])}
    return _camera_grid(sent["cameras"]) if sent.get("cameras") is not None else {}


# ------------------------------------------------------------------ every other setting: (value sent, value now) -> kept


def _whole(value, least: int, most: int) -> bool:
    return type(value) is int and least <= value <= most


def _colour(name: str):
    def check(value, _now) -> str:
        if not isinstance(value, str) or not COLOR.match(value):
            raise ValueError(f"Choose {COLOURS[name]} with the colour picker (#RRGGBB).")
        return value.upper()
    return check


def _on_or_off(value, _now) -> bool:
    return bool(value)


def _one_of(choices, why_not: str):
    def check(value, _now):
        if value not in choices:
            raise ValueError(why_not)
        return value
    return check


def _between(least: int, most: int, why_not: str):
    def check(value, _now) -> int:
        if not _whole(value, least, most):
            raise ValueError(why_not)
        return value
    return check


def _words(most: int, what: str):
    return lambda value, _now: _text(value, most, what)


def _seconds_of(name: str, what: str):
    least, most, _ = SECONDS[name]
    return _between(least, most, f"The time for {what} has to be from {least} to {most} seconds.")


def _music_from(value, _now) -> list[str]:
    picked = music_folders(value)
    if not picked:
        raise ValueError("Choose at least one music folder: Stream control's, or a stream's own.")
    return picked


def _check_holding(sent, now: dict) -> dict:
    """The holding screen as sent (only what's sent changes; null colours and font: the stream's own), checked."""
    if not isinstance(sent, dict):
        raise ValueError("The holding screen's settings didn't come through.")
    out = dict(now)
    if "text" in sent:
        if not isinstance(sent["text"], str) or len(sent["text"].strip()) > HOLDING_TEXT_MAX:
            raise ValueError(f"The holding screen's words can be up to {HOLDING_TEXT_MAX} characters.")
        out["text"] = sent["text"].strip()
    if "image" in sent:
        if sent["image"] is not None and _named(sent["image"]) is None:
            raise ValueError("Choose one of the stream folder's pictures for the holding screen.")
        out["image"] = sent["image"]
    for name, what in (("background", "background"), ("color", "words' colour")):
        if name in sent:
            if sent[name] is not None and not (isinstance(sent[name], str) and COLOR.match(sent[name])):
                raise ValueError(f"Choose the holding screen's {what} with the colour picker (#RRGGBB).")
            out[name] = sent[name].upper() if sent[name] else None
    if "font" in sent:
        if sent["font"] is not None and sent["font"] not in FONTS:
            raise ValueError("Choose one of the fonts listed for the holding screen's words.")
        out["font"] = sent["font"]
    return out


def _text(value, most: int, what: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"The stream's {what} has to be text.")
    value = value.strip()
    if len(value) > most:
        raise ValueError(f"The stream's {what} can be up to {most} characters; this one has {len(value)}.")
    return value


# In the order they're checked: with several wrong, the first is what's said
CHECKS = {
    **{name: _colour(name) for name in COLOURS},
    **dict.fromkeys(("show_status", "music", "music_shuffle"), _on_or_off),
    "music_from": _music_from,
    "holding": _check_holding,
    "delay": _between(DELAY[0], DELAY[1], f"The stream's delay has to be from {DELAY[0]} to {DELAY[1]} seconds."),
    "music_volume": _between(0, 100, "The music's volume has to be from 0 to 100%."),
    "font": _one_of(FONTS, "Choose one of the fonts listed for the stream's words."),
    "resolution": _one_of(RESOLUTIONS, "Choose 720p, 1080p or 2K."),
    "layout": _one_of(LAYOUTS, "Choose the whole grid, or taking turns."),
    "seconds_all": _seconds_of("seconds_all", "showing the whole grid"),
    "seconds_each": _seconds_of("seconds_each", "each camera"),
    "title": _words(TITLE_MAX, "title"),
    "description": _words(DESCRIPTION_MAX, "description"),
}


def apply(now: dict, sent: dict) -> None:
    """What's sent changed in `now` (design.settings() as it stands), each checked. One left out, or None, stays."""
    now.update(_grid(now, sent))
    for name, check in CHECKS.items():
        if sent.get(name) is not None:
            now[name] = check(sent[name], now[name])
