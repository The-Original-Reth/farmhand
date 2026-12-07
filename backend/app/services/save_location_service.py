"""
The save location: ONE place on the NAS, typed as its address, that everything Farmhand keeps goes inside.

Setting it connects to the share (the one already connected there is reused, also when the address is a folder inside
it; otherwise a new one is added, mounted first as always), then uses a folder inside it for each kind of file,
reusing one already there whatever its capitals, and making the rest:

    STL               the source model files (the Models library)
    3MF               the sliced 3MF files and their G-code
    Projects          each project's own files
    farm-cost         the monthly farm cost records ("farm cost" before: renamed)
    farmhand-configs  the settings copy (Save all / Load all settings) ("Farmhand Configs" before: renamed)
    backup            the printers' config backups (services/config_backups/)

Files already saved elsewhere stay where they are (Settings offers to move them); only new ones go to the new folders.
A settings folder that already holds saved settings is never written over without asking.
"""
from __future__ import annotations

import os
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import mounts, storage
from ..models import NetworkShare
from . import app_settings, config_backups, config_service, farm_cost, network_shares_service, storage_settings_service

KEY = "save_location"  # the address as typed
FOLDERS = {
    "stl": storage.STL_FOLDER, "threemf": storage.THREEMF_FOLDER, "project": storage.PROJECTS_FOLDER,
    "farm_cost": storage.FARM_COST_FOLDER, "config": storage.CONFIG_FOLDER, "backups": storage.BACKUP_FOLDER,
}


def _existing_share(db: Session, protocol: str, server: str, share: str) -> tuple[NetworkShare, str] | None:
    """The share already connected to that place, and the folder inside it the address points at ("" for its top)."""
    for row in db.scalars(select(NetworkShare).order_by(NetworkShare.id)):
        inside = network_shares_service.folder_inside(row, protocol, server, share)
        if inside is not None:
            return row, inside
    return None


def _new_name(db: Session, share: str) -> str:
    """A name for a share added here: its own name ("Farmhand" for 3d_prints/Farmhand), made unique."""
    base = (share.strip("/").split("/")[-1] or "NAS")[:30]
    name, n = base, 2
    while network_shares_service.name_taken(db, name):
        name, n = f"{base} {n}", n + 1
    return name


def _folder(base: Path, name: str) -> Path:
    """The folder of that name inside base: one already there (whatever its capitals), or one with its old name renamed
    to it (storage.FOLDER_RENAMES), else a new one."""
    if not base.is_dir():
        raise ValueError(f"Couldn't look inside {base}: it isn't there.")
    path = storage.named_folder(base, name, rename=True)
    if path.is_dir():
        return path
    try:
        path.mkdir(exist_ok=True)
    except OSError as e:
        raise ValueError(f"Couldn't make the {name} folder in {base}: {e}") from None
    return path


def _share_of(db: Session, address: str | None) -> NetworkShare | None:
    if not address:
        return None
    try:
        found = _existing_share(db, *mounts.parse_location(address))
    except ValueError:
        return None
    return found[0] if found else None


def describe(db: Session) -> dict:
    """
    The save location as typed (null until it's set), its share as the shares list shows one (connected or not, why
    not, its login without the password, SMB version...; null until set), whether this container may mount shares at
    all, the folder each kind of file goes to now, and slow: None (services/nas_wait.py sets it when the NAS was too
    slow to answer, and answers known() instead).
    """
    config_path = config_service.location_path(db)
    address = app_settings.get(db, KEY)
    row = _share_of(db, address)
    return {
        "address": address,
        "share": network_shares_service.share_out(db, row) if row else None,
        "capability": mounts.mount_capability(),
        "folders": {
            "stl": str(storage.effective_root("stl")),
            "threemf": str(storage.effective_root("threemf")),
            "project": str(storage.effective_root("project")),
            "farm_cost": farm_cost.location_info(db)["path"],
            "config": config_path,
            "backups": config_backups.location_info(db)["path"],
        },
        "slow": None,
    }


def known(db: Session) -> dict:
    """describe() as far as it's known without asking the NAS anything (while it's slow to answer): the share's
    `mounted` is None, and a folder is the one chosen, or None where it's a default (found on the NAS)."""
    address = app_settings.get(db, KEY)
    row = _share_of(db, address)
    return {
        "address": address,
        "share": network_shares_service.share_out(db, row, look=False) if row else None,
        "capability": mounts.mount_capability(),
        "folders": {
            "stl": str(storage.effective_root("stl")) if storage.custom_path("stl") else None,
            "threemf": str(storage.effective_root("threemf")) if storage.custom_path("threemf") else None,
            "project": storage.custom_path("project"),
            "farm_cost": app_settings.get(db, farm_cost.KEY_LOCATION),
            "config": app_settings.get(db, config_service.KEY_LOCATION),
            "backups": app_settings.get(db, config_backups.KEY_LOCATION),
        },
        "slow": None,
    }


def set_save_location(db: Session, data: dict) -> dict:
    """
    Use the address typed (and its login, for SMB) as the place everything goes. ValueError says why it can't be
    (a bad address, the NAS refusing the login, a folder that can't be made). Answers describe(), plus config_choice:
    what's in the farmhand-configs folder when it already holds saved settings that need a choice (Load them, or
    replace them with these), else null.
    """
    address = (data.get("address") or "").strip()
    row, inside = _connected_share(db, data, address)
    base = _base_folder(row, inside, address)
    folders = {kind: _folder(base, name) for kind, name in FOLDERS.items()}
    config_choice = _use_folders(db, folders)
    app_settings.put(db, KEY, address)
    db.commit()
    config_service.mirror_quietly(db)
    return {**describe(db), "config_choice": config_choice}


def _connected_share(db: Session, data: dict, address: str) -> tuple[NetworkShare, str]:
    """(the share the address is on, the folder inside it the address names, "" for none): the one already set up,
    its login updated (or connected again) as typed, else a new one, connected."""
    protocol, server, share = mounts.parse_location(address)
    username = (data.get("username") or "").strip() or None
    password = data.get("password") or None

    found = _existing_share(db, protocol, server, share)
    if found:
        row, inside = found
        changes = {}
        if "username" in data and username != row.username:
            changes["username"] = username
        if password and password != row.password:
            changes["password"] = password
        for field in ("domain", "version"):  # Advanced: the workgroup and the SMB / NFS version
            if field in data and ((data[field] or "").strip() or None) != getattr(row, field):
                changes[field] = (data[field] or "").strip() or None
        if changes:
            network_shares_service.update_share(db, row.id, changes)  # tried on a scratch mount first
        elif not mounts.is_mounted(mounts.mount_point_for(row.name)):
            network_shares_service.reconnect_share(db, row.id)
    else:
        name = _new_name(db, share)
        network_shares_service.create_share(db, {
            "name": name, "location": address, "username": username, "password": password,
            "domain": data.get("domain"), "version": data.get("version"),
        })  # mounted first: only a share that connects is kept
        row = db.scalar(select(NetworkShare).where(NetworkShare.name == name))
        inside = ""
    return row, inside


def _base_folder(row: NetworkShare, inside: str, address: str) -> Path:
    """Where everything goes on the connected share (the folder inside it made if need be). ValueError when the share
    isn't mounted, or the folder can't be made."""
    mount_point = mounts.mount_point_for(row.name)
    if not mounts.is_mounted(mount_point):
        err = mounts.get_error(row.id)
        raise ValueError(f"Couldn't connect to {address}: {err[1] if err else 'the NAS did not answer'}")
    base = mount_point / inside if inside else mount_point
    if inside:
        try:
            base.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            raise ValueError(f"Couldn't make {inside} on the share: {e}") from None
    return base


def _use_folders(db: Session, folders: dict) -> dict | None:
    """Every folder setting pointed at the save location's folders. What's in its farmhand-configs folder when that
    already holds saved settings that need a choice (Load them, or replace them), else None."""
    storage_settings_service.save(db, {f"{k}_path": str(folders[k]) for k in ("stl", "threemf", "project")})
    farm_cost.set_location(db, str(folders["farm_cost"]))
    config_backups.set_location(db, str(folders["backups"]))

    config_choice = None
    target = os.path.realpath(folders["config"])
    current = config_service.location_path(db)
    if not current or os.path.realpath(current) != target:
        chosen = config_service.set_location(db, target, "ask")
        if chosen["needs_choice"]:
            config_choice = chosen["found"]  # settings saved there already: the page asks to load or replace them
    return config_choice
