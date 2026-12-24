"""A photo retaken on one device while another still has the old one open: nothing of the old picture is saved or drawn
as the new photo, and `picture` tells the app which picture the photo shows."""
import base64
import io
import json
import time

import pytest
from PIL import Image

from backend.routers import common
from backend.services import library as library_module

from .conftest import png, product_photo
from .test_collages import cut as cut_out, state as collage_state
from .test_render_api import batch, export  # noqa: F401 (batch is a fixture)
from .test_replace import _cut_out_photo, _replace, _save, run_all
from .test_safety import assert_error

OLD, NEW = (200, 160), (320, 240)
COVER = {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.1}


def _look(cutout, **more):
    return {"version": 2, "source": {"removeBackground": True, "cutoutRevision": cutout}, "covers": [COVER],
            "background": {"kind": "color", "color": "#ffffff"}, **more}


def _put(client, image, state, base, **more):
    return client.put(f"/api/images/{image}/edit", json={"state": state, "base_revision": base, **more})


def _drawn(client, image, state):
    res = client.post(f"/api/images/{image}/render", json={"state": state, "format": "png"})
    assert res.status_code == 200, res.text
    return Image.open(io.BytesIO(res.content)).size


def _picture(client, image):
    return client.get(f"/api/images/{image}/status").json()["picture"]


@pytest.fixture
def retaken(client, upload, library):
    """The photo, its old cutout, and the answer to the retake. The other device still has the old look."""
    image, cut = _cut_out_photo(client, upload, library)
    return image, cut, _replace(client, image, _save(client, image, _look(cut), 0), NEW).json()


# --- the net: an edit that names the old picture

def test_an_unsent_change_to_the_old_picture_is_not_saved_over_the_retake(client, retaken):
    image, cut, answer = retaken
    # The other device has fetched the newest revision and combines its own change with it
    assert_error(_put(client, image, _look(cut, adjust={"brightness": 0.3}), answer["edit"]["revision"]), 409,
                 "picture_changed")
    assert client.get(f"/api/images/{image}/edit").json()["state"] == answer["edit"]["state"], "the retake's look stays"


def test_the_file_drawn_after_it_shows_the_new_photo(client, library, retaken):
    image, cut, answer = retaken
    _put(client, image, _look(cut, adjust={"brightness": 0.3}), answer["edit"]["revision"])
    run_all(library)
    assert _drawn(client, image, client.get(f"/api/images/{image}/edit").json()["state"]) == NEW


def test_a_file_of_the_old_look_is_refused_not_drawn_from_the_old_cutout(client, retaken):
    image, cut, _ = retaken
    assert_error(client.post(f"/api/images/{image}/render", json={"state": _look(cut), "format": "png"}), 409,
                 "picture_changed")


def test_an_old_repaired_original_is_refused_too(client, upload, library):
    image = upload(png(product_photo(OLD)))
    repaired = library.save_revision("local", image, "inpainted", png(product_photo(OLD)))
    _replace(client, image, 0, NEW)
    state = {"version": 1, "source": {"removeBackground": False, "originalRevision": repaired}}
    assert_error(_put(client, image, state, 0), 409, "picture_changed")


def test_the_new_pictures_own_cutout_is_saved(client, library, retaken):
    image, cut, answer = retaken
    run_all(library)
    new = client.get(f"/api/images/{image}/status").json()["version_revisions"]["nobg"]
    assert new > cut and _put(client, image, _look(new), answer["edit"]["revision"]).status_code == 200


def test_after_the_retakes_undo_the_old_look_works_again_and_the_undone_one_does_not(client, library, retaken):
    image, cut, answer = retaken
    run_all(library)
    new = client.get(f"/api/images/{image}/status").json()["version_revisions"]["nobg"]
    undo = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": answer["edit"]["revision"]})
    assert undo.status_code == 200 and undo.json()["edit"]["state"] == _look(cut)
    revision = _save(client, image, _look(cut, adjust={"brightness": 0.3}), undo.json()["edit"]["revision"])
    assert _drawn(client, image, _look(cut)) == OLD
    assert_error(_put(client, image, _look(new), revision), 409, "picture_changed")


def test_a_retake_whose_undo_has_ended_still_counts(client, library, retaken, monkeypatch):
    image, cut, answer = retaken
    now = time.time()
    monkeypatch.setattr(library_module.time, "time", lambda: now + library_module.REPLACED_KEPT + 60)
    library.cleanup_expired()
    assert_error(_put(client, image, _look(cut), answer["edit"]["revision"]), 409, "picture_changed")


# --- the sign: which picture the photo shows

def test_picture_changes_with_a_retake_and_comes_back_with_its_undo(client, upload, library):
    image, cut = _cut_out_photo(client, upload, library)
    first, revision = _picture(client, image), _save(client, image, _look(cut), 0)
    one = _replace(client, image, revision, NEW).json()
    assert one["picture"] == _picture(client, image) != first
    undo = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": one["edit"]["revision"]}).json()
    assert undo["picture"] == _picture(client, image) == first
    two = _replace(client, image, undo["edit"]["revision"], NEW).json()
    assert two["picture"] not in (first, one["picture"]), "another retake, another picture"


def test_picture_comes_with_the_edit_it_belongs_to(client, retaken):
    image, _, answer = retaken
    got = client.get(f"/api/images/{image}/edit").json()
    assert got["picture"] == answer["picture"] and got["revision"] == answer["edit"]["revision"]
    saved = _put(client, image, got["state"], got["revision"]).json()
    assert saved["picture"] == answer["picture"]


def test_picture_is_in_the_list(client, retaken):
    image, _, answer = retaken
    assert next(p for p in client.get("/api/images").json()["images"] if p["image_id"] == image)["picture"] == answer["picture"]


def test_picture_stays_after_the_time_for_undo(client, library, retaken, monkeypatch):
    image, _, answer = retaken
    now = time.time()
    monkeypatch.setattr(library_module.time, "time", lambda: now + library_module.REPLACED_KEPT + 60)
    library.cleanup_expired()
    assert _picture(client, image) == answer["picture"]


def test_an_app_that_names_the_picture_is_refused_when_only_covers_are_old(client, upload):
    """No cutout in the look, so its revisions say nothing: the old picture's covers would hide the wrong place."""
    image = upload(png(product_photo(OLD)))
    look = {"version": 2, "source": {"removeBackground": False}, "covers": [COVER]}
    first = _picture(client, image)
    answer = _replace(client, image, _save(client, image, look, 0), NEW).json()
    base = answer["edit"]["revision"]
    assert_error(_put(client, image, look, base, picture=first), 409, "picture_changed")
    assert _put(client, image, look, base, picture=answer["picture"]).status_code == 200


def test_a_photo_with_no_saved_edit_keeps_revision_0_so_only_the_picture_tells(client, upload, library):
    image, cut = _cut_out_photo(client, upload, library)
    first = client.get(f"/api/images/{image}/edit").json()
    answer = _replace(client, image, 0, NEW).json()
    now = client.get(f"/api/images/{image}/edit").json()
    assert first["revision"] == now["revision"] == answer["edit"]["revision"] == 0, "no edit_conflict comes to help"
    assert_error(_put(client, image, _look(cut), 0), 409, "picture_changed")
    assert first["picture"] != now["picture"] == answer["picture"]


def test_a_file_of_old_covers_without_a_cutout_is_refused_when_the_app_names_the_picture(client, upload):
    """Such a look names no revision: the old covers would hide the wrong place of the new photo."""
    image = upload(png(product_photo(OLD)))
    first = _picture(client, image)
    now = _replace(client, image, 0, NEW).json()["picture"]
    body = {"state": {"version": 2, "source": {"removeBackground": False}, "covers": [COVER]}, "format": "png"}
    url = f"/api/images/{image}/render"
    assert_error(client.post(url, json={**body, "picture": first}), 409, "picture_changed")
    assert client.post(url, json={**body, "picture": now}).status_code == 200
    assert client.post(url, json=body).status_code == 200, "an app from before it still gets its file"


def test_a_photo_retaken_while_its_file_is_drawn_gives_no_file(client, upload, monkeypatch):
    image = upload(png(product_photo(OLD)))
    real = common.render

    def retake_first(state, sources):
        _replace(client, image, 0, NEW)
        return real(state, sources)
    monkeypatch.setattr(common, "render", retake_first)
    body = {"state": {"version": 2, "source": {"removeBackground": False}, "covers": [COVER]}}
    assert_error(client.post(f"/api/images/{image}/render", json=body), 409, "picture_changed")


# --- the three routes that take a revision by number

def _mask():
    out = io.BytesIO()
    mask = Image.new("L", OLD)
    mask.paste(255, (10, 10, 30, 30))
    mask.save(out, "PNG")
    return base64.b64encode(out.getvalue()).decode()


@pytest.mark.parametrize("route,more", [("inpaint", {"mask": _mask(), "mode": "fill"}), ("enhance", {}),
                                        ("crop", {"x": 0, "y": 0, "width": 50, "height": 50})])
def test_an_edit_of_the_old_pictures_revision_is_refused(client, retaken, route, more):
    image, cut, _ = retaken
    assert_error(client.post(f"/api/{route}", json={"image_id": image, "revision": cut, **more}), 409, "picture_changed")


# --- photos in a batch, by their own routes

def test_a_batch_photo_is_protected_the_same_way(client, batch):  # noqa: F811
    url, (photo, *_) = batch
    edit = f"{url}/photos/{photo}/edit"
    first = client.get(edit).json()["picture"]
    look = _look(1)
    base = client.put(edit, json={"state": look, "base_revision": 0, "picture": first}).json()["revision"]
    answer = _replace(client, photo, base, NEW, f"{url}/photos/{photo}/replace").json()
    now = {"base_revision": answer["edit"]["revision"]}
    assert client.get(edit).json()["picture"] == answer["picture"] != first
    assert_error(client.put(edit, json={"state": look, **now}), 409, "picture_changed")
    assert_error(client.put(edit, json={"state": answer["edit"]["state"], **now, "picture": first}), 409, "picture_changed")
    assert_error(client.post(f"{url}/photos/{photo}/render", json={"state": look}), 409, "picture_changed")


def test_a_zip_leaves_out_an_old_look_saved_before_this_check(client, library, batch):  # noqa: F811
    url, (photo, *_) = batch
    _replace(client, photo, 0, NEW, f"{url}/photos/{photo}/replace")
    run_all(library)
    with library._tx() as db:
        db.execute("REPLACE INTO edits VALUES (?, 1, ?)", (photo, json.dumps(_look(1))))
    body, files = export(client, library, url)
    assert body["skipped"] == [{"photo_id": photo, "reason": "edit_not_drawn"}] and len(files) == 2


# --- a retake in the moment between choosing the files and noting the picture (it runs in another thread)

def _retake_after(monkeypatch, library, name, client, image, base):
    """The library's method `name` answers, and the photo is retaken right after it."""
    real, done = getattr(library, name), []

    def and_retake(*args, **kwargs):
        answer = real(*args, **kwargs)
        if not done:
            done.append(True)
            _replace(client, image, base, NEW)
        return answer
    monkeypatch.setattr(library, name, and_retake)


def test_no_file_when_retaken_right_after_its_sources_were_chosen(client, upload, library, monkeypatch):
    image, cut = _cut_out_photo(client, upload, library)
    _retake_after(monkeypatch, library, "edit_sources", client, image, 0)
    assert_error(client.post(f"/api/images/{image}/render", json={"state": _look(cut)}), 409, "picture_changed")


@pytest.mark.parametrize("route,more", [("inpaint", {"mask": _mask(), "mode": "fill"}), ("enhance", {}),
                                        ("crop", {"x": 0, "y": 0, "width": 50, "height": 50})])
def test_no_edit_when_retaken_right_after_its_input_was_chosen(client, upload, library, monkeypatch, route, more):
    image, _ = _cut_out_photo(client, upload, library)
    _retake_after(monkeypatch, library, "image_path", client, image, 0)
    body = {"image_id": image, "version": "nobg", **more}
    assert_error(client.post(f"/api/{route}", json=body), 409, "picture_changed")


# --- collages, which keep their own copies of a photo and its cutouts

def _collage(client, layout):
    return client.post("/api/collages", json={"state": layout})


def _put_collage(client, url, layout):
    return client.put(url, json={"state": layout, "base_revision": client.get(url).json()["revision"]})


def test_an_open_collage_elsewhere_does_not_bring_the_old_picture_back(client, upload, library):
    image, cut = _cut_out_photo(client, upload, library)
    old = collage_state(image, upload(png(product_photo())), cutouts={image: cut})
    url = f"/api/collages/{_collage(client, old).json()['id']}"
    _replace(client, image, 0, NEW)
    after = client.get(url).json()["state"]
    # The other device takes the newest revision and sends its own collage
    assert_error(_put_collage(client, url, old), 409, "picture_changed")
    assert client.get(url).json()["state"] == after
    assert _put_collage(client, url, after).status_code == 200
    assert_error(_collage(client, old), 409, "picture_changed")


def test_undo_of_a_retake_keeps_working_for_collages(client, upload, library):
    image, cut = _cut_out_photo(client, upload, library)
    other = upload(png(product_photo()))
    old = collage_state(image, other, cutouts={image: cut})
    url = f"/api/collages/{_collage(client, old).json()['id']}"
    _replace(client, image, 0, NEW)
    new = cut_out(client, library, image)
    between = collage_state(image, other, cutouts={image: new})
    made_between = f"/api/collages/{_collage(client, between).json()['id']}"
    assert client.post(f"/api/images/{image}/replace/undo", json={"base_revision": 0}).status_code == 200
    assert _put_collage(client, url, old).status_code == 200, "the earlier picture is shown again"
    assert_error(_put_collage(client, url, between), 409, "picture_changed")
    assert _put_collage(client, made_between, between).status_code == 200, "made from the retaken one: still the seller's"
