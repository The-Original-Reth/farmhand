"""
Settings answers that look at the NAS (is a share connected, where the folders on it are) never wait long for it.

Each one is worked out on a thread of its own, given LIMIT seconds. Answered in time: answered as usual. Not: answered
at once with what's known without the NAS (or what was found the last time) and `slow` set to SLOW, while the working
out goes on in the background; what it finds then is answered to the next asking within KEEP_FOR seconds (the page asks
again a few seconds later). Only one working out of each answer at a time: asking again while the NAS is slow joins the
one under way instead of starting another (each one more kept the NAS busier). A change made through the API
(change_hooks.py) forgets what was found.
"""
from __future__ import annotations

import threading
import time
from collections.abc import Callable
from concurrent.futures import Future
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Any

from sqlalchemy.orm import Session

LIMIT = 2.0  # seconds an answer waits for the NAS
KEEP_FOR = 15.0  # seconds what the background working out found is answered from
SLOW = "The NAS is slow to answer. What's shown may be out of date; it fills in once the NAS answers."

_lock = threading.Lock()
_running: dict[str, Future] = {}  # key -> the working out under way
_found: dict[str, Any] = {}  # key -> the last answer worked out in full (answered, marked slow, while the NAS is slow)
_late: set[str] = set()  # keys whose working out wasn't waited for to the end: what it finds is answered next
_fresh: dict[str, tuple[float, Any]] = {}  # key -> (when, what a working out not waited for found)


def run_in_background(work: Callable[[], None]) -> None:
    """Tests may swap this."""
    threading.Thread(target=work, daemon=True, name="nas-wait").start()


def forget() -> None:
    """Something was changed: every answer is worked out again the next time it's asked for."""
    with _lock:
        _found.clear()
        _fresh.clear()


def answer(key: str, db: Session, work: Callable[[Session], Any], known: Callable[[Session], Any]) -> tuple[Any, bool]:
    """
    (work(session), False) when it's done within LIMIT seconds (on its own database session); else (what the last
    working out found, or known(db): what's known without the NAS, True). An error raised by work is raised here when
    it's waited for, and otherwise only ends that working out.
    """
    with _lock:
        kept = _fresh.pop(key, None)
        if kept and time.monotonic() - kept[0] < KEEP_FOR:
            return kept[1], False
        future = _running.get(key)
        if future is None:
            future = Future()
            _running[key] = future
            bind = db.get_bind()

            def run():
                try:
                    with Session(bind=bind) as own:
                        result = work(own)
                except BaseException as e:  # noqa: BLE001 - handed to whoever waits
                    with _lock:
                        _running.pop(key, None)
                        _late.discard(key)
                    future.set_exception(e)
                    return
                with _lock:
                    _running.pop(key, None)
                    _found[key] = result
                    if key in _late:
                        _late.discard(key)
                        _fresh[key] = (time.monotonic(), result)
                future.set_result(result)

            run_in_background(run)
    try:
        return future.result(timeout=LIMIT), False
    except FutureTimeout:
        with _lock:
            if future.done():  # (finished just now)
                _late.discard(key)
                _fresh.pop(key, None)
            else:
                _late.add(key)
            last = _found.get(key)
        if future.done() and future.exception() is None:
            return future.result(), False
        return (last if last is not None else known(db)), True


def reset() -> None:
    """Tests: nothing remembered."""
    with _lock:
        _found.clear()
        _fresh.clear()
        _late.clear()
        _running.clear()
