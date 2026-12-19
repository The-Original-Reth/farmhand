from __future__ import annotations

import hashlib
import json
import logging
import os
import time
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import mounts, storage
from ..models import NetworkShare, NetworkShareLogin
from ..mounts import MountError, ShareSpec
from ..timeutil import utc_now
from .storage_settings_service import count_project_files, count_version_files

log = logging.getLogger("farmhand.shares")

# Errors where trying again by itself can't help — and where repeated attempts with a wrong
# password could get the NAS account locked out. The person fixes it, then presses Reconnect.
_NO_AUTO_RETRY = ("auth", "privilege", "unsupported")

# The exception: a login refused although this same saved login has connected before. A NAS that is still starting
# (after a power cut, say) can refuse a good login for a while, before its accounts are loaded, and then nothing
# brought the share back until someone pressed Reconnect. So such a refusal is tried again by itself, after these
# waits (minutes), and then no more: 7 tries in all over about 2¼ hours, never more than 4 in any 30 minutes, which
# stays under the lockout thresholds NAS and Windows accounts commonly use (5 or more failures in 30 minutes) even if
# the password really was changed on the NAS. A login that has never worked here is still never retried.
AUTH_RETRY_WAITS_MINUTES = (2, 5, 10, 20, 40, 60)

# share id -> (automatic retries done after the last refusal, when the next is due on _clock(); None: stopped)
_auth_retries: dict[int, tuple[int, float | None]] = {}
_clock = time.monotonic


class ShareNotFound(ValueError):
    pass


class ShareInUse(ValueError):
    """The share is still chosen as a storage location."""


def _get(db: Session, share_id: int) -> NetworkShare:
    row = db.get(NetworkShare, share_id)
    if row is None:
        raise ShareNotFound(f"No network share with id {share_id}")
    return row


def name_taken(db: Session, name: str) -> bool:
    """Is there a share already whose name gives the same mount folder (names that differ only in case, say)?"""
    wanted = mounts.slug(name)
    return any(mounts.slug(existing) == wanted for existing in db.scalars(select(NetworkShare.name)))


def _spec(row: NetworkShare) -> ShareSpec:
    return ShareSpec(row.protocol, row.server, row.share, row.username, row.password, row.domain, row.version)


def _files_here(db: Session, mount_point: Path, resolve: bool = True) -> int:
    """How many versions have their files on this share, by their recorded paths: never a lookup on the NAS for each
    file. resolve=False: the mount point isn't resolved either (that's a lookup on the NAS too: on a slow NAS it took
    the answer meant for while the NAS is slow 11 s)."""
    here = storage.inside_by_path(mount_point, resolve)
    return sum(count_version_files(db, here, here)) + count_project_files(db, here)


def _share_path(protocol: str | None, share: str | None) -> str:
    """A share's path as compared: no slashes at its ends, "/" between folders; SMB ignores case, NFS (a path) doesn't."""
    share = (share or "").strip().strip("/\\").replace("\\", "/")
    return share if protocol == "nfs" else share.lower()


def folder_inside(row: NetworkShare, protocol: str | None, server: str | None, share: str | None) -> str | None:
    """
    Where a NAS folder (protocol, server, share path) is in a share here: "" when it's the share's own top folder, the
    folder inside it ("Farmhand/3MF") when it's further in, None when it isn't on that share at all.
    """
    if row.protocol != protocol or (row.server or "").strip().lower() != (server or "").strip().lower():
        return None
    have, want = _share_path(row.protocol, row.share), _share_path(protocol, share)
    if have == want:
        return ""
    if want.startswith(have + "/"):
        return (share or "").strip().strip("/\\").replace("\\", "/")[len(have) + 1:]
    return None


def share_out(db: Session, row: NetworkShare, look: bool = True) -> dict:
    """A share as the pages show it. look=False: without asking the NAS anything (Settings' answer while the NAS is
    slow, services/nas_wait.py): `mounted` is None, not known yet."""
    mount_point = mounts.mount_point_for(row.name)
    err = mounts.get_error(row.id)
    address = f"smb://{row.server}/{row.share}" if row.protocol == "smb" else f"{row.server}:{row.share}"
    return {
        "id": row.id,
        "name": row.name,
        "protocol": row.protocol,
        "server": row.server,
        "share": row.share,
        "username": row.username,
        "domain": row.domain,
        "version": row.version,
        "has_password": bool(row.password),
        "address": address,
        "mount_point": str(mount_point),
        "mounted": mounts.is_mounted(mount_point) if look else None,
        "error": err[1] if err else None,
        "error_kind": err[0] if err else None,
        "files_here": _files_here(db, mount_point, resolve=look),
    }


def list_shares(db: Session, look: bool = True) -> dict:
    """{shares, capability, slow}: slow is None here (services/nas_wait.py sets it when the NAS was too slow). look:
    as share_out's."""
    rows = db.scalars(select(NetworkShare).order_by(NetworkShare.name))
    return {"shares": [share_out(db, r, look) for r in rows], "capability": mounts.mount_capability(), "slow": None}


def create_share(db: Session, data: dict) -> dict:
    """Mount first; only a share that actually connected is saved, so there are no half-working entries."""
    name = mounts.validate_name(data.get("name"))
    if (data.get("location") or "").strip():
        protocol, server, share = mounts.parse_location(data["location"])
    else:
        protocol, server, share = data.get("protocol"), data.get("server"), data.get("share")
    spec = mounts.validate_fields(
        protocol, server, share,
        data.get("username"), data.get("password"), data.get("domain"), data.get("version"),
    )
    if name_taken(db, name):
        raise ValueError(f"There's already a share called “{name}”.")

    mount_point = mounts.mount_point_for(name)
    mounts.mount(spec, mount_point)  # raises MountError with a plain-language reason

    row = NetworkShare(
        name=name, protocol=spec.protocol, server=spec.server, share=spec.share,
        username=spec.username, password=spec.password, domain=spec.domain, version=spec.version,
    )
    try:
        db.add(row)
        db.commit()
    except Exception:
        db.rollback()
        _unmount_quietly(mount_point)
        raise
    mounts.clear_error(row.id)
    _note_login_worked(db, row, spec)
    return share_out(db, row)


def _unmount_quietly(mount_point: Path, lazy: bool = False) -> None:
    """Unmount it if that can be done; tidying up, so a failure isn't news."""
    try:
        mounts.unmount(mount_point, lazy=lazy)
    except MountError:
        pass


def _rmdir_quietly(folder: Path) -> None:
    """Remove the folder if it's empty (and leave it if it isn't)."""
    try:
        folder.rmdir()
    except OSError:
        pass


def _discard_scratch(scratch: Path) -> None:
    _unmount_quietly(scratch, lazy=True)
    _rmdir_quietly(scratch)


def update_share(db: Session, share_id: int, changes: dict) -> dict:
    """
    Change a share's address or login. The new settings are tried on a scratch mount first,
    so a typo can't take down a share that's working and in use.
    """
    row = _get(db, share_id)
    merged = {
        "server": row.server, "share": row.share, "username": row.username,
        "password": row.password, "domain": row.domain, "version": row.version,
    }
    for field in ("server", "share", "domain", "version"):
        if field in changes:
            merged[field] = changes[field]
    if (changes.get("location") or "").strip():
        protocol, server, share = mounts.parse_location(changes["location"])
        if protocol != row.protocol:
            raise ValueError(
                f"“{row.name}” is an {row.protocol.upper()} share, but that address is {protocol.upper()}. "
                "To use a different kind of share, add it as a new one."
            )
        merged["server"], merged["share"] = server, share
    if "username" in changes:
        merged["username"] = (changes["username"] or "").strip() or None
        if merged["username"] is None:
            merged["password"] = None  # switching to guest access
    if changes.get("password"):
        merged["password"] = changes["password"]
    spec = mounts.validate_fields(row.protocol, merged["server"], merged["share"], merged["username"],
                                  merged["password"], merged["domain"], merged["version"])

    scratch = mounts.scratch_mount_point(row.id)
    try:
        mounts.mount(spec, scratch)
    finally:
        _discard_scratch(scratch)

    mount_point = mounts.mount_point_for(row.name)
    mounts.unmount(mount_point)  # MountError("busy") here leaves everything as it was

    row.server, row.share, row.username = spec.server, spec.share, spec.username
    row.password, row.domain, row.version = spec.password, spec.domain, spec.version
    db.commit()
    _auth_retries.pop(row.id, None)
    _mount_noting_errors(db, row, spec, mount_point)
    return share_out(db, row)


def reconnect_share(db: Session, share_id: int) -> dict:
    row = _get(db, share_id)
    _mount_noting_errors(db, row, _spec(row), mounts.mount_point_for(row.name))
    return share_out(db, row)


def shares_holding(db: Session, path: str | os.PathLike) -> list[NetworkShare]:
    """The saved shares `path` is on (its folder is inside their mount point)."""
    return [row for row in db.scalars(select(NetworkShare))
            if storage.is_inside(path, mounts.mount_point_for(row.name))]


def _answers(folder: Path) -> bool:
    """A mounted share still answers: its folder can be listed (after the NAS went off, a mount can stay in place but
    give only errors)."""
    try:
        os.listdir(folder)
        return True
    except OSError:
        return False


def reconnect_holding(db: Session, path: str | os.PathLike) -> list[str]:
    """Connect the shares `path` is on again (Stream control's Reconnect NAS, after the NAS was off): one still mounted
    but not answering is disconnected first (lazily, so whatever was using it lets go), then each is connected (a no-op
    for one mounted and answering). The names of the shares; MountError says why one couldn't be connected."""
    names = []
    for row in shares_holding(db, path):
        mount_point = mounts.mount_point_for(row.name)
        if mounts.is_mounted(mount_point) and not _answers(mount_point):
            _unmount_quietly(mount_point, lazy=True)
            log.info("Network share %r stopped answering: disconnected to connect it again", row.name)
        _mount_noting_errors(db, row, _spec(row), mount_point)
        names.append(row.name)
    return names


def _fingerprint(spec: ShareSpec) -> str:
    """Stands for a share's address and login: changes when any of them is edited; the password can't be read back."""
    fields = [spec.protocol, spec.server, spec.share, spec.username, spec.password, spec.domain, spec.version]
    return hashlib.sha256(json.dumps(fields).encode("utf-8")).hexdigest()


def _note_login_worked(db: Session, row: NetworkShare, spec: ShareSpec) -> None:
    """This saved login connected: remembered, so a later refusal of it is retried (see AUTH_RETRY_WAITS_MINUTES)."""
    _auth_retries.pop(row.id, None)
    fingerprint = _fingerprint(spec)
    known = db.get(NetworkShareLogin, row.id)
    if known is not None and known.fingerprint == fingerprint:
        return
    if known is None:
        db.add(NetworkShareLogin(share_id=row.id, fingerprint=fingerprint))
    else:
        known.fingerprint, known.worked_at = fingerprint, utc_now()
    db.commit()


def _login_has_worked(db: Session, row: NetworkShare) -> bool:
    """The share's saved login, as it is now (not edited since), has connected before."""
    known = db.get(NetworkShareLogin, row.id)
    return known is not None and known.fingerprint == _fingerprint(_spec(row))


def _auth_retry_due(db: Session, row: NetworkShare) -> bool:
    state = _auth_retries.get(row.id)
    return (state is not None and state[1] is not None and _clock() >= state[1]
            and _login_has_worked(db, row))


def _refused_message(db: Session, row: NetworkShare, message: str, retry: bool) -> str:
    """
    A refused login: plan the next automatic try when the login has worked before (and say so), or say that the tries
    have stopped. retry: this refusal answered one of those automatic tries; otherwise (the first refusal, or
    Reconnect pressed) a fresh series of tries starts.
    """
    if not _login_has_worked(db, row):
        _auth_retries.pop(row.id, None)
        return message
    done = _auth_retries[row.id][0] + 1 if retry and row.id in _auth_retries else 0
    if done >= len(AUTH_RETRY_WAITS_MINUTES):
        _auth_retries[row.id] = (done, None)
        return (f"{message} Farmhand tried again by itself {done} times and has stopped, so the NAS account isn't "
                "locked out. Check the login on the NAS, then press Reconnect.")
    _auth_retries[row.id] = (done, _clock() + AUTH_RETRY_WAITS_MINUTES[done] * 60)
    return (f"{message} This login has worked before (the NAS may still be starting), so Farmhand will try again "
            f"by itself in {AUTH_RETRY_WAITS_MINUTES[done]} minutes. Or press Reconnect.")


def _mount_noting_errors(db: Session, row: NetworkShare, spec: ShareSpec, mount_point: Path,
                         retry: bool = False) -> None:
    """Mount a saved share. Why it failed is kept for the page to show (and raised); a success clears that and
    remembers that this login works. retry: an automatic retry of a refused login (ensure_mounted)."""
    try:
        mounts.mount(spec, mount_point)
    except MountError as e:
        message = _refused_message(db, row, str(e), retry) if e.kind == "auth" else str(e)
        mounts.set_error(row.id, e.kind, message)
        raise
    mounts.clear_error(row.id)
    _note_login_worked(db, row, spec)


def delete_share(db: Session, share_id: int) -> None:
    """Disconnect and forget a share. Files on the NAS are left alone."""
    row = _get(db, share_id)
    mount_point = mounts.mount_point_for(row.name)

    labels = {"stl": "STL files", "threemf": "3MF files", "project": "project files"}
    in_use = [labels[k] for k in storage.KINDS if storage.custom_path(k) and storage.is_inside(storage.custom_path(k), mount_point)]
    if in_use:
        raise ShareInUse(
            f"“{row.name}” is still where your {' and '.join(in_use)} are stored. Choose another location for "
            "them first (or switch back to the default), then remove it."
        )

    mounts.unmount(mount_point)  # MountError("busy") if something is using it
    known = db.get(NetworkShareLogin, share_id)
    if known is not None:
        db.delete(known)
    db.delete(row)
    db.commit()
    mounts.clear_error(share_id)
    _auth_retries.pop(share_id, None)
    _rmdir_quietly(mount_point)


def ensure_mounted(db: Session) -> None:
    """
    Make sure every saved share is mounted. Called at startup and then regularly, which is what
    brings shares back after a restart (mounts don't survive one) or when the NAS is switched
    on later than this computer. A refused login is tried again only when it has worked before, slowly and a few
    times (AUTH_RETRY_WAITS_MINUTES); other failures that retrying can't fix are left for Reconnect.
    """
    for row in list(db.scalars(select(NetworkShare))):
        mount_point = mounts.mount_point_for(row.name)
        if mounts.is_mounted(mount_point):
            mounts.clear_error(row.id)
            _note_login_worked(db, row, _spec(row))  # shares connected before this was kept count as proven too
            continue
        err = mounts.get_error(row.id)
        retry = bool(err) and err[0] == "auth" and _auth_retry_due(db, row)
        if err and err[0] in _NO_AUTO_RETRY and not retry:
            continue
        try:
            _mount_noting_errors(db, row, _spec(row), mount_point, retry=retry)
            log.info("Mounted network share %r at %s", row.name, mount_point)
        except MountError as e:
            log.warning("Couldn't mount network share %r: %s", row.name, e)


def restore_share(db: Session, data: dict) -> str:
    """
    Put a share back from the settings file. Returns "added", "kept" (one with that name is already here)
    or raises ValueError if the entry isn't usable. Passwords are never in the file, so the share comes back
    saved but not connected: an SMB share that uses a login says it needs its password (Edit, then enter it);
    one without a login, or an NFS export, simply connects with the others in the background.
    """
    name = mounts.validate_name(data.get("name"))
    spec = mounts.validate_fields(
        data.get("protocol"), data.get("server"), data.get("share"),
        data.get("username"), None, data.get("domain"), data.get("version"),
    )
    if name_taken(db, name):
        return "kept"
    row = NetworkShare(
        name=name, protocol=spec.protocol, server=spec.server, share=spec.share,
        username=spec.username, password=None, domain=spec.domain, version=spec.version,
    )
    db.add(row)
    db.commit()
    if spec.protocol == "smb" and spec.username:
        mounts.set_error(
            row.id, "auth",
            "Enter this share's password to connect it (passwords aren't kept in the settings file). Use Edit.",
        )
    return "added"
