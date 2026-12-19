"""What a plugin sends the plugin API (routers/plugin_api.py): a Prusa printer's status, in PrusaLink's words."""
from __future__ import annotations

import datetime as dt

from pydantic import BaseModel, Field


class ReportedTemps(BaseModel):
    temp_nozzle: float | None = None
    target_nozzle: float | None = None
    temp_bed: float | None = None
    target_bed: float | None = None


class ReportedSlicer(BaseModel):
    """What the slicer wrote into the printed file about the whole print (Prusa Connect reads it from a file it sent)."""

    filament_mm: float | None = Field(None, ge=0)
    filament_g: float | None = Field(None, ge=0)
    estimated_seconds: float | None = Field(None, ge=0)
    material: str | None = Field(None, max_length=40)


class ReportedJob(BaseModel):
    id: int  # the printer's own job number (PrusaLink's): a new number is a new print
    state: str | None = Field(None, max_length=40)  # PRINTING, PAUSED, FINISHED, STOPPED, ERROR...
    file: str | None = Field(None, max_length=255)  # the file's name, as it should be shown
    display_name: str | None = Field(None, max_length=255)
    path: str | None = Field(None, max_length=500)  # where it is on the printer
    progress: float | None = Field(None, ge=0, le=100)
    time_printing: float | None = Field(None, ge=0)  # seconds
    time_remaining: float | None = Field(None, ge=0)  # seconds
    # Beyond PrusaLink, each optional: what the plugin's server keeps of the print itself (Prusa Connect does)
    started: dt.datetime | None = None  # when it started: used as it is (a printing time leaves out pauses)
    print_id: str | None = Field(None, max_length=64)  # the server's own id for this print
    filament_used: float | None = Field(None, ge=0)  # mm, measured from its start (the extruder's odometer); so far
    slicer: ReportedSlicer | None = None


class ReportedPrint(BaseModel):
    """A print that has ended, as the plugin's server recorded it."""

    print_id: str = Field(..., max_length=64)  # the server's own id for it (ReportedJob.print_id while it ran)
    id: int | None = None  # the printer's job number
    file: str | None = Field(None, max_length=255)
    path: str | None = Field(None, max_length=500)
    started: dt.datetime
    ended: dt.datetime
    outcome: str | None = Field(None, max_length=20)  # finished, cancelled, failed or unknown
    progress: float | None = Field(None, ge=0, le=100)
    filament_used: float | None = Field(None, ge=0)  # mm, measured from its start; left out when not measured
    slicer: ReportedSlicer | None = None


class ReportedDialog(BaseModel):
    """A message the printer shows on its screen, waiting for someone (its state is then ATTENTION, say)."""

    code: str | None = Field(None, max_length=40)  # Prusa's own code for it
    title: str | None = Field(None, max_length=200)
    text: str | None = Field(None, max_length=1000)


class ReportedExtras(BaseModel):
    """What a printer's server knows beyond PrusaLink (Prusa Connect does): shown on its page; odometer_e measures the
    filament its prints use. Every field may be left out."""

    material: str | None = Field(None, max_length=40)  # loaded, as the printer names it: PETG, PLA...
    nozzle_diameter: float | None = Field(None, gt=0, le=5)  # mm
    nozzle_hardened: bool | None = None
    nozzle_high_flow: bool | None = None
    temp_chamber: float | None = None
    target_chamber: float | None = None
    print_fan_rpm: float | None = Field(None, ge=0)
    heatbreak_fan_rpm: float | None = Field(None, ge=0)
    speed: float | None = Field(None, ge=0, le=1000)  # %
    flow: float | None = Field(None, ge=0, le=1000)  # %
    odometer_e: float | None = Field(None, ge=0)  # mm of filament the extruder has fed, ever: only ever goes up
    dialog: ReportedDialog | None = None


class PrinterReport(BaseModel):
    """A Prusa printer's status, in PrusaLink's words (docs/plugins.md, "Reporting a printer's status")."""

    reachable: bool = True  # false: the plugin can't hear from the printer now (say why in error)
    error: str | None = Field(None, max_length=300)
    state: str | None = Field(None, max_length=40)  # IDLE, BUSY, PRINTING, PAUSED, FINISHED, STOPPED, ERROR, ATTENTION, READY
    temps: ReportedTemps = ReportedTemps()
    printer_type: str | None = Field(None, max_length=60)  # the model, e.g. COREONE
    firmware: str | None = Field(None, max_length=60)
    job: ReportedJob | None = None  # the print it shows, if any (a finished one too, until it's cleared)
    link: str | None = Field(None, max_length=500)  # where the operator can see it (its page on Prusa Connect, say)
    extras: ReportedExtras | None = None  # beyond PrusaLink: material, nozzle, chamber, fans, a message on its screen
    recent_prints: list[ReportedPrint] | None = Field(None, max_length=20)  # ended lately, newest first: put on its history
