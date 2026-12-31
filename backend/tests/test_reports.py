"""The Reports page: the Statistics, Farm cost and Power figures for a month, a year or any dates (services/farm_reports.py)."""
from __future__ import annotations

import datetime as dt

import pytest

from app.models import PrinterEnergyReading
from app.services import farm_reports, filament_cost

from . import factories as make

UTC = dt.timezone.utc


def _ts(*args):
    return dt.datetime(*args, tzinfo=UTC).timestamp()


def _reading(db, printer_id, at, kwh):
    db.add(PrinterEnergyReading(printer_id=printer_id, taken_at=at, sensor="powermeter", energy_kwh=kwh))
    db.commit()


@pytest.fixture()
def farm(api, moonraker):
    """A Klipper printer with prints in October, November and December 2026 and a power meter, and an idle printer."""
    c, fake = api, moonraker
    pid = c.post("/printers", json={"name": "VT 1190", "kind": "Voron", "wired_ip": "10.0.6.21"}).json()["id"]
    idle = c.post("/printers", json={"name": "Idle", "kind": "Voron", "wired_ip": None}).json()["id"]
    priced = fake.add_gcode("Frog.gcode", cost="20", density="1.25")
    fake.add_job("000001", "Frog.gcode", start=_ts(2026, 10, 30, 10), filament_mm=5_000, metadata=priced)
    fake.add_job("000002", "Frog.gcode", start=_ts(2026, 11, 5, 10), filament_mm=10_000, metadata=priced, print_s=7200)
    fake.add_job("000003", "Frog.gcode", start=_ts(2026, 11, 20, 10), status="cancelled", filament_mm=2_000, metadata=priced)
    fake.add_job("000004", "mystery.gcode", start=_ts(2026, 11, 25, 10), status="error", filament_mm=1_000)  # no price or weight
    fake.add_job("000005", "Frog.gcode", start=_ts(2026, 12, 2, 10), filament_mm=4_000, metadata=priced)
    c.post(f"/printers/{pid}/moonraker/sync")
    db = make.api_db(c)
    _reading(db, pid, dt.datetime(2026, 10, 30, tzinfo=UTC), 100.0)
    _reading(db, pid, dt.datetime(2026, 11, 10, tzinfo=UTC), 103.0)  # 3 kWh in November
    _reading(db, pid, dt.datetime(2026, 11, 28, tzinfo=UTC), 105.0)  # 2 more
    _reading(db, pid, dt.datetime(2026, 12, 3, tzinfo=UTC), 106.5)  # 1.5 in December
    return c, pid, idle


def test_a_month_has_each_printers_prints_filament_and_electricity(farm):
    c, pid, idle = farm
    c.put("/settings/config", json={"preferences": {"energy_price_per_kwh": 0.2}})
    r = c.get("/reports", params={"start": "2026-11-01", "end": "2026-11-30", "tz": "UTC"}).json()
    assert (r["start"], r["end"], r["from"], r["to"]) == ("2026-11-01", "2026-11-30", "2026-11-01T00:00:00+00:00", "2026-12-01T00:00:00+00:00")
    rows = {p["printer_id"]: p for p in r["printers"]}
    vt = rows[pid]
    assert (vt["prints"], vt["completed"], vt["cancelled"], vt["failed"]) == (3, 1, 1, 1)
    assert vt["printing_hours"] == pytest.approx(4.0)  # 2 h + two 1 h prints
    # utilization: every hour of November (720 h), and 13.69 hours for each of its 30 days (410.7 h)
    assert vt["utilization"] == pytest.approx(4.0 / 720, abs=1e-4)
    assert vt["utilization_5000"] == pytest.approx(4.0 / (30 * 13.69), abs=1e-4)
    farm_aim = 30 * 13.69 * len(r["printers"])  # the whole farm: every printer's
    assert r["farm"]["utilization_5000"] == pytest.approx(r["farm"]["printing_hours"] / farm_aim, abs=1e-4)
    g10, g2 = filament_cost.grams(10_000, 1.75, 1.25), filament_cost.grams(2_000, 1.75, 1.25)
    assert vt["filament_prints"] == 3 and vt["unweighed"] == 1 and vt["uncosted"] == 1
    assert vt["grams"] == pytest.approx(g10 + g2, abs=0.2)
    assert vt["filament_cost"] == pytest.approx((g10 + g2) * 0.02, abs=0.02)
    assert vt["kwh"] == pytest.approx(5.0) and vt["energy_cost"] == pytest.approx(1.0) and not vt["unpriced"]
    assert vt["total_cost"] == pytest.approx(vt["filament_cost"] + 1.0, abs=0.01)
    # the idle printer has nothing: dashes, not zeros
    assert rows[idle]["prints"] == 0 and rows[idle]["grams"] is None and rows[idle]["kwh"] is None and rows[idle]["total_cost"] is None
    # the whole farm, and the one month
    assert r["farm"]["prints"] == 3 and r["farm"]["kwh"] == pytest.approx(5.0)
    assert [m["key"] for m in r["months"]] == ["2026-11"] and r["months"][0]["filament_cost"] == r["farm"]["filament_cost"]
    assert r["totals"]["prints"] == 3 and r["totals"]["unweighed"] == 1


def test_a_year_is_split_by_month(farm):
    c, pid, _ = farm
    r = c.get("/reports", params={"start": "2026-01-01", "end": "2026-12-31", "tz": "UTC"}).json()
    assert [m["key"] for m in r["months"]] == [f"2026-{m:02d}" for m in range(1, 13)]
    months = {m["key"]: m for m in r["months"]}
    assert (months["2026-10"]["prints"], months["2026-11"]["prints"], months["2026-12"]["prints"]) == (1, 3, 1)
    assert months["2026-06"]["prints"] == 0 and months["2026-06"]["kwh"] is None
    assert months["2026-10"]["partial"] and months["2026-10"]["kwh"] == 0  # the meter's first reading
    assert months["2026-12"]["kwh"] == pytest.approx(1.5)
    assert r["farm"]["prints"] == 5 and r["farm"]["kwh"] == pytest.approx(6.5)
    # no price per kWh set: the electricity is there, its cost isn't
    assert r["farm"]["energy_cost"] is None and r["farm"]["unpriced"]
    assert r["farm"]["total_cost"] == r["farm"]["filament_cost"]


def test_dates_cover_only_their_own_days(farm):
    c, pid, _ = farm
    r = c.get("/reports", params={"start": "2026-11-15", "end": "2026-12-02", "tz": "UTC"}).json()
    assert [m["key"] for m in r["months"]] == ["2026-11", "2026-12"]
    vt = next(p for p in r["printers"] if p["printer_id"] == pid)
    assert vt["prints"] == 3  # the cancelled and failed November prints, and December's
    assert vt["kwh"] == pytest.approx(2.0)  # the 28th's rise; December's came on the 3rd


def test_a_month_in_the_viewers_time_zone(farm):
    c, pid, _ = farm
    # 10:00 UTC on 30 October is midnight starting 31 October on Kiritimati (UTC+14)
    day = {"start": "2026-10-31", "end": "2026-10-31"}
    assert c.get("/reports", params={**day, "tz": "UTC"}).json()["farm"]["prints"] == 0
    r = c.get("/reports", params={**day, "tz": "Pacific/Kiritimati"}).json()
    assert r["farm"]["prints"] == 1 and r["from"] == "2026-10-30T10:00:00+00:00"


def test_a_retired_printer_is_left_out(farm, api):
    c, pid, idle = farm
    db = make.api_db(c)
    from app.models import Printer
    db.get(Printer, idle).decommissioned = True
    db.commit()
    r = c.get("/reports", params={"start": "2026-11-01", "end": "2026-11-30"}).json()
    assert [p["printer_id"] for p in r["printers"]] == [pid]


@pytest.mark.parametrize("start,end,says", [
    ("2026-13-01", "2026-12-31", "The start date isn't a date"),
    ("2026-11-01", "soon", "The end date isn't a date"),
    ("2026-11-02", "2026-11-01", "The end date is before the start date."),
    ("2010-01-01", "2026-12-31", "A report covers at most ten years."),
])
def test_dates_that_cant_be_reported_on(api, start, end, says):
    r = api.get("/reports", params={"start": start, "end": end})
    assert r.status_code == 422 and r.json()["detail"].startswith(says)


def test_months_split_at_midnight_in_the_time_zone():
    from zoneinfo import ZoneInfo

    now = dt.datetime(2026, 12, 5, tzinfo=UTC)
    spans = farm_reports.windows(dt.date(2026, 10, 20), dt.date(2026, 12, 31), ZoneInfo("Europe/London"), now)
    assert [s["key"] for s in spans] == ["2026-10", "2026-11", "2026-12"]
    assert spans[0]["start"] == dt.datetime(2026, 10, 19, 23, tzinfo=UTC)  # still summer time
    assert spans[1]["start"] == dt.datetime(2026, 11, 1, tzinfo=UTC)
    assert spans[2]["elapsed"] == 4 * 86400  # December so far
    assert spans[2]["end"] == dt.datetime(2027, 1, 1, tzinfo=UTC)


def test_utilization_on_5000_hours_goes_past_100_percent(api, moonraker):
    """A printer busier than a 5,000-hour year shows it, rather than being held at 100%."""
    c, fake = api, moonraker
    pid = c.post("/printers", json={"name": "Busy", "kind": "Voron", "wired_ip": "10.0.6.22"}).json()["id"]
    fake.add_job("000001", "Frog.gcode", start=_ts(2026, 11, 2), print_s=20 * 3600)  # 20 h on a 24 h day
    c.post(f"/printers/{pid}/moonraker/sync")
    r = c.get("/reports", params={"start": "2026-11-02", "end": "2026-11-02", "tz": "UTC"}).json()
    [busy] = [p for p in r["printers"] if p["printer_id"] == pid]
    assert busy["utilization"] == pytest.approx(20 / 24, abs=1e-3)
    assert busy["utilization_5000"] == pytest.approx(20 / 13.69, abs=1e-3)  # 146%
    assert busy["utilization_5000"] > 1


def test_a_whole_year_aims_at_5000_hours_and_a_year_so_far_at_13_69_a_day():
    assert farm_reports.work_hours(dt.date(2025, 1, 1), dt.date(2025, 12, 31), 365 * 86400) == 5000
    assert farm_reports.work_hours(dt.date(2024, 1, 1), dt.date(2024, 12, 31), 366 * 86400) == 5000  # a leap year too
    assert farm_reports.work_hours(dt.date(2026, 1, 1), dt.date(2026, 12, 31), 100 * 86400) == pytest.approx(100 * 13.69)
    assert farm_reports.work_hours(dt.date(2026, 11, 1), dt.date(2026, 11, 30), 30 * 86400) == pytest.approx(410.7)
