"""Which web pages may read the API's answers: Farmhand's own, however it's reached, and the ones the operator lists."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.own_page import OwnPageOnly, is_own_page


def allowed(api, origin, host):
    return api.get("/health", headers={"Origin": origin, "Host": host}).headers.get("access-control-allow-origin") == origin


@pytest.mark.parametrize("name", [
    "192.168.1.5", "10.0.0.7", "100.101.102.103", "farmhand", "farmhand.local", "farm.tail1234.ts.net", "localhost",
    "[fd7a:115c::1]", "farm.example.org",
])
def test_the_page_works_at_whatever_address_farmhand_is_opened(api, name):
    assert allowed(api, f"http://{name}:3636", f"{name}:4545")


def test_a_name_in_capitals_is_the_same_name(api):
    assert allowed(api, "http://farmhand:3636", "FarmHand:4545")


def test_a_page_being_worked_on_may_call_this_computer_by_its_other_name(api):
    assert allowed(api, "http://127.0.0.1:3636", "localhost:4545")


@pytest.mark.parametrize("origin", [
    "http://elsewhere.example:3636",  # what any site could do before
    "http://192.168.1.66:3636",  # another device on the network
    "http://localhost:3636",
    "http://192.168.1.5", "http://192.168.1.5:8080",  # the same computer, but another page on it
    "http://192.168.1.5.elsewhere.example:3636", "http://192.168.1.5:3636@elsewhere.example",
    "null", "file://", "http://[broken", "http://192.168.1.5:port",
])
def test_no_other_page_may_read_the_answers(api, origin):
    headers = {"Origin": origin, "Host": "192.168.1.5:4545"}
    assert "access-control-allow-origin" not in api.get("/health", headers=headers).headers
    asked = api.options("/printers", headers={**headers, "Access-Control-Request-Method": "DELETE"})
    assert asked.status_code >= 400 and "access-control-allow-origin" not in asked.headers


def test_what_isnt_a_browser_page_is_answered_as_ever(api):
    assert api.get("/health").json() == {"status": "ok"}  # a plugin, a script: no Origin


def test_the_operators_own_addresses_are_allowed_too():
    async def app(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    api = TestClient(OwnPageOnly(app, also=" https://farm.example/, http://other:9000 ,"))
    assert allowed(api, "https://farm.example", "api.farm.example")
    assert allowed(api, "http://other:9000", "192.168.1.5:4545")
    assert allowed(api, "http://192.168.1.5:3636", "192.168.1.5:4545")  # as well, not instead
    assert not allowed(api, "http://farm.example", "api.farm.example")
    assert not is_own_page("", "192.168.1.5:4545")
