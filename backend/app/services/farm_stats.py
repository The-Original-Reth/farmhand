"""
The Statistics page: what the farm's printers did, week by week or month by month, worked out from Farmhand's copy of
the print histories (print_jobs, copied from Moonraker or recorded from PrusaLink / a plugin). Read only: nothing new
is recorded for it.

- Utilization: the time a printer spent printing as a share of the period (so far, for the period it is now). A print
  that runs across the end of a period is shared between the periods by how much of it fell in each, and its printing
  time (print_duration: pauses left out) is shared the same way. A print still going runs until now.
- Outcomes: each print counts in the period it started in (in the viewer's time zone), as completed, failed (an error,
  Klipper shutting down or losing the printer, Moonraker stopping: anything but completed, cancelled, running or not
  known), cancelled, still running, or outcome not known (a PrusaLink print Farmhand lost track of). Rates are out of
  the prints that ended with a known outcome: running and not known ones are counted, but left out of them.
- Filament: the length every print started in the period used, and its weight as its print history row works it out
  (services/filament_cost.py); prints with no known weight are counted rather than guessed, as are those whose filament
  is the slicer's estimate (Prusa printers) and those with no filament recorded at all.
- Models and projects: a print has no link to the file it came from, so it's matched by name to a 3MF on the same
  printer, as its filament is costed (filament_cost.matching_files): a 3MF in Models counts for every model it was
  sliced from (a plate of several models counts once for each) and every project that uses it; a 3MF kept only in a
  project counts for that project. Prints whose file matches no 3MF are counted, not placed.

Retired printers aren't counted, as on the Farm cost page.
"""
from __future__ import annotations

import datetime as dt
import threading

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import (
    Bundle, BundleSourceModel, BundleVersion, GcodeFilament, Printer, PrintJob, Project, ProjectBundle,
    ProjectThreemfFile, ProjectThreemfVersion, SourceModel,
)
from ..timeutil import as_utc, utc_iso
from . import filament_cost
from .energy import zone

UNITS = ("week", "month")
MAX_PERIODS = {"week": 104, "month": 60}
TOP = 10  # models and projects listed, the most printed first
LONGEST_PRINT = dt.timedelta(days=14)  # how far before the first period a print may start and still run into it
CHUNK = 500  # prints weighed at a time

COMPLETED, FAILED, CANCELLED, RUNNING, UNKNOWN = "completed", "failed", "cancelled", "running", "unknown"
OUTCOMES = (COMPLETED, FAILED, CANCELLED, RUNNING, UNKNOWN)


def outcome(status: str | None) -> str:
    """A print's status, as Moonraker or Farmhand recorded it, as one of OUTCOMES."""
    if status == "completed":
        return COMPLETED
    if status == "cancelled":
        return CANCELLED
    if status == "in_progress":
        return RUNNING
    if not status or status == "unknown":
        return UNKNOWN
    return FAILED  # error, klippy_shutdown, klippy_disconnect, interrupted, server_exit


# ------------------------------------------------------------------ periods


def periods(by: str, count: int, where, now: dt.datetime) -> list[dict]:
    """
    The last `count` weeks (Monday to Sunday) or months in that time zone, oldest first, the current one last:
    [{key: "2026-W49" | "2026-12", start, end (aware datetimes), elapsed (seconds of it gone by now)}].
    """
    today = now.astimezone(where).date()
    if by == "week":
        first = today - dt.timedelta(days=today.weekday())
        starts = [first - dt.timedelta(weeks=n) for n in range(count, -2, -1)]  # one extra: the end of the last
    else:
        y, m = today.year, today.month
        starts = []
        for n in range(count, -2, -1):
            yy, mm = divmod((y * 12 + m - 1) - n, 12)
            starts.append(dt.date(yy, mm + 1, 1))
    starts = starts[1:]  # `count` periods and the start of the one after
    out = []
    for a, b in zip(starts, starts[1:]):
        # midnight there, in UTC: Python subtracts two times of one zone by the clock, which is an hour out across
        # the clocks changing
        start = dt.datetime(a.year, a.month, a.day, tzinfo=where).astimezone(dt.timezone.utc)
        end = dt.datetime(b.year, b.month, b.day, tzinfo=where).astimezone(dt.timezone.utc)
        if by == "week":
            iso = a.isocalendar()
            key = f"{iso[0]}-W{iso[1]:02d}"
        else:
            key = f"{a.year}-{a.month:02d}"
        elapsed = (min(end, now) - start).total_seconds()
        out.append({"key": key, "start": start, "end": end, "elapsed": max(0.0, elapsed)})
    return out


def _span(j: PrintJob, now: dt.datetime) -> tuple[dt.datetime, dt.datetime]:
    """When a print ran: from its start to its end (now, while it's going; its length, if no end was recorded)."""
    start = as_utc(j.start_time)
    if j.end_time is not None:
        end = as_utc(j.end_time)
    elif j.status == "in_progress":
        end = max(now, start)
    else:
        end = start + dt.timedelta(seconds=max(j.total_duration or 0, j.print_duration or 0))
    return start, max(end, start)


def _printing_in(j: PrintJob, span: tuple[dt.datetime, dt.datetime], window: dict) -> float:
    """The seconds of a print's printing time that fell in a period: shared by how much of the print ran in it."""
    printing = max(0.0, j.print_duration or 0)
    if not printing:
        return 0.0
    start, end = span
    length = (end - start).total_seconds()
    if length <= 0:
        return printing if window["start"] <= start < window["end"] else 0.0
    overlap = (min(end, window["end"]) - max(start, window["start"])).total_seconds()
    return printing * max(0.0, overlap) / length


def _which(windows: list[dict], when: dt.datetime) -> str | None:
    """The key of the period `when` falls in, or None."""
    for w in windows:
        if w["start"] <= when < w["end"]:
            return w["key"]
    return None


# ------------------------------------------------------------------ weights, kept between visits

# {job id: ((synced_at, filament_used, what the weights rest on), grams, estimated)}: weighing a print means reading its
# G-code's or 3MF's settings, so each print's weight is kept until it, the G-codes read, or the 3MFs change
_weights: dict[int, tuple[tuple, float | None, bool]] = {}
_weights_lock = threading.Lock()


def _weights_rest_on(db: Session) -> tuple:
    return (
        tuple(db.execute(select(func.count(), func.max(GcodeFilament.id), func.max(GcodeFilament.read_at))).one()),
        tuple(db.execute(select(func.count(), func.max(BundleVersion.id))).one()),
    )


def _weigh(db: Session, jobs: list[PrintJob]) -> dict[int, tuple[float | None, bool]]:
    """{job id: (grams or None, estimated)} for prints that used filament."""
    rests_on = _weights_rest_on(db)
    out: dict[int, tuple[float | None, bool]] = {}
    todo = []
    with _weights_lock:
        for j in jobs:
            stamp = (utc_iso(j.synced_at), j.filament_used, rests_on)
            kept = _weights.get(j.id)
            if kept and kept[0] == stamp:
                out[j.id] = (kept[1], kept[2])
            else:
                todo.append(j)
    for at in range(0, len(todo), CHUNK):
        part = todo[at:at + CHUNK]
        costs = filament_cost.costs(db, part)
        for j in part:
            weighed = (filament_cost.grams_used(j, costs[j.id]), filament_cost.estimated(j))
            out[j.id] = weighed
            with _weights_lock:
                _weights[j.id] = ((utc_iso(j.synced_at), j.filament_used, rests_on), *weighed)
    return out


# ------------------------------------------------------------------ models and projects


def _placed(db: Session, jobs: list[PrintJob]) -> dict[int, dict]:
    """
    {job id: {"bundle": id or None, "models": [ids], "projects": [ids]}} for each print, by its file's name (see the top
    of this file). No bundle and no projects: its file matched no 3MF.
    """
    out = {j.id: {"bundle": None, "models": [], "projects": []} for j in jobs}
    printers = {j.printer_id for j in jobs}
    if not jobs:
        return out
    versions = db.execute(
        select(BundleVersion.id, BundleVersion.filename, Bundle.printer_id, BundleVersion.bundle_id, BundleVersion.uploaded_at)
        .join(Bundle, Bundle.id == BundleVersion.bundle_id).where(Bundle.printer_id.in_(printers))
    ).all()
    by_id = {v.id: v for v in versions}
    matches = filament_cost.matching_files(jobs, [(v.id, v.filename, v.printer_id) for v in versions])
    rest = []
    for j in jobs:
        from_estimate = filament_cost.estimate_version(j)  # the 3MF an estimated print's filament was read from
        ids = [from_estimate] if from_estimate in by_id else matches[j.id]
        if ids:
            out[j.id]["bundle"] = filament_cost.pick_version([by_id[i] for i in ids], j.start_time).bundle_id
        else:
            rest.append(j)

    # 3MFs kept only in a project, for the printer they were sliced for
    if rest:
        kept = db.execute(
            select(ProjectThreemfVersion.id, ProjectThreemfVersion.filename, ProjectThreemfFile.printer_id,
                   ProjectThreemfFile.project_id, ProjectThreemfVersion.uploaded_at)
            .join(ProjectThreemfFile, ProjectThreemfFile.id == ProjectThreemfVersion.threemf_file_id)
            .where(ProjectThreemfFile.printer_id.in_({j.printer_id for j in rest}))
        ).all()
        kept_by_id = {v.id: v for v in kept}
        for j_id, ids in filament_cost.matching_files(rest, [(v.id, v.filename, v.printer_id) for v in kept]).items():
            if ids:
                job = next(j for j in rest if j.id == j_id)
                out[j_id]["projects"] = [filament_cost.pick_version([kept_by_id[i] for i in ids], job.start_time).project_id]

    bundles = {p["bundle"] for p in out.values() if p["bundle"] is not None}
    if bundles:
        models: dict[int, list[int]] = {}
        for bid, mid in db.execute(select(BundleSourceModel.bundle_id, BundleSourceModel.source_model_id).where(BundleSourceModel.bundle_id.in_(bundles))):
            models.setdefault(bid, []).append(mid)
        projects: dict[int, list[int]] = {}
        for pid, bid in db.execute(select(ProjectBundle.project_id, ProjectBundle.bundle_id).where(ProjectBundle.bundle_id.in_(bundles))):
            projects.setdefault(bid, []).append(pid)
        for p in out.values():
            if p["bundle"] is not None:
                p["models"] = sorted(models.get(p["bundle"], []))
                p["projects"] = sorted(projects.get(p["bundle"], []))
    return out


# ------------------------------------------------------------------ adding up


def _outcomes() -> dict:
    return {o: 0 for o in OUTCOMES}


def _count(into: dict, j: PrintJob) -> None:
    into[outcome(j.status)] += 1


def _ranked(rows: dict[int, dict], names: dict[int, str]) -> list[dict]:
    """The most printed first (then the most completed, then by name), at most TOP of them."""
    listed = [{"id": i, "name": names.get(i, "?"), **r, "print_hours": round(r["print_hours"], 2),
               "grams": round(r["grams"], 1) if r["grams"] is not None else None}
              for i, r in rows.items()]
    listed.sort(key=lambda r: (-r["prints"], -r[COMPLETED], r["name"].lower()))
    return listed[:TOP]


def _figures(row: dict, seconds: float) -> dict:
    """A period's outcomes, printing hours and utilization, from its counts and the seconds it covers."""
    return {
        **{o: row[o] for o in OUTCOMES},
        "printing_hours": round(row["printing"] / 3600, 2),
        "utilization": round(min(1.0, row["printing"] / seconds), 4) if seconds > 0 else None,
    }


def _summed(rows: list[dict]) -> dict:
    out = {"printing": 0.0, **_outcomes()}
    for r in rows:
        for k in out:
            out[k] += r[k]
    return out


def _jobs(db: Session, ids: list[int], windows: list[dict]) -> tuple[list[PrintJob], int]:
    """The prints of those printers that may have run in the periods, and how many of theirs have no start recorded."""
    if not ids:
        return [], 0
    jobs = list(db.scalars(
        select(PrintJob).where(
            PrintJob.printer_id.in_(ids), PrintJob.start_time.isnot(None),
            # in UTC: that's how times are stored (SQLite compares them as text)
            PrintJob.start_time >= (windows[0]["start"] - LONGEST_PRINT).astimezone(dt.timezone.utc),
            PrintJob.start_time < windows[-1]["end"].astimezone(dt.timezone.utc),
        )
    ))
    no_start = db.scalar(select(func.count()).select_from(PrintJob).where(PrintJob.printer_id.in_(ids), PrintJob.start_time.is_(None)))
    return jobs, no_start


def _by_period(jobs: list[PrintJob], ids: list[int], windows: list[dict], now: dt.datetime) -> tuple[dict, dict[int, str]]:
    """
    ({printer id: {period key: {"printing": seconds, outcome: count...}}}, {job id: the period it started in}): each
    print's printing time shared between the periods it ran in, and its outcome counted in the one it started in (the
    second holds only prints that started in a period shown).
    """
    per_printer = {pid: {w["key"]: {"printing": 0.0, **_outcomes()} for w in windows} for pid in ids}
    started_in: dict[int, str] = {}
    for j in jobs:
        span = _span(j, now)
        rows = per_printer[j.printer_id]
        for w in windows:
            rows[w["key"]]["printing"] += _printing_in(j, span, w)
        key = _which(windows, span[0])
        if key is not None:
            _count(rows[key], j)
            started_in[j.id] = key
    return per_printer, started_in


def _totals(db: Session, picked: list[PrintJob], no_start: int, farm_total: dict, farm_seconds: float
            ) -> tuple[dict, dict[int, tuple[float | None, bool]]]:
    """What the prints started in the chosen periods add up to, and the weights of those that used filament."""
    totals = {**_outcomes(), "prints": len(picked), "filament_mm": 0.0, "grams": 0.0, "weighed": 0, "unweighed": 0,
              "estimated": 0, "no_filament": 0, "no_start": no_start}
    for j in picked:
        _count(totals, j)
    used = [j for j in picked if (j.filament_used or 0) > 0]
    totals["no_filament"] = sum(1 for j in picked if not (j.filament_used or 0) > 0 and outcome(j.status) != RUNNING)
    weights = _weigh(db, used)
    for j in used:
        totals["filament_mm"] += j.filament_used
        grams, estimated = weights[j.id]
        if grams is None:
            totals["unweighed"] += 1
        else:
            totals["grams"] += grams
            totals["weighed"] += 1
            totals["estimated"] += 1 if estimated else 0
    totals["filament_mm"] = round(totals["filament_mm"], 1)
    totals["grams"] = round(totals["grams"], 1) if totals["weighed"] else None
    totals["printing_hours"] = round(farm_total["printing"] / 3600, 2)
    totals["utilization"] = round(min(1.0, farm_total["printing"] / farm_seconds), 4) if farm_seconds > 0 else None
    return totals, weights


def _top(db: Session, picked: list[PrintJob], weights: dict[int, tuple[float | None, bool]]) -> tuple[dict, dict]:
    """The "models" and "projects" figures: the most printed of each, and the prints that couldn't be placed."""
    placed = _placed(db, picked)
    model_rows: dict[int, dict] = {}
    project_rows: dict[int, dict] = {}
    unmatched = no_model = no_project = 0
    for j in picked:
        where_from = placed[j.id]
        if where_from["bundle"] is None and not where_from["projects"]:
            unmatched += 1
            continue
        if not where_from["models"]:
            no_model += 1
        if not where_from["projects"]:
            no_project += 1
        grams = weights[j.id][0] if j.id in weights else None
        for rows, ids_ in ((model_rows, where_from["models"]), (project_rows, where_from["projects"])):
            for i in ids_:
                r = rows.setdefault(i, {"prints": 0, **_outcomes(), "print_hours": 0.0, "grams": None, "unweighed": 0})
                r["prints"] += 1
                _count(r, j)
                r["print_hours"] += (j.print_duration or 0) / 3600
                if (j.filament_used or 0) > 0:
                    if grams is None:
                        r["unweighed"] += 1
                    else:
                        r["grams"] = (r["grams"] or 0) + grams
    model_names = dict(db.execute(select(SourceModel.id, SourceModel.name).where(SourceModel.id.in_(model_rows))).all()) if model_rows else {}
    project_names = dict(db.execute(select(Project.id, Project.name).where(Project.id.in_(project_rows))).all()) if project_rows else {}
    return (
        {"top": _ranked(model_rows, model_names), "count": len(model_rows), "unmatched": unmatched, "no_model": no_model},
        {"top": _ranked(project_rows, project_names), "count": len(project_rows), "unmatched": unmatched, "no_project": no_project},
    )


def between(db: Session, ids: list[int], windows: list[dict], now: dt.datetime) -> dict:
    """
    The figures of those printers over the periods `windows` (as periods gives them, oldest first, side by side: the
    Reports page's months of the days it covers), all of them counted:
      printers: {printer id: figures over them all}, periods: {key: the printers' figures together},
      farm: the printers' figures together over them all, totals, models, projects: as stats gives them.
    """
    jobs, no_start = _jobs(db, ids, windows)
    per_printer, started_in = _by_period(jobs, ids, windows, now)
    keys = [w["key"] for w in windows]
    elapsed = {w["key"]: w["elapsed"] for w in windows}
    seconds = sum(elapsed.values())
    picked = [j for j in jobs if j.id in started_in]
    farm_all = _summed([per_printer[pid][k] for pid in ids for k in keys])
    totals, weights = _totals(db, picked, no_start, farm_all, seconds * len(ids))
    models, projects = _top(db, picked, weights)
    return {
        "printers": {pid: _figures(_summed([per_printer[pid][k] for k in keys]), seconds) for pid in ids},
        "periods": {k: _figures(_summed([per_printer[pid][k] for pid in ids]), elapsed[k] * len(ids)) for k in keys},
        "farm": _figures(farm_all, seconds * len(ids)),
        "totals": totals,
        "models": models,
        "projects": projects,
    }


def stats(db: Session, *, by: str = "month", count: int = 12, period: str | None = None, tz: str | None = None,
          now: dt.datetime | None = None) -> dict:
    """
    The Statistics page's figures for the last `count` weeks or months (`by`), in the viewer's time zone (tz, UTC if
    none). The per-period figures always cover them all; the totals, and the models and projects, cover only `period`
    (one of their keys) when given, else them all. ValueError for a unit, count or period that isn't one.
    """
    if by not in UNITS:
        raise ValueError('Statistics are by "week" or by "month".')
    if not 1 <= count <= MAX_PERIODS[by]:
        raise ValueError(f"Statistics cover 1 to {MAX_PERIODS[by]} {by}s.")
    now = now or dt.datetime.now(dt.timezone.utc)
    windows = periods(by, count, zone(tz), now)
    keys = [w["key"] for w in windows]
    if period is not None and period not in keys:
        raise ValueError(f"{period} isn't one of the {by}s shown.")
    chosen_keys = {k for k in keys if period is None or k == period}
    elapsed = {w["key"]: w["elapsed"] for w in windows}
    chosen_seconds = sum(elapsed[k] for k in chosen_keys)

    printers = db.scalars(select(Printer).where(Printer.decommissioned.is_(False)).order_by(Printer.name)).all()
    ids = [p.id for p in printers]
    jobs, no_start = _jobs(db, ids, windows)
    per_printer, started_in = _by_period(jobs, ids, windows, now)

    printers_out = [{
        "printer_id": p.id, "name": p.name,
        "periods": [{"key": k, **_figures(per_printer[p.id][k], elapsed[k])} for k in keys],
        "total": _figures(_summed([per_printer[p.id][k] for k in chosen_keys]), chosen_seconds),
    } for p in printers]
    farm_periods = [{"key": k, **_figures(_summed([per_printer[pid][k] for pid in ids]), elapsed[k] * len(ids))}
                    for k in keys]

    picked = [j for j in jobs if started_in.get(j.id) in chosen_keys]
    farm_total = _summed([per_printer[pid][k] for pid in ids for k in chosen_keys])
    totals, weights = _totals(db, picked, no_start, farm_total, chosen_seconds * len(ids))
    models, projects = _top(db, picked, weights)

    return {
        "by": by,
        "period": period,
        "periods": [{"key": w["key"], "start": utc_iso(w["start"]), "end": utc_iso(w["end"]),
                     "elapsed_hours": round(w["elapsed"] / 3600, 2)} for w in windows],
        "farm": farm_periods,
        "printers": printers_out,
        "totals": totals,
        "models": models,
        "projects": projects,
    }
