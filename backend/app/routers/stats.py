from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..errors import answer_errors
from ..services import farm_stats

# The Statistics page: what the printers did, week by week or month by month (services/farm_stats.py). Read only.
router = APIRouter(prefix="/stats", tags=["statistics"])


@router.get("")
def farm_statistics(
    by: str = Query("month", max_length=10),
    periods: int = Query(12),
    period: str | None = Query(None, max_length=10),
    tz: str | None = Query(None, max_length=64),
    db: Session = Depends(get_db),
):
    """
    Utilization, outcomes, printing time and filament for the last `periods` weeks or months (`by`), in the viewer's
    time zone (tz, e.g. "Europe/London"; UTC if left out). The totals and the most printed models and projects cover
    `period` (a key such as "2026-11" or "2026-W48") when given, else every period shown. 422 for a unit, count or
    period that isn't one.
    """
    with answer_errors():
        return farm_stats.stats(db, by=by, count=periods, period=period, tz=tz)
