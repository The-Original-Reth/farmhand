from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from ..database import get_db
from ..errors import answer_errors
from ..schemas.bundle import BundleOut
from ..schemas.notes import NotesConflictOut, NotesUpdate
from ..schemas.printer import (
    DefaultSubPrinterIn, DiscoveredPrinterOut, PrinterCreate, PrinterOut, PrinterToProfileOut, PrinterUpdate,
    SubPrinterCopyIn, SubPrinterIn, SubPrinterPartIn, SubPrinterPartOut, SubPrinterPartRow, SubPrinterSettingsCopyOut,
)
from ..services import (
    bundle_service, print_progress, printer_discovery, printer_reports, printer_service, printer_to_profile, sub_printer_service,
)
from .common import require_confirm, require_printer

router = APIRouter(prefix="/printers", tags=["printers"])


@router.get("", response_model=list[PrinterOut])
def list_printers(db: Session = Depends(get_db)):
    return printer_service.list_printers(db)


@router.post("", response_model=PrinterOut, status_code=201)
def create_printer(payload: PrinterCreate, db: Session = Depends(get_db)):
    """A new printer. Its connection (Mainsail / Moonraker, PrusaLink, or a plugin like Prusa Connect: status_from)
    and login can be given at once."""
    base = payload.model_dump(include={"name", "kind", "wired_ip", "wireless_ip"})
    link = payload.model_dump(exclude=set(base), exclude_none=True)
    if link.get("connection_type") == "moonraker" and len(link) == 1:
        link = None  # the default: nothing more to set
    with answer_errors(409):
        return printer_service.create_printer(db, **base, link=link)


# Before /{printer_id}, or "discover" would be taken for a printer id. A GET, since it changes nothing.
@router.get("/discover", response_model=list[DiscoveredPrinterOut])
def discover_printers(cidr: str = Query(..., description="The range to scan, e.g. 192.168.1.0/24"), db: Session = Depends(get_db)):
    """Printers in the range that aren't in Farmhand yet (Klipper / Kalico, by their Moonraker). Nothing is added."""
    with answer_errors():
        return printer_discovery.scan(db, cidr)


@router.get("/discover/range")
def discover_range(db: Session = Depends(get_db)):
    """The range Scan network starts with: the /24 of the network the server is on (null when it can't tell)."""
    return {"cidr": printer_discovery.default_range(db)}


@router.get("/status-reporters")
def status_reporters(db: Session = Depends(get_db)):
    """The plugins a Prusa printer can take its status from instead of its PrusaLink: [{id, name}], those installed,
    switched on and granted printers:report (the Prusa Connect plugin, say)."""
    return printer_reports.reporters(db)


@router.get("/{printer_id}", response_model=PrinterOut)
def get_printer(printer_id: int, db: Session = Depends(get_db)):
    return require_printer(db, printer_id)


@router.get("/{printer_id}/progress")
def get_print_progress(printer_id: int, db: Session = Depends(get_db)):
    """
    How far along the print running now is, for Monitor's cameras: {state: "printing" | "paused" | null, progress: 0-100
    | null, file, error}. Klipper's or PrusaLink's, whichever the printer talks. Never fails: says why it couldn't ask.
    """
    return print_progress.progress(db, require_printer(db, printer_id))


@router.patch("/{printer_id}", response_model=PrinterOut)
def update_printer(printer_id: int, payload: PrinterUpdate, db: Session = Depends(get_db)):
    require_printer(db, printer_id)
    with answer_errors(409):
        return printer_service.update_printer(db, printer_id, payload.model_dump(exclude_unset=True))


@router.delete("/{printer_id}", status_code=204)
def delete_printer(printer_id: int, confirm: bool = Query(False), db: Session = Depends(get_db)):
    """
    Delete a decommissioned printer and everything Farmhand kept about it. 409 while it's active or still has 3MF
    files, so nothing is left without its printer.
    """
    require_confirm(confirm)
    require_printer(db, printer_id)
    with answer_errors(409):
        printer_service.delete_printer(db, printer_id)
    return Response(status_code=204)


@router.get("/{printer_id}/as-profile-of/{target_id}", response_model=PrinterToProfileOut)
def preview_printer_as_profile(printer_id: int, target_id: int, db: Session = Depends(get_db)):
    """
    What making this printer a printer profile of another would do, in plain language: {printer, target, moves, lost,
    blockers}. With blockers (its print history, say) it can't be done. Changes nothing.
    """
    require_printer(db, printer_id)
    require_printer(db, target_id)
    return printer_to_profile.preview(db, printer_id, target_id)


@router.post("/{printer_id}/as-profile-of/{target_id}", response_model=PrinterOut)
def make_printer_a_profile(printer_id: int, target_id: int, confirm: bool = Query(False), db: Session = Depends(get_db)):
    """
    Make this printer a printer profile of another: its 3MFs, printer profiles, notes and places in projects go there,
    then it's deleted. All or nothing. 409 with the reason when it can't be. Answers the other printer.
    """
    require_confirm(confirm, "This deletes the printer once its 3MFs have moved: pass confirm=true to proceed")
    require_printer(db, printer_id)
    require_printer(db, target_id)
    with answer_errors(409):
        return printer_to_profile.move(db, printer_id, target_id)


@router.get("/{printer_id}/bundles", response_model=list[BundleOut])
def list_printer_bundles(printer_id: int, db: Session = Depends(get_db)):
    require_printer(db, printer_id)
    return bundle_service.list_bundles_for_printer(db, printer_id)


@router.post("/{printer_id}/sub-printers", response_model=PrinterOut, status_code=201)
def add_sub_printer(printer_id: int, payload: SubPrinterIn, db: Session = Depends(get_db)):
    """Add a printer profile (one of its printer presets in the slicer) by hand. 409 if it already has one by that name."""
    with answer_errors(409):
        return sub_printer_service.add(db, printer_id, payload.name)


@router.patch("/{printer_id}/sub-printers/{sub_printer_id}", response_model=PrinterOut)
def rename_sub_printer(printer_id: int, sub_printer_id: int, payload: SubPrinterIn, db: Session = Depends(get_db)):
    """Rename a printer profile. Its 3MFs stay linked to it. 409 if another of the printer's has that name."""
    with answer_errors(409):
        return sub_printer_service.rename(db, printer_id, sub_printer_id, payload.name)


@router.post("/{printer_id}/sub-printers/{sub_printer_id}/copy", response_model=PrinterOut, status_code=201)
def copy_sub_printer(
    printer_id: int, sub_printer_id: int, payload: SubPrinterCopyIn | None = None, db: Session = Depends(get_db)
):
    """
    A copy of a printer profile, with its parts and printer settings, named `name` or "<its name> - copy". Its 3MFs and being the default stay
    with the original. 409 if the printer already has one by that name. Answers the printer as it now stands.
    """
    with answer_errors(409):
        return sub_printer_service.copy(db, printer_id, sub_printer_id, payload.name if payload else None)


@router.get("/{printer_id}/sub-printers/{sub_printer_id}/settings-copy", response_model=SubPrinterSettingsCopyOut)
def get_sub_printer_settings_copy(printer_id: int, sub_printer_id: int, db: Session = Depends(get_db)):
    """
    A copied printer profile's printer settings, as the one it was copied from had them: shown as its own until a 3MF
    sliced with it is uploaded. 404 when it has none (it isn't a copy, or no 3MF had been sliced with the original).
    """
    with answer_errors():
        return sub_printer_service.settings_copy(db, printer_id, sub_printer_id)


@router.delete("/{printer_id}/sub-printers/{sub_printer_id}", response_model=PrinterOut)
def remove_sub_printer(printer_id: int, sub_printer_id: int, confirm: bool = Query(False), db: Session = Depends(get_db)):
    """Remove a printer profile. Its 3MFs stay, with no printer profile. Answers the printer as it now stands."""
    require_confirm(confirm)
    with answer_errors():
        return sub_printer_service.remove(db, printer_id, sub_printer_id)


@router.put("/{printer_id}/default-sub-printer", response_model=PrinterOut)
def set_default_sub_printer(printer_id: int, payload: DefaultSubPrinterIn, db: Session = Depends(get_db)):
    """
    The printer profile its uploads start on: picked for every 3MF uploaded to it, whatever preset it was sliced with
    (it can still be changed on the upload). null: no default, Farmhand guesses from the preset.
    """
    with answer_errors():
        return sub_printer_service.set_default(db, printer_id, payload.sub_printer_id)


@router.get("/{printer_id}/sub-printers/{sub_printer_id}/parts", response_model=list[SubPrinterPartOut])
def list_sub_printer_parts(printer_id: int, sub_printer_id: int, db: Session = Depends(get_db)):
    """The parts written down for a printer profile (its Printer parts page), in the order they were added."""
    with answer_errors():
        return sub_printer_service.parts(db, printer_id, sub_printer_id)


@router.post("/{printer_id}/sub-printers/{sub_printer_id}/parts", response_model=list[SubPrinterPartOut], status_code=201)
def add_sub_printer_part(printer_id: int, sub_printer_id: int, payload: SubPrinterPartIn, db: Session = Depends(get_db)):
    """Write down a part fitted to a printer profile. Answers its parts as they now stand."""
    with answer_errors():
        return sub_printer_service.add_part(db, printer_id, sub_printer_id, payload.model_dump())


@router.put("/{printer_id}/sub-printers/{sub_printer_id}/parts", response_model=list[SubPrinterPartOut])
def save_sub_printer_parts(
    printer_id: int, sub_printer_id: int, payload: list[SubPrinterPartRow], confirm: bool = Query(False),
    db: Session = Depends(get_db),
):
    """
    Save the whole parts list at once (the Printer parts page's Save): a part with its id is changed, one without is
    added, and one left out is removed, which needs confirm=true. All of it or nothing. Answers the list.
    """
    rows = [row.model_dump() for row in payload]
    with answer_errors():
        left_out = sub_printer_service.parts_left_out(db, printer_id, sub_printer_id, rows)
    if left_out:
        require_confirm(confirm, "Saving removes parts: say confirm=true")
    with answer_errors():
        return sub_printer_service.save_parts(db, printer_id, sub_printer_id, rows)


@router.put("/{printer_id}/sub-printers/{sub_printer_id}/parts/{part_id}", response_model=list[SubPrinterPartOut])
def update_sub_printer_part(
    printer_id: int, sub_printer_id: int, part_id: int, payload: SubPrinterPartIn, db: Session = Depends(get_db)
):
    """Change a part (every field: a blank one is cleared). Answers its parts as they now stand."""
    with answer_errors():
        return sub_printer_service.update_part(db, printer_id, sub_printer_id, part_id, payload.model_dump())


@router.delete("/{printer_id}/sub-printers/{sub_printer_id}/parts/{part_id}", response_model=list[SubPrinterPartOut])
def delete_sub_printer_part(
    printer_id: int, sub_printer_id: int, part_id: int, confirm: bool = Query(False), db: Session = Depends(get_db)
):
    """Remove a part from the list. Answers its parts as they now stand."""
    require_confirm(confirm)
    with answer_errors():
        return sub_printer_service.delete_part(db, printer_id, sub_printer_id, part_id)


@router.put("/{printer_id}/notes", response_model=PrinterOut, responses={409: {"model": NotesConflictOut}})
def save_notes(printer_id: int, payload: NotesUpdate, db: Session = Depends(get_db)):
    """
    Save the notes about a printer. Send the revision the text was based on: if someone else has saved since, this
    answers 409 with their current notes (nothing is overwritten) so the person can decide what to do.
    """
    with answer_errors():
        return printer_service.set_notes(db, printer_id, payload.notes, payload.base_revision)
