"""
How big a request may be. Counted while it arrives: an uploaded file is received whole into temporary space before its
route sees it, so a limit in the route comes too late to keep an endless one from filling the disk.
"""
from __future__ import annotations

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

MAX_UPLOAD_BYTES = 1024 * 1024 * 1024  # the page says so before sending anything: frontend/src/api/client.js
FORM_ROOM = 1024 * 1024  # what a form adds around its files, so a file of exactly the most still fits
MAX_IN_MEMORY_BYTES = 64 * 1024 * 1024  # anything that isn't a form of files is held in memory, not on disk

UPLOAD_TOO_BIG = "That's too big: at most 1 GB can be uploaded at a time."
REQUEST_TOO_BIG = "That's too big: Farmhand takes at most 64 MB here."


def limit_for(path: str, content_type: str) -> tuple[int, str]:
    """The most bytes a request to this path may send, and what's answered beyond it."""
    # (what's sent to a plugin's page is passed on from memory, files and all: services/plugins/pages.py)
    if content_type.lower().startswith("multipart/form-data") and not path.startswith("/plugins/"):
        return MAX_UPLOAD_BYTES + FORM_ROOM, UPLOAD_TOO_BIG
    return MAX_IN_MEMORY_BYTES, REQUEST_TOO_BIG


class UploadLimit:
    """413 for a request that's too big: at once when it says its size, else as soon as it goes over."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        most, too_big = limit_for(scope["path"], headers.get("content-type", ""))
        said = headers.get("content-length", "")
        if said.isdecimal() and int(said) > most:
            return await JSONResponse({"detail": too_big}, status_code=413)(scope, receive, send)
        received = 0

        async def counted() -> Message:
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > most:
                raise HTTPException(status_code=413, detail=too_big)  # (what was received so far is thrown away)
            return message

        await self.app(scope, counted, send)
