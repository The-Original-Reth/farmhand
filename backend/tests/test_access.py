"""Farmhand's one password: what's open without it, signing in, changing it, and getting back in without it."""
from __future__ import annotations

import re

import httpx
import pytest

from app import access_gate
from app.forget_password import forget_password
from app.main import app
from app.database import get_db
from app.services import access
from app.services.plugins import remote

PASSWORD = "voron-2.4-farm"


def set_password(api, password=PASSWORD, current=None):
    return api.put("/access/password", json={"password": password, "current": current})


@pytest.fixture()
def locked(api):
    """The API with a password set, from a browser that isn't signed in."""
    assert set_password(api).status_code == 200
    api.cookies.clear()
    return api


def test_without_a_password_everything_is_open(api):
    assert api.get("/access").json() == {"password_set": False, "signed_in": True}
    assert api.get("/printers").status_code == 200


def test_every_route_needs_the_password_but_the_open_ones(locked):
    """A route added later is behind the password by itself; one made open has to be named here too."""
    opened = set()
    documented = {(m.upper(), re.sub(r"\{[^}]+\}", "1", p)) for p, ops in app.openapi()["paths"].items() for m in ops}
    assert len(documented) > 200
    # (the two that aren't documented are the plugins' script and pages)
    for method, path in sorted(documented | {("GET", "/plugins/farmhand-plugin.js"), ("POST", "/plugins/hello/page/x")}):
        r = locked.request(method, path)
        if r.status_code == 401 and (r.json().get("kind") == "sign_in"):
            continue
        if path.startswith("/plugin-api/"):
            assert r.status_code in (401, 422), (method, path)  # its own token, or not even asked properly
            assert "token" in r.text or r.status_code == 422, (method, path)
            continue
        opened.add((method, path))
    assert opened == {
        ("GET", "/health"), ("GET", "/access"), ("POST", "/access/sign-in"), ("POST", "/access/sign-out"),
        ("GET", "/plugins/farmhand-plugin.js"), ("GET", "/stream-control/fonts/1"),
    }


def test_the_api_docs_and_unknown_addresses_are_shut_too(locked):
    for path in ("/docs", "/openapi.json", "/nothing-here", "/plugins/farmhand-plugin.js/../../printers", "//printers"):
        assert locked.get(path).status_code == 401, path


def test_signing_in_and_out(locked):
    assert locked.get("/access").json() == {"password_set": True, "signed_in": False}
    assert locked.post("/access/sign-in", json={"password": "wrong"}).status_code == 403
    r = locked.post("/access/sign-in", json={"password": PASSWORD})
    assert r.status_code == 200
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and PASSWORD not in cookie
    assert locked.get("/printers").status_code == 200
    assert locked.get("/access").json() == {"password_set": True, "signed_in": True}
    locked.post("/access/sign-out")
    assert locked.get("/printers").status_code == 401


@pytest.mark.parametrize("session", ["", "x", ".", "1-a.", "1-a.0", "x.é", "9999999999-aa.00"])
def test_a_made_up_sign_in_is_refused(locked, session):
    r = locked.get("/printers", headers={"Cookie": f"{access.COOKIE}={session}".encode("latin-1")})
    assert r.status_code == 401


def test_a_sign_in_ends_after_a_year_and_is_renewed_by_using_it(api, monkeypatch):
    set_password(api)
    start = access._now()
    monkeypatch.setattr(access, "_now", lambda: start + 40 * 86400)
    assert "set-cookie" in api.get("/access").headers  # renewed
    monkeypatch.setattr(access, "_now", lambda: start + 380 * 86400)
    assert api.get("/printers").status_code == 200
    monkeypatch.setattr(access, "_now", lambda: start + 800 * 86400)
    assert api.get("/printers").status_code == 401


def test_changing_it_needs_the_current_one_and_signs_other_browsers_out(api):
    set_password(api)
    other = api.cookies.get(access.COOKIE)
    assert set_password(api, "another-one").status_code == 403
    assert set_password(api, "another-one", "wrong").status_code == 403
    assert set_password(api, "another-one", PASSWORD).status_code == 200
    assert api.get("/printers").status_code == 200  # this browser stays in
    api.cookies.clear()
    assert api.get("/printers", headers={"Cookie": f"{access.COOKIE}={other}"}).status_code == 401
    assert api.post("/access/sign-in", json={"password": PASSWORD}).status_code == 403


def test_it_can_only_be_changed_signed_in_even_knowing_it(locked):
    assert set_password(locked, "another-one", PASSWORD).status_code == 401


def test_taking_it_away(api):
    set_password(api)
    assert set_password(api, None).status_code == 403
    assert set_password(api, None, PASSWORD).json() == {"password_set": False, "signed_in": True}
    api.cookies.clear()
    assert api.get("/printers").status_code == 200


def test_a_short_or_endless_password_is_refused(api):
    assert set_password(api, "short").status_code == 422
    assert set_password(api, "x" * 201).status_code == 422
    assert api.get("/access").json()["password_set"] is False


def test_guessing_has_to_wait(locked, monkeypatch):
    for _ in range(access.TRIES):
        assert locked.post("/access/sign-in", json={"password": "guess"}).status_code == 403
    r = locked.post("/access/sign-in", json={"password": PASSWORD})
    assert r.status_code == 429 and "seconds" in r.json()["detail"]
    later = access._now() + access.WAIT + 1
    monkeypatch.setattr(access, "_now", lambda: later)
    assert locked.post("/access/sign-in", json={"password": PASSWORD}).status_code == 200


def test_the_page_can_read_the_refusal_from_its_own_port(locked):
    origin = "http://192.168.1.5:3636"
    locked.headers["Host"] = "192.168.1.5:4545"
    r = locked.get("/printers", headers={"Origin": origin})
    assert r.status_code == 401
    assert r.headers["access-control-allow-origin"] == origin and r.headers["access-control-allow-credentials"] == "true"
    asked = locked.options("/printers", headers={"Origin": origin, "Access-Control-Request-Method": "POST",
                                                  "Access-Control-Request-Headers": "content-type"})
    assert asked.status_code == 200
    assert "access-control-allow-origin" not in locked.get("/printers", headers={"Origin": "http://elsewhere.example"}).headers


def test_a_forgotten_password_is_taken_away_on_the_server(locked, monkeypatch):
    opened = app.dependency_overrides[get_db]()
    assert "gone" in forget_password(next(opened))
    opened.close()
    later = access._now() + access.REMEMBER + 1  # (the running API reads it again within seconds)
    monkeypatch.setattr(access, "_now", lambda: later)
    assert locked.get("/printers").status_code == 200


def test_it_stays_shut_when_the_database_cant_be_read(locked, monkeypatch):
    access.forget()
    monkeypatch.setattr(access, "_read", lambda db: 1 / 0)
    assert locked.get("/printers").status_code == 503


def test_the_password_isnt_in_the_settings_answers(api):
    set_password(api)
    text = api.get("/settings/config").text
    assert "access_password" not in text and "scrypt" not in text


def test_a_plugins_page_never_sees_the_sign_in(api, monkeypatch):
    seen = []

    def plugin(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/manifest":
            return httpx.Response(200, json={
                "id": "hello", "name": "Hello", "version": "1.0.0", "farmhand_api": "1", "description": "Says hello",
                "port": 8080, "page": {"menu": "Hello", "path": "/"}, "permissions": ["printers:read"],
            })
        seen.append(request.headers.get("cookie"))
        return httpx.Response(200, text="hi", headers=[("set-cookie", f"{access.COOKIE}=stolen"), ("set-cookie", "mine=1")])

    monkeypatch.setattr(remote, "transport", httpx.MockTransport(plugin))
    added = api.post("/plugins", json={"address": "http://10.0.0.9:8080", "permissions": ["printers:read"]})
    assert added.status_code == 201, added.text
    set_password(api)
    session = api.cookies.get(access.COOKIE)
    r = api.get("/plugins/hello/page/", headers={"Cookie": f"theirs=2; {access.COOKIE}={session}"})
    assert r.status_code == 200 and r.text == "hi"
    assert "theirs=2" in seen[0] and access.COOKIE not in seen[0]
    assert r.headers.get_list("set-cookie") == ["mine=1"]
    api.cookies.clear()
    assert api.get("/plugins/hello/page/").status_code == 401
    # and its own token is all the plugin needs for the plugin API, with or without a password here
    me = api.get("/plugin-api/v1/me", headers={"Authorization": f"Bearer {added.json()['token']}"})
    assert me.status_code in (200, 403)  # (403: this test's address isn't the plugin's)
    assert me.json().get("kind") != "sign_in"


def test_what_the_web_server_asks_before_a_cameras_video(api):
    assert api.get("/access/check").status_code == 204  # no password set
    set_password(api)
    assert api.get("/access/check").status_code == 204
    api.cookies.clear()
    assert api.get("/access/check").status_code == 401


def test_what_is_open_without_the_password_is_exactly_this():
    """Opening one more address to anyone on the network has to be meant: it's named here as well."""
    assert access_gate.OPEN == {
        ("GET", "/health"), ("GET", "/access"), ("POST", "/access/sign-in"), ("POST", "/access/sign-out"),
        ("GET", "/plugins/farmhand-plugin.js"),
    }
    assert access_gate.OPEN_UNDER == ("/plugin-api/", "/stream-control/fonts/")
    for method in ("GET", "HEAD", "POST"):  # what the web server asks before a camera's video: never open itself
        assert not access_gate.is_open(method, "/access/check")


def test_open_addresses_are_matched_whole():
    assert access_gate.is_open("HEAD", "/health")
    assert not access_gate.is_open("DELETE", "/access")
    assert not access_gate.is_open("GET", "/healthz")
    assert not access_gate.is_open("PUT", "/access/password")
