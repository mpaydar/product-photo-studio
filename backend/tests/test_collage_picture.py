"""Which picture a collage layer's edit was made for (`photo.picture`), against the picture the collage's own copy
shows (`layers[id].picture`): covers made for one picture never land on another."""
import pytest

from backend.services import collages as collages_module
from backend.services import library as library_module
from backend.services import text_read
from backend.services.library import Library

from .conftest import png, product_photo
from .test_collage_finds import collage_file, inked, label, layout, read_all
from .test_collages import cut, state
from .test_replace import _replace
from .test_safety import assert_error
from .test_text_read import LABEL, ocr  # noqa: F401 (a fixture)

COVER = {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.1}


@pytest.fixture
def photos(upload):
    return [upload(png(product_photo()), f"{n}.png") for n in "ab"]


def covered(*images, picture=None, cutouts=None):
    """A collage whose first layer hides something; its edit made for `picture` if given."""
    body = state(*images, cutouts=cutouts)
    body["layers"][0]["edit"].update(version=2, covers=[COVER])
    if picture is not None:
        body["layers"][0]["photo"]["picture"] = picture
    return body


def make(client, body):
    res = client.post("/api/collages", json={"state": body})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def get(client, collage):
    return client.get(f"/api/collages/{collage}").json()


def put(client, collage, body, base):
    return client.put(f"/api/collages/{collage}", json={"state": body, "base_revision": base})


def retake(client, image):
    res = _replace(client, image, 0)
    assert res.status_code == 200, res.text
    return res.json()


def undo(client, image):
    res = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": 0})
    assert res.status_code == 200, res.text
    return res.json()


def test_a_retake_and_its_undo_move_both_numbers(client, photos):
    a, b = photos
    body = covered(a, b, picture=0)
    numbered, plain = make(client, body), make(client, covered(a, b))
    assert get(client, numbered)["state"] == body
    assert {k: v["picture"] for k, v in get(client, numbered)["layers"].items()} == {"l0": 0, "l1": 0}

    new = retake(client, a)
    assert {c["id"]: (c["revision_before"], c["revision"], c["covers_dropped"]) for c in new["collages"]} == {
        numbered: (1, 2, 1), plain: (1, 2, 1)}
    for collage in (numbered, plain):
        now = get(client, collage)
        assert now["revision"] == 2
        layer = now["state"]["layers"][0]
        assert layer["photo"]["picture"] == new["picture"] == now["layers"]["l0"]["picture"] > 0
        assert layer["edit"]["covers"] == [] and "cutoutRevision" not in layer["edit"]["source"]
        assert now["layers"]["l1"]["picture"] == 0 and "picture" not in now["state"]["layers"][1]["photo"]

    back = undo(client, a)
    assert back["collages"] == sorted([numbered, plain])
    assert back["collage_changes"] == [{"id": c, "revision_before": 2, "revision": 3, "picture": 0}
                                       for c in sorted([numbered, plain])]
    assert get(client, numbered)["state"] == body, "exactly as it was"
    assert get(client, plain)["state"] == covered(a, b), "without a number again"
    assert get(client, numbered)["layers"]["l0"]["picture"] == 0


def test_old_covers_are_refused_after_a_retake(client, photos):
    a, b = photos
    old = covered(a, b, picture=0)  # covers only: no cutout tells the server it's old
    collage = make(client, old)
    number = retake(client, a)["picture"]
    before = get(client, collage)
    assert_error(put(client, collage, old, 1), 409, "picture_changed")
    assert_error(put(client, collage, old, 2), 409, "picture_changed")
    assert_error(client.post("/api/collages", json={"state": old}), 409, "picture_changed")
    assert get(client, collage) == before and len(client.get("/api/collages").json()["collages"]) == 1
    assert put(client, collage, covered(a, b, picture=number), 2).status_code == 200


def test_an_app_without_numbers_is_told_of_the_conflict(client, library, photos):
    """It doesn't know picture_changed, so edit_conflict comes first, as before."""
    a, b = photos
    old = covered(a, b, cutouts={a: cut(client, library, a)})
    collage = make(client, old)
    retake(client, a)
    assert_error(put(client, collage, old, 1), 409, "edit_conflict")
    assert_error(put(client, collage, old, 2), 409, "picture_changed")
    old["layers"][1]["photo"]["picture"] = 0  # one number, also another layer's: this app knows the answer
    assert_error(put(client, collage, old, 1), 409, "picture_changed")


def test_a_collage_made_between_a_retake_and_its_undo(client, library, photos):
    """Its copy goes on showing the retaken picture, so its covers go on fitting; the photo's number is another."""
    a, b = photos
    number = retake(client, a)["picture"]
    body = covered(a, b, picture=number)
    collage = make(client, body)
    assert undo(client, a)["collage_changes"] == []
    assert get(client, collage)["layers"]["l0"]["picture"] == number and library.picture(a) == 0
    assert put(client, collage, body, 1).status_code == 200
    assert_error(put(client, collage, covered(a, b, picture=0), 2), 409, "picture_changed")
    assert_error(client.post("/api/collages", json={"state": body}), 409, "picture_changed")  # new: the photo's counts
    cut(client, library, a)
    assert get(client, collage)["layers"]["l0"]["cutout_ready"] is None, "the photo's new cutout is of another picture"


def test_a_layer_added_after_the_retake_does_not_fit_after_the_undo(client, photos):
    a, b = photos
    collage = make(client, covered(a, b, picture=0))
    number = retake(client, a)["picture"]
    body = get(client, collage)["state"]
    added = {**covered(a, picture=number)["layers"][0], "id": "new"}
    body["layers"].append(added)
    assert put(client, collage, body, 2).status_code == 200
    undo(client, a)
    now = get(client, collage)
    assert now["state"]["layers"][2] == added
    assert now["layers"]["new"]["picture"] == 0 != added["photo"]["picture"], "the app sees that it doesn't fit"


def test_two_layers_of_one_photo_are_each_compared(client, photos):
    a, _ = photos
    body = covered(a, a, picture=0)
    collage = make(client, body)
    number = retake(client, a)["picture"]
    now = get(client, collage)
    assert [now["layers"][i]["picture"] for i in ("l0", "l1")] == [number, number]
    now["state"]["layers"][1]["photo"]["picture"] = 0
    assert_error(put(client, collage, now["state"], 2), 409, "picture_changed")


def test_a_photo_that_is_gone_keeps_its_number(client, photos):
    a, b = photos
    body = covered(a, b, picture=retake(client, a)["picture"])
    collage = make(client, body)
    assert client.delete(f"/api/images/{a}", params={"collages": "keep"}).status_code == 200
    library_module.get_library().purge_deleted(everything=True)
    assert get(client, collage)["layers"]["l0"] == {"photo_exists": False, "edit_revision": None, "cutout_ready": None,
                                                    "picture": body["layers"][0]["photo"]["picture"]}
    assert put(client, collage, body, 1).status_code == 200


@pytest.mark.parametrize("wrong", [-1, 1.5, 2.0, "2", True, None])
def test_a_wrong_number_is_refused(client, photos, wrong):
    body = covered(*photos)
    body["layers"][0]["photo"]["picture"] = wrong
    assert_error(client.post("/api/collages", json={"state": body}), 422, "unsupported_edit")


def test_a_removed_photo_leaves_no_number(client, library, photos):
    a, b = photos
    collage = make(client, covered(a, b, picture=0))
    res = client.put(f"/api/collages/{collage}", json={"state": state(b), "base_revision": 1, "purge": [a]})
    assert res.status_code == 200, res.text
    assert library._one("SELECT 1 FROM collage_pictures WHERE collage_id = ? AND image_id = ?", collage, a) is None
    with library._tx() as db:
        db.execute("UPDATE collage_files SET unused_since = 1 WHERE collage_id = ?", (collage,))
    collages_module.Collages(library).cleanup()
    assert library._all("SELECT * FROM collage_pictures") == []


def test_older_collages_get_their_number_at_the_update(client, library, upload, photos):
    a, b = photos
    c = upload(png(product_photo()), "c.png")
    first = make(client, covered(a, b))
    retake(client, a), retake(client, c)
    between = make(client, covered(c, b))
    undo(client, c)
    with library._tx() as db:
        db.execute("DELETE FROM collage_pictures")  # as the version before left it
    number = library.picture(a)
    library.close()
    reopened = Library(library.root)
    try:
        assert reopened.copy_picture(first, a) == number > 0, "swapped by the retake"
        assert reopened.copy_picture(first, b) == 0
        assert reopened.copy_picture(between, c) is None, "it shows the undone picture: not known, so never wrong"
    finally:
        reopened.close()


def test_a_retake_by_the_version_before_does_not_leave_an_old_number(client, library, photos):
    a, b = photos
    collage = make(client, covered(a, b))
    retake(client, a)
    number = library.picture(a)
    with library._tx() as db:  # that version swapped the copy, and knew neither table
        db.execute("DELETE FROM pictures_gone")
        db.execute("UPDATE collage_pictures SET picture = 0")
    library.fill_pictures_gone()
    library.fill_collage_pictures()
    assert library.copy_picture(collage, a) == number and library.copy_picture(collage, b) == 0


def test_undo_of_a_retake_made_before_the_update(client, library, photos, monkeypatch):
    a, b = photos
    collage = make(client, covered(a, b))
    real = library._retake_collages

    def as_before(*args):
        return {cid: {k: v for k, v in saved.items() if k not in ("copy_picture", "pictures")}
                for cid, saved in real(*args).items()}

    monkeypatch.setattr(library, "_retake_collages", as_before)
    retake(client, a)
    assert undo(client, a)["collage_changes"][0]["picture"] is None
    now = get(client, collage)
    assert now["state"] == covered(a, b) and now["layers"]["l0"]["picture"] is None
    assert put(client, collage, covered(a, b, picture=0), 3).status_code == 200, "not known: only revisions are checked"


@pytest.mark.usefixtures("ocr")
def test_the_photos_finds_are_not_put_on_another_picture(client, library, upload, monkeypatch):
    """Made between a retake and its Undo: the earlier picture's serial is somewhere else than in this copy."""
    monkeypatch.setattr(text_read, "read_lines",
                        lambda rgb, turns, stop_when=None: LABEL if inked(rgb) > 200 else [])
    image = upload(png(label()))
    before = make(client, layout(image))
    assert _replace(client, image, 0).status_code == 200
    between = make(client, layout(image))
    undo(client, image)
    revision = get(client, between)["revision"]
    read_all(library)
    assert get(client, before)["state"]["layers"][0]["edit"]["covers"], "its copy is the picture that was read"
    now = get(client, between)
    assert now["revision"] == revision and "covers" not in now["state"]["layers"][0]["edit"]
    collage_file(client, library, between)
    assert "covers" not in get(client, between)["state"]["layers"][0]["edit"]
    plan = collages_module.Collages(library).with_finds(between, now["state"])
    assert plan == now["state"], "nor in its file"


@pytest.mark.parametrize("kind", ["layout", "group"])
def test_the_number_changes_nothing_in_the_file(client, library, photos, kind):
    body = {**covered(*photos, cutouts={photos[0]: cut(client, library, photos[0])}), "kind": kind}
    plain = make(client, body)
    for layer in body["layers"]:
        layer["photo"]["picture"] = 0
    numbered = make(client, body)
    assert get(client, numbered)["state"] == body
    assert (collage_file(client, library, numbered) == collage_file(client, library, plain)).all()
