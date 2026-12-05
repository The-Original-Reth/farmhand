"""The Statistics page: utilization, outcomes, printing time, filament and the most printed models and projects."""
from __future__ import annotations

import datetime as dt
from itertools import count

import pytest

from app.models import (
    Bundle, BundleSourceModel, BundleVersion, PrintJob, Project, ProjectBundle, ProjectThreemfFile,
    ProjectThreemfVersion, SourceFileType, SourceModel,
)
from app.services import farm_stats

from . import factories as make

UTC = dt.timezone.utc
NOW = dt.datetime(2026, 12, 5, 12, 0, tzinfo=UTC)  # a Saturday
_ids = count(1)


def at(*args) -> dt.datetime:
    return dt.datetime(*args, tzinfo=UTC)


def job(db, printer, start, *, hours=1.0, status="completed", filename="Frog.gcode", filament_mm=1000.0, end=True, meta=None):
    """A print that started at `start` and printed for `hours` (its end right after, unless end=False)."""
    j = PrintJob(
        printer_id=printer.id, job_id=f"{next(_ids):06d}", filename=filename, status=status, start_time=start,
        end_time=start + dt.timedelta(hours=hours) if end and status != "in_progress" else None,
        print_duration=hours * 3600, total_duration=hours * 3600, filament_used=filament_mm, job_metadata=meta or {},
    )
    db.add(j)
    db.commit()
    return j


def threemf(db, printer, filename, models=(), projects=()):
    """A 3MF in Models on `printer`, sliced from `models`, used in `projects`."""
    b = Bundle(printer_id=printer.id)
    db.add(b)
    db.flush()
    db.add(BundleVersion(bundle_id=b.id, version=1, filename=filename, slicer_family="prusaslicer",
                         slicer_display_name="PrusaSlicer 2.9", settings={}, uploaded_at=at(2026, 1, 1)))
    for m in models:
        db.add(BundleSourceModel(bundle_id=b.id, source_model_id=m.id))
    for p in projects:
        db.add(ProjectBundle(project_id=p.id, bundle_id=b.id))
    db.commit()
    return b


def model(db, name):
    m = SourceModel(name=name, file_type=SourceFileType.stl)
    db.add(m)
    db.commit()
    return m


def project(db, name):
    p = Project(name=name)
    db.add(p)
    db.commit()
    return p


def stats(db, **kw):
    return farm_stats.stats(db, now=NOW, **kw)


def test_periods_are_the_last_weeks_or_months_with_the_current_one_last():
    months = farm_stats.periods("month", 3, UTC, NOW)
    assert [m["key"] for m in months] == ["2026-10", "2026-11", "2026-12"]
    assert months[0]["elapsed"] == 31 * 86400 and months[-1]["elapsed"] == (4 * 24 + 12) * 3600  # December so far
    weeks = farm_stats.periods("week", 2, UTC, NOW)
    assert [w["key"] for w in weeks] == ["2026-W48", "2026-W49"]
    assert weeks[-1]["start"] == at(2026, 11, 30)  # Monday
    jan = farm_stats.periods("month", 13, UTC, NOW)
    assert jan[0]["key"] == "2025-12" and jan[1]["key"] == "2026-01"


def test_periods_follow_the_viewers_time_zone():
    la = farm_stats.zone("America/Los_Angeles")
    months = farm_stats.periods("month", 2, la, NOW)
    assert months[-1]["start"] == dt.datetime(2026, 12, 1, 8, tzinfo=UTC)  # midnight in LA
    assert months[0]["end"] - months[0]["start"] == dt.timedelta(days=30, hours=1)  # November has the clocks going back


def test_outcomes_count_in_the_period_each_print_started(db_session):
    db = db_session
    p = make.printer(db, "VT 1190")
    job(db, p, at(2026, 11, 3), status="completed")
    job(db, p, at(2026, 11, 4), status="klippy_shutdown")
    job(db, p, at(2026, 11, 5), status="error")
    job(db, p, at(2026, 11, 6), status="cancelled")
    job(db, p, at(2026, 11, 7), status="unknown")
    job(db, p, at(2026, 12, 5, 11), status="in_progress", hours=0.5)
    job(db, p, at(2025, 1, 1), status="completed")  # long before: not counted

    out = stats(db, by="month", count=2)
    farm = {f["key"]: f for f in out["farm"]}
    assert {k: farm["2026-11"][k] for k in farm_stats.OUTCOMES} == {"completed": 1, "failed": 2, "cancelled": 1, "running": 0, "unknown": 1}
    assert farm["2026-12"]["running"] == 1
    assert out["totals"]["prints"] == 6 and out["totals"]["failed"] == 2

    only_nov = stats(db, by="month", count=2, period="2026-11")["totals"]
    assert only_nov["prints"] == 5 and only_nov["running"] == 0


def test_utilization_shares_a_print_across_the_periods_it_ran_in(db_session):
    db = db_session
    p = make.printer(db, "VT 1190")
    # 10 hours from 20:00 on Nov 30: 4 in November, 6 in December
    job(db, p, at(2026, 11, 30, 20), hours=10)
    # still printing: began an hour and a half ago, has printed an hour (a pause)
    job(db, p, at(2026, 12, 5, 10, 30), hours=1, status="in_progress")

    out = stats(db, by="month", count=2)
    printer = out["printers"][0]
    nov, dec = printer["periods"]
    assert nov["printing_hours"] == pytest.approx(4) and dec["printing_hours"] == pytest.approx(7)
    assert nov["utilization"] == pytest.approx(4 / (30 * 24), abs=1e-4)
    assert dec["utilization"] == pytest.approx(7 / (4 * 24 + 12), abs=1e-4)  # of December so far
    assert dec["completed"] == 0 and nov["completed"] == 1  # counted where it started
    assert out["totals"]["printing_hours"] == pytest.approx(11)


def test_the_farms_utilization_is_out_of_every_printers_time(db_session):
    db = db_session
    a, b = make.printer(db, "A"), make.printer(db, "B")
    job(db, a, at(2026, 11, 2), hours=72)
    out = stats(db, by="week", count=2, period="2026-W48")  # Nov 23 - 29: no print
    assert out["totals"]["utilization"] == 0
    out = stats(db, by="month", count=2, period="2026-11")
    assert out["totals"]["utilization"] == pytest.approx(72 / (2 * 30 * 24), abs=1e-4)
    assert {r["name"]: r["total"]["printing_hours"] for r in out["printers"]} == {"A": 72, "B": 0}


def test_retired_printers_are_left_out(db_session):
    db = db_session
    p = make.printer(db, "Old")
    job(db, p, at(2026, 11, 3))
    p.decommissioned = True
    db.commit()
    out = stats(db, by="month", count=2)
    assert out["printers"] == [] and out["totals"]["prints"] == 0 and out["totals"]["utilization"] is None


def test_filament_says_how_many_prints_it_doesnt_know_the_weight_of(db_session):
    db = db_session
    p = make.printer(db, "VT 1190")
    weighed = {"filament_total": 1000, "filament_weight_total": 3}  # the slicer's 3 g a metre
    job(db, p, at(2026, 11, 3), filament_mm=2000, meta=weighed)
    job(db, p, at(2026, 11, 4), filament_mm=1000)  # nothing to weigh it by
    job(db, p, at(2026, 11, 5), filament_mm=0)  # no filament recorded
    job(db, p, at(2026, 11, 6), filament_mm=1000, meta={**weighed, "filament_estimated": True})  # a Prusa's estimate

    t = stats(db, by="month", count=2)["totals"]
    assert t["filament_mm"] == 4000
    assert t["grams"] == pytest.approx(9.0) and t["weighed"] == 2 and t["unweighed"] == 1
    assert t["estimated"] == 1 and t["no_filament"] == 1


def test_no_weight_at_all_is_none_not_zero(db_session):
    db = db_session
    p = make.printer(db, "VT 1190")
    job(db, p, at(2026, 11, 4), filament_mm=1000)
    assert stats(db, by="month", count=2)["totals"]["grams"] is None


def test_prints_count_for_the_models_and_projects_of_the_3mf_they_match(db_session):
    db = db_session
    p, other = make.printer(db, "VT 1190"), make.printer(db, "Other")
    frog, toad = model(db, "Frog.stl"), model(db, "Toad.stl")
    pond, garden = project(db, "Pond"), project(db, "Garden")
    threemf(db, p, "Frog ver 1.3mf", models=[frog], projects=[pond])
    threemf(db, p, "Pond plate.3mf", models=[frog, toad])  # a plate of two models
    kept = ProjectThreemfFile(project_id=garden.id, printer_id=p.id)  # a 3MF kept only in a project
    db.add(kept)
    db.flush()
    db.add(ProjectThreemfVersion(threemf_file_id=kept.id, version=1, filename="Gnome.3mf", file_path="x", uploaded_at=at(2026, 1, 1)))
    db.commit()

    job(db, p, at(2026, 11, 3), filename="Frog-V2_BOG-Inland_PLA.gcode")
    job(db, p, at(2026, 11, 4), filename="Frog.gcode", status="error")
    job(db, p, at(2026, 11, 5), filename="gcodes/Pond plate.gcode")
    job(db, p, at(2026, 11, 6), filename="Gnome.gcode")
    job(db, p, at(2026, 11, 7), filename="Mystery.gcode")
    job(db, other, at(2026, 11, 8), filename="Frog.gcode")  # the 3MF is for another printer

    out = stats(db, by="month", count=2)
    models = {m["name"]: m for m in out["models"]["top"]}
    assert models["Frog.stl"]["prints"] == 3 and models["Frog.stl"]["failed"] == 1 and models["Frog.stl"]["completed"] == 2
    assert models["Toad.stl"]["prints"] == 1
    assert [m["name"] for m in out["models"]["top"]] == ["Frog.stl", "Toad.stl"]  # the most printed first
    projects = {r["name"]: r["prints"] for r in out["projects"]["top"]}
    assert projects == {"Pond": 2, "Garden": 1}
    assert out["models"]["unmatched"] == 2  # Mystery, and Frog on the other printer
    assert out["models"]["no_model"] == 1  # the Garden 3MF has no model
    assert out["projects"]["no_project"] == 1  # the plate is in no project


def test_the_api_answers_and_refuses_what_isnt_a_period(api):
    p = api.post("/printers", json={"name": "VT 1190", "kind": "Voron", "wired_ip": None}).json()["id"]
    r = api.get("/stats", params={"by": "week", "periods": 4, "tz": "Europe/London"})
    assert r.status_code == 200
    body = r.json()
    assert body["by"] == "week" and len(body["periods"]) == 4 and body["printers"][0]["printer_id"] == p
    assert api.get("/stats", params={"by": "day"}).status_code == 422
    assert api.get("/stats", params={"periods": 0}).status_code == 422
    assert api.get("/stats", params={"period": "1999-01"}).status_code == 422
