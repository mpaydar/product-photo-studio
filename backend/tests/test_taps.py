"""Tap to choose. The model is a stand-in (discs around the tap); the rules are tested on drawn masks."""
import base64
import io

import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, library as library_module, model_process, taps as taps_module
from backend.services.taps import choose, covered

from .conftest import png, product_photo
from .test_safety import assert_error


@pytest.fixture
def photo(client, upload, library, monkeypatch):
    """A photo with its cutout: the red middle half kept."""
    image_id = upload(png(product_photo()))
    client.post(f"/api/images/{image_id}/cutout")
    assert batch_work.process_next_photo(library)
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    return image_id


def cutout_revision(client, image_id):
    return client.get(f"/api/images/{image_id}/status").json()["version_revisions"]["nobg"]


def ready(client, url):
    res = client.post(f"{url}/select/prepare")
    assert res.status_code == 202, res.text
    taps_module.get_taps()._prepared  # the preparation runs on its own thread
    for _ in range(100):
        body = client.get(f"{url}/select").json()
        if body["status"] == "ready":
            return body
        import time
        time.sleep(0.02)
    raise AssertionError(body)


def mask_of(area):
    return np.array(Image.open(io.BytesIO(base64.b64decode(area["mask"].split(",")[1]))).convert("L")) > 0


def alpha(client, image_id):
    res = client.get(f"/api/images/{image_id}", params={"version": "nobg"})
    return np.array(Image.open(io.BytesIO(res.content)).getchannel("A"))


def test_prepare_once_then_tap_to_bring_back(client, photo):
    url = f"/api/images/{photo}"
    assert ready(client, url) == {"status": "ready", "error": None, "checks": None}
    assert client.post(f"{url}/select/prepare").json()["status"] == "ready", "preparing again is harmless"
    revision = cutout_revision(client, photo)
    assert alpha(client, photo)[30, 30] == 0
    tap = {"revision": revision, "points": [[0.15, 0.15]], "action": "keep"}
    body = client.post(f"{url}/select", json=tap).json()
    sizes = [mask_of(a).sum() for a in body["areas"]]
    assert sizes == sorted(sizes) and len(sizes) == 3
    assert client.post(f"{url}/select", json=tap).json()["areas"] == body["areas"], "the same order every time"
    box = body["areas"][0]["box"]
    assert box["x"] < 0.15 < box["x"] + box["width"] and box["y"] < 0.15 < box["y"] + box["height"]
    assert body["note"] is None and body["suggested"] is not None
    res = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0})
    assert res.status_code == 200 and res.json()["revision"] > revision
    assert res.json()["added"] is True
    after = alpha(client, photo)
    assert after[30, 30] == 255 and after[100, 100] == 255 and after[2, 198] == 0
    colour = Image.open(io.BytesIO(client.get(f"{url}", params={"version": "nobg"}).content)).getpixel((30, 30))
    assert colour[:3] == (20, 40, 220), "colours come from the photo"


def test_only_the_part_that_was_tapped_comes_back(client, photo):
    """The largest area covers both spots rubbed out before; the seller tapped one of them."""
    url = f"/api/images/{photo}"
    ready(client, url)
    body = client.post(f"{url}/select", json={"revision": cutout_revision(client, photo), "points": [[0.375, 0.375]],
                                              "action": "keep"}).json()
    rubbed = [{"mode": "erase", "size": 0.12, "points": [at, at, at, at]} for at in (0.375, 0.625)]
    res = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": len(body["areas"]) - 1,
                                                   "brush": rubbed})
    assert res.json()["added"] is True
    after = alpha(client, photo)
    assert after[75, 75] == 255 and after[125, 125] == 0
    # Less and More go by the same tapped place
    for area in (0, len(body["areas"]) - 1):
        res = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": area, "brush": rubbed,
                                                       "instead_of": res.json()["revision"]})
        after = alpha(client, photo)
        assert res.json()["added"] is True and after[75, 75] == 255 and after[125, 125] == 0


def test_a_keep_tap_with_nothing_to_add_saves_nothing(client, photo):
    url = f"/api/images/{photo}"
    ready(client, url)
    revision, before = cutout_revision(client, photo), alpha(client, photo)
    tap = {"revision": revision, "points": [[0.5, 0.5]], "action": "keep"}
    chosen = client.post(f"{url}/select", json=tap).json()["selection_id"]
    body = client.post(f"{url}/select/apply", json={"selection_id": chosen, "area": 0}).json()
    assert (body["added"], body["revision"]) == (False, revision), "no version that Undo would do nothing with"
    assert cutout_revision(client, photo) == revision

    # With strokes from before the tap, and in place of another size: the page stays where it is and keeps both
    other = client.post(f"{url}/select", json={**tap, "points": [[0.15, 0.15]]}).json()["selection_id"]
    bigger = client.post(f"{url}/select/apply", json={"selection_id": other, "area": 0}).json()["revision"]
    stroke = {"mode": "erase", "size": 0.05, "points": [0.3, 0.3, 0.3, 0.3]}
    sent = {"selection_id": chosen, "area": 0, "brush": [stroke], "instead_of": bigger}
    body = client.post(f"{url}/select/apply", json=sent).json()
    assert (body["added"], body["revision"]) == (False, revision), "the version the tap was made on, not the newest"
    assert cutout_revision(client, photo) == bigger
    for number in (revision, bigger):  # both still there, for Undo and Redo
        assert client.get(url, params={"revision": number}).status_code == 200
    assert np.array_equal(before, np.array(Image.open(io.BytesIO(
        client.get(url, params={"revision": revision}).content)).getchannel("A")))


def test_the_untouched_cutout_is_found_through_every_change(client, photo, library):
    url, first = f"/api/images/{photo}", cutout_revision(client, photo)
    owner = library._one("SELECT b.owner FROM photos p JOIN batches b ON b.id = p.batch_id WHERE p.id = ?", photo)["owner"]
    data = client.get(url, params={"revision": first}).content
    untouched = lambda number: taps_module.get_taps()._untouched(owner, photo, number, None)  # noqa: E731
    stored = lambda number: library._revision_file(library._editable(owner, photo, None), number)  # noqa: E731
    second = library.save_revision(owner, photo, "nobg", data, source="tap", based_on=first)
    third = library.save_revision(owner, photo, "nobg", data, source="edge_brush", based_on=second)
    library.drop_cutout(owner, photo, second)
    assert untouched(first) == untouched(third) == stored(first), "also over a version that is gone"

    # A new cutout by the model, as after a Retake: from then on that one counts, not the photo's first
    again = library.save_revision(owner, photo, "nobg", data)
    after = library.save_revision(owner, photo, "nobg", data, source="tap", based_on=again)
    assert untouched(after) == stored(again)
    unknown = library.save_revision(owner, photo, "nobg", data, source="tap")
    assert untouched(unknown) is None


def test_remove_suggests_a_safe_area_and_sizes_replace_each_other(client, photo, library):
    url = f"/api/images/{photo}"
    ready(client, url)
    revision = cutout_revision(client, photo)
    body = client.post(f"{url}/select", json={"revision": revision, "points": [[0.5, 0.5]], "action": "remove"}).json()
    # The middle disc would take more than 10% of the item and the largest covers the border: the smallest it is
    assert body["suggested"] == 0 and body["note"] is None
    assert [a["covered"] for a in body["areas"]] == [False, False, True]  # only the largest reaches the outline
    first = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0}).json()
    assert alpha(client, photo)[100, 100] == 0 and alpha(client, photo)[75, 75] == 255
    # More: the next size replaces the first, which is dropped
    second = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 1,
                                                       "instead_of": first["revision"]}).json()
    assert alpha(client, photo)[75, 75] == 0
    numbers = [r["number"] for r in library._all("SELECT number FROM revisions WHERE photo_id = ?", photo)]
    assert first["revision"] not in numbers and second["revision"] in numbers and revision in numbers


def test_another_size_never_drops_the_cutout_the_saved_edit_shows(client, photo, library, monkeypatch):
    """Until the page saves again, a reload still asks for the size that was replaced."""
    url = f"/api/images/{photo}"
    ready(client, url)
    owner = library._one("SELECT b.owner FROM photos p JOIN batches b ON b.id = p.batch_id WHERE p.id = ?", photo)["owner"]
    first = cutout_revision(client, photo)
    tap = {"revision": first, "points": [[0.5, 0.5]], "action": "remove"}
    chosen = client.post(f"{url}/select", json=tap).json()["selection_id"]
    apply = lambda area, **sent: client.post(  # noqa: E731
        f"{url}/select/apply", json={"selection_id": chosen, "area": area, **sent}).json()["revision"]
    save = lambda number, base: library.save_edit(  # noqa: E731
        owner, photo, {"version": 1, "source": {"removeBackground": True, "originalRevision": None, "cutoutRevision": number}}, base)["revision"]
    loads = lambda number: client.get(url, params={"revision": number}).status_code == 200  # noqa: E731

    one = apply(0)
    edit = save(one, 0)
    two = apply(1, instead_of=one)
    assert loads(one), "the saved edit still shows it"

    # Once the page has saved the new size, the old one is like any other: it goes when room is needed
    save(two, edit)
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 3)
    three = apply(0)
    assert not loads(one)
    assert loads(first) and loads(two) and loads(three)


def test_brush_strokes_from_before_the_tap_are_drawn_in(client, photo):
    url = f"/api/images/{photo}"
    ready(client, url)
    revision = cutout_revision(client, photo)
    body = client.post(f"{url}/select", json={"revision": revision, "points": [[0.15, 0.15]], "action": "keep"}).json()
    stroke = {"mode": "erase", "size": 0.05, "points": [0.6, 0.6, 0.7, 0.7]}
    client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0, "brush": [stroke]})
    after = alpha(client, photo)
    assert after[130, 130] == 0 and after[30, 30] == 255


def test_taps_in_a_batch(client, library, monkeypatch):
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                        data={"client_key": "a"}).json()["id"]
    assert batch_work.process_next_photo(library)
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    url = f"/api/batches/{batch}/photos/{photo}"
    ready(client, url)
    revision = library._one("SELECT cutout FROM photos WHERE id = ?", photo)["cutout"]
    body = client.post(f"{url}/select", json={"revision": revision, "points": [[0.15, 0.15]], "action": "keep"}).json()
    res = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0}).json()
    assert library._one("SELECT cutout FROM photos WHERE id = ?", photo)["cutout"] == res["revision"] > revision
    # A selection belongs to its photo
    assert_error(client.post(f"/api/images/{photo}/select/apply", json={"selection_id": body["selection_id"],
                                                                        "area": 0}), 404, "not_found")


def test_taps_that_add_nothing_leave_a_batch_photo_and_its_versions_alone(client, library, monkeypatch):
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                        data={"client_key": "a"}).json()["id"]
    assert batch_work.process_next_photo(library)
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    url = f"/api/batches/{batch}/photos/{photo}"
    ready(client, url)
    row = lambda: dict(library._one("SELECT cutout, last_number, stored_bytes FROM photos WHERE id = ?", photo))  # noqa: E731
    versions = lambda: [r["number"] for r in library._all(  # noqa: E731
        "SELECT number FROM revisions WHERE photo_id = ? ORDER BY number", photo)]

    def keep(revision, at, **sent):
        body = client.post(f"{url}/select", json={"revision": revision, "points": [at], "action": "keep"}).json()
        return client.post(f"{url}/select/apply",
                           json={"selection_id": body["selection_id"], "area": 0, **sent}).json()

    first = row()["cutout"]
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 3)
    second = keep(first, [0.15, 0.15])["revision"]
    third = keep(second, [0.85, 0.15])["revision"]
    before, kept = row(), versions()
    assert before["cutout"] == third and {first, second, third} <= set(kept)
    for _ in range(4):  # one more version would already push the second one out
        body = keep(first, [0.5, 0.5], instead_of=third)
        assert (body["added"], body["revision"]) == (False, first)
    assert row() == before, "the same current cutout, and no storage used"
    assert versions() == kept, "Undo and Redo still have every version"


def test_refusals(client, photo, upload):
    url = f"/api/images/{photo}"
    ready(client, url)
    revision = cutout_revision(client, photo)
    assert_error(client.post(f"{url}/select/apply", json={"selection_id": "gone", "area": 0}), 404, "selection_expired")
    assert client.post(f"{url}/select", json={"revision": revision, "points": [], "action": "keep"}).status_code == 422
    assert client.post(f"{url}/select", json={"revision": revision, "points": [[1.2, 0]],
                                              "action": "keep"}).status_code == 422
    other = upload(png(product_photo()))
    assert_error(client.post(f"/api/images/{other}/select", json={"revision": revision, "points": [[0.5, 0.5]],
                                                                  "action": "keep"}), 404, "not_found")
    from backend.app import app
    from backend.routers.common import current_owner

    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        assert_error(client.post(f"{url}/select/prepare"), 404, "not_found")
        assert_error(client.get(f"{url}/select"), 404, "not_found")
    finally:
        app.dependency_overrides.clear()


def test_busy_while_a_photo_is_in_the_model(client, photo, monkeypatch):
    url = f"/api/images/{photo}"
    ready(client, url)
    revision = cutout_revision(client, photo)
    monkeypatch.delenv("STUDIO_FAKE_MODELS")
    models = model_process.models
    monkeypatch.setattr(models, "current", "cutout")
    with models._lock:
        assert_error(client.post(f"{url}/select", json={"revision": revision, "points": [[0.5, 0.5]],
                                                        "action": "keep"}), 503, "busy_with_photo")


def test_batch_photos_let_taps_go_first(client, library, monkeypatch):
    batch = client.post("/api/batches", json={}).json()["id"]
    client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                data={"client_key": "a"})
    monkeypatch.setattr(model_process.models, "taps_waiting", 1)
    assert batch_work.process_next_photo(library) is False
    monkeypatch.setattr(model_process.models, "taps_waiting", 0)
    assert batch_work.process_next_photo(library) is True


# --- the accuracy work's rules, on drawn masks

def box(x0, y0, x1, y1, size=100):
    m = np.zeros((size, size), bool)
    m[y0:y1, x0:x1] = True
    return m


ITEM = box(30, 30, 70, 70)  # 1600 px


def test_remove_skips_a_high_scoring_area_that_is_the_item():
    cable = box(70, 50, 90, 52)
    item_and_cable = ITEM | cable
    picked = choose([cable, item_and_cable, box(0, 0, 100, 100)], [0.5, 0.95, 0.9], ITEM, "remove")
    assert picked["order"] == [0, 1, 2]
    assert picked["suggested"] == 0 and picked["note"] is None


def test_remove_with_nothing_safe_says_tap_closer():
    picked = choose([box(30, 30, 62, 62), box(30, 30, 70, 70)], [0.9, 0.9], ITEM, "remove")  # 64% and all of it
    assert picked["suggested"] is None and picked["note"] == "tap_closer"


def test_remove_may_take_up_to_40_percent_but_never_a_kept_place():
    earbud = box(30, 30, 55, 55)  # 39% of the item, which wrongly holds it
    assert choose([earbud], [0.9], ITEM, "remove")["suggested"] == 0
    assert choose([box(30, 30, 56, 56)], [0.9], ITEM, "remove")["note"] == "tap_closer"  # 42%
    small = box(30, 30, 40, 40)
    assert choose([small], [0.9], ITEM, "remove", keep_at=((35, 35),))["note"] == "tap_closer"
    assert choose([small], [0.9], ITEM, "remove", keep_at=((50, 50),))["suggested"] == 0


def test_score_floor_for_remove():
    small, large = box(75, 40, 80, 45), box(72, 35, 85, 50)
    assert choose([small, large], [0.9, 0.3], ITEM, "remove")["suggested"] == 0
    assert choose([small, large], [0.9, 0.5], ITEM, "remove")["suggested"] == 1


def test_keep_takes_the_largest_away_from_the_border():
    part, whole, table = box(40, 40, 50, 50), ITEM, box(0, 60, 100, 100)
    picked = choose([table, part, whole], [0.9, 0.9, 0.2], np.zeros((100, 100), bool), "keep")
    assert picked["order"] == [1, 2, 0] and picked["suggested"] == 1
    # All touching the border: then all count
    assert choose([table], [0.5], ITEM, "keep")["suggested"] == 0


def test_near_duplicates_are_dropped():
    almost = ITEM.copy()
    almost[30, 30] = False
    assert choose([ITEM, almost, box(0, 0, 10, 10)], [0.5, 0.5, 0.5], ITEM, "keep")["order"] == [2, 1]


def test_covered_note():
    in_front = box(45, 20, 55, 50)  # a cable lying across the item's top edge
    beside = box(70, 40, 80, 60)  # only touching
    far = box(85, 85, 95, 95)
    assert covered(in_front, ITEM)
    assert not covered(far, ITEM)
    assert not covered(beside, ITEM)


def test_only_tapped_pieces_stay_and_tiny_holes_close():
    from backend.services.taps import tidy

    mask = box(10, 10, 90, 90, size=200)
    mask[50, 50] = False  # a one-pixel hole
    mask[150:153, 150:153] = True  # a speck
    mask[100:190, 100:140] = True  # a large piece nobody tapped
    mask[180:183, 20:23] = True  # a small thing someone tapped
    mask[30:33, 96:99] = True  # beside the tapped piece, but far from any tap
    mask[62, 92] = True  # 2 px from a tap that only just missed the piece (1% of the diagonal is 2.8 px)
    tidied = tidy(mask, [(21, 181), (50, 60), (94, 62)])
    assert tidied[50, 50] and tidied[181, 21] and tidied[62, 92]
    assert not tidied[151, 151] and not tidied[150, 120] and not tidied[31, 97]


def test_an_unset_model_folder_says_so(monkeypatch):
    from backend.errors import ApiError
    from backend.services import tap_model

    monkeypatch.setattr(tap_model, "TAP_DIR", "")
    monkeypatch.setattr(tap_model, "_sessions", {})
    with pytest.raises(ApiError) as caught:
        tap_model._session("encoder.onnx")
    assert caught.value.code == "model_unavailable"


def test_the_editors_photo_is_prepared_right_after_its_cutout(client, upload, library, monkeypatch):
    image = upload(png(product_photo()))
    url = f"/api/images/{image}/select"
    from backend.services import tap_model

    monkeypatch.setattr(tap_model, "TAP_DIR", "/models/sam2.1-tiny")  # set up, but never loaded here
    client.post(f"/api/images/{image}/cutout")  # the editor asks for the photo it shows: no prepare call needed
    assert client.get(url).json()["status"] == "waiting"
    assert batch_work.process_next_photo(library)  # the cutout
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    assert not batch_work.process_next_photo(library)  # nothing waits: the preparation starts at once
    taps_module.get_taps()._prepared[image].done.wait(5)
    assert client.get(url).json()["status"] == "ready"


def test_nothing_is_prepared_ahead_without_the_tap_model(client, upload, library):
    image = upload(png(product_photo()))
    client.post(f"/api/images/{image}/cutout")
    assert client.get(f"/api/images/{image}/select").json()["status"] == "not_prepared"


def test_remove_does_not_take_a_bite_the_model_rates_lower():
    """Accuracy's shadow wedge: the best area is the wedge; a larger, lower-scoring one also took 11.5% of the item."""
    wedge = box(30, 70, 70, 78)
    kept = ITEM | wedge  # the cutout kept the shadow
    wedge_and_bite = box(30, 64, 70, 78)  # the wedge and the item's bottom strip
    picked = choose([wedge, wedge_and_bite], [0.78, 0.46], kept, "remove")
    assert picked["order"][picked["suggested"]] == 0
    # The larger area is still offered, to pick by hand
    assert set(picked["order"]) == {0, 1}
    # A larger area that adds only what isn't kept (or a sliver of it) is still chosen, as before
    wider = wedge | box(70, 70, 90, 78)
    assert choose([wedge, wider], [0.78, 0.46], kept, "remove")["suggested"] == 1


def test_remove_areas_say_how_much_of_them_is_the_confirmed_item(client, photo):
    url = f"/api/images/{photo}"
    ready(client, url)
    tap = {"revision": cutout_revision(client, photo), "points": [[0.5, 0.5]], "action": "remove"}
    plain = client.post(f"{url}/select", json=tap).json()
    assert {a["inside_item"] for a in plain["areas"]} == {None}, "no item confirmed: the app can't tell"
    confirmed = client.post(f"{url}/select", json={**tap, "item_confirmed": True}).json()["areas"]
    assert confirmed[0]["inside_item"] == 1.0, "a spot in the middle of the item is the item"
    assert 0 < confirmed[-1]["inside_item"] < 1, "the largest reaches past it"
    kept = client.post(f"{url}/select", json={**tap, "keep_points": [[0.5, 0.5]]}).json()["areas"]
    assert kept[0]["inside_item"] > 0.5, "the keep taps chose the item there"
    keep = client.post(f"{url}/select", json={**tap, "action": "keep", "item_confirmed": True}).json()["areas"]
    assert all("inside_item" not in a for a in keep)


def test_a_tap_cutout_says_it_came_from_a_tap_on_the_model_cutout(client, photo):
    url = f"/api/images/{photo}"
    ready(client, url)
    first = cutout_revision(client, photo)
    sources = client.get(f"{url}/status").json()["cutout_sources"]
    assert sources == {str(first): {"source": "model", "based_on": None}}
    body = client.post(f"{url}/select", json={"revision": first, "points": [[0.15, 0.15]], "action": "keep"}).json()
    tapped = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0}).json()["revision"]
    sources = client.get(f"{url}/status").json()["cutout_sources"]
    assert sources[str(tapped)] == {"source": "tap", "based_on": first}
    assert sources[str(first)]["source"] == "model"
