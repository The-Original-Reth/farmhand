"""
Farmhand's own traffic to the NAS: answers asked for often (Settings, the stream plugins' polling) never look up each
recorded file there, and Settings never waits long for a NAS that's slow to answer (services/nas_wait.py).
"""
from __future__ import annotations

import os
import threading
import time
from pathlib import Path

import pytest

from app import mounts, record_files, storage
from app.models import NetworkShare, SourceModel, SourceModelVersion
from app.services import nas_wait, network_shares_service
from app.services.stream_control import media

from . import factories as make
from .test_stream_control import PNG, add_stream_plugin, switch


@pytest.fixture(autouse=True)
def _fresh():
    nas_wait.reset()
    yield
    nas_wait.reset()


def _resolved(monkeypatch) -> list[str]:
    """Every path os.path.realpath is asked to resolve, from now on."""
    asked: list[str] = []
    real = os.path.realpath

    def realpath(p, *a, **k):
        asked.append(os.fspath(p))
        return real(p, *a, **k)

    monkeypatch.setattr(os.path, "realpath", realpath)
    return asked


# ------------------------------------------------------------------ files counted by their paths


def test_a_folder_s_files_are_told_by_their_paths_alone(tmp_path, monkeypatch):
    root = tmp_path / "nas" / "lab"
    inside = storage.inside_by_path(root)
    asked = _resolved(monkeypatch)
    assert inside(str(root / "STL" / "1" / "v1" / "Frog.stl")) and inside(str(root))
    assert not inside(str(tmp_path / "nas" / "lab-2" / "a.stl")) and not inside(str(tmp_path / "elsewhere.stl"))
    assert asked == []  # the folder was resolved once, before; no file ever


def test_a_share_s_files_are_counted_without_looking_each_up_on_the_nas(api, tmp_path, monkeypatch):
    db = make.api_db(api)
    mount = tmp_path / "nas" / "truenas"
    db.add(NetworkShare(name="TrueNas", protocol="smb", server="192.168.10.240", share="Farmhand"))
    model = SourceModel(name="Frog", file_type="stl")
    db.add(model)
    db.flush()
    for n in range(1, 41):
        db.add(SourceModelVersion(source_model_id=model.id, version=n,
                                  file_path=str(mount / "STL" / str(model.id) / f"v{n}" / "Frog.stl")))
    db.commit()
    monkeypatch.setattr(mounts, "mount_point_for", lambda name: tmp_path / "nas" / mounts.slug(name))
    asked = _resolved(monkeypatch)
    got = api.get("/settings/storage/shares").json()
    assert got["shares"][0]["files_here"] == 40 and got["slow"] is None
    assert not [p for p in asked if p.endswith("Frog.stl")]  # 40 files on the NAS, none of them looked up there


def test_a_record_names_its_files_by_their_paths_alone(tmp_path, monkeypatch):
    base = tmp_path / "nas" / "STL"
    asked = _resolved(monkeypatch)
    assert record_files.relative_to(str(base / "3" / "v1" / "Frog.stl"), base) == "3/v1/Frog.stl"
    assert asked == []
    assert record_files.relative_to(str(tmp_path / "other" / "a.stl"), base) == str(tmp_path / "other" / "a.stl")


# ------------------------------------------------------------------ Settings never waits on a slow NAS


def test_an_answer_the_nas_holds_up_is_answered_at_once_with_what_is_known_then_filled_in(api, monkeypatch):
    monkeypatch.setattr(nas_wait, "LIMIT", 0.2)
    release, calls = threading.Event(), []

    def work(db):
        calls.append(1)
        release.wait(5)
        return {"answer": "from the NAS"}

    start = time.monotonic()
    got, slow = nas_wait.answer("k", make.api_db(api), work, lambda db: {"answer": "known"})
    assert (got, slow) == ({"answer": "known"}, True) and time.monotonic() - start < 2
    # asked again while the NAS is still busy: no second look started, the same known answer
    assert nas_wait.answer("k", make.api_db(api), work, lambda db: {"answer": "known"}) == ({"answer": "known"}, True)
    release.set()
    for _ in range(50):
        if not nas_wait._running:
            break
        time.sleep(0.05)
    assert nas_wait.answer("k", make.api_db(api), work, lambda db: {"answer": "known"}) == ({"answer": "from the NAS"}, False)
    assert len(calls) == 1


def test_an_answer_in_time_is_answered_as_usual_and_its_error_raised(api):
    db = make.api_db(api)
    assert nas_wait.answer("k", db, lambda own: {"ok": True}, lambda own: None) == ({"ok": True}, False)
    with pytest.raises(ValueError, match="nope"):
        nas_wait.answer("k", db, lambda own: (_ for _ in ()).throw(ValueError("nope")), lambda own: None)


def test_settings_shares_and_save_location_say_the_nas_is_slow_instead_of_waiting(api, tmp_path, monkeypatch):
    db = make.api_db(api)
    db.add(NetworkShare(name="TrueNas", protocol="smb", server="192.168.10.240", share="Farmhand"))
    db.commit()
    from app.services import app_settings, save_location_service

    app_settings.put(db, save_location_service.KEY, "smb://192.168.10.240/Farmhand")
    db.commit()
    monkeypatch.setattr(nas_wait, "LIMIT", 0.2)
    release = threading.Event()
    monkeypatch.setattr(mounts, "mount_point_for", lambda name: tmp_path / "nas" / mounts.slug(name))
    monkeypatch.setattr(network_shares_service.mounts, "is_mounted", lambda p: release.wait(5))  # a NAS that hangs

    start = time.monotonic()
    shares = api.get("/settings/storage/shares").json()
    where = api.get("/settings/storage/save-location").json()
    assert time.monotonic() - start < 3
    assert shares["slow"] == nas_wait.SLOW and shares["shares"][0]["mounted"] is None
    assert shares["shares"][0]["name"] == "TrueNas" and shares["capability"]
    assert where["slow"] == nas_wait.SLOW and where["address"] == "smb://192.168.10.240/Farmhand"
    assert where["share"]["mounted"] is None and set(where["folders"]) == {"stl", "threemf", "project", "farm_cost", "config", "backups"}

    release.set()  # the NAS answers: the next asking has it
    for _ in range(50):
        if not nas_wait._running:
            break
        time.sleep(0.05)
    shares = api.get("/settings/storage/shares").json()
    assert shares["slow"] is None and shares["shares"][0]["mounted"] is True


# ------------------------------------------------------------------ the stream plugins' polling


def test_the_stream_design_asked_for_again_and_again_doesn_t_list_the_nas(api, monkeypatch):
    token = add_stream_plugin(api)
    headers = {"Authorization": f"Bearer {token}"}
    switch(api)
    api.post("/stream-control/pictures", files=[("files", ("logo.png", PNG, "image/png"))])
    api.get("/plugin-api/v1/stream/design", headers=headers)
    listed: list[str] = []
    real = os.scandir
    monkeypatch.setattr(os, "scandir", lambda p=".": (listed.append(os.fspath(p)), real(p))[1])
    for _ in range(5):
        assert api.get("/plugin-api/v1/stream/design", headers=headers).json()["media"]["images"] == ["logo.png"]
    assert listed == []


def test_a_picture_copied_into_the_stream_folder_by_hand_shows_within_a_minute(api, monkeypatch):
    monkeypatch.setattr(media, "run_in_background", lambda work: work())
    token = add_stream_plugin(api)
    headers = {"Authorization": f"Bearer {token}"}
    switch(api)
    api.post("/stream-control/pictures", files=[("files", ("logo.png", PNG, "image/png"))])
    folder = Path(api.get("/stream-control").json()["media"]["path"])
    (folder / "images" / "by-hand.png").write_bytes(PNG)
    design = lambda: api.get("/plugin-api/v1/stream/design", headers=headers).json()["media"]["images"]  # noqa: E731
    assert design() == ["logo.png"]  # read a moment ago: not read again yet
    clock = time.monotonic() + media.REREAD_AFTER + 1
    monkeypatch.setattr(media.time, "monotonic", lambda: clock)
    design()  # a minute on: read again (in the background; at once here)
    assert design() == ["by-hand.png", "logo.png"]


def test_a_first_copy_from_the_nas_that_failed_is_tried_again_only_every_minute(monkeypatch):
    from app.services.stream_control import nas_copy

    tries = []
    monkeypatch.setattr(nas_copy, "ready", lambda: False)
    monkeypatch.setattr(nas_copy, "sync_quietly", lambda: tries.append(1))
    monkeypatch.setattr(nas_copy, "_status", {"copied_at": None, "error": None, "copying": False})
    nas_copy._wake.clear()
    worker = nas_copy.CopyWorker()
    worker.run_once()
    worker.run_once()
    assert len(tries) == 2  # not copied yet, nothing wrong: tried every few seconds
    nas_copy._status["error"] = "The STL storage folder isn't available."
    worker.run_once()
    worker.run_once()
    assert len(tries) == 2  # after it failed: not again until EVERY seconds have passed


def test_settings_storage_says_the_nas_is_slow_instead_of_waiting(api, tmp_path, monkeypatch):
    stl, threemf = tmp_path / "nas" / "truenas" / "STL", tmp_path / "nas" / "truenas" / "3MF"
    for d in (stl, threemf):
        d.mkdir(parents=True)
        (d / storage.MARKER_NAME).write_text("farmhand")
    storage.configure(str(stl), str(threemf))
    monkeypatch.setattr(nas_wait, "LIMIT", 0.2)
    release = threading.Event()
    real_status = storage.location_status
    monkeypatch.setattr(storage, "location_status", lambda kind: (release.wait(5), real_status(kind))[1])  # a NAS that hangs

    asked = _resolved(monkeypatch)
    start = time.monotonic()
    got = api.get("/settings/storage").json()
    assert time.monotonic() - start < 3
    assert got["slow"] == nas_wait.SLOW
    assert got["stl"]["path"] == str(stl) and got["threemf"]["path"] == str(threemf) and not got["stl"]["is_default"]
    assert got["project"]["path"] == str(stl.parent / storage.PROJECTS_FOLDER) and got["project"]["is_default"]
    assert all(v is None for v in got["stl"]["status"].values()) and got["outside"] == {"stl": 0, "threemf": 0, "project": 0}
    assert not [p for p in asked if "truenas" in p]  # what's known was worked out without asking the NAS anything

    release.set()
    for _ in range(50):
        if not nas_wait._running:
            break
        time.sleep(0.05)
    r = api.get("/settings/storage")
    assert r.status_code == 200, r.text
    got = r.json()
    assert got["slow"] is None and got["stl"]["status"]["ready"] is True


def test_the_known_answer_asks_the_nas_nothing_even_where_the_share_is(api, tmp_path, monkeypatch):
    # Just after a restart on CT 200, save-location took 13.7 s yet answered `slow`: what's known was worked out by
    # resolving the share's mount point, which on a slow NAS waits on it. Every look at the NAS hangs here.
    db = make.api_db(api)
    db.add(NetworkShare(name="TrueNas", protocol="smb", server="192.168.10.240", share="Farmhand"))
    db.commit()
    from app.services import app_settings, save_location_service

    app_settings.put(db, save_location_service.KEY, "smb://192.168.10.240/Farmhand")
    db.commit()
    mount = tmp_path / "nas" / "truenas"
    storage.configure(str(mount / "STL"), str(mount / "3MF"))  # the folders on the share, too
    monkeypatch.setattr(mounts, "mount_point_for", lambda name: tmp_path / "nas" / mounts.slug(name))
    monkeypatch.setattr(nas_wait, "LIMIT", 0.2)
    release = threading.Event()
    real = os.path.realpath

    def realpath(p, *a, **k):
        if str(mount) in os.fspath(p):
            release.wait(5)  # the NAS holding up a lookup
        return real(p, *a, **k)

    monkeypatch.setattr(os.path, "realpath", realpath)
    monkeypatch.setattr(network_shares_service.mounts, "is_mounted", lambda p: release.wait(5))
    real_status = storage.location_status
    monkeypatch.setattr(storage, "location_status", lambda kind: (release.wait(5), real_status(kind))[1])
    try:
        for path in ("/settings/storage/save-location", "/settings/storage/shares", "/settings/storage"):
            start = time.monotonic()
            got = api.get(path).json()
            assert time.monotonic() - start < 1.5, path
            assert got["slow"] == nas_wait.SLOW, path
    finally:
        release.set()
