"""
Which web pages a browser lets read the API's answers (CORS). The page is on port 3636 and the API on 4545, which a
browser takes for two different sites, so it asks the API whether that page may.
"""
from __future__ import annotations

from urllib.parse import urlsplit

from starlette.datastructures import Headers
from starlette.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

PAGE_PORT = 3636
THIS_COMPUTER = ("localhost", "127.0.0.1", "::1")


def listed(setting: str) -> set[str]:
    """FARMHAND_CORS_ORIGINS, as a browser writes them: "https://farm.example/, ..." without the "/" at the end."""
    return {o.strip().rstrip("/").lower() for o in setting.split(",") if o.strip()}


def is_own_page(origin: str, host: str) -> bool:
    """
    Whether `origin` is Farmhand's own page: on port 3636 of the very address or name the API was asked at (its Host
    header), whichever that is: an IP address, a computer's name, a Tailscale one. The page finds the API that way too
    (frontend/src/api/client.js). Also the names this computer has for itself, for a page being worked on.
    """
    try:
        page, api = urlsplit(origin), urlsplit(f"//{host}")
        if page.scheme not in ("http", "https") or page.port != PAGE_PORT or not page.hostname:
            return False
    except ValueError:  # not an address at all
        return False
    return page.hostname == api.hostname or (page.hostname in THIS_COMPUTER and api.hostname in THIS_COMPUTER)


class OwnPageOnly:
    """Any other page's requests are answered without the browser's leave to read them. `also`: FARMHAND_CORS_ORIGINS."""

    def __init__(self, app: ASGIApp, also: str = "") -> None:
        self.app = app
        self.also = listed(also)
        self.allowed = CORSMiddleware(  # (credentials: the sign-in cookie)
            app, allow_origin_regex=".*", allow_credentials=True, allow_methods=["*"], allow_headers=["*"],
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        app = self.app
        if scope["type"] == "http":
            headers = Headers(scope=scope)
            origin = headers.get("origin", "")
            if origin.lower() in self.also or is_own_page(origin, headers.get("host", "")):
                app = self.allowed
        await app(scope, receive, send)
