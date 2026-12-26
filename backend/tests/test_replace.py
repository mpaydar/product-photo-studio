"""Retake: a new photo in place of one, keeping its look; Undo brings the old one back for 24 hours."""
import io
import json
import threading

from PIL import Image

from backend.errors import ApiError
from backend.services import batch_work, library as library_module

from .conftest import png, product_photo


def run_all(library):
    while batch_work.process_next_photo(library):
        pass


def _cut_out_photo(client, upload, library):
    image = upload(png(product_photo((200, 160))))
    client.post(f"/api/images/{image}/cutout")
    run_all(library)
    status = client.get(f"/api/images/{image}/status").json()
    return image, status["version_revisions"]["nobg"]


EDIT = {"version": 2, "background": {"kind": "color", "color": "#eef0f3"}, "adjust": {"brightness": 0.2},
        "crop": {"x": 0.1, "y": 0.1, "width": 0.5, "height": 0.5}, "orient": {"turn": 90},
        "subject": {"mode": "manual", "x": 0.3, "y": 0.4, "scale": 1.4},
        "brush": [{"mode": "erase", "points": [0.1, 0.1, 0.2, 0.2]}],
        "covers": [{"x": 0.2, "y": 0.2, "width": 0.1, "height": 0.05}, {"x": 0.5, "y": 0.5, "width": 0.1, "height": 0.1}]}


def _save(client, image, state, base):
    res = client.put(f"/api/images/{image}/edit", json={"state": state, "base_revision": base})
    assert res.status_code == 200, res.text
    return res.json()["revision"]


def _replace(client, image, base, size=(320, 240), url=None):
    return client.post(url or f"/api/images/{image}/replace", files={"file": ("new.png", png(product_photo(size)))},
                       data={"base_revision": str(base)})


def _original_size(client, image):
    return Image.open(io.BytesIO(client.get(f"/api/images/{image}").content)).size


def test_a_retake_keeps_the_look_and_drops_what_fitted_the_old_pixels(client, upload, library):
    image, cut = _cut_out_photo(client, upload, library)
    revision = _save(client, image, {**EDIT, "source": {"removeBackground": True, "cutoutRevision": cut}}, 0)
    res = _replace(client, image, revision)
    assert res.status_code == 200, res.text
    body = res.json()
    state = body["edit"]["state"]
    assert body["edit"]["revision"] == revision + 1 and (body["width"], body["height"]) == (320, 240)
    assert body["cutout"] == "queued" and body["covers_dropped"] == 2 and body["undo_until"] > 0
    assert state["background"] == EDIT["background"] and state["adjust"] == EDIT["adjust"], "the look stays"
    assert state["subject"] == {"mode": "fit"}, "a dragged position fitted the old photo"
    assert state["brush"] == [] and state["covers"] == [] and state["version"] == 2
    assert "crop" not in state and "orient" not in state
    assert state["source"] == {"removeBackground": True}, "the new cutout comes from the queue"
    assert _original_size(client, image) == (320, 240)
    assert client.get(f"/api/images/{image}/edit").json()["state"] == state
    assert client.get(f"/api/images/{image}/status").json()["processing"]
    run_all(library)
    status = client.get(f"/api/images/{image}/status").json()
    assert status["version_revisions"]["nobg"] > cut and "replaced" not in status["versions"]


def test_undo_brings_back_the_photo_and_its_edit_exactly(client, upload, library):
    image, cut = _cut_out_photo(client, upload, library)
    old_state = {**EDIT, "source": {"removeBackground": True, "cutoutRevision": cut}}
    revision = _save(client, image, old_state, 0)
    before = library._one("SELECT stored_bytes FROM photos WHERE id = ?", image)["stored_bytes"]
    replaced = _replace(client, image, revision).json()
    run_all(library)
    res = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": replaced["edit"]["revision"]})
    assert res.status_code == 200, res.text
    assert res.json()["edit"]["state"] == old_state and (res.json()["width"], res.json()["height"]) == (200, 160)
    assert _original_size(client, image) == (200, 160)
    assert client.get(f"/api/images/{image}/edit").json()["state"] == old_state
    assert client.get(f"/api/images/{image}/status").json()["processing"] is False
    assert client.get(f"/api/images/{image}/status").json()["version_revisions"]["nobg"] == cut
    new_cutout = library._one("SELECT MAX(number) n FROM revisions WHERE photo_id = ?", image)["n"]
    assert new_cutout > cut
    revision_bytes = library._one("SELECT bytes FROM revisions WHERE photo_id = ? AND number = ?", image,
                                  new_cutout)["bytes"]
    after = library._one("SELECT stored_bytes FROM photos WHERE id = ?", image)["stored_bytes"]
    assert after == before + revision_bytes, "only the new cutout is left over"
    again = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": res.json()["edit"]["revision"]})
    assert again.status_code == 410 and again.json()["error"]["code"] == "replace_expired", "one level only"


def _named(client, image):
    """What the status and the photo list say about the photo's versions: always the same."""
    status = client.get(f"/api/images/{image}/status").json()
    listed = next(p for p in client.get("/api/images").json()["images"] if p["image_id"] == image)
    for key in ("versions", "version_revisions", "edge_check"):
        assert status[key] == listed[key]
    return status


def _undo(client, image, base=0):
    res = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": base})
    assert res.status_code == 200, res.text


def _cutout_size(client, image):
    res = client.get(f"/api/images/{image}", params={"version": "nobg"})
    return Image.open(io.BytesIO(res.content)).size if res.status_code == 200 else None


def test_only_versions_of_the_photo_in_use_are_named(client, upload, library):
    image, cut = _cut_out_photo(client, upload, library)
    revision = _save(client, image, {**EDIT, "source": {"removeBackground": True, "cutoutRevision": cut}}, 0)
    revision = _replace(client, image, revision).json()["edit"]["revision"]
    waiting = _named(client, image)
    assert "nobg" not in waiting["version_revisions"] and waiting["edge_check"] is None and waiting["versions"] == []
    assert _cutout_size(client, image) is None, "not the earlier photo's"
    run_all(library)
    retaken = _named(client, image)["version_revisions"]["nobg"]
    assert retaken > cut and _cutout_size(client, image) == (320, 240)
    _undo(client, image, revision)
    back = _named(client, image)
    assert back["version_revisions"] == {"nobg": cut} and back["edge_check"]["revision"] == cut
    assert _cutout_size(client, image) == (200, 160)
    res = client.get(f"/api/images/{image}", params={"revision": retaken})
    assert res.status_code == 200, "still stored: a waiting ZIP may use it"
    client.post("/api/remove-bg", json={"image_id": image})
    assert _named(client, image)["version_revisions"]["nobg"] > retaken, "a new cutout counts again"


def test_a_photo_without_a_cutout_can_be_cut_out_after_an_undone_retake(client, upload, library):
    image = upload(png(product_photo((200, 160))))
    _replace(client, image, 0)
    client.post(f"/api/images/{image}/cutout")
    run_all(library)
    assert _cutout_size(client, image) == (320, 240)
    _undo(client, image)
    assert _named(client, image)["version_revisions"] == {}
    client.post(f"/api/images/{image}/cutout")
    run_all(library)
    assert _cutout_size(client, image) == (200, 160)


def test_a_second_retake_and_its_undo(client, upload, library):
    image, _ = _cut_out_photo(client, upload, library)
    sizes = ((320, 240), (400, 300))
    for size in sizes:
        _replace(client, image, 0, size)
        client.post(f"/api/images/{image}/cutout")
        run_all(library)
        assert _cutout_size(client, image) == size
    _undo(client, image)
    assert _cutout_size(client, image) == sizes[0]


def test_the_earlier_cutouts_stay_out_when_undo_is_over(client, upload, library, monkeypatch):
    image, _ = _cut_out_photo(client, upload, library)
    _replace(client, image, 0)
    real = library_module.time.time
    monkeypatch.setattr(library_module.time, "time", lambda: real() + 25 * 3600)
    client.get(f"/api/images/{image}/status")  # used, so the photo itself is kept
    library.cleanup_expired()
    assert _named(client, image)["version_revisions"] == {}


def test_a_collage_is_not_offered_the_retaken_cutout_after_undo(client, upload, library):
    from .test_collages import state as collage_state

    image, cut = _cut_out_photo(client, upload, library)
    layout = collage_state(image, upload(png(product_photo())), cutouts={image: cut})
    collage = client.post("/api/collages", json={"state": layout}).json()["id"]
    _replace(client, image, 0)
    client.post(f"/api/images/{image}/cutout")
    run_all(library)

    def ready():
        layers = client.get(f"/api/collages/{collage}").json()
        return layers["layers"][layers["state"]["layers"][0]["id"]]["cutout_ready"]

    assert ready() > cut
    _undo(client, image)
    assert ready() == cut


def test_a_retaken_photo_with_mosaics_can_still_be_saved_and_undone(client, upload, library):
    """A lower version is refused, so a retake and its Undo must keep the version."""
    image = upload(png(product_photo((200, 160))))
    old_state = {**EDIT, "version": 3, "covers": [{**EDIT["covers"][0], "style": "mosaic", "line": 0.02}]}
    kept = _replace(client, image, _save(client, image, old_state, 0)).json()["edit"]
    assert kept["state"]["version"] == 3 and kept["state"]["covers"] == []
    revision = _save(client, image, kept["state"], kept["revision"])
    undone = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": revision}).json()["edit"]
    assert undone["state"] == old_state
    assert _save(client, image, undone["state"], undone["revision"]) > undone["revision"]


def test_a_photo_without_an_edit_or_cutout_is_simply_swapped(client, upload, library):
    image = upload(png(product_photo((200, 160))))
    body = _replace(client, image, 0).json()
    assert body["edit"] == {"revision": 0, "state": None} and body["cutout"] == "none" and body["covers_dropped"] == 0
    assert client.get(f"/api/images/{image}/status").json()["processing"] is False
    assert client.post(f"/api/images/{image}/replace/undo", json={"base_revision": 0}).status_code == 200
    assert _original_size(client, image) == (200, 160)


def test_stale_edits_and_running_cutouts_are_refused(client, upload, library):
    image, cut = _cut_out_photo(client, upload, library)
    revision = _save(client, image, {"version": 1, "source": {"removeBackground": True, "cutoutRevision": cut}}, 0)
    stale = _replace(client, image, revision - 1)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "edit_conflict"
    library._db.execute("UPDATE photos SET state = 'working' WHERE id = ?", (image,))
    busy = _replace(client, image, revision)
    assert busy.status_code == 409 and busy.json()["error"]["code"] == "busy"
    assert _original_size(client, image) == (200, 160), "nothing changed"


def test_undo_ends_after_24_hours_and_the_old_photo_is_deleted(client, upload, library, monkeypatch):
    image = upload(png(product_photo((200, 160))))
    _replace(client, image, 0)
    folder = library._one("SELECT batch_id FROM photos WHERE id = ?", image)["batch_id"]
    assert len(list((library.root / folder).glob(f"{image}-*-was*"))) == 3  # photo, thumbnail and note
    monkeypatch.setattr(library_module.time, "time", lambda real=library_module.time.time: real() + 25 * 3600)
    library.cleanup_expired()
    assert list((library.root / folder).glob(f"{image}-*-was*")) == []
    assert client.post(f"/api/images/{image}/replace/undo", json={"base_revision": 0}).status_code in (404, 410)


def test_a_batch_photo_is_cut_out_again(client, library):
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo((200, 160))))},
                        data={"client_key": "k1"}).json()["id"]
    run_all(library)
    url = f"/api/batches/{batch}/photos/{photo}/replace"
    body = _replace(client, photo, 0, url=url).json()
    assert body["cutout"] == "queued"
    run_all(library)
    listed = next(p for p in client.get(f"/api/batches/{batch}").json()["photos"] if p["id"] == photo)
    assert listed["state"] == "done" and (listed["width"], listed["height"]) == (320, 240)
    assert client.post(f"{url}/undo", json={"base_revision": 0}).status_code == 200


def test_collages_show_the_new_photo_and_undo_puts_them_back(client, upload, library):
    from .test_collages import state as collage_state

    image, cut = _cut_out_photo(client, upload, library)
    other = upload(png(product_photo()))
    layout = collage_state(image, other, cutouts={image: cut})
    layout["layers"][0]["edit"].update(version=2, brush=[{"mode": "erase", "points": [0.1, 0.1, 0.2, 0.2]}],
                                       covers=[{"x": 0.2, "y": 0.2, "width": 0.1, "height": 0.05}])
    layout["layers"][0]["label"] = {"text": "Box", "lines": ["Box"], "corner": "below",
                                    "box": {"x": 0, "y": 0.8, "width": 0.5, "height": 0.2}, "size": 0.1}
    collage = client.post("/api/collages", json={"state": layout}).json()["id"]
    url = f"/api/collages/{collage}"

    body = _replace(client, image, 0).json()
    assert body["collages"] == [{"id": collage, "covers_dropped": 1}]
    after = client.get(url).json()
    layer = after["state"]["layers"][0]
    assert after["revision"] == 2 and layer["edit"]["source"] == {"removeBackground": True}
    assert layer["edit"]["brush"] == [] and layer["edit"]["covers"] == [], "they fitted the old pixels"
    assert layer["label"] == layout["layers"][0]["label"], "the label stays"
    assert after["state"]["layers"][1] == layout["layers"][1], "other photos are untouched"
    copy = Image.open(io.BytesIO(client.get(f"{url}/files/{image}/0").content))
    assert copy.size == (320, 240), "the collage's own copy is the new photo"

    undone = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": 0}).json()
    assert undone["collages"] == [collage]
    back = client.get(url).json()
    assert back["state"]["layers"] == layout["layers"] and back["revision"] == 3
    assert Image.open(io.BytesIO(client.get(f"{url}/files/{image}/0").content)).size == (200, 160)


def _colour(res):
    return Image.open(io.BytesIO(res.content)).convert("RGB").getpixel((5, 5))


def test_a_retake_never_shows_the_old_pixels(client, upload):
    """The original's URL is the same after a retake: phones' previews and browsers must not keep the old one."""
    red, blue = Image.new("RGB", (64, 64), (200, 30, 30)), Image.new("RGB", (64, 64), (20, 40, 220))
    image = upload(png(red))
    url = f"/api/images/{image}"
    first = client.get(url, params={"size": "preview"})
    assert _colour(first)[0] > 150 and first.headers["cache-control"] == "private, no-cache"
    res = client.post(f"{url}/replace", files={"file": ("b.png", png(blue))}, data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    assert _colour(client.get(url, params={"size": "preview"}))[2] > 150, "the preview is made again"
    assert _colour(client.get(url))[2] > 150
    client.post(f"{url}/replace/undo", json={"base_revision": res.json()["edit"]["revision"]})
    assert _colour(client.get(url, params={"size": "preview"}))[0] > 150, "and again after Undo"


def test_a_collage_copy_never_shows_the_old_pixels(client, upload):
    red, blue = Image.new("RGB", (64, 64), (200, 30, 30)), Image.new("RGB", (64, 64), (20, 40, 220))
    image = upload(png(red))
    state = {"version": 1, "output": {"width": 100, "height": 100},
             "layers": [{"id": "a", "photo": {"imageId": image}, "frame": {"x": 0, "y": 0, "width": 1, "height": 1}}]}
    collage = client.post("/api/collages", json={"state": state}).json()["id"]
    copy = f"/api/collages/{collage}/files/{image}/0"
    first = client.get(copy, params={"size": "preview"})
    assert _colour(first)[0] > 150 and first.headers["cache-control"] == "private, no-cache"
    res = client.post(f"/api/images/{image}/replace", files={"file": ("b.png", png(blue))}, data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    assert _colour(client.get(copy, params={"size": "preview"}))[2] > 150
    client.post(f"/api/images/{image}/replace/undo", json={"base_revision": res.json()["edit"]["revision"]})
    assert _colour(client.get(copy, params={"size": "preview"}))[0] > 150


def test_batch_originals_are_checked_each_time(client):
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                        data={"client_key": "a"}).json()["id"]
    url = f"/api/batches/{batch}/photos/{photo}"
    for kind in ("original", "thumb"):
        assert client.get(f"{url}/{kind}").headers["cache-control"] == "private, no-cache"
    assert client.get(f"{url}/original", params={"size": "preview"}).headers["cache-control"] == "private, no-cache"


def test_a_browser_that_has_the_file_gets_304(client, upload):
    url = f"/api/images/{upload(png(product_photo()))}"
    first = client.get(url)
    again = client.get(url, headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304 and not again.content and again.headers["etag"] == first.headers["etag"]
    assert again.headers["cache-control"] == "private, no-cache"
    assert client.get(url, headers={"If-None-Match": '"other"'}).status_code == 200


def test_previews_asked_for_at_once_are_all_answered(client, upload, monkeypatch):
    """Two requests making the same preview used to share one temporary file: the slower got 404."""
    import threading

    from backend.services import batch_work

    real, both = batch_work.make_preview, threading.Barrier(2)

    def in_step(source, target, *size):  # both requests get as far as making it before either finishes
        both.wait(5)
        real(source, target, *size)

    monkeypatch.setattr(batch_work, "make_preview", in_step)
    from backend.routers import common

    monkeypatch.setattr(common, "make_preview", in_step)
    url = f"/api/images/{upload(png(product_photo()))}"
    answers = []
    threads = [threading.Thread(target=lambda: answers.append(client.get(url, params={"size": "preview"}).status_code))
               for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(10)
    assert answers == [200, 200]


def test_a_retake_remakes_the_tile_size_too(client, upload):
    red, blue = Image.new("RGB", (900, 700), (200, 30, 30)), Image.new("RGB", (900, 700), (20, 40, 220))
    image = upload(png(red))
    url = f"/api/images/{image}"
    first = client.get(url, params={"size": "medium"})
    with Image.open(io.BytesIO(first.content)) as img:
        assert img.format == "WEBP" and max(img.size) == 640
    assert _colour(first)[0] > 150 and first.headers["cache-control"] == "private, no-cache"
    res = client.post(f"{url}/replace", files={"file": ("b.png", png(blue))}, data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    assert _colour(client.get(url, params={"size": "medium"}))[2] > 150, "made again from the new photo"


# --- Two devices: B still shows the photo from before the retake (or from one that was undone) and saves its edit

def _with(number, **look):
    """An edit as the app sends it."""
    return {"version": 1, "brush": [], **look,
            "source": {"removeBackground": number is not None, "originalRevision": None, "cutoutRevision": number}}


def _put(client, url, state, base):
    return client.put(f"{url}/edit", json={"state": state, "base_revision": base})


def _nobg(client, image):
    return client.get(f"/api/images/{image}/status").json()["version_revisions"].get("nobg")


def _tap(library, image, number, batch=None):
    """A cutout made by a tap on this one."""
    data = library._path(batch or library._one("SELECT batch_id FROM photos WHERE id = ?", image)["batch_id"], library._one(
        "SELECT file FROM revisions WHERE photo_id = ? AND number = ?", image, number)["file"]).read_bytes()
    return library.save_revision("local", image, "nobg", data, batch, data if batch else None, source="tap", based_on=number)


def _undo_retake(client, image, base):
    res = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": base})
    assert res.status_code == 200, res.text
    return res.json()["edit"]["revision"]


def test_an_old_page_that_joins_after_a_conflict_gets_the_new_cutout(client, upload, library):
    """Arshia's cases 1 and 3: refused, loads the edit, and sends it again with its own, higher number."""
    image, old = _cut_out_photo(client, upload, library)
    url = f"/api/images/{image}"
    base = _save(client, image, _with(old), 0)
    _replace(client, image, base)
    run_all(library)
    new = _nobg(client, image)
    turned = _with(old, orient={"rotate": 90, "flip": False}, version=2,
                   covers=[{"x": 0.2, "y": 0.2, "width": 0.1, "height": 0.05}])
    assert _put(client, url, turned, base).json()["error"]["code"] == "edit_conflict"
    loaded = client.get(f"{url}/edit").json()
    assert "cutoutRevision" not in loaded["state"]["source"]
    res = _put(client, url, turned, loaded["revision"])
    n = loaded["revision"] + 1
    assert res.status_code == 200 and res.json() == {
        "revision": n, "cutout_corrected": {"cutoutRevision": new, "revision": n + 1}}
    stored = client.get(f"{url}/edit").json()
    assert stored == {"revision": n + 1, "state": {**turned, "source": {
        "removeBackground": True, "originalRevision": None, "cutoutRevision": new}}}, "the rest is as it was sent"

    # The old page doesn't know cutout_corrected. Its next save is refused once; after joining, nothing is corrected
    assert _put(client, url, turned, n).json()["error"]["code"] == "edit_conflict"
    assert _put(client, url, {**turned, "source": _with(new)["source"]}, n + 1).json() == {"revision": n + 2}


def test_an_old_page_that_saves_at_once_gets_the_new_cutout(client, upload, library):
    """Arshia's case 2: it loads the edit without a number and fills in the one it remembers. No conflict."""
    image, old = _cut_out_photo(client, upload, library)
    _replace(client, image, _save(client, image, _with(old), 0))
    run_all(library)
    base = client.get(f"/api/images/{image}/edit").json()["revision"]
    res = _put(client, f"/api/images/{image}", _with(old), base).json()
    assert res["cutout_corrected"] == {"cutoutRevision": _nobg(client, image), "revision": base + 2}


def test_no_edit_was_saved_before_the_retake(client, upload, library):
    """Then the retake raises no edit revision, and the old page's first save has nothing to conflict with."""
    image, old = _cut_out_photo(client, upload, library)
    _replace(client, image, 0)
    client.post(f"/api/images/{image}/cutout")  # not queued by itself: no edit says that the background goes
    run_all(library)
    assert _nobg(client, image) > old
    res = _put(client, f"/api/images/{image}", _with(old), 0).json()
    assert res == {"revision": 1, "cutout_corrected": {"cutoutRevision": _nobg(client, image), "revision": 2}}


def test_an_old_number_before_the_new_cutout_is_ready(client, upload, library):
    image, old = _cut_out_photo(client, upload, library)
    base = _replace(client, image, _save(client, image, _with(old), 0)).json()["edit"]["revision"]
    res = _put(client, f"/api/images/{image}", _with(old), base).json()
    assert res["cutout_corrected"] == {"cutoutRevision": None, "revision": base + 2}
    source = client.get(f"/api/images/{image}/edit").json()["state"]["source"]
    assert source == {"removeBackground": True, "originalRevision": None}, "as after the retake itself"


def test_an_undone_tap_of_the_photo_itself_is_never_corrected(client, upload, library):
    image, _ = _cut_out_photo(client, upload, library)
    base = _replace(client, image, 0).json()["edit"]["revision"]
    client.post(f"/api/images/{image}/cutout")
    run_all(library)
    url, first = f"/api/images/{image}", _nobg(client, image)
    tapped = _tap(library, image, first)
    for number in (tapped, first, tapped, first):  # tap, Undo, Redo, Undo
        answer = _put(client, url, _with(number), base).json()
        assert answer == {"revision": base + 1}
        base += 1
    assert _nobg(client, image) == tapped
    assert client.get(f"{url}/edit").json()["state"]["source"]["cutoutRevision"] == first


def test_after_an_undone_retake_its_cutout_becomes_the_stored_one(client, upload, library):
    """B still shows the retake. The edit had an undone tap: the newest cutout would bring that back."""
    image, first = _cut_out_photo(client, upload, library)
    tapped = _tap(library, image, first)
    base = _replace(client, image, _save(client, image, _with(first), 0)).json()["edit"]["revision"]
    run_all(library)
    retaken = _nobg(client, image)
    base = _undo_retake(client, image, _save(client, image, _with(retaken), base))
    assert _nobg(client, image) == tapped
    url = f"/api/images/{image}"
    for _ in range(3):  # joining takes the higher number, so an old page sends it again with every change
        assert _put(client, url, _with(retaken), base - 1).status_code == 409
        res = _put(client, url, _with(retaken), base).json()
        assert res["cutout_corrected"] == {"cutoutRevision": first, "revision": base + 2}
        base += 2
    for number in (tapped, first):  # its own again
        assert "cutout_corrected" not in _put(client, url, _with(number), base).json()
        base += 1


def test_a_version_of_the_other_original_is_removed(client, upload, library):
    image, old = _cut_out_photo(client, upload, library)
    sharper = library.save_revision("local", image, "enhanced", png(product_photo((200, 160))))
    state = _with(old)
    state["source"]["originalRevision"] = sharper
    base = _save(client, image, state, 0)
    base = _replace(client, image, base).json()["edit"]["revision"]
    run_all(library)
    res = _put(client, f"/api/images/{image}", state, base).json()
    new = _nobg(client, image)
    assert res["cutout_corrected"] == {"cutoutRevision": new, "originalRevision": None, "revision": base + 2}
    assert client.get(f"/api/images/{image}/edit").json()["state"]["source"] == {
        "removeBackground": True, "cutoutRevision": new}


def test_a_wrong_number_stored_earlier_is_corrected_when_read(client, upload, library):
    image, old = _cut_out_photo(client, upload, library)
    _replace(client, image, _save(client, image, _with(old), 0))
    run_all(library)
    url = f"/api/images/{image}/edit"
    before = client.get(url).json()["revision"]
    with library._tx() as db:
        db.execute("UPDATE edits SET state = ? WHERE photo_id = ?", (json.dumps(_with(old)), image))
    for _ in range(2):
        assert client.get(url).json() == {"revision": before, "state": _with(_nobg(client, image))}
    assert json.loads(library._edit(image)[1]) == _with(old), "reading saves nothing"


def test_batch_photos_and_their_zip(client, library):
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo((200, 160))))},
                        data={"client_key": "k1"}).json()["id"]
    run_all(library)
    url = f"/api/batches/{batch}/photos/{photo}"
    cutout = lambda: client.get(f"/api/batches/{batch}").json()["photos"][0]["version_revisions"]["nobg"]  # noqa: E731
    old = cutout()
    base = _put(client, url, _with(old), 0).json()["revision"]
    base = _replace(client, photo, base, url=f"{url}/replace").json()["edit"]["revision"]
    run_all(library)
    new = cutout()
    assert _put(client, url, _with(old), base).json() == {
        "revision": base + 1, "cutout_corrected": {"cutoutRevision": new, "revision": base + 2}}
    with library._tx() as db:  # stored by an earlier server
        db.execute("UPDATE edits SET state = ? WHERE photo_id = ?", (json.dumps(_with(old)), photo))
    entry = library._export_edit("local", batch, photo)
    file = library._one("SELECT file FROM revisions WHERE photo_id = ? AND number = ?", photo, new)["file"]
    assert entry["state"] == _with(new) and entry["sources"][0].endswith(file)


def test_two_devices_that_save_at_the_same_moment(client, upload, library):
    """One is stored, the other refused, so that it joins them: whichever comes first, and also if it is corrected."""
    image, old = _cut_out_photo(client, upload, library)
    base = _replace(client, image, _save(client, image, _with(old), 0)).json()["edit"]["revision"]
    run_all(library)
    new, seen = _nobg(client, image), set()
    for turn in range(20):
        a, b = _with(new, adjust={"brightness": 0.01 * turn}), _with(old, adjust={"contrast": 0.01 * turn})
        start, answers = threading.Barrier(2), {}

        def save(name, state):
            start.wait(5)
            try:
                answers[name] = library.save_edit("local", image, state, base)
            except ApiError as exc:
                answers[name] = exc.code

        threads = [threading.Thread(target=save, args=x) for x in (("a", a), ("b", json.loads(json.dumps(b))))]
        [t.start() for t in threads]
        [t.join(10) for t in threads]
        first, second = ("a", "b") if isinstance(answers["a"], dict) else ("b", "a")
        seen.add(first)
        assert answers[second] == "edit_conflict" and isinstance(answers[first], dict)
        stored = client.get(f"/api/images/{image}/edit").json()
        assert stored["state"] == {**(a if first == "a" else b), "source": a["source"]}
        assert stored["revision"] == base + (1 if first == "a" else 2)
        # A device that knows only the outer number of a corrected save can't write over anything either
        assert first == "a" or _put(client, f"/api/images/{image}", a, base + 1).status_code == 409
        base = stored["revision"]
