"""
What the plugin API v1 gained for a plugin that tells people about the farm (a notifications plugin): how a print
ended on print.finished, the events it missed while reconnecting, the prints that ended since a time, and the printers'
1500-hour service and maintenance reminders (maintenance:read).
"""
from __future__ import annotations

import asyncio
import json

import pytest

from app.services.plugins import cache, events, limits

from .test_plugin_api import MANIFEST, _Loop, bearer

H = 3600


@pytest.fixture(autouse=True)
def _fresh():
    cache.clear()
    limits.reset()
    events.reset()
    yield
    cache.clear()
    events.reset()


def install(api, permissions) -> str:
    r = api.post("/plugins", json={"manifest": {**MANIFEST, "permissions": permissions}, "permissions": permissions})
    assert r.status_code == 201, r.text
    return r.json()["token"]


def _heard() -> list[dict]:
    heard: list[dict] = []
    events._listeners.add((_Loop(heard), None))
    return heard


# ------------------------------------------------------------------ how a print ended


@pytest.mark.parametrize("status, outcome", [
    ("completed", "completed"), ("cancelled", "cancelled"), ("error", "error"), ("klippy_shutdown", "error"),
])
def test_a_klipper_prints_end_says_how_it_ended(klipper, moonraker, status, outcome):
    api, pid = klipper
    heard = _heard()
    api.get(f"/printers/{pid}/progress")
    moonraker.print_state = "printing"
    moonraker.live = {"filename": "Frog.gcode", "print_duration": 10.0, "progress": 0.01}
    api.get(f"/printers/{pid}/progress")
    moonraker.add_job("00004A", "Frog.gcode", status=status)
    moonraker.print_state = "complete" if status == "completed" else status
    api.get(f"/printers/{pid}/progress")
    finished = [e for e in heard if e["type"] == "print.finished"]
    assert len(finished) == 1
    assert {k: finished[0][k] for k in ("file", "outcome", "job_id")} == {"file": "Frog.gcode", "outcome": outcome, "job_id": "00004A"}


def test_an_end_that_cant_be_told_says_so(klipper, moonraker):
    api, pid = klipper
    heard = _heard()
    api.get(f"/printers/{pid}/progress")
    moonraker.print_state = "printing"
    moonraker.live = {"filename": "Frog.gcode", "print_duration": 10.0, "progress": 0.01}
    api.get(f"/printers/{pid}/progress")
    moonraker.print_state = "standby"  # ended, but the history has nothing for it (cleared, say)
    api.get(f"/printers/{pid}/progress")
    assert [(e["type"], e["outcome"], e["job_id"]) for e in heard if e["type"] == "print.finished"] == [("print.finished", None, None)]


@pytest.mark.parametrize("state, outcome", [("FINISHED", "completed"), ("STOPPED", "cancelled"), ("ERROR", "error")])
def test_a_prusa_prints_end_says_how_it_ended(api, prusalink, state, outcome):
    pid = api.post("/printers", json={
        "name": "Core One", "connection_type": "prusalink", "prusalink_username": "maker",
        "prusalink_password": "secret123", "prusalink_url": "coreone.local",
    }).json()["id"]
    heard = _heard()
    api.get(f"/printers/{pid}/progress")
    prusalink.start_job(7, "Frog.bgcode")
    api.get(f"/printers/{pid}/progress")
    prusalink.advance(progress=100 if state == "FINISHED" else 40, time_printing=600, state=state)
    api.get(f"/printers/{pid}/progress")
    finished = [e for e in heard if e["type"] == "print.finished"]
    assert len(finished) == 1 and finished[0]["outcome"] == outcome and finished[0]["job_id"].startswith("7@")
    assert finished[0]["file"] == "Frog.bgcode"


def test_finished_reads_how_it_ended_only_when_a_print_ends():
    asked = []
    ended = lambda: asked.append(1) or {"outcome": "completed", "job_id": "9", "other": "ignored"}  # noqa: E731
    heard = _heard()
    printing = {"state": "printing", "file": "Frog.gcode", "progress": 10.0, "error": None}
    for look in ({**printing, "state": None, "file": None}, printing, {**printing, "progress": 50.0},
                 {**printing, "state": "paused"}, {**printing, "state": None, "file": None}):
        events.observe(1, "VT 1190", look, ended=ended)
    assert len(asked) == 1
    assert heard[-1]["type"] == "print.finished" and heard[-1]["outcome"] == "completed" and "other" not in heard[-1]


# ------------------------------------------------------------------ catching up after a reconnect


def _replay(since, keepalive=0.02) -> list[str]:
    async def listen():
        stream = events.stream(keepalive=keepalive, since=since)
        lines = []
        while True:
            line = await stream.__anext__()
            if line == ": still here\n\n":
                break
            lines.append(line)
        await stream.aclose()
        return lines

    return asyncio.run(listen())


def test_a_reconnecting_plugin_hears_what_it_missed():
    for n in range(5):
        events.publish("print.started", {"printer_id": 1, "printer_name": "VT 1190", "file": f"{n}.gcode", "progress": 0})
    lines = _replay(since=3)
    assert lines[0] == ": connected\n\n"
    assert [json.loads(line.split("data: ")[1])["id"] for line in lines[1:]] == [4, 5]
    assert _replay(since=5) == [": connected\n\n"]  # heard everything
    assert _replay(since=None) == [": connected\n\n"]  # a first connection: only what happens from now
    assert _replay(since=99) == [": connected\n\n"]  # ids from before Farmhand restarted: nothing to replay
    assert json.loads(lines[1].split("data: ")[1])["boot"] == events.BOOT


def test_a_gap_too_old_to_fill_is_said(monkeypatch):
    monkeypatch.setattr(events, "_kept", events.deque(maxlen=3))
    for n in range(6):
        events.publish("printer.reachable", {"printer_id": 1, "printer_name": "VT 1190", "error": None})
    lines = _replay(since=1)
    assert [json.loads(line.split("data: ")[1])["id"] for line in lines[1:-1]] == [4, 5, 6]
    assert lines[-1] == events.GAP


def test_events_take_last_event_id_over_the_api(api, monkeypatch):
    token = install(api, ["prints:read"])
    asked = {}

    async def stream(**kw):
        asked.update(kw)
        yield ": connected\n\n"

    monkeypatch.setattr(events, "stream", stream)
    api.get("/plugin-api/v1/events", headers={**bearer(token), "Last-Event-ID": "41"})
    assert asked["since"] == 41
    api.get("/plugin-api/v1/events?since=7", headers={**bearer(token), "Last-Event-ID": "41"})
    assert asked["since"] == 7
    api.get("/plugin-api/v1/events", headers={**bearer(token), "Last-Event-ID": "not a number"})
    assert asked["since"] is None


# ------------------------------------------------------------------ prints that ended since a time


def test_prints_ended_since_a_time(klipper, moonraker):
    api, pid = klipper
    token = install(api, ["prints:read"])
    moonraker.add_job("000001", "Frog.gcode", start=1_700_000_000, print_s=H)
    moonraker.add_job("000002", "Shark.gcode", status="cancelled", start=1_700_010_000, print_s=H)
    moonraker.add_job("000003", "Boat.gcode", status="in_progress", start=1_700_020_000, print_s=H)
    api.post(f"/printers/{pid}/moonraker/sync")
    r = api.get("/plugin-api/v1/prints?ended_since=2023-11-14T23:00:00Z", headers=bearer(token))
    assert r.status_code == 200, r.text
    assert r.json()["more"] is False
    assert [(p["job_id"], p["file"], p["outcome"], p["printer_name"]) for p in r.json()["prints"]] == [
        ("000001", "Frog.gcode", "completed", "VT 1190"), ("000002", "Shark.gcode", "cancelled", "VT 1190")]
    assert r.json()["prints"][0]["ended"].endswith("+00:00")
    later = api.get("/plugin-api/v1/prints?ended_since=2023-11-15T01:30:00%2B00:00", headers=bearer(token)).json()
    assert [p["job_id"] for p in later["prints"]] == ["000002"]
    assert api.get("/plugin-api/v1/prints", headers=bearer(token)).status_code == 422  # since when: required
    assert api.get("/plugin-api/v1/prints?ended_since=2023-11-14T23:00:00Z").status_code == 401


# ------------------------------------------------------------------ maintenance:read


def test_maintenance_needs_its_own_permission(api):
    token = install(api, ["printers:read", "prints:read"])
    r = api.get("/plugin-api/v1/maintenance", headers=bearer(token))
    assert r.status_code == 403 and "maintenance:read" in r.json()["detail"]


def test_maintenance_says_whats_due(klipper, moonraker):
    api, pid = klipper
    token = install(api, ["maintenance:read"])
    moonraker.add_job("000001", "a.gcode", print_s=10 * H)
    api.post(f"/printers/{pid}/moonraker/sync")
    api.post(f"/printers/{pid}/maintenance", json={"name": "Lube rails", "reminder": {"type": "repeat", "printtime": {"bool": True, "value": 50}}})
    api.post(f"/printers/{pid}/maintenance", json={"name": "Belts", "reminder": {"type": "one-time", "printtime": {"bool": True, "value": 1}}})
    api.post(f"/printers/{pid}/maintenance", json={"name": "Just a note"})  # no reminder: not in the answer
    moonraker.add_job("000002", "b.gcode", print_s=1500 * H, start=1_700_100_000)
    api.post(f"/printers/{pid}/moonraker/sync")
    api.post("/printers", json={"name": "Shelf", "kind": "Voron"})  # no address: says why

    r = api.get("/plugin-api/v1/maintenance", headers=bearer(token))
    assert r.status_code == 200, r.text
    by_name = {p["printer_name"]: p for p in r.json()["printers"]}
    vt = by_name["VT 1190"]
    assert vt["error"] is None
    assert vt["service"]["state"] == "due" and vt["service"]["hours_since"] == 1500 and vt["service"]["interval_hours"] == 1500
    assert set(vt["service"]) == {"state", "enabled", "interval_hours", "hours_since", "started_at"}
    reminders = {x["name"]: x for x in vt["reminders"]}
    assert set(reminders) == {"Lube rails", "Belts"}
    assert reminders["Lube rails"]["state"] == "due" and reminders["Belts"]["state"] == "due"
    assert set(reminders["Belts"]) == {"id", "name", "state", "started_at", "checks"}
    assert reminders["Belts"]["started_at"].endswith("+00:00") and reminders["Belts"]["checks"][0]["kind"] == "printtime"
    assert by_name["Shelf"]["reminders"] == [] and "no Moonraker address" in by_name["Shelf"]["error"]
    assert "moonraker_api_key" not in r.text


def test_maintenance_of_a_printer_thats_off_says_why(klipper, moonraker):
    api, pid = klipper
    token = install(api, ["maintenance:read"])
    moonraker.down = True
    r = api.get("/plugin-api/v1/maintenance", headers=bearer(token))
    printer = r.json()["printers"][0]
    assert printer["reminders"] == [] and printer["error"]
