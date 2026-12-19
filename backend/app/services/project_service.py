"""
Projects: a piece of work for the farm. A project has a name; its own documents, CAD files, STLs and 3MFs
(project_files.py); and
models, 3MFs and printers from the rest of Farmhand it uses, only pointed at. A 3MF it uses brings the printer it's for.
And its parts list (project_parts.py).
"""
from __future__ import annotations

import os
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import storage
from ..errors import NotFound
from ..models import (
    Bundle, Project, ProjectBundle, ProjectModelComponent, ProjectPrinter, ProjectSourceModel, ProjectStlFile,
    ProjectStlFileComponent, ProjectThreemfFile, SourceFileType, SourceModel,
)
from ..names import without_version
from . import source_model_service
from .project_base import _LOAD, link_printer, require_printer_exists, require_project
from .project_files import STL, check_type, files_of_project, project_folder
from .project_parts import clean_have, clean_need
from .project_records import record_path

MAX_NAME_LENGTH = 200
MAX_COMPONENT_LENGTH = 200
KEEP = object()  # set_counts: leave the sub-component as it is

def arranged(files) -> list:
    """Documents or CAD files in the order they were arranged; those never arranged (just uploaded) after them, oldest first"""
    return sorted(files, key=lambda f: (f.position is None, f.position or 0, f.id))


def _files_out(files) -> list[dict]:
    """A project's own files (CAD, STL or 3MF) as the API answers them: each named after its newest version (a 3MF
    also says which printer it's for)."""
    return [
        {
            "id": f.id,
            **({"printer_id": f.printer_id} if isinstance(f, ProjectThreemfFile) else {}),
            **({"need": f.need, "have": f.have, "component": f.component} if isinstance(f, ProjectStlFile) else {}),
            "name": f.versions[0].filename if f.versions else "",
            "created_at": f.created_at,
            "versions": [
                {
                    "version": v.version, "filename": v.filename, "size_bytes": v.size_bytes, "note": v.note,
                    "uploaded_at": v.uploaded_at, "has_preview": bool(v.thumbnail_path),
                    **({"gcode_name": v.gcode.filename if v.gcode else None} if hasattr(v, "gcode") else {}),
                }
                for v in f.versions
            ],
        }
        for f in files
    ]


def out(project: Project) -> dict:
    """A project as the API answers it: its own CAD files, STLs and 3MFs with their versions (newest first), and the
    ids of the models, 3MFs and printers from the rest of Farmhand it uses (in the order they were added)."""
    return {
        "id": project.id,
        "name": project.name,
        "created_at": project.created_at,
        "doc_files": _files_out(arranged(project.doc_files)),
        "cad_files": _files_out(arranged(project.cad_files)),
        "stl_files": _files_out(project.stl_files),
        "threemf_files": _files_out(project.threemf_files),
        "source_model_ids": [link.source_model_id for link in project.model_links],
        "source_models": [
            {"id": link.source_model_id, "need": link.need, "have": link.have, "component": link.component}
            for link in project.model_links
        ],
        "bundle_ids": [link.bundle_id for link in project.bundle_links],
        "printer_ids": [link.printer_id for link in project.printer_links],
        "parts": [
            {"id": p.id, "name": p.name, "need": p.need, "have": p.have, "link": p.link, "note": p.note}
            for p in project.parts
        ],
    }


def list_projects(db: Session) -> list[Project]:
    return list(db.scalars(select(Project).options(*_LOAD).order_by(func.lower(Project.name))))


def _clean_name(db: Session, name: str, except_id: int | None = None) -> str:
    """Spaces tidied; never empty, too long, or another project's name (in any case)."""
    name = " ".join((name or "").split())
    if not name:
        raise ValueError("A project needs a name.")
    if len(name) > MAX_NAME_LENGTH:
        raise ValueError(f"A project's name can be at most {MAX_NAME_LENGTH} characters.")
    clash = db.scalar(select(Project).where(func.lower(Project.name) == name.lower(), Project.id != (except_id or 0)))
    if clash is not None:
        raise ValueError(f"There's already a project called {clash.name}.")
    return name


def create_project(db: Session, name: str) -> Project:
    project = Project(name=_clean_name(db, name))
    db.add(project)
    db.commit()
    try:
        project_folder(db, project.id)  # its folder chosen now, so no other Farmhand's is ever taken for it
        db.commit()
    except storage.StorageUnavailableError:
        db.rollback()  # chosen with its first file instead
    return require_project(db, project.id)


def rename_project(db: Session, project_id: int, name: str) -> Project:
    project = require_project(db, project_id)
    project.name = _clean_name(db, name, except_id=project.id)
    db.commit()
    return require_project(db, project_id)


def delete_project(db: Session, project_id: int) -> None:
    """Delete the project and its own files (rows first, then files, then this Farmhand's record of it, then its folder if
    that's left empty). The models, 3MFs and printers it used stay where they are."""
    project = require_project(db, project_id)
    folder = project.folder
    paths = files_of_project(db, project_id)
    db.delete(project)
    db.commit()
    storage.delete_files(paths)
    storage.delete_files([str(record_path(db, folder))], prune=False)
    storage.tidy_project_folder(folder)


# ---- models from the Models page ----


def add_model(db: Session, project_id: int, source_model_id: int) -> Project:
    """Use a model from Models in the project (already in it: nothing changes)."""
    require_project(db, project_id)
    if db.get(SourceModel, source_model_id) is None:
        raise NotFound("Source model not found")
    if db.get(ProjectSourceModel, (project_id, source_model_id)) is None:
        db.add(ProjectSourceModel(project_id=project_id, source_model_id=source_model_id))
        db.commit()
    return require_project(db, project_id)


def remove_model(db: Session, project_id: int, source_model_id: int) -> Project:
    """Take a model out of the project. The model itself stays in Models."""
    require_project(db, project_id)
    link = db.get(ProjectSourceModel, (project_id, source_model_id))
    if link is not None:
        db.delete(link)
        db.commit()
    return require_project(db, project_id)


def upload_to_models(
    db: Session, project_id: int, filename: str, file_obj, note: str | None = None, component: str | None = None,
) -> Project:
    """An STL uploaded on a project's page and also put in Models: a new model there (in the STL folder), which the
    project then uses (in `component`, if one is given)."""
    require_project(db, project_id)
    check_type(STL, filename)
    name = Path(filename or "").name
    file_type = SourceFileType.obj if name.lower().endswith(".obj") else SourceFileType.stl
    model = source_model_service.create_source_model(db, name=name, file_type=file_type, file_obj=file_obj, note=note)
    add_model(db, project_id, model.id)
    return set_counts(db, project_id, "model", model.id, component=component)


# ---- 3MFs from the rest of Farmhand, and printers ----


def add_bundle(db: Session, project_id: int, bundle_id: int) -> Project:
    """Use a 3MF from the rest of Farmhand in the project. The printer it's for comes into the project too."""
    require_project(db, project_id)
    bundle = db.get(Bundle, bundle_id)
    if bundle is None:
        raise NotFound("Bundle not found")
    if db.get(ProjectBundle, (project_id, bundle_id)) is None:
        db.add(ProjectBundle(project_id=project_id, bundle_id=bundle_id))
        db.commit()
    link_printer(db, project_id, bundle.printer_id)
    return require_project(db, project_id)


def remove_bundle(db: Session, project_id: int, bundle_id: int) -> Project:
    """Take a 3MF out of the project. The 3MF itself stays, and so does its printer in the project."""
    require_project(db, project_id)
    link = db.get(ProjectBundle, (project_id, bundle_id))
    if link is not None:
        db.delete(link)
        db.commit()
    return require_project(db, project_id)


def add_printer(db: Session, project_id: int, printer_id: int) -> Project:
    require_project(db, project_id)
    require_printer_exists(db, printer_id)
    link_printer(db, project_id, printer_id)
    return require_project(db, project_id)


def remove_printer(db: Session, project_id: int, printer_id: int) -> Project:
    """Take a printer out of the project. The printer itself, and the project's 3MFs for it, stay."""
    require_project(db, project_id)
    link = db.get(ProjectPrinter, (project_id, printer_id))
    if link is not None:
        db.delete(link)
        db.commit()
    return require_project(db, project_id)


# ---- how many prints of an STL a project needs and has, and which of its sub-components it's in ----


def clean_component(component: str | None) -> str | None:
    """
    A sub-component's name, kept as its folders are: "Body / Left" or "Body\\Left" is "Body/Left" (one inside
    another). Blank is none. Spaces tidied in each part; at most MAX_COMPONENT_LENGTH characters.
    """
    parts = [" ".join(p.split()) for p in (component or "").replace("\\", "/").split("/")]
    name = "/".join(p for p in parts if p)
    if len(name) > MAX_COMPONENT_LENGTH:
        raise ValueError(f"A sub-component's name can be at most {MAX_COMPONENT_LENGTH} characters.")
    return name or None


def set_counts(db: Session, project_id: int, kind: str, thing_id: int, need=None, have=None, component=KEEP) -> Project:
    """
    How many of a model from Models (kind "model") or of one of the project's own STLs (kind "stl") the project needs
    and has, and the sub-component it's in (None: in none). Only what's given changes.
    """
    require_project(db, project_id)
    if kind == "model":
        row = db.get(ProjectSourceModel, (project_id, thing_id))
        if row is None:
            raise NotFound("That model isn't in this project")
    else:
        row = db.get(ProjectStlFile, thing_id)
        if row is None or row.project_id != project_id:
            raise NotFound("STL file not found")
    if need is not None:
        row.need = clean_need(need)
    if have is not None:
        row.have = clean_have(have)
    if component is not KEEP:
        name = clean_component(component)
        if name is None:
            row.component_row = None
        elif row.component_row is not None:
            row.component_row.component = name
        elif kind == "model":
            row.component_row = ProjectModelComponent(project_id=project_id, source_model_id=thing_id, component=name)
        else:
            row.component_row = ProjectStlFileComponent(stl_file_id=thing_id, component=name)
    db.commit()
    return require_project(db, project_id)


# ---- moving several STLs into one sub-component at once ----

MAX_MOVE = 500  # STLs in one move: a project has far fewer, and the request stays short


def _where(component: str | None) -> str:
    return f"in {component.replace('/', ' / ')}" if component else "at the project's top level"


def _check_move(items: list[dict]) -> None:
    """ValueError unless it's 1 to MAX_MOVE STLs, each a model from Models or one of the project's own."""
    if not items:
        raise ValueError("Pick at least one STL to move.")
    if len(items) > MAX_MOVE:
        raise ValueError(f"At most {MAX_MOVE} STLs can be moved at once.")
    for item in items:
        if item.get("kind") not in ("model", "stl"):
            raise ValueError('Each STL to move is a model from Models ("model") or one of the project\'s own ("stl").')


def _put_in(row, kind: str, project_id: int, thing_id: int, target: str | None) -> None:
    """A model's use in the project (kind "model") or one of its own STLs ("stl") put in that sub-component (None: in
    none)."""
    if target is None:
        row.component_row = None
    elif row.component_row is not None:
        row.component_row.component = target
    elif kind == "model":
        row.component_row = ProjectModelComponent(project_id=project_id, source_model_id=thing_id, component=target)
    else:
        row.component_row = ProjectStlFileComponent(stl_file_id=thing_id, component=target)


def move_stls(db: Session, project_id: int, items: list[dict], component: str | None) -> tuple[Project, list, list]:
    """
    Put several of the project's STLs (models from Models, kind "model", and its own, kind "stl") in one sub-component
    (None: in none, the project's top level). Everything is checked first; then every STL that can go is moved in one
    change. Each that can't is skipped with the reason: not in the project, already there, or another STL of the same
    name is already there (nothing is ever replaced). Only the database changes: an STL's files stay where they are on
    disk (in its own numbered folder), so this is quick even on a slow share. (project, moved, skipped), each of the
    last two [{kind, id, name[, reason]}].
    """
    project = require_project(db, project_id)
    target = clean_component(component)
    _check_move(items)

    uses = {link.source_model_id: link for link in project.model_links}
    own = {f.id: f for f in project.stl_files}
    names = dict(db.execute(select(SourceModel.id, SourceModel.name).where(SourceModel.id.in_(list(uses)))).all())

    def name_of(kind, row):
        """As the page shows it: a model's name, or an own STL's newest version's file name"""
        return names[row.source_model_id] if kind == "model" else (row.versions[0].filename if row.versions else "")

    def key(name):
        """Two STLs clash when their names match without the "ver N" kept files have, in any case"""
        stem, ext = os.path.splitext(name)
        return (without_version(stem) + ext).casefold()

    picked = [(item["kind"], item["id"]) for item in items]
    # what's in the target now stays there: those names are taken
    taken = {
        key(name_of(kind, row)): name_of(kind, row)
        for kind, rows in (("model", uses), ("stl", own))
        for row in rows.values()
        if row.component == target
    }
    moved, skipped, seen = [], [], set()
    for kind, thing_id in picked:
        row = (uses if kind == "model" else own).get(thing_id)
        if (kind, thing_id) in seen:
            continue  # sent twice: once is enough
        seen.add((kind, thing_id))
        if row is None:
            skipped.append({"kind": kind, "id": thing_id, "name": "", "reason": "It isn't in this project any more."})
            continue
        name = name_of(kind, row)
        entry = {"kind": kind, "id": thing_id, "name": name}
        if row.component == target:
            skipped.append({**entry, "reason": f"It's already {_where(target)}."})
            continue
        if key(name) in taken:
            skipped.append({**entry, "reason": f"Another STL called {taken[key(name)]} is already {_where(target)}."})
            continue
        taken[key(name)] = name
        moved.append(entry)
        _put_in(row, kind, project_id, thing_id, target)
    db.commit()
    return require_project(db, project_id), moved, skipped
