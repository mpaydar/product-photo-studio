"""Which picture a collage layer's edit was made for (`photo.picture`), against the picture the collage's own copy
shows (`layers[id].picture`): covers made for one picture never land on another."""
import io
import time

import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, model_process, text_read
from backend.services import collages as collages_module
from backend.services import library as library_module
from backend.services.library import Library

from .conftest import png, product_photo
from .test_collage_finds import blank, collage_file, inked, label, layout, read_all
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


# --- the text read of a copy that shows another picture than its photo


@pytest.fixture
def reads(ocr, monkeypatch):  # noqa: F811
    """The reader finds the serial only where it is drawn. Each read's size and turned reads are noted."""
    made = []

    def read_lines(rgb, turns, stop_when=None):
        made.append(turns)
        return [LABEL[2]] if inked(rgb) > 200 else []  # the serial alone, read well: nothing to check
    monkeypatch.setattr(text_read, "read_lines", read_lines)
    return made


def retake_as(client, image, picture):
    res = client.post(f"/api/images/{image}/replace", files={"file": ("new.png", png(picture))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text


def between(client, upload, first, second):
    """A collage made between a retake and its Undo: it goes on showing `second`, its photo shows `first`."""
    image = upload(png(first))
    retake_as(client, image, second)
    collage = make(client, layout(image))
    undo(client, image)
    return image, collage


def the_file(client, library, collage):
    """The finished file's pixels, and what its status says to check."""
    pixels = collage_file(client, library, collage)
    row = library._one("SELECT id FROM exports WHERE batch_id = ? ORDER BY created DESC LIMIT 1", collage)
    return pixels, client.get(f"/api/collages/{collage}/exports/{row['id']}").json()["unchecked"]


def covers(client, collage):
    return get(client, collage)["state"]["layers"][0]["edit"].get("covers", [])


def test_the_photos_finds_are_not_put_on_another_picture(client, library, upload, reads):
    """The earlier picture's serial is somewhere else than in this copy."""
    image = upload(png(label()))
    before = make(client, layout(image))
    retake_as(client, image, blank())
    other = make(client, layout(image))
    undo(client, image)
    read_all(library)
    assert covers(client, before), "its copy is the picture that was read"
    assert covers(client, other) == [] and get(client, other)["revision"] == 1
    assert the_file(client, library, other)[1] == []
    assert covers(client, other) == [] and get(client, other)["revision"] == 1


def test_a_picture_never_read_is_read_from_the_collages_copy(client, library, upload, reads):
    """Retake, a collage at once, Undo before the read ran, then the file: its serial was readable."""
    image, collage = between(client, upload, blank(), label())
    read_all(library)
    reads.clear()
    pixels, unchecked = the_file(client, library, collage)
    assert inked(pixels) == 0 and unchecked == [] and reads == [True], "with the turned reads"
    assert covers(client, collage) and get(client, collage)["revision"] == 2, "in the saved collage too"
    pixels, _ = the_file(client, library, collage)
    assert inked(pixels) == 0 and reads == [True] and get(client, collage)["revision"] == 2, "read once"
    assert client.get(f"/api/images/{image}/text").json()["cover"] == [], "never on the photo itself"


def test_a_cover_taken_off_stays_off_and_a_new_layer_gets_it(client, library, upload, reads):
    _, collage = between(client, upload, blank(), label())
    the_file(client, library, collage)
    now = get(client, collage)
    bare = now["state"]
    bare["layers"][0]["edit"]["covers"] = []
    assert put(client, collage, bare, now["revision"]).status_code == 200
    assert inked(the_file(client, library, collage)[0]) > 0 and covers(client, collage) == []
    bare["layers"].append({**bare["layers"][0], "id": "l9"})
    assert put(client, collage, bare, now["revision"] + 1).status_code == 200
    the_file(client, library, collage)
    first, second = get(client, collage)["state"]["layers"]
    assert first["edit"]["covers"] == [] and second["edit"]["covers"]


def test_two_files_asked_for_before_the_read_are_both_covered(client, library, upload, reads):
    _, collage = between(client, upload, blank(), label())
    ids = [client.post(f"/api/collages/{collage}/exports", json={"format": "png"}).json()["id"] for _ in range(2)]
    for _ in ids:
        assert batch_work.build_next_export(library)
    for file in ids:
        body = client.get(f"/api/collages/{collage}/exports/{file}/download").content
        assert inked(np.array(Image.open(io.BytesIO(body)).convert("RGB"))) == 0
    assert reads == [True]


@pytest.mark.parametrize("fails", ["error", "slow", "memory"])
def test_a_read_that_fails_makes_the_file_and_says_please_check(client, library, upload, reads, monkeypatch, fails):
    image, collage = between(client, upload, blank(), label())
    works = text_read.read_lines

    def read_lines(rgb, turns, stop_when=None):
        if fails == "slow":
            stops.append(stop_when())
            clock[0] += 1000
            stops.append(stop_when())
            raise model_process.Stopped
        raise model_process.LowMemory() if fails == "memory" else RuntimeError("broken")
    clock, stops = [time.monotonic()], []
    with monkeypatch.context() as m:
        m.setattr(text_read, "read_lines", read_lines)
        m.setattr(batch_work.time, "monotonic", lambda: clock[0])
        assert the_file(client, library, collage)[1] == [image]
    assert stops == ([False, True] if fails == "slow" else [])
    assert covers(client, collage) == []
    monkeypatch.setattr(text_read, "read_lines", works)
    pixels, unchecked = the_file(client, library, collage)
    assert inked(pixels) == 0 and unchecked == [], "read with the next file"


def test_print_it_could_not_read_well_says_please_check_each_time(client, library, upload, reads, monkeypatch):
    image, collage = between(client, upload, blank(), label())
    real = text_read.analyse
    monkeypatch.setattr(text_read, "analyse", lambda *args: (
        {**real(*args)[0], "unread": [{"box": [0, 0, 9, 9], "lines": 3}]}, []))
    assert the_file(client, library, collage)[1] == [image]
    assert the_file(client, library, collage)[1] == [image] and reads == [True]


def test_a_read_made_before_the_undo_is_kept_for_the_copy(client, library, upload, reads):
    """Also what the seller showed on the photo then: it isn't covered again."""
    for shown in (False, True):
        image = upload(png(blank()))
        retake_as(client, image, label())
        read_all(library)
        if shown:
            ids = [c["id"] for c in client.get(f"/api/images/{image}/text").json()["cover"]]
            client.post(f"/api/images/{image}/text/shown", json={"ids": ids})
        collage = make(client, layout(image))
        undo(client, image)
        read_all(library)
        reads.clear()
        pixels, unchecked = the_file(client, library, collage)
        assert (inked(pixels) > 0) == shown and unchecked == [] and reads == []


def test_a_copy_nobody_knows_the_picture_of_is_read_itself(client, library, upload, reads):
    """Made between a retake and its Undo before the server kept that number."""
    _, collage = between(client, upload, blank(), label())
    with library._tx() as db:
        db.execute("UPDATE collage_pictures SET picture = NULL WHERE collage_id = ?", (collage,))
    read_all(library)
    assert inked(the_file(client, library, collage)[0]) == 0


@pytest.mark.parametrize("how", ["single", "batch", "one of an item"])
@pytest.mark.parametrize("read", [False, True])
def test_a_photo_deleted_before_it_was_read_says_please_check(client, library, upload, reads, monkeypatch, how, read):
    """Only if it was never read; nothing is read or covered then, and other photos aren't named."""
    other = upload(png(blank()), "other.png")
    read_all(library)
    if how == "batch":
        batch = client.post("/api/batches", json={}).json()["id"]
        image = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(label()))},
                            data={"client_key": "a"}).json()["id"]
    elif how == "single":
        image = upload(png(label()))
    else:
        monkeypatch.setenv("STUDIO_ITEMS", "1")
        sent = [("files", (f"{n}.png", png(label()))) for n in "ab"]
        image = client.post("/api/upload", files=sent, data={"one_item": "true"}).json()["images"][0]["image_id"]
    body = layout(image)
    body["layers"] += [{**layer, "id": "l9"} for layer in layout(other)["layers"]]
    if how == "batch":
        body["layers"][0]["photo"]["batchId"] = batch
    collage = make(client, body)
    if read:
        read_all(library)
    url = f"/api/batches/{batch}/photos/{image}" if how == "batch" else f"/api/images/{image}"
    before = covers(client, collage)
    assert client.delete(f"{url}?collages=keep").status_code in (200, 204)
    library.purge_deleted(everything=True)
    assert library._one("SELECT 1 FROM photos WHERE id = ?", image) is None
    read_all(library)
    reads.clear()
    for _ in range(2):
        assert the_file(client, library, collage)[1] == ([] if read else [image])
    assert reads == [] and covers(client, collage) == before


def delete_for_good(client, library, image):
    assert client.delete(f"/api/images/{image}?collages=keep").status_code == 200
    library.purge_deleted(everything=True)
    assert library._one("SELECT 1 FROM photos WHERE id = ?", image) is None


def test_covers_known_when_a_photo_is_deleted_join_the_collage_that_never_got_them(client, library, upload, reads, monkeypatch):
    image = upload(png(label()))
    collage = make(client, layout(image))
    with monkeypatch.context() as m:  # read by a version that didn't put its finds into collages
        m.setattr(library, "_cover_collage_layers", lambda *args: None)
        read_all(library)
    assert covers(client, collage) == []
    delete_for_good(client, library, image)
    now = get(client, collage)
    assert covers(client, collage) and now["revision"] == 2
    pixels, unchecked = the_file(client, library, collage)
    assert inked(pixels) == 0 and unchecked == [] and get(client, collage)["revision"] == 2
    now["state"]["layers"][0]["edit"]["covers"] = []
    assert put(client, collage, now["state"], 2).status_code == 200
    assert inked(the_file(client, library, collage)[0]) > 0 and covers(client, collage) == [], "taken off later"


@pytest.mark.parametrize("reported", [True, False])
def test_a_cover_the_seller_took_off_is_not_put_back_when_the_photo_is_deleted(client, library, upload, reads, reported):
    """Without the app's report (an older app, or offline) nobody can tell why it's missing: please check."""
    image = upload(png(label()))
    collage = make(client, layout(image))
    read_all(library)
    now = get(client, collage)
    assert covers(client, collage)
    now["state"]["layers"][0]["edit"]["covers"] = []
    assert put(client, collage, now["state"], now["revision"]).status_code == 200
    if reported:
        ids = [c["id"] for c in client.get(f"/api/images/{image}/text").json()["cover"]]
        client.post(f"/api/images/{image}/text/shown", json={"ids": ids})
    delete_for_good(client, library, image)
    pixels, unchecked = the_file(client, library, collage)
    assert inked(pixels) > 0 and covers(client, collage) == [] and unchecked == ([] if reported else [image])


def test_covers_kept_at_an_undo_join_when_the_photo_is_deleted_before_any_file(client, library, upload, reads, monkeypatch):
    image = upload(png(blank()))
    retake_as(client, image, label())
    read_all(library)
    collage = make(client, layout(image))
    undo(client, image)
    assert covers(client, collage) == []
    delete_for_good(client, library, image)
    assert covers(client, collage)
    pixels, unchecked = the_file(client, library, collage)
    assert inked(pixels) == 0 and unchecked == []


def test_a_photo_deleted_by_an_older_version_is_not_named(client, library, upload, reads):
    image = upload(png(label()))
    collage = make(client, layout(image))
    with library._tx() as db:
        db.execute("DELETE FROM photos WHERE id = ?", (image,))
    assert the_file(client, library, collage)[1] == []


def test_without_ocr_such_a_file_is_made_as_before(client, library, upload):
    _, collage = between(client, upload, blank(), label())
    assert the_file(client, library, collage)[1] == []


@pytest.mark.parametrize("kind", ["layout", "group"])
def test_the_number_changes_nothing_in_the_file(client, library, photos, kind):
    body = {**covered(*photos, cutouts={photos[0]: cut(client, library, photos[0])}), "kind": kind}
    plain = make(client, body)
    for layer in body["layers"]:
        layer["photo"]["picture"] = 0
    numbered = make(client, body)
    assert get(client, numbered)["state"] == body
    assert (collage_file(client, library, numbered) == collage_file(client, library, plain)).all()
