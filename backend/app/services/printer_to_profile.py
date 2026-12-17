"""
A printer turned into a printer profile of another one: for a printer that isn't a machine of its own but one of
another's presets in the slicer, added by a 3MF that named it ("Snapmaker U1 (0.4 nozzle) - MattMires" beside
"Snapmaker U1").

Its 3MFs, printer profiles, notes and places in projects go to the other printer, then it's deleted, all in one
transaction. No file moves: a 3MF's folder goes by the 3MF's own number. A printer with records of a real machine (a
print history, meter readings, maintenance, config backups) is refused: those would be lost, or mixed with the other's.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from .. import notes as notes_helper
from ..models import (
    Bundle, BundleVersion, BundleVersionSubPrinter, MaintenanceEntry, Printer, PrinterConfigBackup, PrinterEnergyReading,
    PrinterNote, PrintJob, Project, ProjectPrinter, ProjectThreemfFile, SubPrinter, SubPrinterPart, SubPrinterSettingsCopy,
)
from ..timeutil import utc_now
from . import library_records, project_records, sub_printer_service
from .printer_service import require_printer
from .sub_printer_service import core as profiles


@dataclass
class _Plan:
    """What turning `printer` into a profile of `target` does."""

    printer: Printer
    target: Printer
    blockers: list[str] = field(default_factory=list)  # why it can't be done; none: it can
    moves: list[str] = field(default_factory=list)  # what goes to the target, a line each
    lost: list[str] = field(default_factory=list)  # what's deleted with the printer, a line each
    merges: list[tuple[SubPrinter, SubPrinter]] = field(default_factory=list)  # (its profile, the target's for that preset)
    bundle_ids: list[int] = field(default_factory=list)
    project_ids: list[int] = field(default_factory=list)


def preview(db: Session, printer_id: int, target_id: int) -> dict:
    """What would move, what would be lost and what's in the way ({printer, target, moves, lost, blockers}, in plain
    language). Changes nothing."""
    plan = _plan(db, require_printer(db, printer_id), require_printer(db, target_id))
    return {
        "printer": plan.printer.name, "target": plan.target.name,
        "moves": plan.moves, "lost": plan.lost, "blockers": plan.blockers,
    }


def move(db: Session, printer_id: int, target_id: int) -> Printer:
    """Do it: all of it or nothing. Answers the target as it now stands. ValueError when something is in the way."""
    # Both rows are locked first, so nothing (a print recorded, a 3MF uploaded) is added to the printer between the
    # check and the delete
    db.scalars(select(Printer).where(Printer.id.in_([printer_id, target_id])).order_by(Printer.id).with_for_update()).all()
    db.expire_all()
    try:
        printer, target = require_printer(db, printer_id), require_printer(db, target_id)
        plan = _plan(db, printer, target)
        if plan.blockers:
            raise ValueError(" ".join(plan.blockers))
        _carry_out(db, plan)
        db.commit()
    except BaseException:
        db.rollback()
        raise
    # The records beside its 3MFs and projects name their printer (the settings copy follows the route: change_hooks)
    library_records.request_write_bundles(plan.bundle_ids)
    for project_id in plan.project_ids:
        project_records.request_write(project_id)
    return require_printer(db, target_id)


# ------------------------------------------------------------------ what it would do


def _count(n: int, one: str, many: str | None = None) -> str:
    return f"{n:,} {one if n == 1 else many or one + 's'}"


def _plan(db: Session, printer: Printer, target: Printer) -> _Plan:
    plan = _Plan(printer, target)
    if printer.id == target.id:
        plan.blockers.append("A printer can't become a printer profile of itself. Pick another printer.")
        return plan
    if target.decommissioned:
        plan.blockers.append(f"{target.name} is decommissioned. Pick a printer that's in use.")
    _plan_history(db, plan)

    plan.bundle_ids = list(db.scalars(select(Bundle.id).where(Bundle.printer_id == printer.id).order_by(Bundle.id)))
    if plan.bundle_ids:
        plan.moves.append(f"3MF files: {len(plan.bundle_ids):,}, with every version, date, star and note. No file is moved on disk.")
    _plan_profiles(db, plan)
    _plan_projects(db, plan)
    if printer.notes.strip():
        if len(_joined_notes(plan)) > notes_helper.MAX_NOTES_LENGTH:
            plan.blockers.append(f"The notes of {printer.name} and {target.name} are too long to join. Shorten one of them first.")
        plan.moves.append(f"Its notes, added below {target.name}'s.")
    plan.moves.append(f"3MFs sliced for “{printer.name}” later go to {target.name} by themselves.")

    plan.lost.append(f"{printer.name} as a printer of its own" + (f", and its type ({printer.kind})." if printer.kind else "."))
    ips = " and ".join(ip for ip in (printer.wired_ip, printer.wireless_ip) if ip)
    if ips or printer.moonraker_url_override or printer.prusalink_row:
        plan.lost.append(f"Its address{f' ({ips})' if ips else ''} and connection. If it's a real printer, keep it as one.")
    if printer.camera_row:
        plan.lost.append("Its camera.")
    if printer.service_note_row and printer.service_note_row.body.strip():
        plan.lost.append("The notes of its 1500-hour service.")
    return plan


def _plan_history(db: Session, plan: _Plan) -> None:
    """A real machine's records are in the way: they'd be lost with the printer."""
    def count(model) -> int:
        return db.scalar(select(func.count()).select_from(model).where(model.printer_id == plan.printer.id))

    kept = []
    if n := count(PrintJob):
        kept.append(f"{_count(n, 'print')} in its history")
    if count(PrinterEnergyReading):
        kept.append("power meter readings")
    if count(MaintenanceEntry) or (plan.printer.service_row and plan.printer.service_row.history):
        kept.append("maintenance")
    if n := count(PrinterConfigBackup):
        kept.append(_count(n, "config backup"))
    if kept:
        what = kept[0] if len(kept) == 1 else f"{', '.join(kept[:-1])} and {kept[-1]}"
        plan.blockers.append(
            f"{plan.printer.name} has {what}, which would be lost. It's been used as a printer of its own, so it stays one."
        )


def _plan_profiles(db: Session, plan: _Plan) -> None:
    printer, target = plan.printer, plan.target
    if not printer.sub_printers:
        known = sub_printer_service.known_as(db, target.id, printer.name)
        plan.moves.append(
            f"It joins {target.name}'s printer profile “{known.name}”, which that preset goes to already." if known
            else f"It becomes the printer profile “{printer.name}” of {target.name}."
        )
        return
    own = []
    for sub in printer.sub_printers:
        known = sub_printer_service.known_as(db, target.id, sub.name)
        if known is None:
            own.append(f"“{sub.name}”")
            continue
        plan.merges.append((sub, known))
        plan.moves.append(f"Its printer profile “{sub.name}” joins {target.name}'s “{known.name}”, which that preset goes to already.")
        if _written_down(sub) and _written_down(known) and _parts(sub) != _parts(known):
            plan.blockers.append(
                f"“{sub.name}” on {printer.name} and “{known.name}” on {target.name} are the same preset, but have different "
                f"parts written down. Make their parts the same, or rename the one on {printer.name}, then try again."
            )
        if sub.settings_copy and known.settings_copy:
            plan.lost.append(f"The printer settings “{sub.name}” was copied with. {target.name}'s are kept.")
    if own:
        what = "Its printer profile" if len(own) == 1 else "Its printer profiles"
        plan.moves.insert(len(plan.moves) - len(plan.merges), f"{what} {', '.join(own)}, with the parts written down.")
    if printer.default_sub_printer_row:
        plan.lost.append(f"Which of its printer profiles is the default. {target.name}'s default doesn't change.")


def _plan_projects(db: Session, plan: _Plan) -> None:
    uses = select(ProjectPrinter.project_id).where(ProjectPrinter.printer_id == plan.printer.id)
    has_files = select(ProjectThreemfFile.project_id).where(ProjectThreemfFile.printer_id == plan.printer.id)
    projects = list(db.scalars(select(Project).where(or_(Project.id.in_(uses), Project.id.in_(has_files))).order_by(Project.name)))
    plan.project_ids = [p.id for p in projects]
    if projects:
        names = ", ".join(f"“{p.name}”" for p in projects)
        plan.moves.append(f"Its place in {_count(len(projects), 'project')} ({names}), which will use {plan.target.name}.")


def _parts(sub: SubPrinter) -> list[dict]:
    return [profiles._fields_of(p) for p in sub.parts]


def _written_down(sub: SubPrinter) -> bool:
    """Someone filled in its parts (not just the untouched defaults)."""
    return bool(sub.parts) and not profiles._only_defaults(sub)


def _joined_notes(plan: _Plan) -> str:
    return notes_helper.clean(f"{plan.target.notes}\n\nFrom {plan.printer.name}:\n{notes_helper.clean(plan.printer.notes)}")


# ------------------------------------------------------------------ doing it


def _carry_out(db: Session, plan: _Plan) -> None:
    printer, target = plan.printer, plan.target
    if printer.notes.strip():
        body = _joined_notes(plan)
        if target.note_row is None:
            target.note_row = PrinterNote(printer_id=target.id, body=body, revision=1)
        else:
            target.note_row.body, target.note_row.revision, target.note_row.updated_at = body, target.note_row.revision + 1, utc_now()

    main = _main_profile(db, plan)
    printer.default_sub_printer_row = None
    merged = {sub.id for sub, _ in plan.merges}
    for sub in printer.sub_printers:
        if sub.id not in merged:  # a name the target already sends somewhere stays with the target's
            sub.alias_rows = [a for a in sub.alias_rows if sub_printer_service.known_as(db, target.id, a.name) is None]
    for sub, known in plan.merges:
        _merge(db, sub, known)
    db.flush()

    # Straight in the database, so that what moved isn't deleted with the printer as still being its own
    moved = [s.id for s in printer.sub_printers if s.id not in merged]
    db.execute(update(SubPrinter).where(SubPrinter.id.in_(moved)).values(printer_id=target.id))
    for model in (Bundle, ProjectThreemfFile):
        db.execute(update(model).where(model.printer_id == printer.id).values(printer_id=target.id))
    already = select(ProjectPrinter.project_id).where(ProjectPrinter.printer_id == target.id)
    db.execute(
        update(ProjectPrinter)
        .where(ProjectPrinter.printer_id == printer.id, ProjectPrinter.project_id.not_in(already))
        .values(printer_id=target.id)
    )
    name = printer.name
    db.expire_all()
    # the printer's own name finds the target from now on (printer_service.find_by_profile_name), 3MFs or not
    if sub_printer_service.known_as(db, target.id, name) is None:
        profiles._remember(db, db.get(SubPrinter, main), name)
    db.delete(printer)
    db.flush()


def _main_profile(db: Session, plan: _Plan) -> int:
    """The profile of the target's that stands for the printer itself: the one made of it when it had none (with its
    3MF versions linked to it), else its default one, else its first. Its id."""
    printer, target = plan.printer, plan.target
    if printer.sub_printers:
        subs = {s.id: s for s in printer.sub_printers}
        chosen = subs.get(printer.default_sub_printer_id) or printer.sub_printers[0]
        return next((known.id for sub, known in plan.merges if sub.id == chosen.id), chosen.id)
    made = sub_printer_service.known_as(db, target.id, printer.name) or profiles._new(target, printer.name)
    db.flush()
    versions = db.scalars(select(BundleVersion).join(Bundle).where(Bundle.printer_id == printer.id))
    for version in versions:
        if version.sub_printer_link is None:
            version.sub_printer_link = BundleVersionSubPrinter(bundle_version_id=version.id, sub_printer_id=made.id)
        elif version.sub_printer_link.sub_printer_id is None:
            version.sub_printer_link.sub_printer_id = made.id
    return made.id


def _merge(db: Session, sub: SubPrinter, known: SubPrinter) -> None:
    """`sub`'s 3MF versions, other names, parts and copied settings go to `known`, the target's profile for the same
    preset, where it has none of its own; `sub` goes with its printer."""
    db.execute(
        update(BundleVersionSubPrinter).where(BundleVersionSubPrinter.sub_printer_id == sub.id).values(sub_printer_id=known.id)
    )
    for alias in sub.aliases:
        if sub_printer_service.known_as(db, known.printer_id, alias) is None:
            profiles._remember(db, known, alias)
    if _written_down(sub) and not _written_down(known):
        known.parts = [SubPrinterPart(**fields) for fields in _parts(sub)]
    if sub.settings_copy and not known.settings_copy:
        s = sub.settings_copy
        known.settings_copy = SubPrinterSettingsCopy(
            copied_from=s.copied_from, from_file=s.from_file, copied_at=s.copied_at, settings=s.settings,
        )
