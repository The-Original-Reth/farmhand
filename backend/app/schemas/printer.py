from __future__ import annotations

import datetime as dt
import re

from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator


def _http_url(v: str | None) -> str | None:
    """A printer address: blank = the default one; a bare host gets http:// in front."""
    if v is None or not v.strip():
        return None
    v = v.strip().rstrip("/")
    if "://" not in v:
        v = f"http://{v}"
    if not v.lower().startswith(("http://", "https://")):
        raise ValueError("The address must start with http:// or https://")
    return v


def _text(v: str | None, limit: int, too_long: str) -> str | None:
    """Optional text, trimmed: blank = none; longer than `limit` is refused with `too_long`."""
    v = (v or "").strip()
    if len(v) > limit:
        raise ValueError(too_long)
    return v or None


def _camera_address(v: str | None) -> str | None:
    """A camera's IP or host name, or a whole rtsp:// URL; blank = no camera."""
    if v is None or not v.strip():
        return None
    v = v.strip()
    if len(v) > 255:
        raise ValueError("That camera address is too long")
    if "://" in v:
        if any(c.isspace() for c in v):
            raise ValueError("A camera address has no spaces in it")
        if not v.lower().startswith(("rtsp://", "rtsps://")):
            raise ValueError("A camera address is an IP address, or a whole address starting with rtsp://")
    elif not re.fullmatch(r"[A-Za-z0-9.\-]+(:\d{1,5})?", v):
        raise ValueError("A camera address is an IP address (e.g. 192.168.10.131), or a whole rtsp:// address")
    return v


class PrinterCreate(BaseModel):
    name: str
    kind: str | None = None
    wired_ip: str | None = None
    wireless_ip: str | None = None
    # How Farmhand talks to it, and its login: the same fields and rules as PrinterUpdate
    connection_type: Literal["moonraker", "prusalink"] = "moonraker"
    moonraker_url: str | None = None
    moonraker_api_key: str | None = None
    prusalink_url: str | None = None
    prusalink_username: str | None = None
    prusalink_password: str | None = None
    camera_address: str | None = None
    camera_network: Literal["wired", "wireless", ""] | None = None  # the Camera switch (see PrinterUpdate)
    status_from: str | None = None  # a Prusa printer connected through a plugin (Prusa Connect) instead of PrusaLink

    @field_validator("moonraker_url", "prusalink_url")
    @classmethod
    def _url_is_http(cls, v: str | None) -> str | None:
        return _http_url(v)

    @field_validator("camera_address")
    @classmethod
    def _camera(cls, v: str | None) -> str | None:
        return _camera_address(v)


class SubPrinterOut(BaseModel):
    """One of a printer's printer presets in the slicer (see SubPrinter)."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    aliases: list[str] = []  # other preset names that mean it (its old names, presets given to it by hand)
    settings_copied_from: str | None = None  # a copy: the printer profile its printer settings were copied from


class SubPrinterSettingsCopyOut(BaseModel):
    """A copied printer profile's printer settings, as the one it was copied from had them (see SubPrinterSettingsCopy)."""

    model_config = ConfigDict(from_attributes=True)

    copied_from: str
    from_file: str | None = None  # the 3MF version they were read from
    copied_at: dt.datetime | None = None
    settings: dict


class SubPrinterIn(BaseModel):
    name: str  # the preset's name, exactly as the slicer shows it

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("A printer profile needs a name")
        if len(v) > 120:
            raise ValueError("A printer profile's name can be at most 120 characters")
        return v


class SubPrinterCopyIn(BaseModel):
    name: str | None = None  # the copy's name; none: "<its name> - copy" (- copy 2... when that's taken)


class DefaultSubPrinterIn(BaseModel):
    sub_printer_id: int | None = None  # one of the printer's printer profiles; null: no default


class SubPrinterPartOut(BaseModel):
    """A part fitted to a printer profile, written down on its Printer parts page."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    part: str
    make: str | None = None
    model: str | None = None
    installed_on: dt.date | None = None
    note: str | None = None
    in_name: bool = False


class SubPrinterPartIn(BaseModel):
    part: str  # what it is: "Hotend", "Nozzle"...
    make: str | None = None  # who makes it ("Phaetus"); blank = none
    model: str | None = None  # which one ("Rapido UHF"); blank = none
    installed_on: dt.date | None = None
    note: str | None = None
    in_name: bool = False  # ticked "Add to name": its model goes into the name the printer profile can be renamed to

    @field_validator("part")
    @classmethod
    def _part(cls, v: str) -> str:
        v = _text(v, 120, "A part's name can be at most 120 characters")
        if not v:
            raise ValueError("Say what the part is (e.g. Hotend)")
        return v

    @field_validator("make")
    @classmethod
    def _make(cls, v: str | None) -> str | None:
        return _text(v, 120, "The make can be at most 120 characters")

    @field_validator("model")
    @classmethod
    def _model(cls, v: str | None) -> str | None:
        return _text(v, 200, "The model can be at most 200 characters")

    @field_validator("note")
    @classmethod
    def _note(cls, v: str | None) -> str | None:
        return _text(v, 2000, "A part's note can be at most 2000 characters")


class SubPrinterPartRow(SubPrinterPartIn):
    """One part in the whole list, saved at once: with its id when it's already written down, without when it's new."""

    id: int | None = None


class PrinterOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    kind: str | None
    wired_ip: str | None
    wireless_ip: str | None
    decommissioned: bool
    created_at: dt.datetime
    notes: str = ""
    notes_revision: int = 0
    notes_updated_at: dt.datetime | None = None
    moonraker_url: str | None = None  # where Farmhand reaches its Moonraker (the override, else <IP>:7125)
    moonraker_url_override: str | None = None  # what was set for it, if anything
    mainsail_url: str | None = None  # its web page on port 80: Mainsail or Fluidd, as web_ui says
    web_ui: str | None = None  # "Mainsail" | "Fluidd" for a Klipper printer (Mainsail until found); null for a Prusa
    has_moonraker_api_key: bool = False  # the key itself is never returned
    connection_type: str = "moonraker"  # "moonraker" | "prusalink"
    prusalink_url: str | None = None  # where Farmhand reaches its PrusaLink (the override, else http://<IP>)
    prusalink_url_override: str | None = None
    prusalink_username: str | None = None
    has_prusalink_password: bool = False  # the password itself is never returned
    # A Prusa printer connected through a plugin (its id, e.g. "prusa-connect") instead of its own PrusaLink: its status
    # and prints go through the plugin. null = its PrusaLink (the default). status_from_name: the plugin's name.
    # status_link: the printer's page on the plugin's side (on Prusa Connect), from its latest report, or null.
    status_from: str | None = None
    status_from_name: str | None = None
    status_link: str | None = None
    camera_address: str | None = None  # a camera Farmhand plays itself (a Buddy3D's): its IP, or an rtsp:// URL
    # Which of its IPs its cameras are reached at: "wired" | "wireless" | null (no IP). camera_network_choice: the Camera
    # switch as set (null: not chosen, so its wired IP when it has one, else its wireless one).
    camera_network: str | None = None
    camera_network_choice: str | None = None
    # The 1500-hour service reminder Farmhand keeps: {state: waiting | off | ok | due, enabled, interval_hours,
    # hours_since, started_at, last_done: {done_at, hours, note} | null}
    service: dict | None = None
    sub_printers: list[SubPrinterOut] = []  # its printer presets in the slicer, A to Z
    default_sub_printer_id: int | None = None  # the one its uploads start on (none: Farmhand guesses from the preset)


class DiscoveredPrinterOut(BaseModel):
    """A printer found by a network scan that isn't in Farmhand yet. Nothing is added until the user picks it."""

    ip: str
    connection_type: str  # what POST /printers is given for it: "moonraker" | "prusalink"
    address: str  # where Farmhand would reach it, e.g. http://10.0.6.21:7125
    web_url: str | None = None  # its own web page (Mainsail / Fluidd)
    web_ui: str | None = None  # which: "Mainsail" | "Fluidd"; None when the page didn't say (or a Prusa)
    hostname: str | None = None  # the machine's own name, a suggestion for the printer's
    firmware: str | None = None  # "Klipper" | "Kalico" | "Prusa"; None when it wouldn't say (it wants an API key)
    version: str | None = None  # of the API it answered on (Moonraker's version)
    state: str | None = None  # e.g. Klipper's: ready | startup | shutdown | error | disconnected
    needs_api_key: bool = False  # it answered but refused: it wants its login (Moonraker's API key, PrusaLink's password)
    # What `ip` is, by the name of the interface it's on (wlan0 / eth0): "wired" | "wireless"; None when it can't tell
    link: str | None = None
    wired_ip: str | None = None  # its addresses on each, from the interfaces it lists; a machine on both is
    wireless_ip: str | None = None  # listed once, at its wired IP
    # The decommissioned printer in Farmhand at one of its addresses, if any: picking it brings that one back
    decommissioned_id: int | None = None
    decommissioned_name: str | None = None


class PrinterUpdate(BaseModel):
    """
    Partial update: only fields actually present in the request are applied
    (so `"wired_ip": null` clears the IP, while omitting it leaves it alone).
    """

    name: str | None = None
    kind: str | None = None
    wired_ip: str | None = None
    wireless_ip: str | None = None
    decommissioned: bool | None = None
    # Moonraker: a blank address goes back to the default (<IP>:7125). The API key is only changed when it's sent:
    # a new key replaces the saved one, "" removes it, and leaving it out keeps it.
    moonraker_url: str | None = None
    moonraker_api_key: str | None = None
    # How Farmhand talks to it. Switching to "moonraker" forgets the PrusaLink login; the prints on record stay.
    connection_type: Literal["moonraker", "prusalink"] | None = None
    # PrusaLink: a blank address goes back to the default (http://<IP>). The username defaults to "maker". The
    # password works like the Moonraker API key: a new one replaces the saved one, "" removes it, leaving it out keeps it.
    prusalink_url: str | None = None
    prusalink_username: str | None = None
    prusalink_password: str | None = None
    # A Prusa printer: take its status from this plugin (one granted printers:report, GET /printers/status-reporters),
    # or "" for its own PrusaLink again. Left out: unchanged.
    status_from: str | None = None
    # A camera Farmhand plays itself (a Buddy3D's): its IP or an rtsp:// URL. Blank (or null) removes it.
    camera_address: str | None = None
    # The Camera switch: its cameras reached at its "wired" or "wireless" IP. "" (or null) goes back to the default (its
    # wired IP when it has one, else its wireless one). Refused when the printer has no IP of that kind.
    camera_network: Literal["wired", "wireless", ""] | None = None

    @field_validator("moonraker_url", "prusalink_url")
    @classmethod
    def _url_is_http(cls, v: str | None) -> str | None:
        return _http_url(v)

    @field_validator("camera_address")
    @classmethod
    def _camera(cls, v: str | None) -> str | None:
        return _camera_address(v)

    @field_validator("name")
    @classmethod
    def _name_not_blank(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip()
        if not v:
            raise ValueError("A printer needs a name")
        return v


class PrinterToProfileOut(BaseModel):
    """What making a printer a printer profile of another would do, a plain line each."""

    printer: str
    target: str
    moves: list[str]
    lost: list[str]
    blockers: list[str]  # why it can't be done; empty when it can
