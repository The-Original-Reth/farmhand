"""
A printer made a printer profile of another (services/printer_to_profile.py): what moves, what's refused, and later
uploads finding the other printer by themselves.
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import pytest
from sqlalchemy import select

from app.models import (
    Bundle, BundleVersion, MaintenanceEntry, Printer, PrinterConfigBackup, PrinterEnergyReading, PrintJob, Project,
    ProjectPrinter, ProjectThreemfFile, SubPrinter,
)
from app.services import (
    bundle_service, library_records, printer_service, printer_to_profile, project_records, sub_printer_service,
)

from . import factories as make

EXTRA = "Snapmaker U1 (0.4 nozzle) - MattMires"


@pytest.fixture()
def db(db_session):
    """The test's database, checking foreign keys as PostgreSQL does (SQLite doesn't unless told to)."""
    db_session.get_bind().raw_connection().execute("PRAGMA foreign_keys=ON")  # (in memory: the one connection)
    assert db_session.connection().exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
    return db_session


@pytest.fixture()
def two(db):
    """The extra printer (no address, no history) and the one it should be a profile of."""
    extra, target = make.printer(db, EXTRA, kind=None), make.printer(db, "Snapmaker U1", wired_ip="10.0.6.35")
    return extra.id, target.id


def threemf(db, printer_id, profile=EXTRA, preset=EXTRA, versions=2, linked=True) -> int:
    """A 3MF on the printer with that many versions sliced for `profile`, linked to `preset`'s printer profile."""
    b = Bundle(printer_id=printer_id)
    db.add(b)
    db.flush()
    for n in range(1, versions + 1):
        v = BundleVersion(
            bundle_id=b.id, version=n, filename=f"Frog ver {n}.3mf", slicer_family="orcaslicer", slicer_display_name="Orca",
            printer_profile_name=profile, settings={}, uploaded_at=dt.datetime(2026, 12, n, tzinfo=dt.timezone.utc),
        )
        db.add(v)
        db.flush()
        if linked:
            sub_printer_service.link(db, v, db.get(Printer, printer_id), preset)
            db.flush()
    db.commit()
    return b.id


def names(db, printer_id) -> list[str]:
    return [s.name for s in db.get(Printer, printer_id).sub_printers]


def test_its_3mfs_and_profiles_move_and_the_printer_goes(db, two):
    extra, target = two
    ids = [threemf(db, extra) for _ in range(3)]
    bundle_service.set_notes(db, ids[0], "Keep dry", 0)
    star = db.get(Bundle, ids[0]).versions[0].id
    bundle_service.set_starred_version(db, ids[0], star)
    before = [(v.id, v.version, v.uploaded_at, v.sub_printer_id) for i in ids for v in db.get(Bundle, i).versions]

    plan = printer_to_profile.preview(db, extra, target)
    assert plan["blockers"] == [] and plan["moves"][0].startswith("3MF files: 3, with every version")
    assert f"Its printer profile “{EXTRA}”, with the parts written down." in plan["moves"]
    assert db.get(Printer, extra) is not None  # looking changes nothing

    out = printer_to_profile.move(db, extra, target)
    assert out.id == target and names(db, target) == [EXTRA]
    assert db.get(Printer, extra) is None
    assert {db.get(Bundle, i).printer_id for i in ids} == {target}
    assert [(v.id, v.version, v.uploaded_at, v.sub_printer_id) for i in ids for v in db.get(Bundle, i).versions] == before
    assert db.get(Bundle, ids[0]).notes == "Keep dry" and db.get(Bundle, ids[0]).starred_version_id == star


def test_later_uploads_with_that_preset_find_the_other_printer(db, two):
    extra, target = two
    threemf(db, extra)
    printer_to_profile.move(db, extra, target)
    assert printer_service.find_by_profile_name(db, EXTRA).id == target


def test_a_printer_with_no_3mfs_is_still_found_by_its_name(db, two):
    extra, target = two
    printer_to_profile.move(db, extra, target)
    assert names(db, target) == [EXTRA]
    assert printer_service.find_by_profile_name(db, EXTRA).id == target


def test_a_profile_two_printers_have_names_neither(db, two):
    for pid in two:
        sub_printer_service.add(db, pid, "0.4 brass")
    assert printer_service.find_by_profile_name(db, "0.4 brass") is None


def test_a_printer_without_profiles_becomes_one_with_its_3mfs(db, two):
    extra, target = two
    never_looked_at = threemf(db, extra, linked=False)
    names_none = threemf(db, extra, preset=None)
    assert names(db, extra) == []
    printer_to_profile.move(db, extra, target)
    assert names(db, target) == [EXTRA]
    for i in (never_looked_at, names_none):
        assert {v.sub_printer_name for v in db.get(Bundle, i).versions} == {EXTRA}


def test_the_printers_name_is_remembered_on_its_default_profile(db, two):
    extra, target = two
    threemf(db, extra, preset="0.4 brass")
    sub_printer_service.add(db, extra, "0.6 steel")
    steel = next(s for s in db.get(Printer, extra).sub_printers if s.name == "0.6 steel")
    sub_printer_service.set_default(db, extra, steel.id)
    assert "Which of its printer profiles is the default. Snapmaker U1's default doesn't change." in printer_to_profile.preview(db, extra, target)["lost"]
    printer_to_profile.move(db, extra, target)
    by_name = {s.name: s.aliases for s in db.get(Printer, target).sub_printers}
    assert by_name == {"0.4 brass": [], "0.6 steel": [EXTRA]}
    assert db.get(Printer, target).default_sub_printer_id is None


def test_a_profile_the_other_printer_has_is_joined(db, two):
    extra, target = two
    mine, theirs = threemf(db, extra, preset="0.4"), threemf(db, target, profile="Snapmaker U1", preset="0.4")
    sub = db.get(Printer, extra).sub_printers[0]
    sub_printer_service.add_part(db, extra, sub.id, {"part": "Lamp", "make": None, "model": "LED", "installed_on": None, "note": None, "in_name": False})
    printer_to_profile.move(db, extra, target)
    (only,) = db.get(Printer, target).sub_printers
    assert only.name == "0.4" and "Lamp" in [p.part for p in only.parts]  # the other one had nothing written down
    assert {v.sub_printer_id for i in (mine, theirs) for v in db.get(Bundle, i).versions} == {only.id}
    assert db.scalars(select(SubPrinter)).all() == [only]


def test_a_preset_the_other_printer_renamed_is_joined_too(db, two):
    extra, target = two
    threemf(db, extra, preset="0.4")
    sub_printer_service.add(db, target, "0.4")
    sub = db.get(Printer, target).sub_printers[0]
    sub_printer_service.rename(db, target, sub.id, "U1 brass 0.4")
    printer_to_profile.move(db, extra, target)
    assert names(db, target) == ["U1 brass 0.4"]


def test_the_same_profile_with_different_parts_is_refused(db, two):
    extra, target = two
    for pid, model in ((extra, "Rapido"), (target, "Dragon")):
        sub_printer_service.add(db, pid, "0.4")
        sub = db.get(Printer, pid).sub_printers[0]
        sub_printer_service.add_part(db, pid, sub.id, {"part": "Spare hotend", "make": None, "model": model, "installed_on": None, "note": None, "in_name": False})
    with pytest.raises(ValueError, match="different parts written down"):
        printer_to_profile.move(db, extra, target)
    # as it says: renamed, it moves as a profile of its own, and the preset still goes to the other printer's
    sub_printer_service.rename(db, extra, db.get(Printer, extra).sub_printers[0].id, "0.4 Matt")
    printer_to_profile.move(db, extra, target)
    assert names(db, target) == ["0.4", "0.4 Matt"]
    assert sub_printer_service.known_as(db, target, "0.4").name == "0.4"


def test_projects_use_the_other_printer_instead(db, two):
    extra, target = two
    both, one, file_only = (Project(name=n) for n in ("Both", "One", "File only"))
    db.add_all([both, one, file_only])
    db.flush()
    db.add_all([ProjectPrinter(project_id=both.id, printer_id=extra), ProjectPrinter(project_id=both.id, printer_id=target)])
    db.add_all([ProjectPrinter(project_id=one.id, printer_id=extra), ProjectThreemfFile(project_id=file_only.id, printer_id=extra)])
    db.commit()
    moves = printer_to_profile.preview(db, extra, target)["moves"]
    assert "Its place in 3 projects (“Both”, “File only”, “One”), which will use Snapmaker U1." in moves
    printer_to_profile.move(db, extra, target)
    assert sorted(db.execute(select(ProjectPrinter.project_id, ProjectPrinter.printer_id)).all()) == sorted([(both.id, target), (one.id, target)])
    assert db.scalars(select(ProjectThreemfFile.printer_id)).all() == [target]


def test_its_notes_are_added_below_the_others(db, two):
    extra, target = two
    printer_service.set_notes(db, extra, "0.4 nozzle", 0)
    printer_service.set_notes(db, target, "In rack 2", 0)
    out = printer_to_profile.move(db, extra, target)
    assert out.notes == f"In rack 2\n\nFrom {EXTRA}:\n0.4 nozzle" and out.notes_revision == 2


@pytest.mark.parametrize("record, says", [
    (lambda p: PrintJob(printer_id=p, job_id="1", filename="a.gcode", status="completed"), "1 print in its history"),
    (lambda p: PrinterEnergyReading(printer_id=p, taken_at=dt.datetime.now(dt.timezone.utc), sensor="m", energy_kwh=1), "power meter readings"),
    (lambda p: MaintenanceEntry(printer_id=p, key="k", entry={}), "maintenance"),
    (lambda p: PrinterConfigBackup(printer_id=p, trigger="manual", folder="/x"), "1 config backup"),
])
def test_a_printer_with_a_real_history_is_refused(db, two, record, says):
    extra, target = two
    b = threemf(db, extra)
    db.add(record(extra))
    db.commit()
    assert says in printer_to_profile.preview(db, extra, target)["blockers"][0]
    with pytest.raises(ValueError, match="would be lost"):
        printer_to_profile.move(db, extra, target)
    assert db.get(Bundle, b).printer_id == extra and names(db, target) == []  # nothing moved


def test_an_address_is_warned_about(db, two):
    extra, target = two
    lost = printer_to_profile.preview(db, target, extra)["lost"]
    assert any("10.0.6.35" in line and "real printer" in line for line in lost)


def test_not_under_itself_or_a_decommissioned_printer(db, two):
    extra, target = two
    with pytest.raises(ValueError, match="itself"):
        printer_to_profile.move(db, extra, extra)
    printer_service.update_printer(db, target, {"decommissioned": True})
    with pytest.raises(ValueError, match="decommissioned"):
        printer_to_profile.move(db, extra, target)


def test_a_failure_half_way_changes_nothing(db, two, monkeypatch):
    extra, target = two
    b = threemf(db, extra)

    def fails(*_):
        raise RuntimeError("the database went away")

    monkeypatch.setattr(printer_to_profile.profiles, "_remember", fails)
    monkeypatch.setattr(sub_printer_service, "known_as", lambda *_: None)  # so its name is to be remembered
    with pytest.raises(RuntimeError):
        printer_to_profile.move(db, extra, target)
    assert db.get(Bundle, b).printer_id == extra and names(db, extra) == [EXTRA] and names(db, target) == []


def test_the_records_beside_its_3mfs_and_projects_are_written_again(db, two, monkeypatch, sample_3mf_paths):
    extra, target = two
    b = make.bundle(db, sample_3mf_paths["frog_vt1190"], printer_id=extra, gcode=None)
    project = Project(name="Fair")
    db.add(project)
    db.flush()
    db.add(ProjectPrinter(project_id=project.id, printer_id=extra))
    db.commit()
    path, bundle_id, project_id = Path(b.versions[0].threemf_path), b.id, project.id
    asked = []
    monkeypatch.setattr(library_records.background, "run", lambda write: write(db))
    monkeypatch.setattr(project_records, "request_write", asked.append)
    library_records.write_bundle(db, bundle_id)
    record = next(path.parent.parent.glob("farmhand-3mf-*.json"))
    assert json.loads(record.read_text(encoding="utf-8"))["printer"] == EXTRA
    printer_to_profile.move(db, extra, target)
    assert json.loads(record.read_text(encoding="utf-8"))["printer"] == "Snapmaker U1"
    assert path.is_file() and db.get(Bundle, bundle_id).versions[0].threemf_path == str(path)  # the 3MF didn't move
    assert asked == [project_id]


def test_over_the_api(api, sample_3mf_paths):
    """The real slicer files: VT 1190's 3MF on a printer of its own, made a profile of V2 BOG."""
    extra = api.post("/printers", json={"name": "VT 1190"}).json()["id"]
    target = api.post("/printers", json={"name": "V2 BOG"}).json()["id"]
    model = api.post("/source-models", data={"name": "Frog.stl", "file_type": "STL"}, files={"file": ("Frog.stl", b"x" * 64)}).json()["id"]
    upload = lambda key: {"threemf": ("a.3mf", Path(sample_3mf_paths[key]).read_bytes())}  # noqa: E731
    r = api.post("/bundles", data={"source_model_ids": f"[{model}]"}, files=upload("shark_v2bog"))
    theirs = r.json()["id"]
    api.post("/bundles", data={"source_model_ids": f"[{model}]"}, files=upload("frog_vt1190"))

    url = f"/printers/{extra}/as-profile-of/{target}"
    assert api.get(url).json()["blockers"] == []
    assert api.post(url).status_code == 409  # not without confirm=true
    assert api.post(f"/printers/{extra}/as-profile-of/999?confirm=true").status_code == 404
    r = api.post(f"{url}?confirm=true")
    assert r.status_code == 200 and r.json()["id"] == target
    assert api.get(f"/printers/{extra}").status_code == 404

    seen = api.post("/bundles/inspect", files=upload("shark_vt1190")).json()
    assert seen["printer_profile_name"] == "VT 1190" and seen["matched_printer"]["id"] == target
    r = api.post("/bundles", data={"source_model_ids": f"[{model}]"}, files=upload("shark_vt1190"))
    assert r.status_code == 201 and r.json()["printer_id"] == target
    # and as a newer version of a 3MF the other printer already had: the same printer now
    assert api.post(f"/bundles/{theirs}/versions", files=upload("shark_vt1190")).status_code == 201


def test_a_move_in_the_way_is_a_409_that_says_why(api):
    extra = api.post("/printers", json={"name": EXTRA}).json()["id"]
    r = api.post(f"/printers/{extra}/as-profile-of/{extra}?confirm=true")
    assert r.status_code == 409 and "itself" in r.json()["detail"]
