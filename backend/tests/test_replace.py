"""Retake: a new photo in place of one, keeping its look; Undo brings the old one back for 24 hours."""
import io

from PIL import Image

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
