"""
What the plugin API answers (/plugin-api/v1/, docs/plugins.md has every shape). Each answer is kept for a few seconds
(cache.py), so plugins asking often don't load Farmhand or its printers. Nothing secret is ever in one: no Moonraker
API key, PrusaLink password or share login.

v1 only ever gains fields and endpoints; nothing here is renamed or taken away (that would be v2).
"""
from __future__ import annotations

import datetime as dt
import json
from functools import lru_cache
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...models import Printer, PrintJob
from ...timeutil import as_utc, utc_iso
from .. import cameras, config_service, moonraker, print_progress, prusalink
from ..camera_streams import stream_address, turn_filters
from .cache import kept
from .events import outcome_of

PRINTERS_SECONDS = 5.0
CAMERAS_SECONDS = 15.0  # each Klipper printer is asked for its cameras: kept longer
PRINT_SECONDS = 3.0
FARM_SECONDS = 10.0
MAINTENANCE_SECONDS = 300.0  # a Klipper printer's reminders are asked of its Moonraker: kept five minutes
PRINTS_LIMIT = 200  # prints ended since a time, at most per answer (`more` says there are others)

PALETTES = Path(__file__).with_name("palettes.json")  # frontend/src/palettes.js's schemes (npm run export:palettes)


def printers(db: Session) -> dict:
    """Every printer in service: its id, name, how Farmhand talks to it, and where."""
    return kept("printers", PRINTERS_SECONDS, lambda: {"printers": [_printer(p) for p in _active(db)]})


def _active(db: Session) -> list[Printer]:
    return list(db.scalars(select(Printer).where(Printer.decommissioned.is_(False)).order_by(Printer.name)))


def _printer(p: Printer) -> dict:
    return {
        "id": p.id, "name": p.name, "kind": p.kind, "connection_type": p.connection_type,
        "status_from": p.status_from,  # the plugin (its id) reporting its status, or null: Farmhand asks it itself
        "web_ui": p.web_ui,  # a Klipper printer's web page at mainsail_url: "Mainsail" | "Fluidd"; null for a Prusa
        # its printer profiles (the slicer presets its 3MFs were sliced with), and the one the operator made its default
        "printer_profiles": sorted(s.name for s in p.sub_printers),
        "default_printer_profile": next((s.name for s in p.sub_printers if s.id == p.default_sub_printer_id), None),
        "addresses": {
            "wired_ip": p.wired_ip, "wireless_ip": p.wireless_ip,
            "moonraker_url": p.moonraker_url if p.connection_type == "moonraker" else None,
            "mainsail_url": p.mainsail_url if p.connection_type == "moonraker" else None,
            "prusalink_url": p.prusalink_url if p.connection_type == "prusalink" else None,
            "camera_address": p.camera_address,
        },
    }


def cameras_of_farm(db: Session, relay_host: str | None = None) -> dict:
    """
    Every printer in service with its cameras, each with where ffmpeg reads it, or why it can't be streamed.
    relay_host: the address the plugin reached Farmhand at, where it reads the cameras Farmhand relays.
    """
    return {"printers": [kept(("cameras", p.id, relay_host), CAMERAS_SECONDS, lambda p=p: _cameras(p, relay_host))
                         for p in _active(db)]}


def _cameras(printer: Printer, relay_host: str | None = None) -> dict:
    found = cameras.printer_cameras(printer)
    out = []
    for cam in found["webcams"]:
        entry = {
            "name": cam.get("name") or "Camera", "kind": None, "url": None, "ffmpeg_input": None,
            "rotation": int(cam.get("rotation") or 0), "flip_horizontal": bool(cam.get("flip_horizontal")),
            "flip_vertical": bool(cam.get("flip_vertical")), "ffmpeg_filters": turn_filters(cam),
            "aspect_ratio": cam.get("aspect_ratio"), "target_fps": cam.get("target_fps"),
            "snapshot_url": cam.get("snapshot_url"), "error": None,
        }
        try:
            address = stream_address(printer, cam, relay_host)
            entry.update(kind=address.kind, url=address.url, ffmpeg_input=address.input_args)
        except ValueError as e:
            entry["error"] = str(e)
        out.append(entry)
    return {"printer_id": printer.id, "printer_name": printer.name, "cameras": out, "error": found["error"]}


def print_of(db: Session, printer: Printer) -> dict:
    """{state, progress, file, error} of the print under way (print_progress.progress)."""
    return kept(("print", printer.id), PRINT_SECONDS, lambda: print_progress.progress(db, printer))


def prints_ended(db: Session, since: dt.datetime) -> dict:
    """
    The prints that ended at or after `since` (oldest first, at most PRINTS_LIMIT), from Farmhand's record of them:
    each printer's own job id, file, start, end and outcome. A Klipper printer's prints come in with the history sync
    (every 15 minutes), a Prusa's as they're seen ending.
    """
    rows = list(db.scalars(
        select(PrintJob).where(PrintJob.end_time.is_not(None), PrintJob.end_time >= as_utc(since))
        .order_by(PrintJob.end_time, PrintJob.id).limit(PRINTS_LIMIT + 1)
    ))
    names = {p.id: p.name for p in db.scalars(select(Printer))}
    return {
        "prints": [{
            "printer_id": r.printer_id, "printer_name": names.get(r.printer_id), "job_id": r.job_id,
            "file": r.filename or None, "started": utc_iso(r.start_time), "ended": utc_iso(r.end_time),
            "outcome": outcome_of(r.status),
        } for r in rows[:PRINTS_LIMIT]],
        "more": len(rows) > PRINTS_LIMIT,  # ask again from the last one's `ended` for the rest
    }


def maintenance(db: Session) -> dict:
    """Every printer in service: where its 1500-hour service stands, and its maintenance reminders with what's due."""
    return {"printers": [kept(("maintenance", p.id), MAINTENANCE_SECONDS, lambda p=p: _maintenance(p)) for p in _active(db)]}


def _maintenance(printer: Printer) -> dict:
    service = printer.service
    out = {
        "printer_id": printer.id, "printer_name": printer.name,
        "service": {k: service[k] for k in ("state", "enabled", "interval_hours", "hours_since", "started_at")},
        "reminders": [], "error": None,
    }
    if printer.connection_type == "moonraker" and not printer.moonraker_url:
        out["error"] = f"{printer.name} has no Moonraker address, so its maintenance reminders can't be read."
        return out
    try:
        entries = moonraker.list_maintenance(printer)["entries"]
    except (moonraker.MoonrakerError, prusalink.PrusaLinkError) as e:
        out["error"] = str(e)
        return out
    out["reminders"] = [{
        "id": e["id"], "name": e["name"], "state": e["state"],
        "started_at": utc_iso(dt.datetime.fromtimestamp(e["start_time"], dt.timezone.utc)) if e.get("start_time") else None,
        "checks": e["checks"],
    } for e in entries if e["state"] in ("ok", "due")]  # open reminders; done ones and plain log entries are left out
    return out


def farm(db: Session) -> dict:
    """Farmhand's colours (the scheme chosen on the Appearance page, as the pages show it) and the farm's time zone."""
    def make() -> dict:
        config = config_service.get_config(db)
        look = config["appearance"]
        mode, colors = palette(look["scheme"], look["contrast"], look["file_name_color"])
        return {"scheme": look["scheme"], "mode": mode, "colors": colors, "time_zone": config["preferences"].get("time_zone")}
    return kept("farm", FARM_SECONDS, make)


@lru_cache(maxsize=1)
def _schemes() -> dict:
    return json.loads(PALETTES.read_text(encoding="utf-8"))


def palette(scheme: str, contrast: int, file_name_color: str = "auto") -> tuple[str, dict]:
    """
    (mode, colours) as the pages apply them (frontend/src/appearance.js): the scheme's colours, the three text colours
    drawn toward the heading colour by the text brightness setting, and the 3MF file name colour if one was chosen.
    """
    schemes = _schemes()
    chosen = schemes.get(scheme) or next(iter(schemes.values()))
    colors = dict(chosen["colors"])
    t = min(100, max(0, int(contrast or 0))) / 100
    for key in ("textPrimary", "textMuted", "textFaint"):
        colors[key] = _mix(colors[key], colors["heading"], t)
    if file_name_color and file_name_color != "auto":
        colors["fileName"] = file_name_color
    return chosen["mode"], colors


def _mix(a: str, b: str, t: float) -> str:
    """Blend two #RRGGBB colours (t = 0 is a), rounding as JavaScript's Math.round does."""
    channel = lambda hex_, i: int(hex_[1 + i * 2: 3 + i * 2], 16)  # noqa: E731
    out = [int(channel(a, i) + (channel(b, i) - channel(a, i)) * t + 0.5) for i in range(3)]
    return "#" + "".join(f"{v:02X}" for v in out)
