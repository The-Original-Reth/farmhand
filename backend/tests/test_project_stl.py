from __future__ import annotations

import io

from app import storage
from .factories import stl_bytes as _stl_bytes


def _project(api, name="Keychains"):
    return api.post("/projects", json={"name": name}).json()["id"]


def _model(api, name="Frog.stl"):
    return api.post("/source-models", data={"name": name, "file_type": "STL"}).json()["id"]


def _upload(api, pid, in_models, name="Frog.stl", data=None, note=None, component=None):
    fields = {"in_models": "true" if in_models else "false"}
    if note:
        fields["note"] = note
    if component is not None:
        fields["component"] = component
    return api.post(f"/projects/{pid}/stl", files={"file": (name, io.BytesIO(data or _stl_bytes()))}, data=fields)


# ------------------------------------------------------------------ models from the Models page


def test_a_model_from_models_is_added_and_taken_out(api):
    pid = _project(api)
    frog, shark = _model(api, "Frog.stl"), _model(api, "Shark.stl")
    assert api.put(f"/projects/{pid}/source-models/{frog}").json()["source_model_ids"] == [frog]
    assert api.put(f"/projects/{pid}/source-models/{shark}").json()["source_model_ids"] == [frog, shark]
    assert api.put(f"/projects/{pid}/source-models/{frog}").json()["source_model_ids"] == [frog, shark]  # once only
    assert api.put(f"/projects/{pid}/source-models/999").status_code == 404

    assert api.delete(f"/projects/{pid}/source-models/{frog}").json()["source_model_ids"] == [shark]
    assert api.get(f"/source-models/{frog}").status_code == 200  # the model itself stays


def test_a_model_used_by_a_project_stays_when_the_project_goes_and_leaves_it_when_deleted(api):
    a, b = _project(api, "A"), _project(api, "B")
    frog = _model(api)
    api.put(f"/projects/{a}/source-models/{frog}").raise_for_status()
    api.put(f"/projects/{b}/source-models/{frog}").raise_for_status()

    api.delete(f"/projects/{a}", params={"confirm": "true"}).raise_for_status()
    assert api.get(f"/source-models/{frog}").status_code == 200

    api.delete(f"/source-models/{frog}", params={"confirm": "true"}).raise_for_status()
    assert api.get(f"/projects/{b}").json()["source_model_ids"] == []


# ------------------------------------------------------------------ uploading on the project's page


def test_an_upload_also_put_in_models_becomes_a_model_the_project_uses(api):
    pid = _project(api)
    r = _upload(api, pid, in_models=True, name="Frog.stl", note="from the designer")
    assert r.status_code == 201
    p = r.json()
    assert p["stl_files"] == [] and len(p["source_model_ids"]) == 1
    model = api.get(f"/source-models/{p['source_model_ids'][0]}").json()
    assert model["name"] == "Frog.stl" and model["file_type"] == "STL"
    assert storage.is_inside(model["versions"][0]["file_path"], storage.effective_root("stl"))  # in the STL folder


def test_an_upload_kept_in_the_project_is_its_own_with_versions_and_a_preview(api):
    pid = _project(api)
    r = _upload(api, pid, in_models=False, name="Bracket.stl", note="first try")
    assert r.status_code == 201
    p = r.json()
    assert p["source_model_ids"] == []
    stl = p["stl_files"][0]
    assert stl["name"] == "Bracket ver 1.stl" and stl["versions"][0]["has_preview"]
    assert api.get("/source-models").json() == []  # not in Models

    r = api.post(f"/projects/{pid}/stl/{stl['id']}/versions", files={"file": ("Bracket ver 1.stl", io.BytesIO(_stl_bytes(20)))})
    assert r.status_code == 201
    assert [v["version"] for v in r.json()["stl_files"][0]["versions"]] == [2, 1]
    root = storage.effective_root("project")
    assert (root / str(pid) / "stl" / str(stl["id"]) / "v2" / "Bracket ver 2.stl").is_file()

    r = api.get(f"/projects/{pid}/stl/{stl['id']}/versions/2/preview")
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert api.get(f"/projects/{pid}/stl/{stl['id']}/versions/1/download").content == _stl_bytes()

    r = api.delete(f"/projects/{pid}/stl/{stl['id']}", params={"confirm": "true"})
    assert r.json()["stl_files"] == []
    assert not (root / str(pid) / "stl" / str(stl["id"])).exists()


def test_only_stl_or_obj_files_are_taken_and_the_choice_must_be_made(api):
    pid = _project(api)
    r = _upload(api, pid, in_models=False, name="Bracket.step", data=b"ISO-10303-21;")
    assert r.status_code == 422 and ".stl or .obj" in r.json()["detail"]
    assert _upload(api, pid, in_models=True, name="Bracket.3mf", data=b"PK").status_code == 422
    assert api.get("/source-models").json() == []
    obj = _upload(api, pid, in_models=False, name="Part.obj", data=b"v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n").json()
    assert obj["stl_files"][0]["name"] == "Part ver 1.obj"
    # in_models has to be said
    r = api.post(f"/projects/{pid}/stl", files={"file": ("Frog.stl", io.BytesIO(_stl_bytes()))})
    assert r.status_code == 422


def test_deleting_a_project_deletes_its_own_stls_but_not_its_models(api):
    pid = _project(api)
    _upload(api, pid, in_models=False)
    _upload(api, pid, in_models=True, name="Shark.stl")
    model_id = api.get(f"/projects/{pid}").json()["source_model_ids"][0]
    folder = storage.effective_root("project") / str(pid)
    assert folder.is_dir()
    api.delete(f"/projects/{pid}", params={"confirm": "true"}).raise_for_status()
    assert not folder.exists()
    assert api.get(f"/source-models/{model_id}").status_code == 200


# ------------------------------------------------------------------ how many: have / need


def test_an_stl_in_a_project_has_how_many_it_needs_and_has(api):
    pid = _project(api)
    frog = _model(api)
    p = api.put(f"/projects/{pid}/source-models/{frog}").json()
    assert p["source_models"] == [{"id": frog, "need": 1, "have": 0, "component": None}]  # 1 needed, none yet
    p = api.patch(f"/projects/{pid}/source-models/{frog}", json={"need": 24, "have": 6}).json()
    assert p["source_models"] == [{"id": frog, "need": 24, "have": 6, "component": None}]
    p = api.patch(f"/projects/{pid}/source-models/{frog}", json={"have": 24}).json()
    assert p["source_models"][0] == {"id": frog, "need": 24, "have": 24, "component": None}  # only what was sent changed

    own = _upload(api, pid, in_models=False).json()["stl_files"][0]
    assert own["need"] == 1 and own["have"] == 0
    p = api.patch(f"/projects/{pid}/stl/{own['id']}", json={"need": 10, "have": 2}).json()
    assert (p["stl_files"][0]["need"], p["stl_files"][0]["have"]) == (10, 2)

    assert api.patch(f"/projects/{pid}/source-models/{frog}", json={"need": 0}).status_code == 422
    assert api.patch(f"/projects/{pid}/stl/{own['id']}", json={"have": -1}).status_code == 422
    assert api.patch(f"/projects/{pid}/source-models/999", json={"need": 2}).status_code == 404
    other = _project(api, "Other")
    assert api.patch(f"/projects/{other}/stl/{own['id']}", json={"need": 2}).status_code == 404


# ------------------------------------------------------------------ sub-components


def test_an_stl_uploaded_from_a_subfolder_goes_in_that_sub_component(api):
    pid = _project(api)
    own = _upload(api, pid, in_models=False, name="Fin.stl", component=" Body \\ Fins ").json()["stl_files"][0]
    assert own["component"] == "Body/Fins"  # one inside another, however the folders were written
    p = _upload(api, pid, in_models=True, name="Tail.stl", component="Body").json()
    assert p["source_models"][0]["component"] == "Body"  # put in Models too: the project's use of it is in Body
    p = _upload(api, pid, in_models=False, name="Loose.stl", component="  /  ").json()
    assert p["stl_files"][1]["component"] is None  # straight in the folder picked: in none

    r = _upload(api, pid, in_models=False, name="Long.stl", component="x" * 201)
    assert r.status_code == 422 and len(api.get(f"/projects/{pid}").json()["stl_files"]) == 2  # refused, nothing saved


def test_an_stl_is_moved_between_sub_components(api):
    pid = _project(api)
    own = _upload(api, pid, in_models=False, name="Fin.stl").json()["stl_files"][0]
    frog = _model(api)
    api.put(f"/projects/{pid}/source-models/{frog}").raise_for_status()

    p = api.patch(f"/projects/{pid}/stl/{own['id']}", json={"component": "Fins"}).json()
    assert p["stl_files"][0]["component"] == "Fins"
    p = api.patch(f"/projects/{pid}/stl/{own['id']}", json={"component": "Body/Fins", "have": 3}).json()
    assert (p["stl_files"][0]["component"], p["stl_files"][0]["have"]) == ("Body/Fins", 3)
    p = api.patch(f"/projects/{pid}/stl/{own['id']}", json={"need": 5}).json()
    assert p["stl_files"][0]["component"] == "Body/Fins"  # not sent: stays
    p = api.patch(f"/projects/{pid}/stl/{own['id']}", json={"component": None}).json()
    assert p["stl_files"][0]["component"] is None  # taken out of it

    p = api.patch(f"/projects/{pid}/source-models/{frog}", json={"component": "Body"}).json()
    assert p["source_models"][0]["component"] == "Body"
    p = api.patch(f"/projects/{pid}/source-models/{frog}", json={"component": ""}).json()
    assert p["source_models"][0]["component"] is None


def test_a_sub_component_goes_with_its_stl(api):
    pid = _project(api)
    own = _upload(api, pid, in_models=False, name="Fin.stl", component="Fins").json()["stl_files"][0]
    frog = _model(api)
    api.put(f"/projects/{pid}/source-models/{frog}").raise_for_status()
    api.patch(f"/projects/{pid}/source-models/{frog}", json={"component": "Body"}).raise_for_status()

    api.delete(f"/projects/{pid}/stl/{own['id']}", params={"confirm": "true"}).raise_for_status()
    api.delete(f"/projects/{pid}/source-models/{frog}").raise_for_status()
    p = api.put(f"/projects/{pid}/source-models/{frog}").json()
    assert p["source_models"][0]["component"] is None  # put back in: starts in none

    api.patch(f"/projects/{pid}/source-models/{frog}", json={"component": "Body"}).raise_for_status()
    api.delete(f"/source-models/{frog}", params={"confirm": "true"}).raise_for_status()
    other = _upload(api, pid, in_models=False, name="Gill.stl", component="Head").json()
    api.delete(f"/projects/{pid}", params={"confirm": "true"}).raise_for_status()
    assert other["stl_files"][0]["component"] == "Head"


# ------------------------------------------------------------------ moving several STLs at once


def _move(api, pid, items, component):
    return api.post(f"/projects/{pid}/stl/move", json={"items": items, "component": component})


def test_several_stls_are_moved_into_a_sub_component_at_once(api, monkeypatch):
    pid = _project(api)
    fin = _upload(api, pid, in_models=False, name="Fin.stl").json()["stl_files"][0]["id"]
    tail = _upload(api, pid, in_models=False, name="Tail.stl", component="Body").json()["stl_files"][1]["id"]
    frog = _model(api, "Frog.stl")
    api.put(f"/projects/{pid}/source-models/{frog}").raise_for_status()
    paths_before = {v["filename"] for f in api.get(f"/projects/{pid}").json()["stl_files"] for v in f["versions"]}

    # no file is opened, copied or renamed: only the database changes (quick on a slow share)
    touched = []
    for name in ("move_file", "save_upload", "copy_verified", "delete_files"):
        monkeypatch.setattr(storage, name, lambda *a, _n=name, **k: touched.append(_n))
    r = _move(api, pid, [{"kind": "stl", "id": fin}, {"kind": "stl", "id": tail}, {"kind": "model", "id": frog}], " Body / Fins ")
    assert r.status_code == 200
    body = r.json()
    assert [(m["kind"], m["name"]) for m in body["moved"]] == [("stl", "Fin ver 1.stl"), ("stl", "Tail ver 1.stl"), ("model", "Frog.stl")]
    assert body["skipped"] == []
    p = body["project"]
    assert {f["component"] for f in p["stl_files"]} == {"Body/Fins"}
    assert p["source_models"][0]["component"] == "Body/Fins"
    assert {v["filename"] for f in p["stl_files"] for v in f["versions"]} == paths_before
    assert touched == []

    # and back to the project's top level
    p = _move(api, pid, [{"kind": "stl", "id": fin}, {"kind": "model", "id": frog}], None).json()["project"]
    assert [f["component"] for f in p["stl_files"]] == [None, "Body/Fins"]
    assert p["source_models"][0]["component"] is None


def test_a_move_skips_and_says_what_is_already_there_or_would_clash(api):
    pid = _project(api)
    _upload(api, pid, in_models=False, name="Fin.stl", component="Fins")  # already in Fins
    there = api.get(f"/projects/{pid}").json()["stl_files"][0]["id"]
    clash = _upload(api, pid, in_models=False, name="FIN.stl").json()["stl_files"][1]["id"]  # same name, other case
    a = _upload(api, pid, in_models=False, name="Wing.stl").json()["stl_files"][2]["id"]
    b = _upload(api, pid, in_models=False, name="Wing.stl", component="Spare").json()["stl_files"][3]["id"]
    ok = _upload(api, pid, in_models=False, name="Nose.stl").json()["stl_files"][4]["id"]

    items = [{"kind": "stl", "id": i} for i in (there, clash, a, b, ok)]
    body = _move(api, pid, items, "Fins").json()
    assert [m["id"] for m in body["moved"]] == [a, ok]
    reasons = {s["id"]: s["reason"] for s in body["skipped"]}
    assert reasons[there] == "It's already in Fins."
    assert reasons[clash] == "Another STL called Fin ver 1.stl is already in Fins."
    assert reasons[b] == "Another STL called Wing ver 1.stl is already in Fins."  # two picked of one name: the first goes
    comps = {f["id"]: f["component"] for f in body["project"]["stl_files"]}
    assert comps == {there: "Fins", clash: None, a: "Fins", b: "Spare", ok: "Fins"}  # nothing replaced

    body = _move(api, pid, [{"kind": "stl", "id": a}], "")  # top level: Wing is fine there now
    assert body.json()["moved"][0]["id"] == a


def test_a_move_reports_an_stl_that_is_gone_and_moves_the_rest(api):
    pid, other = _project(api), _project(api, "Other")
    keep = _upload(api, pid, in_models=False, name="Fin.stl").json()["stl_files"][0]["id"]
    gone = _upload(api, pid, in_models=False, name="Tail.stl").json()["stl_files"][1]["id"]
    elsewhere = _upload(api, other, in_models=False, name="Other.stl").json()["stl_files"][0]["id"]
    api.delete(f"/projects/{pid}/stl/{gone}", params={"confirm": "true"}).raise_for_status()
    frog = _model(api)  # in Models, but not used by this project

    items = [{"kind": "stl", "id": keep}, {"kind": "stl", "id": gone}, {"kind": "stl", "id": elsewhere}, {"kind": "model", "id": frog}]
    body = _move(api, pid, items, "Fins").json()
    assert [m["id"] for m in body["moved"]] == [keep]
    assert [(s["id"], s["reason"]) for s in body["skipped"]] == [
        (gone, "It isn't in this project any more."),
        (elsewhere, "It isn't in this project any more."),
        (frog, "It isn't in this project any more."),
    ]
    assert api.get(f"/projects/{other}").json()["stl_files"][0]["component"] is None  # another project's: untouched


def test_a_move_is_checked_before_anything_changes(api):
    pid = _project(api)
    fin = _upload(api, pid, in_models=False, name="Fin.stl").json()["stl_files"][0]["id"]
    assert _move(api, pid, [], "Fins").status_code == 422
    assert _move(api, pid, [{"kind": "stl", "id": fin}], "x" * 201).status_code == 422
    assert _move(api, pid, [{"kind": "cad", "id": fin}], "Fins").status_code == 422
    assert _move(api, pid, [{"kind": "stl", "id": fin}] * 501, "Fins").status_code == 422
    assert _move(api, 999, [{"kind": "stl", "id": fin}], "Fins").status_code == 404
    assert api.get(f"/projects/{pid}").json()["stl_files"][0]["component"] is None
