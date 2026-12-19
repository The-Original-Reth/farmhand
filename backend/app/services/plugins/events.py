"""
What plugins hear on GET /plugin-api/v1/events: a print starting, pausing, resuming or finishing (and how it ended),
and a printer becoming reachable or unreachable. Worked out from what Farmhand already sees of its printers
(print_progress, asked by the printer poller every minute and by the Monitor page), never by asking the printers more
often.

The first look at a printer only notes how it is: events are changes after that.

The last KEEP events are kept in memory, so a plugin that reconnects with Last-Event-ID hears what it missed, unless
Farmhand itself restarted: every event carries BOOT, which changes then, and ids start again from 1.
"""
from __future__ import annotations

import asyncio
import json
import threading
import uuid
from collections import deque
from collections.abc import AsyncIterator, Callable

from ...timeutil import utc_iso, utc_now

KEEPALIVE_SECONDS = 15.0  # a comment line this often, so proxies and the plugin know the connection is alive
RECHECK_SECONDS = 15.0  # how often an open stream checks its plugin's token is still taken
# The last line of a stream whose token stopped being taken (a comment: plugins that don't know it ignore it)
TOKEN_GONE = ": this plugin's token is no longer taken (a new one was made, or the plugin was switched off or removed)\n\n"
KEEP = 500  # events kept for plugins catching up after a reconnect
# Said (a comment) when some of the events after the id a plugin asked from are no longer kept
GAP = (": some events after the one you asked from are no longer kept: GET /prints?ended_since= has the prints that "
       "ended meanwhile\n\n")
BOOT = uuid.uuid4().hex[:12]  # this start of Farmhand: on every event, so a plugin knows when ids started over

_lock = threading.Lock()
_last: dict[int, dict] = {}  # printer id -> {"reachable", "state", "file"} as last seen
_listeners: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = set()
_kept: deque[dict] = deque(maxlen=KEEP)
_sequence = 0

# How a print ended, from a job's status as Moonraker's history or Farmhand's print record has it: completed,
# cancelled, or error (Klipper shutting down, the printer losing power...); None when it can't be told
OUTCOMES = {"completed": "completed", "cancelled": "cancelled"}
NOT_ENDED = {None, "", "in_progress", "unknown"}


def outcome_of(status: str | None) -> str | None:
    """A job status (completed | cancelled | error | klippy_shutdown | in_progress | unknown ...) as an outcome."""
    if status in NOT_ENDED:
        return None
    return OUTCOMES.get(status, "error")


def listening() -> bool:
    """Whether any plugin is listening: the poller only asks Klipper printers for their print every minute then."""
    return bool(_listeners)


def observe(printer_id: int, printer_name: str, progress: dict, ended: Callable[[], dict] | None = None) -> None:
    """
    A fresh look at a printer's print ({state, progress, file, error}, print_progress): tell listeners what changed.
    ended(): how the print that's no longer under way ended, {outcome, job_id} (either may be None); asked only then.
    """
    now = {"reachable": progress.get("error") is None, "state": progress.get("state"), "file": progress.get("file")}
    with _lock:
        before = _last.get(printer_id)
        _last[printer_id] = now if now["reachable"] else {**(before or now), "reachable": False}
    if before is None:
        return
    base = {"printer_id": printer_id, "printer_name": printer_name}
    if before["reachable"] != now["reachable"]:
        publish("printer.reachable" if now["reachable"] else "printer.unreachable", {**base, "error": progress.get("error")})
    if not now["reachable"]:
        return  # what it's printing isn't known while it can't be asked: not taken as the print ending
    print_fields = {**base, "file": now["file"], "progress": progress.get("progress")}
    was, is_ = before["state"], now["state"]

    def finished() -> None:
        how = {"outcome": None, "job_id": None}
        if ended is not None:
            how.update({k: v for k, v in (ended() or {}).items() if k in how})
        publish("print.finished", {**base, "file": before["file"], "progress": None, **how})

    if is_ and (was is None or before["file"] != now["file"]):
        if was is not None:
            finished()
        publish("print.started", print_fields)
        if is_ == "paused":
            publish("print.paused", print_fields)
    elif was == "printing" and is_ == "paused":
        publish("print.paused", print_fields)
    elif was == "paused" and is_ == "printing":
        publish("print.resumed", print_fields)
    elif was is not None and is_ is None:
        finished()


def publish(kind: str, data: dict) -> None:
    global _sequence
    with _lock:
        _sequence += 1
        event = {"id": _sequence, "type": kind, "at": utc_iso(utc_now()), "boot": BOOT, **data}
        _kept.append(event)
        listeners = list(_listeners)
    for loop, queue in listeners:
        try:
            loop.call_soon_threadsafe(_offer, queue, event)
        except RuntimeError:  # its loop has closed: it's gone
            with _lock:
                _listeners.discard((loop, queue))


def _offer(queue: asyncio.Queue, event: dict) -> None:
    """A listener that has stopped reading (1000 events behind) misses events rather than holding them all."""
    try:
        queue.put_nowait(event)
    except asyncio.QueueFull:
        pass


def frame(event: dict) -> str:
    """One server-sent event, as written on the wire."""
    return f"id: {event['id']}\nevent: {event['type']}\ndata: {json.dumps(event, separators=(',', ':'))}\n\n"


async def stream(
    keepalive: float = KEEPALIVE_SECONDS, still_allowed: Callable[[], bool] | None = None, recheck: float = RECHECK_SECONDS,
    since: int | None = None,
) -> AsyncIterator[str]:
    """
    Server-sent events for one listener, until it goes away, or until still_allowed() (asked every `recheck` seconds,
    in a thread: it reads the database) says its token is no longer taken: a stream opened with a token that's since
    been replaced, or whose plugin was switched off or removed, doesn't go on hearing the farm.

    since: the last event id the listener heard (Last-Event-ID). The kept events after it come first, then GAP if some
    of those are no longer kept. An id beyond the newest (Farmhand has restarted since) replays nothing.
    """
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue(maxsize=1000)
    entry = (loop, queue)
    with _lock:  # the missed events taken and the listener added at once: none falls between, none comes twice
        _listeners.add(entry)
        missed = [e for e in _kept if since is not None and since < e["id"]]
        gap = since is not None and since < _sequence and (not missed or missed[0]["id"] > since + 1)
    try:
        yield ": connected\n\n"
        for event in missed:
            yield frame(event)
        if gap:
            yield GAP
        checked = loop.time()
        while True:
            try:
                event = await asyncio.wait_for(queue.get(), timeout=keepalive)
            except asyncio.TimeoutError:
                event = None
            if still_allowed is not None and loop.time() - checked >= recheck:
                checked = loop.time()
                if not await asyncio.to_thread(still_allowed):
                    yield TOKEN_GONE
                    return
            yield frame(event) if event is not None else ": still here\n\n"
    finally:
        with _lock:
            _listeners.discard(entry)


def reset() -> None:
    """Forget every printer, listener and kept event (tests)."""
    global _sequence
    with _lock:
        _last.clear()
        _listeners.clear()
        _kept.clear()
        _sequence = 0
