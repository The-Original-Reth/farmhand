"""A printer's energy totalled by month in the viewer's time zone, on the server (services/energy.py)."""
from __future__ import annotations

import datetime as dt

from app.models import PrinterEnergyReading, PrintJob
from app.services import energy, printer_service

UTC = dt.timezone.utc


def _reading(db, printer, at, kwh):
    db.add(PrinterEnergyReading(printer_id=printer.id, taken_at=at, sensor="powermeter", energy_kwh=kwh))
    db.commit()


def _job(db, printer, job_id, at, kwh):
    db.add(PrintJob(printer_id=printer.id, job_id=job_id, filename=f"{job_id}.gcode", status="completed", start_time=at, energy_kwh=kwh))
    db.commit()


def _printer(db):
    return printer_service.create_printer(db, name="VT 1190", kind=None, wired_ip=None, wireless_ip=None)


def test_each_months_prints_and_meter_rise(db_session):
    p = _printer(db_session)
    _reading(db_session, p, dt.datetime(2026, 9, 20, tzinfo=UTC), 100.0)
    _reading(db_session, p, dt.datetime(2026, 9, 28, tzinfo=UTC), 104.0)
    _reading(db_session, p, dt.datetime(2026, 10, 3, tzinfo=UTC), 110.0)
    _reading(db_session, p, dt.datetime(2026, 10, 9, tzinfo=UTC), 2.0)  # the meter was reset: it used 2 since
    _job(db_session, p, "a", dt.datetime(2026, 9, 21, tzinfo=UTC), 1.5)
    _job(db_session, p, "b", dt.datetime(2026, 10, 4, tzinfo=UTC), 2.5)
    _job(db_session, p, "c", dt.datetime(2026, 10, 5, tzinfo=UTC), 0.5)
    months = energy.by_month(db_session, p.id, "UTC")
    assert months == [
        {"key": "2026-10", "prints": 3.0, "print_count": 2, "whole": 8.0, "partial": False},
        {"key": "2026-09", "prints": 1.5, "print_count": 1, "whole": 4.0, "partial": True},  # began part-way through
    ]


def test_each_days_meter_rise(db_session):
    p = _printer(db_session)
    _reading(db_session, p, dt.datetime(2026, 10, 3, 1, tzinfo=UTC), 100.0)
    _reading(db_session, p, dt.datetime(2026, 10, 3, 20, tzinfo=UTC), 101.0)
    _reading(db_session, p, dt.datetime(2026, 10, 4, 6, tzinfo=UTC), 103.5)
    _job(db_session, p, "a", dt.datetime(2026, 10, 4, 2, tzinfo=UTC), 0.5)
    assert energy.by_day(db_session, p.id, "UTC") == [
        {"key": "2026-10-04", "prints": 0.5, "print_count": 1, "whole": 2.5, "partial": False},
        {"key": "2026-10-03", "prints": 0.0, "print_count": 0, "whole": 1.0, "partial": True},
    ]
    assert energy.by_month(db_session, p.id, "UTC")[0]["whole"] == 3.5  # kept apart from the days


def test_months_follow_the_viewers_time_zone(db_session):
    p = _printer(db_session)
    _job(db_session, p, "late", dt.datetime(2026, 11, 1, 3, 0, tzinfo=UTC), 1.0)  # still 31 October in Chicago
    assert [m["key"] for m in energy.by_month(db_session, p.id, "UTC")] == ["2026-11"]
    assert [m["key"] for m in energy.by_month(db_session, p.id, "America/Chicago")] == ["2026-10"]
    assert [m["key"] for m in energy.by_month(db_session, p.id, "Not/A_Zone")] == ["2026-11"]  # unknown: UTC


def test_the_totals_are_kept_until_a_reading_or_print_changes_them(db_session, monkeypatch):
    p = _printer(db_session)
    _reading(db_session, p, dt.datetime(2026, 10, 1, tzinfo=UTC), 10.0)
    _reading(db_session, p, dt.datetime(2026, 10, 2, tzinfo=UTC), 11.0)
    first = energy.by_month(db_session, p.id, "UTC")
    assert energy.by_month(db_session, p.id, "UTC") is first  # nothing changed: the same answer, not worked out again
    _reading(db_session, p, dt.datetime(2026, 10, 3, tzinfo=UTC), 13.0)
    assert energy.by_month(db_session, p.id, "UTC")[0]["whole"] == 3.0
    _job(db_session, p, "a", dt.datetime(2026, 10, 3, tzinfo=UTC), 0.4)
    assert energy.by_month(db_session, p.id, "UTC")[0]["prints"] == 0.4


# ---- the meter split into printing and idle (split_by_day, for the Reports page)

def _print(db, printer, job_id, start, end, kwh=None, status="completed"):
    db.add(PrintJob(printer_id=printer.id, job_id=job_id, filename=f"{job_id}.gcode", status=status, start_time=start,
                    end_time=end, energy_kwh=kwh))
    db.commit()


def _approx(days):
    return {k: {f: (None if v is None else round(v, 6)) for f, v in d.items()} for k, d in days.items()}


def test_the_meters_rise_is_shared_by_how_long_a_print_ran_between_readings(db_session):
    p = _printer(db_session)
    _reading(db_session, p, dt.datetime(2026, 10, 3, 10, tzinfo=UTC), 100.0)
    _reading(db_session, p, dt.datetime(2026, 10, 3, 11, tzinfo=UTC), 101.0)  # printing half of this hour
    _reading(db_session, p, dt.datetime(2026, 10, 3, 12, tzinfo=UTC), 103.0)  # and half of this one
    _reading(db_session, p, dt.datetime(2026, 10, 4, 12, tzinfo=UTC), 104.0)  # not printing at all
    _print(db_session, p, "a", dt.datetime(2026, 10, 3, 10, 30, tzinfo=UTC), dt.datetime(2026, 10, 3, 11, 30, tzinfo=UTC), kwh=1.4)
    assert _approx(energy.split_by_day(db_session, p.id, "UTC")) == {
        "2026-10-03": {"printing": 1.5, "idle": 1.5},  # adds up to the meter's rise that day (by_day's whole)
        "2026-10-04": {"printing": 0.0, "idle": 1.0},
    }


def test_before_the_meters_first_reading_only_the_prints_own_energy_is_known(db_session):
    p = _printer(db_session)
    _print(db_session, p, "early", dt.datetime(2026, 10, 1, 9, tzinfo=UTC), dt.datetime(2026, 10, 1, 11, tzinfo=UTC), kwh=0.8)
    _print(db_session, p, "unmeasured", dt.datetime(2026, 10, 1, 12, tzinfo=UTC), dt.datetime(2026, 10, 1, 13, tzinfo=UTC))
    assert energy.split_by_day(db_session, p.id, "UTC") == {"2026-10-01": {"printing": 0.8, "idle": None}}  # no meter: idle not known
    _reading(db_session, p, dt.datetime(2026, 10, 2, tzinfo=UTC), 50.0)
    _reading(db_session, p, dt.datetime(2026, 10, 3, tzinfo=UTC), 51.0)
    _print(db_session, p, "later", dt.datetime(2026, 10, 2, 6, tzinfo=UTC), dt.datetime(2026, 10, 2, 12, tzinfo=UTC), kwh=0.9)
    assert _approx(energy.split_by_day(db_session, p.id, "UTC")) == {
        "2026-10-01": {"printing": 0.8, "idle": None},
        "2026-10-02": {"printing": 0.0, "idle": 0.0},  # the meter counts from here: its first reading
        "2026-10-03": {"printing": 0.25, "idle": 0.75},  # the meter's share, not the print's own 0.9
    }


def test_a_running_print_counts_as_printing_up_to_the_latest_reading(db_session):
    p = _printer(db_session)
    _reading(db_session, p, dt.datetime(2026, 10, 3, 10, tzinfo=UTC), 10.0)
    _reading(db_session, p, dt.datetime(2026, 10, 3, 12, tzinfo=UTC), 12.0)
    _print(db_session, p, "now", dt.datetime(2026, 10, 3, 11, tzinfo=UTC), None, status="in_progress")
    assert _approx(energy.split_by_day(db_session, p.id, "UTC"))["2026-10-03"] == {"printing": 1.0, "idle": 1.0}


def test_the_split_is_worked_out_again_when_a_print_ends(db_session):
    p = _printer(db_session)
    _reading(db_session, p, dt.datetime(2026, 10, 3, 10, tzinfo=UTC), 10.0)
    _reading(db_session, p, dt.datetime(2026, 10, 3, 14, tzinfo=UTC), 14.0)
    _print(db_session, p, "a", dt.datetime(2026, 10, 3, 10, tzinfo=UTC), None, status="in_progress")
    assert _approx(energy.split_by_day(db_session, p.id, "UTC"))["2026-10-03"] == {"printing": 4.0, "idle": 0.0}
    from app.models import PrintJob as Job
    job = db_session.query(Job).filter_by(job_id="a").one()
    job.status, job.end_time = "completed", dt.datetime(2026, 10, 3, 11, tzinfo=UTC)
    db_session.commit()
    assert _approx(energy.split_by_day(db_session, p.id, "UTC"))["2026-10-03"] == {"printing": 1.0, "idle": 3.0}
