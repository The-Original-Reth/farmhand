"""
The door in front of the whole API: once a password is set (services/access.py), every request has to come from a
browser that's signed in, or it's answered 401 with kind "sign_in", which the page shows its sign-in for. A new route is
behind it without doing anything; OPEN is what isn't, and why.
"""
from __future__ import annotations

import logging
from http.cookies import CookieError, SimpleCookie

from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.types import ASGIApp, Receive, Scope, Send

from .database import get_db
from .services import access

logger = logging.getLogger("farmhand.access")

OPEN = {
    ("GET", "/health"),  # the container's health check: says nothing but "ok"
    ("GET", "/access"),  # whether to show the sign-in
    ("POST", "/access/sign-in"),
    ("POST", "/access/sign-out"),
    ("GET", "/plugins/farmhand-plugin.js"),  # a script every plugin's page loads, the same in every Farmhand
}
OPEN_UNDER = (
    "/plugin-api/",  # plugins: each call needs the plugin's own token (routers/plugin_auth.py)
    "/stream-control/fonts/",  # free fonts, which a browser asks for without its cookies
)


def is_open(method: str, path: str) -> bool:
    return ("GET" if method == "HEAD" else method, path) in OPEN or path.startswith(OPEN_UNDER)


def session_of(cookies: str) -> str | None:
    try:
        found = SimpleCookie(cookies).get(access.COOKIE)
    except CookieError:
        return None
    return found.value if found else None


class AccessGate:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or is_open(scope["method"], scope["path"]):
            return await self.app(scope, receive, send)
        known, row = access.remembered()
        if not known:
            try:
                row = await run_in_threadpool(self._read, scope["app"])
            except Exception:  # not known whether there's a password: stay shut
                logger.exception("Couldn't read whether a password is set")
                answer = JSONResponse({"detail": "Farmhand can't reach its database right now."}, status_code=503)
                return await answer(scope, receive, send)
        if row is not None:
            cookies = "; ".join(v.decode("latin-1") for k, v in scope["headers"] if k == b"cookie")
            if access.session_age(row, session_of(cookies)) is None:
                answer = JSONResponse({"detail": "Sign in to Farmhand first.", "kind": "sign_in"}, status_code=401)
                return await answer(scope, receive, send)
        await self.app(scope, receive, send)

    @staticmethod
    def _read(app) -> dict | None:
        opened = app.dependency_overrides.get(get_db, get_db)()
        try:
            return access.saved(next(opened))
        finally:
            opened.close()
