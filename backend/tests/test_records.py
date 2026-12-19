from __future__ import annotations

import datetime as dt
import io
import json

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import records_store as rs
from app.database import Base
from app.models import Printer, PrinterEnergyReading, PrintJob, SourceFileType
from app.services import bundle_service, config_service, printer_service, records_service
from app.services import moonraker as mr
from app.services import source_model_service as models_svc
from app.services.moonraker import history as mr_history


@pytest.fixture()
def fake(moonraker, monkeypatch):
    """The shared Moonraker, with every sync taking a meter reading."""
    monkeypatch.setattr(mr_history, "READING_SPACING", dt.timedelta(0))
    return moonraker


def _printer_with_everything(db, fake, name="V2 BOG"):
    p = printer_service.create_printer(db, name=name, kind="Voron 2.4", wired_ip="192.168.10.123", wireless_ip=None)
    printer_service.update_printer(db, p.id, {"moonraker_url": "http://192.168.10.123:7125", "moonraker_api_key": "SECRET-KEY"})
    printer_service.set_notes(db, p.id, "Bed: PEI. Lives on shelf 2.", 0)
    fake.meter_kwh = 2070.0
    fake.add_job("0003F2", "gecko.gcode", start=1_700_000_000, energy_kwh=2.9)
    fake.add_job("0003F3", "gecko.gcode", start=1_700_100_000, energy_kwh=3.7)
    mr.sync_history(db, p)
    for r in p.energy_readings:  # a minute apart, as real readings are (two quick syncs can share one clock tick)
        r.taken_at = r.taken_at - dt.timedelta(minutes=1)
    db.commit()
    fake.meter_kwh = 2071.5
    mr.sync_history(db, p)
    mr.service_done(db, p, note="new belts")
    mr.set_service_notes(db, p, "Gates 6mm belts", 0)
    return p


# ------------------------------------------------------------------ the files


def test_each_printer_gets_a_file_with_everything_in_it_its_api_key_too(db_session, fake, tmp_path):
    _printer_with_everything(db_session, fake)
    printer_service.create_printer(db_session, name="New/one: test", kind=None, wired_ip=None, wireless_ip=None)
    out = records_service.write_all(db_session, tmp_path)
    assert out["printers"] == {"written": 2, "removed": 0}

    files = sorted(p.name for p in (tmp_path / "printers").iterdir())
    assert files == ["New_one_ test.json", "V2 BOG.json"]
    doc = json.loads((tmp_path / "printers" / "V2 BOG.json").read_text(encoding="utf-8"))
    assert doc[rs.RECORD_MARKER] == "printers" and doc["name"] == "V2 BOG"
    assert doc["printer"] == {"kind": "Voron 2.4", "wired_ip": "192.168.10.123", "wireless_ip": None,
                              "decommissioned": False, "moonraker_url": "http://192.168.10.123:7125",
                              "connection_type": "moonraker", "prusalink_url": None, "prusalink_username": None, "status_from": None,
                              "camera_address": None, "camera_network": None, "moonraker_api_key": "SECRET-KEY", "prusalink_password": None}
    assert doc["notes"] == "Bed: PEI. Lives on shelf 2." and doc["service_notes"] == "Gates 6mm belts"
    assert doc["service"]["history"][0]["note"] == "new belts" and doc["service"]["interval_hours"] == 1500
    assert [j["job_id"] for j in doc["print_jobs"]] == ["0003F2", "0003F3"] and doc["print_jobs"][1]["energy_kwh"] == 3.7
    assert [r[2] for r in doc["energy_readings"]] == [2070.0, 2071.5]


def test_an_unchanged_file_isnt_rewritten_and_a_deleted_models_file_goes(db_session, fake, tmp_path):
    p = _printer_with_everything(db_session, fake)
    m = models_svc.create_source_model(db_session, name="Frog.stl", file_type=SourceFileType.stl, file_obj=io.BytesIO(b"x" * 64))
    records_service.write_all(db_session, tmp_path)
    assert records_service.write_all(db_session, tmp_path) == {"printers": {"written": 0, "removed": 0}, "models": {"written": 0, "removed": 0}}
    printer_service.update_printer(db_session, p.id, {"kind": "Voron 2.4 r2"})
    assert records_service.write_all(db_session, tmp_path)["printers"]["written"] == 1

    (tmp_path / "models" / "my own notes.json").write_text('{"mine": true}')  # not ours: never touched
    models_svc.delete_source_model(db_session, m.id)
    assert records_service.write_all(db_session, tmp_path)["models"]["removed"] == 1
    assert sorted(f.name for f in (tmp_path / "models").iterdir()) == ["my own notes.json"]


def test_a_change_rewrites_only_the_files_it_touched_without_reading_the_rest_back(db_session, fake, tmp_path, monkeypatch):
    from pathlib import Path

    a = _printer_with_everything(db_session, fake)
    b = printer_service.create_printer(db_session, name="Core One", kind=None, wired_ip=None, wireless_ip=None)
    models_svc.create_source_model(db_session, name="Frog.stl", file_type=SourceFileType.stl, file_obj=io.BytesIO(b"x" * 64))
    records_service.write_all(db_session, tmp_path)  # a full copy first
    (tmp_path / "printers" / "my own.json").write_text('{"mine": true}')

    reads = []
    real_read = Path.read_text
    monkeypatch.setattr(Path, "read_text", lambda self, *a, **k: reads.append(self.name) or real_read(self, *a, **k))
    printer_service.set_notes(db_session, b.id, "Satin sheet", 0)
    out = records_service.write_all(db_session, tmp_path, config_service.MirrorScope(printers={b.id}))
    assert out == {"printers": {"written": 1, "removed": 0}}  # just that printer's file; the models' aren't touched
    assert json.loads((tmp_path / "printers" / "Core One.json").read_text())["notes"] == "Satin sheet"
    assert (tmp_path / "printers" / "V2 BOG.json").exists() and (tmp_path / "printers" / "my own.json").exists()

    reads.clear()
    out = records_service.write_all(db_session, tmp_path, config_service.MirrorScope(printers=True, models=True))
    assert out["printers"]["written"] == 0 and out["models"]["written"] == 0
    assert reads == []  # unchanged since this process wrote them: nothing read back from the share

    printer_service.set_notes(db_session, a.id, "Moved to shelf 3", a.notes_revision)
    assert records_service.write_all(db_session, tmp_path, config_service.MirrorScope(printers=True))["printers"]["written"] == 1


def test_a_full_copy_still_checks_every_file(db_session, fake, tmp_path):
    _printer_with_everything(db_session, fake)
    records_service.write_all(db_session, tmp_path)
    (tmp_path / "printers" / "V2 BOG.json").write_text("{}")  # changed by something else
    assert records_service.write_all(db_session, tmp_path, config_service.MirrorScope(printers=True))["printers"]["written"] == 0
    assert records_service.write_all(db_session, tmp_path)["printers"]["written"] == 1  # the full copy puts it right


def test_which_changes_touch_which_files():
    from app.change_hooks import _what_changed

    every = config_service.EVERYTHING
    assert _what_changed("/printers") == every and _what_changed("/printers/3") == every  # added / edited
    assert _what_changed("/printers/3/as-profile-of/4") == every  # gone, the other printer and the models' files change
    assert _what_changed("/printers/3/notes") == config_service.MirrorScope(printers={3})
    assert _what_changed("/printers/3/moonraker/sync") == config_service.MirrorScope(printers={3})
    assert _what_changed("/printers/3/config-backups/5/restore") is None  # backups are on the NAS already
    assert _what_changed("/printers/config-backups/schedule") == config_service.MirrorScope()  # a preference
    assert _what_changed("/source-models/4/notes") == config_service.MirrorScope(models=True)
    assert _what_changed("/bundles/7/star") == config_service.MirrorScope(models=True)
    assert _what_changed("/bundles/inspect") is None  # only reads the 3MF
    assert _what_changed("/bundles/versions/9/print") == config_service.MirrorScope(printers=True)
    assert _what_changed("/settings/config") is None  # writes its own copy straight away


def test_changes_waiting_to_be_copied_add_up(monkeypatch):
    monkeypatch.setattr(config_service.nas_copy, "_background_mirror", True)
    monkeypatch.setattr(config_service.nas_copy, "_mirror_scope", None)
    monkeypatch.setattr(config_service.nas_copy, "_mirror_full", False)
    monkeypatch.setattr(config_service.nas_copy, "_mirror_thread", type("Alive", (), {"is_alive": lambda self: True})())
    config_service.request_mirror(config_service.MirrorScope(printers={1}))
    config_service.request_mirror(config_service.MirrorScope(printers={2}))
    config_service.request_mirror(config_service.MirrorScope(models=True))
    assert config_service.nas_copy._mirror_scope == config_service.MirrorScope(printers={1, 2}, models=True)
    config_service.request_mirror(config_service.MirrorScope(printers=True))
    assert config_service.nas_copy._mirror_scope.printers is True
    config_service.request_mirror()
    assert config_service.nas_copy._mirror_full is True
    config_service.nas_copy._mirror_wanted.clear()


def test_file_names_are_safe_and_never_collide():
    taken = set()
    assert rs.file_stem("V2 BOG", taken) == "V2 BOG"
    assert rs.file_stem("v2 bog", taken) == "v2 bog (2)"  # a NAS may ignore case
    assert rs.file_stem("a/b:c*?", taken) == "a_b_c__"
    assert rs.file_stem("...", taken) == "unnamed"


def test_a_models_file_holds_its_notes_and_its_3mf_files_notes_and_stars(db_session, sample_3mf_paths, tmp_path):
    p = printer_service.create_printer(db_session, name="VT 1190", kind=None, wired_ip=None, wireless_ip=None)
    m = models_svc.create_source_model(db_session, name="Frog.stl", file_type=SourceFileType.stl, file_obj=io.BytesIO(b"x" * 64))
    models_svc.set_notes(db_session, m.id, "Print at 0.2", 0)
    with open(sample_3mf_paths["frog_vt1190"], "rb") as f:
        b = bundle_service.create_bundle(db_session, printer_id=p.id, source_model_ids=[m.id], threemf_file_obj=f, threemf_filename="frog.3mf")
    with open(sample_3mf_paths["frog_vt1190"], "rb") as f:
        v2 = bundle_service.add_bundle_version(db_session, bundle_id=b.id, threemf_file_obj=f, threemf_filename="frog-v2.3mf")
    bundle_service.set_notes(db_session, b.id, "Textured sheet", 0)
    bundle_service.set_starred_version(db_session, b.id, v2.id)
    records_service.write_all(db_session, tmp_path)
    doc = json.loads((tmp_path / "models" / "Frog.stl.json").read_text(encoding="utf-8"))
    assert doc["notes"] == "Print at 0.2" and doc["file_type"] == "STL"
    assert doc["threemf"] == [{"printer": "VT 1190", "filenames": ["frog ver 1.3mf", "frog-v2 ver 2.3mf"], "notes": "Textured sheet",
                               "starred": {"version": 2, "filename": "frog-v2 ver 2.3mf"}}]


# ------------------------------------------------------------------ restoring: only ever adds


def _fresh_session():
    engine = create_engine("sqlite:///:memory:", future=True)
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, future=True)()


def test_restoring_into_an_empty_farmhand_brings_the_printers_back_whole(db_session, fake, tmp_path):
    _printer_with_everything(db_session, fake)
    records_service.write_all(db_session, tmp_path)

    db = _fresh_session()
    out = records_service.restore_all(db, tmp_path)
    assert out["printers_added"] == ["V2 BOG"] and out["prints_added"] == 2 and out["readings_added"] == 2 and out["warnings"] == []
    p = db.query(Printer).one()
    assert p.kind == "Voron 2.4" and p.wired_ip == "192.168.10.123" and p.moonraker_url == "http://192.168.10.123:7125"
    assert p.connection_row.api_key == "SECRET-KEY"  # it connects straight away
    assert p.notes == "Bed: PEI. Lives on shelf 2." and p.service["notes"] == "Gates 6mm belts"
    assert p.service["last_done"]["note"] == "new belts" and p.service["state"] == "ok"
    assert db.query(PrintJob).filter_by(job_id="0003F3").one().energy_kwh == 3.7
    assert [r.energy_kwh for r in db.query(PrinterEnergyReading).order_by(PrinterEnergyReading.taken_at)] == [2070.0, 2071.5]

    again = records_service.restore_all(db, tmp_path)  # a second restore adds nothing
    assert again["printers_added"] == [] and again["printers_filled"] == [] and again["prints_added"] == 0


def test_the_filament_prices_read_from_gcodes_come_back_for_farm_cost(db_session, tmp_path):
    from app.models import GcodeFilament
    p = printer_service.create_printer(db_session, name="VT 796", kind=None, wired_ip=None, wireless_ip=None)
    db_session.query(GcodeFilament).filter_by(printer_id=p.id).delete()
    db_session.add_all([
        GcodeFilament(printer_id=p.id, filename="frog.gcode", modified=1700000000.5, cost_per_kg=17.0, density=1.24, diameter=1.75),
        GcodeFilament(printer_id=p.id, filename="old.gcode", modified=0, problem="The file is gone from the printer."),
    ])
    db_session.commit()
    records_service.write_all(db_session, tmp_path)

    db = _fresh_session()
    printer = Printer(name="VT 796")
    db.add(printer)
    db.flush()
    # this Farmhand already looked for frog.gcode, after it was gone from the printer: the saved price fills it
    db.add(GcodeFilament(printer_id=printer.id, filename="frog.gcode", modified=1700000000.5, problem="The file is gone from the printer."))
    db.commit()
    out = records_service.restore_all(db, tmp_path)
    assert out["prices_added"] == 2
    rows = {g.filename: g for g in db.query(GcodeFilament)}
    assert (rows["frog.gcode"].cost_per_kg, rows["frog.gcode"].density, rows["frog.gcode"].problem) == (17.0, 1.24, None)
    assert rows["old.gcode"].cost_per_kg is None and rows["old.gcode"].problem
    assert records_service.restore_all(db, tmp_path)["prices_added"] == 0  # a second restore adds nothing


def test_restoring_never_overwrites_what_farmhand_already_has(db_session, fake, tmp_path):
    _printer_with_everything(db_session, fake)
    records_service.write_all(db_session, tmp_path)

    db = _fresh_session()
    mine = printer_service.create_printer(db, name="V2 BOG", kind="My own kind", wired_ip="10.0.0.5", wireless_ip=None)
    printer_service.set_notes(db, mine.id, "My notes", 0)
    out = records_service.restore_all(db, tmp_path)
    assert out["printers_added"] == [] and out["printers_filled"] == ["V2 BOG"] and out["prints_added"] == 2
    p = db.query(Printer).one()
    assert p.kind == "My own kind" and p.wired_ip == "10.0.0.5" and p.notes == "My notes"  # untouched
    assert p.service["notes"] == "Gates 6mm belts"  # it had none: filled in


def test_notes_and_stars_go_back_onto_matching_models_and_3mf_files(db_session, sample_3mf_paths, tmp_path):
    def build(db, with_notes):
        p = printer_service.create_printer(db, name="VT 1190", kind=None, wired_ip=None, wireless_ip=None)
        m = models_svc.create_source_model(db, name="Frog.stl", file_type=SourceFileType.stl, file_obj=io.BytesIO(b"x" * 64))
        with open(sample_3mf_paths["frog_vt1190"], "rb") as f:
            b = bundle_service.create_bundle(db, printer_id=p.id, source_model_ids=[m.id], threemf_file_obj=f, threemf_filename="frog.3mf")
        with open(sample_3mf_paths["frog_vt1190"], "rb") as f:
            v2 = bundle_service.add_bundle_version(db, bundle_id=b.id, threemf_file_obj=f, threemf_filename="frog-v2.3mf")
        # v2 is starred on its own (none was); the copy here clears it, so the restore has a star to bring back
        bundle_service.set_starred_version(db, b.id, v2.id if with_notes else None)
        if with_notes:
            models_svc.set_notes(db, m.id, "Print at 0.2", 0)
            bundle_service.set_notes(db, b.id, "Textured sheet", 0)
        return m, b

    build(db_session, True)
    records_service.write_all(db_session, tmp_path)
    (tmp_path / "models" / "Gone.stl.json").write_text(json.dumps({**rs.header("models", "Gone.stl"), "notes": "x"}))
    (tmp_path / "models" / "broken.json").write_text("{not json")

    db = _fresh_session()
    m, b = build(db, False)
    out = records_service.restore_all(db, tmp_path)
    assert (out["model_notes"], out["threemf_notes"], out["stars"]) == (1, 1, 1)
    assert out["models_missing"] == ["Gone.stl"] and any("broken.json" in w for w in out["warnings"])
    db.expire_all()
    assert m.notes == "Print at 0.2" and b.notes == "Textured sheet" and b.starred_version_id == b.versions[0].id


def test_a_record_from_a_newer_farmhand_is_skipped(tmp_path):
    (tmp_path / "printers").mkdir()
    (tmp_path / "printers" / "x.json").write_text(json.dumps({rs.RECORD_MARKER: "printers", "version": 99, "name": "x"}))
    records, warnings = rs.read_records(tmp_path, "printers")
    assert records == [] and "newer Farmhand" in warnings[0]


# ------------------------------------------------------------------ through the settings folder


def test_the_settings_copy_and_restore_include_printers(db_session, fake, share):
    _printer_with_everything(db_session, fake)
    folder = share / "settings"
    folder.mkdir()
    config_service.set_location(db_session, str(folder))
    assert (folder / "printers" / "V2 BOG.json").is_file()
    assert config_service.inspect_location(str(folder))["summary"]["printers"] == 1

    db_session.query(PrintJob).delete()
    db_session.commit()
    result = config_service.restore(db_session)
    assert "printers" in result["restored"] and result["records"]["prints_added"] == 2


def test_background_copies_are_off_until_the_app_starts(monkeypatch):
    monkeypatch.setattr(config_service.nas_copy, "_background_mirror", False)
    config_service.request_mirror()  # does nothing (and starts no thread) in tests
    assert not config_service.nas_copy._mirror_wanted.is_set()


def test_a_deleted_printers_file_goes_even_in_a_partial_copy(db_session, fake, tmp_path):
    p = _printer_with_everything(db_session, fake)
    printer_service.create_printer(db_session, name="Core One", kind=None, wired_ip=None, wireless_ip=None)
    records_service.write_all(db_session, tmp_path)
    db_session.delete(p)
    db_session.commit()
    out = records_service.write_all(db_session, tmp_path, config_service.MirrorScope(printers=True))
    assert out["printers"]["removed"] == 1 and sorted(f.name for f in (tmp_path / "printers").iterdir()) == ["Core One.json"]


def test_the_camera_switch_comes_back_with_its_printer(db_session, tmp_path):
    p = printer_service.create_printer(db_session, name="U1", kind=None, wired_ip="10.0.6.21", wireless_ip="10.0.6.121")
    printer_service.update_printer(db_session, p.id, {"camera_network": "wireless"})
    records_service.write_all(db_session, tmp_path)

    db = _fresh_session()
    records_service.restore_all(db, tmp_path)
    assert db.query(Printer).one().camera_network_choice == "wireless"


def test_restoring_a_printer_record_by_hand_keeps_what_is_sound_and_skips_the_rest(db_session):
    rec = {
        "name": "  Core One  ",
        "printer": {
            "kind": "Prusa Core One", "connection_type": "prusalink", "prusalink_url": "ftp://not-a-web-address",
            "moonraker_url": "not a url", "camera_address": "rtsp://10.0.0.9/cam", "camera_network": "wired",
        },
        "moonraker_totals": {"total_jobs": 12},
        "maintenance": [
            {"key": "nozzle", "entry": {"note": "new nozzle"}},
            {"key": "nozzle", "entry": {"note": "the same key again"}},
            {"key": 7, "entry": {}},
        ],
        "print_jobs": [
            {"job_id": "A1", "filename": "frog.gcode", "status": "completed", "print_duration": 60},
            {"job_id": "A1", "filename": "again.gcode"},
            {"filename": "no id.gcode"},
            "not a job",
        ],
        "energy_readings": [
            ["2026-11-01T10:00:00+00:00", "meter", 5.5],
            ["2026-11-01T10:00:00+00:00", "meter", 6.0],
            ["not a time", "meter", 1.0],
            ["2026-11-01T11:00:00+00:00", 3, 1.0],
            [1, 2],
        ],
    }
    out = records_service.restore_printers(db_session, [rec])

    assert out["printers_added"] == ["Core One"] and out["prints_added"] == 1 and out["readings_added"] == 1
    p = db_session.query(Printer).one()
    assert p.kind == "Prusa Core One" and not p.moonraker_url  # "not a url" isn't kept
    assert p.prusalink_row.url is None and p.prusalink_row.username == "maker"
    assert p.camera_row.address == "rtsp://10.0.0.9/cam" and p.camera_network_row.network == "wired"
    assert p.connection_row.totals == {"total_jobs": 12}
    assert [(m.key, m.entry) for m in p.maintenance_rows] == [("nozzle", {"note": "new nozzle"})]
    assert db_session.query(PrintJob).one().filename == "frog.gcode"
    assert db_session.query(PrinterEnergyReading).one().energy_kwh == 5.5

    again = records_service.restore_printers(db_session, [rec])  # all of it is here now: nothing is added or filled
    assert again["printers_added"] == [] and again["printers_filled"] == []
    assert again["prints_added"] == 0 and again["readings_added"] == 0
