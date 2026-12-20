"""
The Reports page: the farm over one stretch of time (a month, a year, or any days from one date to another, in the
viewer's time zone), with what the Statistics, Farm cost and Power pages each work out side by side. Nothing is worked
out afresh here: each figure comes from the service behind its own page, added up over the days chosen.

- Statistics (services/farm_stats.py): the prints that started in the days chosen and how they ended, the printing
  time that fell in them (a print running across the first or last day is shared, as by week or month) and
  utilization, the filament they used, and the most printed models and projects.
- Filament and its cost (services/farm_cost.py): each printer's prints that used filament, by the day they started.
- Electricity (services/energy.py): each printer's meter rise by day (the whole printer, idle included) and its prints'
  own energy, each priced at its month's price per kWh (config_store.energy_price_for, as the Power page prices it).
  The meter's rise is also split into print time energy (while a print was running) and idle energy (while none was):
  energy.split_by_day.

A report is split by printer, and by month (a month the days chosen only partly cover counts just those days), so a
year shows how it went month by month. Retired printers are left out, as on the Statistics and Farm cost pages.
"""
from __future__ import annotations

import datetime as dt

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config_store
from ..models import Printer
from ..timeutil import utc_iso
from . import config_service, energy, farm_cost, farm_stats
from .energy import zone

MAX_DAYS = 3660  # about ten years: a report of more is refused

COUNTS = ("filament_prints", "unweighed", "uncosted", "estimated", "print_kwh_count")
FLAGS = ("partial", "unpriced")
AMOUNTS = ("grams", "filament_cost", "kwh", "print_kwh", "energy_cost", "print_energy_cost",
           "print_time_kwh", "print_time_cost", "idle_kwh", "idle_cost")
ROUNDED = {"grams": 1, "filament_cost": 2, "kwh": 3, "print_kwh": 3, "energy_cost": 2, "print_energy_cost": 2,
           "print_time_kwh": 3, "print_time_cost": 2, "idle_kwh": 3, "idle_cost": 2}


def parse_day(raw: str, what: str) -> dt.date:
    """A date as the page sends it ("2026-11-01"); ValueError saying which one, otherwise."""
    try:
        return dt.date.fromisoformat(raw)
    except (TypeError, ValueError):
        raise ValueError(f"The {what} date isn't a date: give it as year-month-day, like 2026-11-01.") from None


def windows(first: dt.date, last: dt.date, where, now: dt.datetime) -> list[dict]:
    """
    The days from `first` to `last` (both counted), split at each new month, in that time zone, oldest first:
    [{key: "2026-11", start, end (aware, UTC), elapsed (seconds of it gone by now)}], as farm_stats.periods gives them.
    """
    out = []
    day = first
    while day <= last:
        next_month = dt.date(day.year + day.month // 12, day.month % 12 + 1, 1)
        stop = min(next_month, last + dt.timedelta(days=1))
        # midnight there, in UTC (as farm_stats.periods: right across the clocks changing)
        start = dt.datetime(day.year, day.month, day.day, tzinfo=where).astimezone(dt.timezone.utc)
        end = dt.datetime(stop.year, stop.month, stop.day, tzinfo=where).astimezone(dt.timezone.utc)
        out.append({"key": f"{day.year}-{day.month:02d}", "start": start, "end": end,
                    "elapsed": max(0.0, (min(end, now) - start).total_seconds())})
        day = stop
    return out


# ------------------------------------------------------------------ filament and electricity, added up


def _blank() -> dict:
    return {**{k: 0 for k in COUNTS}, **{k: False for k in FLAGS}, **{k: None for k in AMOUNTS}}


def _add(a, b):
    """None + nothing stays None: the page shows "—" rather than 0."""
    return a if b is None else (a or 0) + b


def _add_filament(row: dict, day: dict) -> None:
    """One day's filament (a farm_cost day row) added to a row: its grams / cost only when some print's is known."""
    row["filament_prints"] += day["prints"]
    row["unweighed"] += day["unweighed"]
    row["uncosted"] += day["uncosted"]
    row["estimated"] += day.get("estimated", 0)
    if day["prints"] > day["unweighed"]:
        row["grams"] = _add(row["grams"], day["grams"])
    if day["prints"] > day["uncosted"]:
        row["filament_cost"] = _add(row["filament_cost"], day["filament_cost"])


def _add_energy(row: dict, day: dict, price: float | None) -> None:
    """One day's electricity (an energy.by_day row) added to a row, priced at its month's price (unpriced: none set)."""
    if day["whole"] is not None:
        row["kwh"] = _add(row["kwh"], day["whole"])
        row["partial"] = row["partial"] or day["partial"]
        if price is None:
            row["unpriced"] = True
        else:
            row["energy_cost"] = _add(row["energy_cost"], day["whole"] * price)
    if day["print_count"]:
        row["print_kwh"] = _add(row["print_kwh"], day["prints"])
        row["print_kwh_count"] += day["print_count"]
        if price is None:
            row["unpriced"] = True
        else:
            row["print_energy_cost"] = _add(row["print_energy_cost"], day["prints"] * price)


def _add_split(row: dict, day: dict, price: float | None) -> None:
    """One day's electricity split into printing and idle (an energy.split_by_day day) added to a row, priced."""
    for kwh, cost, value in (("print_time_kwh", "print_time_cost", day["printing"]), ("idle_kwh", "idle_cost", day["idle"])):
        if value is None:
            continue
        row[kwh] = _add(row[kwh], value)
        if price is None:
            row["unpriced"] = True
        else:
            row[cost] = _add(row[cost], value * price)


def _summed(rows) -> dict:
    out = _blank()
    for r in rows:
        for k in COUNTS:
            out[k] += r[k]
        for k in FLAGS:
            out[k] = out[k] or r[k]
        for k in AMOUNTS:
            out[k] = _add(out[k], r[k])
    return out


def _finished(row: dict, figures: dict) -> dict:
    """
    A row ready to send: the Statistics figures (outcomes, printing hours, utilization) with the prints they add up
    to, then the filament and electricity, rounded, and the total cost (filament + the whole printer's electricity).
    """
    out = {**figures, "prints": sum(figures[o] for o in farm_stats.OUTCOMES), **row}
    for k, places in ROUNDED.items():
        if out[k] is not None:
            out[k] = round(out[k], places)
    out["total_cost"] = None if out["filament_cost"] is None and out["energy_cost"] is None \
        else round((out["filament_cost"] or 0) + (out["energy_cost"] or 0), 2)
    return out


# ------------------------------------------------------------------ the report


def report(db: Session, *, start: str, end: str, tz: str | None = None, now: dt.datetime | None = None) -> dict:
    """
    The farm from `start` to `end` (dates, both counted) in the viewer's time zone (tz, UTC if none):
      start, end; from, to: the times they begin and end (UTC); elapsed_hours: how much of it has gone by now
      printers: [a row per printer, in the Farm cost page's order], farm: the whole farm's row,
      months: [the whole farm's row per month, oldest first]; each row
        {completed, failed, cancelled, running, unknown, prints, printing_hours, utilization,
         filament_prints, grams, filament_cost, unweighed, uncosted, estimated,
         kwh, partial, print_kwh, print_kwh_count, energy_cost, print_energy_cost, unpriced, total_cost,
         print_time_kwh, print_time_cost, idle_kwh, idle_cost}
        (kwh is the whole printer's meter; print_time_kwh + idle_kwh is the same meter split by whether a print was
        running, print_time_kwh also counting the printer's own energy for prints before the meter's first reading;
        print_kwh is that own energy for every print)
        with printer_id and name, or key ("2026-11"); null where there's nothing to show
      totals, models, projects: the Statistics page's totals for the days (filament length, weighed prints...) and its
        most printed models and projects.
    ValueError for a date that isn't one, an end before the start, or more than MAX_DAYS days.
    """
    first, last = parse_day(start, "start"), parse_day(end, "end")
    if last < first:
        raise ValueError("The end date is before the start date.")
    if (last - first).days + 1 > MAX_DAYS:
        raise ValueError("A report covers at most ten years.")
    now = now or dt.datetime.now(dt.timezone.utc)
    spans = windows(first, last, zone(tz), now)
    keys = [w["key"] for w in spans]

    prefs = config_service.get_config(db)["preferences"]
    printers = farm_cost.in_page_order(
        db.scalars(select(Printer).where(Printer.decommissioned.is_(False)).order_by(Printer.name)).all(),
        prefs.get("farm_cost_order") or [],
    )
    ids = [p.id for p in printers]

    # what the Statistics page works out, a period per month of the days chosen
    stats = farm_stats.between(db, ids, spans, now)

    # what the Farm cost and Power pages work out, each printer's day by day, kept to the days chosen, by month
    first_key, last_key = first.isoformat(), last.isoformat()
    filament = {p["printer_id"]: p["days"] for p in farm_cost.filament_by_month(db, tz)["printers"]}
    prices = {k: config_store.energy_price_for(prefs, k) for k in keys}
    by_month: dict[int, dict[str, dict]] = {}
    for pid in ids:
        rows = by_month[pid] = {k: _blank() for k in keys}
        for day in filament.get(pid, []):
            if first_key <= day["key"] <= last_key:
                _add_filament(rows[day["key"][:7]], day)
        for day in energy.by_day(db, pid, tz):
            if first_key <= day["key"] <= last_key:
                _add_energy(rows[day["key"][:7]], day, prices[day["key"][:7]])
        for key, day in energy.split_by_day(db, pid, tz).items():
            if first_key <= key <= last_key:
                _add_split(rows[key[:7]], day, prices[key[:7]])

    return {
        "start": first_key, "end": last_key, "from": utc_iso(spans[0]["start"]), "to": utc_iso(spans[-1]["end"]),
        "elapsed_hours": round(sum(w["elapsed"] for w in spans) / 3600, 2),
        "printers": [{"printer_id": p.id, "name": p.name, **_finished(_summed(by_month[p.id].values()), stats["printers"][p.id])}
                     for p in printers],
        "farm": _finished(_summed([by_month[pid][k] for pid in ids for k in keys]), stats["farm"]),
        "months": [{"key": k, **_finished(_summed([by_month[pid][k] for pid in ids]), stats["periods"][k])} for k in keys],
        "totals": stats["totals"],
        "models": stats["models"],
        "projects": stats["projects"],
    }
