from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..errors import answer_errors
from ..services import farm_reports

# The Reports page: the farm over a month, a year or any dates, with the Statistics, Farm cost and Power pages'
# figures side by side (services/farm_reports.py). Read only.
router = APIRouter(prefix="/reports", tags=["reports"])


@router.get("")
def farm_report(
    start: str = Query(..., max_length=10),
    end: str = Query(..., max_length=10),
    tz: str | None = Query(None, max_length=64),
    db: Session = Depends(get_db),
):
    """
    The farm from `start` to `end` (dates such as "2026-11-01", both counted) in the viewer's time zone (tz, e.g.
    "Europe/London"; UTC if left out): prints and how they ended, printing time and utilization, filament and its cost,
    electricity and its cost, per printer, per month and for the whole farm, and the most printed models and projects.
    422 for a date that isn't one, an end before the start, or more than ten years.
    """
    with answer_errors():
        return farm_reports.report(db, start=start, end=end, tz=tz)
