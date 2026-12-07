"""
The plugin API, version 1: what a plugin's container may read of Farmhand (docs/plugins.md has every shape). Each call
carries the plugin's token (Authorization: Bearer ...): none or a bad one is 401, and a call outside the permissions
the operator granted it is 403 naming the one it needs. It only reads, except a Prusa
printer's status reported by a plugin it's switched to (printers:report), and a plugin's own copy of its settings
(stream:backup). v1 only ever gains fields and endpoints.

Reached over the farm's network on the API's port (a plugin may run on another machine), never through the web
page's server (nginx doesn't pass /plugin-api/ on). Besides the token: a plugin set to "only accept calls from its
address" has its token refused from anywhere else (403), and each token may make RATE calls a second (429 beyond).
"""
from __future__ import annotations

import datetime as dt
import json
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from ..database import get_db
from ..errors import NotFound, answer_errors
from ..schemas.plugin_api import PrinterReport
from ..services import print_progress, printer_reports, stream_control
from ..services.plugins import answers, backups, events, handover, registry
from ..services.plugins.manifest import API_VERSION
from ..services.stream_control import design as stream_design
from ..services.stream_control import media as stream_media
from ..services.stream_control import music_sources
from ..services.stream_control import streams as stream_streams
from .common import require_printer, stream_picture_response, stream_track_response
from .plugin_auth import needs, plugin_caller

router = APIRouter(prefix=f"/plugin-api/v{API_VERSION}", tags=["plugin API"])

@router.get("/me")
def me(caller: registry.Caller = Depends(plugin_caller)):
    """Which plugin this token is, and what it may read: a plugin's first call, to check its token works."""
    return {"plugin_id": caller.plugin_id, "permissions": sorted(caller.permissions), "api_version": API_VERSION,
            "boot": events.BOOT}  # changes each time Farmhand starts (as on each event): event ids start over then


@router.get("/printers", dependencies=[Depends(needs("printers:read"))])
def printers(db: Session = Depends(get_db)):
    return answers.printers(db)


@router.get("/cameras", dependencies=[Depends(needs("cameras:read"))])
def cameras(request: Request, db: Session = Depends(get_db)):
    # a camera Farmhand relays is read from its go2rtc, at the address this plugin reached Farmhand at (a plugin beside
    # Farmhand in its docker compose reaches it as "api", and go2rtc as "go2rtc")
    host = request.url.hostname
    return answers.cameras_of_farm(db, "go2rtc" if host == "api" else host)


@router.get("/printers/{printer_id}/print", dependencies=[Depends(needs("prints:read"))])
def printer_print(printer_id: int, db: Session = Depends(get_db)):
    return answers.print_of(db, require_printer(db, printer_id))


@router.get("/prints", dependencies=[Depends(needs("prints:read"))])
def prints_ended(ended_since: dt.datetime, db: Session = Depends(get_db)):
    """The prints that ended since a time (oldest first), for a plugin catching up on what it missed."""
    return answers.prints_ended(db, ended_since)


@router.get("/maintenance", dependencies=[Depends(needs("maintenance:read"))])
def maintenance(db: Session = Depends(get_db)):
    return answers.maintenance(db)


@router.get("/events")
async def printer_events(
    request: Request, caller: registry.Caller = Depends(needs("prints:read")),
    last_event_id: str | None = Header(default=None), since: int | None = None,
):
    # Last-Event-ID (sent by an EventSource reconnecting) or ?since=: the last event the plugin heard, to hear what it
    # missed. Not a number: taken as not given
    try:
        after = since if since is not None else (int(last_event_id) if last_event_id else None)
    except ValueError:
        after = None
    # The stream outlives this request's database session, so each check opens one of its own (the same database:
    # get_db, or what stands in for it in tests)
    open_db = request.app.dependency_overrides.get(get_db, get_db)

    def still_allowed() -> bool:
        session = open_db()
        try:
            return registry.still_taken(next(session), caller.token_hash, "prints:read")
        finally:
            session.close()

    return StreamingResponse(
        events.stream(still_allowed=still_allowed, since=after), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.put("/printers/{printer_id}/status")
def report_status(
    printer_id: int, report: PrinterReport, db: Session = Depends(get_db), caller: registry.Caller = Depends(needs("printers:report")),
):
    """
    A Prusa printer's status, from a plugin it's switched to take it from (403 for any other printer: GET /printers
    says which are, in status_from). Farmhand records its prints from these reports as it would from its PrusaLink.
    Send one every few seconds: a printer without one for two minutes shows as unreachable.
    """
    printer = require_printer(db, printer_id)
    try:
        printer_reports.accept(printer, caller.plugin_id, report.model_dump(mode="json"))
    except printer_reports.NotReporter as e:
        raise HTTPException(status_code=403, detail=str(e)) from None
    seen = print_progress.progress(db, printer)  # records its prints, and tells plugins listening for events
    return {"recorded": seen["error"] is None, "error": seen["error"]}


@router.get("/prints/{ticket}/file")
def print_file(ticket: str, caller: registry.Caller = Depends(needs("printers:print", limited=False))):
    """
    The G-code of a print Farmhand is handing the plugin (it POSTed the ticket to the plugin's print path, and waits
    for its answer). Once per ticket, only for the plugin it was given to. X-Farmhand-File is the file's name.
    """
    held = printer_reports.take_ticket(ticket, caller.plugin_id)
    if held is None:
        raise HTTPException(status_code=404, detail="No print is waiting for this plugin under that ticket (it was "
                            "fetched already, or Farmhand stopped waiting).")
    data = held["data"]

    def chunks():
        if isinstance(data, bytes):
            yield data
            return
        data.seek(0)
        while chunk := data.read(1024 * 1024):
            yield chunk

    headers = {"X-Farmhand-File": quote(held["name"])}
    if held["size"] is not None:
        headers["Content-Length"] = str(held["size"])
    return StreamingResponse(chunks(), media_type="application/octet-stream", headers=headers)


@router.get("/farm", dependencies=[Depends(needs("farm:read"))])
def farm(db: Session = Depends(get_db)):
    return answers.farm(db)


# ------------------------------------------------------------------ stream:migrate (a Stream plugin taking over)


@router.get("/stream/migrate")
def stream_migrate_state(db: Session = Depends(get_db), caller: registry.Caller = Depends(needs("stream:migrate"))):
    """Whether the Stream page set-up an older Farmhand saved can still be handed to this plugin: {available, handed_over_at, has_settings}."""
    return handover.stream_state(db, caller.plugin_id)


@router.post("/stream/migrate")
def stream_migrate(db: Session = Depends(get_db), caller: registry.Caller = Depends(needs("stream:migrate"))):
    """The old Stream page's set-up, stream key and YouTube sign-in, handed over once (410 after that). Farmhand keeps its copy."""
    try:
        return handover.stream_handover(db, caller.plugin_id)
    except handover.AlreadyHandedOver as e:
        raise HTTPException(status_code=410, detail=str(e)) from None


# ------------------------------------------------------------------ stream:read (a stream plugin sending Stream control's stream)


@router.get("/stream/design")
def stream_control_design(db: Session = Depends(get_db), caller: registry.Caller = Depends(needs("stream:read"))):
    """
    The stream designed in Stream control: {enabled, design (its grid, words, colours, music...: see docs/plugins.md),
    media: {images, slideshows: [{name, images}], music, error}}. Switched off, or this plugin not brought into it:
    {enabled: false} alone, and the plugin sends its own layout. design.revision goes up by one each time it's saved:
    ask again every few seconds, and change the stream when it has.
    """
    if not stream_control.enabled(db) or not stream_streams.is_chosen(db, caller.plugin_id):
        return {"enabled": False}
    return {"enabled": True, "design": stream_design.settings(db), "media": music_sources.for_stream_plugins(db)}


def _stream_file(db: Session, answer):
    """A file of Stream control's stream: `answer()` (404 while it's switched off, or when the file isn't there)."""
    if not stream_control.enabled(db):
        raise HTTPException(status_code=404, detail="Stream control is switched off.")
    with answer_errors():
        return answer()


@router.get("/stream/pictures/{name}", dependencies=[Depends(needs("stream:read", limited=False))])
def stream_picture(name: str, db: Session = Depends(get_db)):
    return _stream_file(db, lambda: stream_picture_response(stream_media.picture_path(db, None, name)))


@router.get("/stream/slideshows/{show}/pictures/{name}", dependencies=[Depends(needs("stream:read", limited=False))])
def stream_slideshow_picture(show: str, name: str, db: Session = Depends(get_db)):
    return _stream_file(db, lambda: stream_picture_response(stream_media.picture_path(db, show, name)))


@router.get("/stream/music/{name}", dependencies=[Depends(needs("stream:read", limited=False))])
def stream_track(name: str, request: Request, db: Session = Depends(get_db)):
    """A track of the stream's music, from whichever chosen folder has it (another stream plugin's, passed on)."""
    return _stream_file(db, lambda: stream_track_response(music_sources.find(db, name), request))


# ------------------------------------------------------------------ stream:backup (a plugin's own settings, kept with Farmhand's)


@router.put("/backup")
async def put_backup(request: Request, db: Session = Depends(get_db), caller: registry.Caller = Depends(needs("stream:backup"))):
    """Keep this copy of the plugin's own settings ({format: 1, saved_at, settings: {key: text}}, at most 2 MB): kept in
    place of the last, and written to the settings folder (plugin-backups/<id>.json). {saved_at}."""
    raw = await request.body()
    if len(raw) > backups.MOST + 64 * 1024:
        raise HTTPException(status_code=413, detail=f"A plugin's settings copy may be at most {backups.MOST // (1024 * 1024)} MB.")
    try:
        kept = backups.save(db, caller.plugin_id, json.loads(raw or b"null"))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from None
    from ..services import config_service  # (not at the top: config_service reads the plugins this module serves)

    config_service.request_mirror(config_service.MirrorScope())
    return kept


@router.get("/backup")
def get_backup(db: Session = Depends(get_db), caller: registry.Caller = Depends(needs("stream:backup"))):
    """The plugin's own copy of its settings, as it sent it ({format, saved_at, settings}): for taking them back when
    the operator restores them. 404 while Farmhand has none."""
    try:
        return backups.get(db, caller.plugin_id)
    except NotFound as e:
        raise HTTPException(status_code=404, detail=str(e)) from None
