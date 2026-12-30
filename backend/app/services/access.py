"""
Farmhand's one password, shared by everyone who uses it: set in Settings, asked for once in each browser. None is set to
begin with, and then Farmhand is open to its network, as it always was.

Kept in one app_settings row: the password as a scrypt hash, and a secret that signs the browsers' sign-ins (a cookie:
when it was made, and that signed). A new password comes with a new secret, so every browser has to sign in again.
Neither is ever in the settings folder's copy. Who has to be signed in for what is access_gate.py.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import threading
import time

from sqlalchemy.orm import Session

from . import app_settings

KEY = "access_password"
COOKIE = "farmhand_session"
SIGNED_IN_FOR = 365 * 86400  # seconds a browser stays signed in without opening Farmhand
RENEW_AFTER = 30 * 86400  # one older than this is made anew when the page opens
SHORTEST, LONGEST = 8, 200
TRIES = 5  # wrong passwords from one address before it has to wait
WAIT = 30.0
REMEMBER = 3.0  # seconds the row is remembered between requests (a page of previews asks hundreds at once)

_now = time.time  # (tests move it)
_row: tuple[float, dict | None] | None = None
_checking = threading.Lock()  # one password at a time: guesses sent side by side are still counted
_wrong: dict[str, tuple[int, float]] = {}  # address -> wrong passwords, and when the last one was


class WrongPassword(ValueError):
    pass


class TooManyTries(ValueError):
    pass


def forget() -> None:
    """The row is read anew by the next request."""
    global _row
    _row = None


def _read(db: Session) -> dict | None:
    value = app_settings.fresh(db, KEY)
    return json.loads(value) if value else None


def remembered() -> tuple[bool, dict | None]:
    """(whether it's remembered, the row) without asking the database."""
    row = _row
    return (True, row[1]) if row and 0 <= _now() - row[0] < REMEMBER else (False, None)


def saved(db: Session) -> dict | None:
    """The password's row, None when no password is set."""
    global _row
    known, row = remembered()
    if not known:
        row = _read(db)
        _row = (_now(), row)
    return row


def _hash(password: str, salt: str) -> str:
    return hashlib.scrypt(password.encode("utf-8"), salt=bytes.fromhex(salt), n=2**14, r=8, p=1).hex()


def _sign(row: dict, made: str) -> str:
    return hmac.new(bytes.fromhex(row["secret"]), made.encode(), hashlib.sha256).hexdigest()


def new_session(row: dict) -> str:
    made = f"{int(_now())}-{secrets.token_hex(8)}"
    return f"{made}.{_sign(row, made)}"


def session_age(row: dict, session: str | None) -> float | None:
    """How many seconds ago this sign-in was made; None when it isn't one (made up, too old, or from before the
    password was changed)."""
    made, _, signature = (session or "").partition(".")
    if not signature.isascii() or not hmac.compare_digest(signature, _sign(row, made)):
        return None
    age = _now() - int(made.partition("-")[0])
    return age if age < SIGNED_IN_FOR else None


def check(row: dict, password: str, address: str) -> None:
    """WrongPassword, or TooManyTries (without looking at it) after TRIES wrong ones from this address."""
    with _checking:
        now = _now()
        for old in [a for a, (_, last) in _wrong.items() if now - last >= WAIT]:
            del _wrong[old]
        tries, last = _wrong.get(address, (0, 0.0))
        if tries >= TRIES:
            raise TooManyTries(f"Too many wrong passwords. Try again in {max(1, round(WAIT - (now - last)))} seconds.")
        if not hmac.compare_digest(_hash(password[:LONGEST + 1], row["salt"]), row["hash"]):
            _wrong[address] = (tries + 1, now)
            raise WrongPassword("That's not the password.")
        _wrong.pop(address, None)


def set_password(db: Session, new: str | None, current: str | None, address: str) -> dict | None:
    """Set, change, or (None) take away the password. Once there is one, the current one has to be given."""
    was = app_settings.fresh(db, KEY)
    if was:
        check(json.loads(was), current or "", address)
    if new is None:
        app_settings.put(db, KEY, None)
        db.commit()
        forget()
        return None
    if len(new) < SHORTEST:
        raise ValueError(f"Choose a password of at least {SHORTEST} characters.")
    if len(new) > LONGEST:
        raise ValueError(f"The password is too long ({LONGEST} characters at most).")
    salt = secrets.token_hex(16)
    row = {"salt": salt, "hash": _hash(new, salt), "secret": secrets.token_hex(32)}
    if not app_settings.swap(db, KEY, was, json.dumps(row)):
        raise ValueError("The password was just changed somewhere else. Reload the page and try again.")
    forget()
    return row
