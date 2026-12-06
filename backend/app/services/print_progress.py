"""
How far along a printer's print is right now, for Monitor's cameras: from Klipper (as Mainsail shows it) or from
PrusaLink, whichever the printer talks. Asking never fails: a printer that can't be asked says why. Each answer also
tells plugins listening for events what changed (plugins/events.py), and, when a print is no longer under way, how it
ended.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Printer, PrintJob
from . import moonraker as mr
from . import prusalink as pl
from .moonraker.client import call as moonraker_call
from .plugins import events

PRUSA_PRINTING = {"PRINTING": "printing", "PAUSED": "paused"}  # PrusaLink's job states that mean a print is under way


def progress(db: Session, printer: Printer) -> dict:
    """
    {state, progress, file, error}. state: "printing" | "paused" | None (nothing under way); progress: 0-100, through
    the file, as the printer says it; error: why it couldn't be asked, or None.
    """
    out = {"state": None, "progress": None, "file": None, "error": None}
    try:
        if printer.connection_type == "prusalink":
            _, job = pl.poll(db, printer)  # also brings Farmhand's record of its prints up to date
            state = PRUSA_PRINTING.get((job or {}).get("state"))
            if state:
                out.update(state=state, progress=job.get("progress"), file=pl.job_file_name(job))
        else:
            live = mr.live_print(printer)
            if live:
                out.update(state=live["state"], progress=live["progress"], file=live["file"])
    except (mr.MoonrakerError, pl.PrusaLinkError) as e:
        out["error"] = str(e)
    events.observe(printer.id, printer.name, out, ended=lambda: last_ended(db, printer))
    return out


def last_ended(db: Session, printer: Printer) -> dict:
    """
    {outcome, job_id} of the printer's newest print that has ended: from Moonraker's history (asked once, as the print
    ends: Farmhand's copy of it is synced only every 15 minutes), or from Farmhand's record of a Prusa's prints, which
    the look that saw it end has just brought up to date. Each None when it can't be told.
    """
    if printer.connection_type == "prusalink":
        row = db.scalars(
            select(PrintJob).where(PrintJob.printer_id == printer.id, PrintJob.end_time.is_not(None))
            .order_by(PrintJob.end_time.desc(), PrintJob.id.desc()).limit(1)
        ).first()
        return {"outcome": events.outcome_of(row.status), "job_id": row.job_id} if row is not None else {}
    try:
        jobs = moonraker_call(printer, "GET", "/server/history/list", params={"limit": 2, "order": "desc"}).get("jobs") or []
    except mr.MoonrakerError:
        return {}
    job = next((j for j in jobs if j.get("status") != "in_progress"), None)  # the newest may be the next print already
    if job is None:
        return {}
    return {"outcome": events.outcome_of(job.get("status")), "job_id": str(job["job_id"]) if job.get("job_id") is not None else None}
