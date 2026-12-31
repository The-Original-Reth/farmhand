"""How big a request may be: refused at once when it says so, or while it's still arriving when it doesn't."""
from __future__ import annotations

import io
import tempfile

import pytest

from app import upload_limit
from app.services import project_parts

BOUNDARY = "farmhand-test"
FORM = {"Content-Type": f"multipart/form-data; boundary={BOUNDARY}"}


@pytest.fixture()
def small(monkeypatch):
    """Limits small enough to go over in a test: 5 MB for files, 100 KB for the rest."""
    monkeypatch.setattr(upload_limit, "MAX_UPLOAD_BYTES", 5_000_000)
    monkeypatch.setattr(upload_limit, "FORM_ROOM", 10_000)
    monkeypatch.setattr(upload_limit, "MAX_IN_MEMORY_BYTES", 100_000)


@pytest.fixture()
def project(api):
    return api.post("/projects", json={"name": "Shark"}).json()["id"]


def pieces(size):
    """A form with one file of `size` bytes, sent in pieces without saying how big it is."""
    yield (f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="big.bin"\r\n'
           "Content-Type: application/octet-stream\r\n\r\n").encode()
    while size > 0:
        piece = b"x" * min(size, 500_000)
        size -= len(piece)
        yield piece
    yield f"\r\n--{BOUNDARY}--\r\n".encode()


def test_a_file_up_to_the_limit_is_taken(api, small, project):
    r = api.post(f"/projects/{project}/doc", files={"file": ("plans.bin", b"x" * 5_000_000)})
    assert r.status_code < 300, r.text


def test_one_that_says_its_too_big_is_refused_before_any_of_it_is_read(api, small, project, monkeypatch):
    monkeypatch.setattr(tempfile, "SpooledTemporaryFile", lambda *a, **k: pytest.fail("some of it was kept"))
    r = api.post(f"/projects/{project}/doc", files={"file": ("plans.bin", b"x" * 5_100_000)})
    assert r.status_code == 413
    assert r.json()["detail"] == upload_limit.UPLOAD_TOO_BIG


def test_one_that_doesnt_say_is_stopped_as_it_goes_over(api, small, project):
    r = api.post(f"/projects/{project}/doc", content=pieces(20_000_000), headers=FORM)
    assert r.status_code == 413
    assert r.json()["detail"] == upload_limit.UPLOAD_TOO_BIG
    assert api.get(f"/projects/{project}").json()["doc_files"] == []
    ok = api.post(f"/projects/{project}/doc", content=pieces(2_000_000), headers=FORM)
    assert ok.status_code < 300, ok.text


def test_what_is_held_in_memory_has_a_lower_limit(api, small, project):
    big = "x" * 200_000
    assert api.put(f"/projects/{project}/notes", json={"notes": big}).status_code == 413
    assert api.post("/projects", content=iter([b'{"name": "', big.encode(), b'"}']),
                    headers={"Content-Type": "application/json"}).status_code == 413
    # a plugin's page: passed on from memory, so its files count as that too
    r = api.post("/plugins/hello/page/upload", files={"file": ("a.bin", b"x" * 200_000)})
    assert r.status_code == 413 and r.json()["detail"] == upload_limit.REQUEST_TOO_BIG


def test_a_stranger_is_asked_to_sign_in_not_told_the_limit(api, small, project):
    assert api.put("/access/password", json={"password": "voron-2.4-farm", "current": None}).status_code == 200
    api.cookies.clear()
    assert api.post(f"/projects/{project}/doc", files={"file": ("a.bin", b"x" * 6_000_000)}).status_code == 401


def test_the_page_can_read_the_refusal(api, small, project):
    origin = "http://192.168.1.5:3636"
    r = api.post(f"/projects/{project}/doc", files={"file": ("a.bin", b"x" * 6_000_000)},
                 headers={"Origin": origin, "Host": "192.168.1.5:4545"})
    assert r.status_code == 413 and r.headers["access-control-allow-origin"] == origin


def test_only_the_start_of_a_huge_bom_is_read(api, project, monkeypatch):
    seen = []
    read_bom = project_parts.read_bom
    monkeypatch.setattr(project_parts, "read_bom", lambda data: seen.append(len(data)) or read_bom(data))
    r = api.post(f"/projects/{project}/parts/bom", files={"file": ("bom.csv", io.BytesIO(b"Part\n" + b"x" * 6_000_000))})
    assert r.status_code == 422 and "at most 2 MB" in r.json()["detail"]
    assert seen == [project_parts.MAX_BOM_BYTES + 1]
