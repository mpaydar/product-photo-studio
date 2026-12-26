"""The box round the item: accepted with an upload, kept with the photo, moved without a model run (boxes.py)."""
import io
import json
import math

import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, bg_removal, boxes
from backend.services import library as library_module

from .conftest import BLUE, RED, png

SIZE = (400, 200)
ITEM, OTHER = (60, 60, 140, 140), (260, 60, 340, 140)  # two things on the photo
LEFT = {"x": 0.05, "y": 0.1, "w": 0.4, "h": 0.8}
RIGHT = {"x": 0.55, "y": 0.1, "w": 0.4, "h": 0.8}
IN_ITEM, IN_OTHER = (100, 100), (300, 100)


def scene() -> Image.Image:
    img = Image.new("RGB", SIZE, BLUE)
    img.paste(RED, ITEM)
    img.paste((30, 160, 40), OTHER)
    return img


@pytest.fixture(autouse=True)
def finds_both(monkeypatch):
    """The model keeps both things. Counts its runs."""
    runs = []

    def predict(source, model=None):
        runs.append(source)
        return source

    def finish(source, bgcolor=None):
        img = Image.open(source).convert("RGBA")
        alpha = Image.new("L", img.size, 0)
        alpha.paste(255, ITEM)
        alpha.paste(255, OTHER)
        img.putalpha(alpha)
        return png(img)

    monkeypatch.setattr(bg_removal, "predict", predict)
    monkeypatch.setattr(bg_removal, "finish", finish)
    return runs


@pytest.fixture
def send(client, library):
    """Upload with this box field and make the cutout."""
    def _send(box=None, cut=True, **data):
        text = box if isinstance(box, str) else json.dumps(box)
        res = client.post("/api/upload", files={"files": ("a.png", png(scene()))},
                          data={"remove_bg": "true", **({"box": text} if box is not None else {}), **data})
        assert res.status_code == 200, res.text
        image = res.json()["images"][0]
        if cut:
            assert batch_work.process_next_photo(library)
        return image
    return _send


@pytest.fixture
def status(client):
    return lambda i: client.get(f"/api/images/{i}/status").json()


@pytest.fixture
def move(client):
    def _move(i, box, revision, code=200):
        res = client.put(f"/api/images/{i}/box", json={"box": box, "revision": revision})
        assert res.status_code == code, res.text
        return res.json()
    return _move


@pytest.fixture
def shown(client):
    """Which of the two things a cutout version shows."""
    def _shown(i, revision, *points):
        img = Image.open(io.BytesIO(client.get(f"/api/images/{i}", params={"revision": revision}).content))
        return [img.getpixel(p)[3] == 255 for p in (points or (IN_ITEM, IN_OTHER))]
    return _shown


def paint(library, i, base, area, alpha, source="tap", removed=None):
    """The seller's own change to a cutout, as a tap or the edge brush saves it."""
    img = np.array(Image.open(library.image_path("local", i, revision=base)).convert("RGBA"))
    x0, y0, x1, y1 = area
    img[y0:y1, x0:x1] = (*BLUE, alpha)
    return library.save_revision("local", i, "nobg", png(Image.fromarray(img)), source=source, based_on=base,
                                 removed=removed)


# --- without a box, nothing changes

def test_without_a_box_the_cutout_is_the_models_own_bytes(client, library, send, status, monkeypatch):
    def never(*args, **kwargs):
        raise AssertionError("box code ran without a box")

    monkeypatch.setattr(boxes, "draw", never)
    monkeypatch.setattr(boxes, "after_change", never)
    i = send()["image_id"]
    made = bg_removal.finish(library.image_path("local", i))
    assert client.get(f"/api/images/{i}?revision=1").content == made
    paint(library, i, 1, (0, 0, 9, 9), 255)
    after = status(i)
    assert after["version_revisions"] == {"nobg": 2}
    assert after["cutout_sources"] == {"1": {"source": "model", "based_on": None}, "2": {"source": "tap", "based_on": 1}}
    assert (after["box"], after["box_result"], after["cutout_boxes"]) == (None, None, {"1": None, "2": None})
    assert not library._all("SELECT * FROM item_boxes") and not library._all("SELECT * FROM cutout_boxes")


def test_an_older_library_gets_the_tables(tmp_path):
    first = library_module.Library(tmp_path / "old")
    first._db.executescript("DROP TABLE item_boxes; DROP TABLE cutout_boxes;")
    first.close()
    again = library_module.Library(tmp_path / "old")
    assert again._all("SELECT * FROM item_boxes") == again._all("SELECT * FROM cutout_boxes") == []
    again.close()


# --- upload

def test_the_box_waits_for_the_cutout_then_chooses_the_item(client, library, send, status, shown):
    before = send(LEFT, cut=False)
    assert (before["box"], before["box_result"], before["cutout_boxes"]) == (LEFT, None, {})
    assert "box_error" not in before
    batch_work.process_next_photo(library)
    i = before["image_id"]
    after = status(i)
    assert after["box"] == LEFT and after["version_revisions"] == {"nobg": 2}
    assert after["box_result"] == {"revision": 2, "touches": [], "cut": [], "left_out": True, "empty": False}
    assert after["cutout_boxes"] == {"1": None, "2": {"box": LEFT, "touches": [], "cut": [], "left_out": True, "empty": False}}
    assert after["cutout_sources"]["2"] == {"source": "box", "based_on": 1}
    assert shown(i, 1) == [True, True] and shown(i, 2) == [True, False]
    photo = Image.open(io.BytesIO(client.get(f"/api/images/{i}").content))
    assert photo.size == SIZE and photo.getpixel(IN_OTHER)[:3] == (30, 160, 40)  # the photo is kept whole


@pytest.mark.parametrize("bad", [
    "no json", "[]", "null", '"x"', "{}", '{"x":0,"y":0,"w":1}', json.dumps({**LEFT, "z": 1}),
    json.dumps({**LEFT, "w": 0}), json.dumps({**LEFT, "w": -0.2}), json.dumps({**LEFT, "w": 0.04}),
    json.dumps({**LEFT, "w": 1.2}), json.dumps({**LEFT, "x": -0.1}), json.dumps({**LEFT, "x": 0.7}),
    json.dumps({**LEFT, "x": "0.1"}), json.dumps({**LEFT, "x": True}), json.dumps({**LEFT, "x": math.nan}),
    json.dumps({**LEFT, "h": math.inf}), "[" * 100000])
def test_a_bad_box_never_costs_the_photo(client, send, status, move, bad):
    image = send(bad)
    assert image["box_error"]["code"] == "invalid_box" and image["box"] is None
    assert status(image["image_id"])["version_revisions"] == {"nobg": 1}
    try:
        value = json.loads(bad)
        json.dumps(value, allow_nan=False)
    except (ValueError, RecursionError):
        return
    if value is not None:  # null is "use the whole photo" there
        assert move(image["image_id"], value, 1, 422)["error"]["code"] == "invalid_box"


def test_rounding_and_the_whole_photo(send):
    assert send({"x": -0.0004, "y": 0, "w": 0.5, "h": 1.0004})["box"] == {"x": 0, "y": 0, "w": pytest.approx(0.4996), "h": 1}
    whole = send({"x": 0, "y": 0, "w": 1, "h": 1})
    assert whole["box"] is None and "box_error" not in whole


def test_one_box_for_several_files_is_refused_the_photos_are_not(client):
    res = client.post("/api/upload", files=[("files", ("a.png", png(scene()))), ("files", ("b.png", png(scene())))],
                      data={"box": json.dumps(LEFT)}).json()
    assert [(i["box"], i["box_error"]["code"]) for i in res["images"]] == [(None, "invalid_box")] * 2


def test_sent_twice_keeps_the_first_box(send):
    first = send(LEFT, client_id="abc")
    again = send(RIGHT, cut=False, client_id="abc")
    assert again["existing"] and again["image_id"] == first["image_id"] and again["box"] == LEFT


# --- moving it

def test_moving_and_removing_needs_no_model(library, send, status, shown, move, finds_both):
    i = send(LEFT)["image_id"]
    moved = move(i, RIGHT, 2)
    assert moved["revision"] == 3 and moved["box"] == RIGHT and shown(i, 3) == [False, True]
    whole = move(i, None, 3)
    assert whole["revision"] == 4 and whole["box"] is None and whole["box_result"] is None
    assert shown(i, 4) == [True, True]
    back = move(i, LEFT, 4)
    assert back["revision"] == 5 and shown(i, 5) == [True, False]
    first, last = (Image.open(library.image_path("local", i, revision=r)) for r in (2, 5))
    assert np.array_equal(np.array(first), np.array(last))
    assert len(finds_both) == 1
    # Undo: an earlier version still has its own box, and can be moved from
    assert status(i)["cutout_boxes"]["3"]["box"] == RIGHT
    assert move(i, RIGHT, 3)["revision"] == 3  # the same box: no new version
    assert status(i)["version_revisions"] == {"nobg": 5}


def test_a_photo_from_before_boxes_can_get_one(send, move, shown):
    i = send()["image_id"]
    assert move(i, LEFT, 1)["revision"] == 2 and shown(i, 2) == [True, False] and shown(i, 1) == [True, True]


def test_before_there_is_a_cutout(library, send, status, move, shown):
    i = send(LEFT, cut=False)["image_id"]
    moved = move(i, RIGHT, None)
    assert moved["revision"] is None and moved["box"] == RIGHT
    batch_work.process_next_photo(library)
    assert shown(i, 2) == [False, True]
    assert move(i, LEFT, None, 409)["error"]["code"] == "cutout_ready"


def test_moved_while_the_cutout_was_being_drawn(library, send, status, move, shown, monkeypatch):
    i = send(LEFT, cut=False)["image_id"]
    draw = boxes.draw

    def slow(root, whole, box, *args):
        if box == boxes.Box(**LEFT):
            move(i, RIGHT, None)
        return draw(root, whole, box, *args)

    monkeypatch.setattr(boxes, "draw", slow)
    batch_work.process_next_photo(library)
    now = status(i)
    assert now["box"] == RIGHT and shown(i, now["version_revisions"]["nobg"]) == [False, True]


def test_errors(client, send, move):
    i = send(LEFT)["image_id"]
    assert move(i, RIGHT, 9, 404)["error"]["code"] == "not_found"
    assert client.put("/api/images/nope/box", json={"box": None}).status_code == 404
    assert client.put(f"/api/images/{i}/box", json={"box": None, "revision": 0}).status_code == 422
    assert client.put(f"/api/images/{i}/box", json={"revision": 2}).status_code == 422  # box left out: not "remove"


# --- the seller's own work

def test_taps_stay_when_the_box_moves(library, send, status, move, shown):
    i = send(LEFT)["image_id"]
    hole, added = (90, 90, 110, 110), (200, 20, 230, 50)
    tapped = paint(library, i, 2, hole, 0)
    assert status(i)["box"] == LEFT  # a tap keeps the box of the version it was made on
    both = paint(library, i, tapped, added, 255)
    points = (IN_ITEM, (70, 70), (215, 35), IN_OTHER)
    assert shown(i, both, *points) == [False, True, True, False]
    whole = move(i, None, both)["revision"]
    assert shown(i, whole, *points) == [False, True, True, True]
    right = move(i, RIGHT, whole)["revision"]  # what they added outside the box wins; the hole's edge went with the item
    assert shown(i, right, *points) == [False, False, True, True]
    wide = move(i, {**LEFT, "w": 0.45}, both)["revision"]
    assert shown(i, wide, *points) == [False, True, True, False]


def test_work_survives_moving_away_and_back(library, send, move, shown):
    i = send(LEFT)["image_id"]
    tapped = paint(library, i, 2, (90, 90, 110, 110), 0)
    away = move(i, RIGHT, tapped)["revision"]
    assert shown(i, away) == [False, True]
    back = move(i, LEFT, away)["revision"]
    assert shown(i, back, IN_ITEM, (70, 70), IN_OTHER) == [False, True, False]


def test_joining_two_things_by_hand_loses_neither_the_item_nor_the_join(library, send, move, shown):
    i = send(LEFT)["image_id"]
    joined = paint(library, i, 2, (140, 90, 260, 110), 255)  # one piece now, together with what the box hid
    moved = move(i, {**LEFT, "w": 0.45}, joined)["revision"]
    assert shown(i, moved, IN_ITEM, (200, 100)) == [True, True]
    assert shown(i, move(i, None, moved)["revision"], IN_ITEM, (200, 100), IN_OTHER) == [True, True, True]


def test_an_edge_drawn_better_leaves_no_rim_when_the_box_goes_elsewhere(library, send, move, shown):
    i = send(LEFT)["image_id"]
    brushed = paint(library, i, 2, (55, 60, 60, 140), 255, "edge_brush")
    assert shown(i, brushed, (57, 100)) == [True]
    away = move(i, RIGHT, brushed)["revision"]
    assert shown(i, away, (57, 100), IN_OTHER) == [False, True]
    assert shown(i, move(i, LEFT, away)["revision"], (57, 100)) == [True]


def test_what_a_tap_removed_stays_removed_where_the_box_hid_it(library, send, move, shown):
    i = send(LEFT)["image_id"]
    area = np.zeros((SIZE[1], SIZE[0]), bool)
    area[60:140, 300:340] = True  # the tapped thing reaches into what the box hides
    tapped = paint(library, i, 2, (60, 60, 70, 140), 0, removed=area)
    whole = move(i, None, tapped)["revision"]
    assert shown(i, whole, (65, 100), IN_ITEM, (280, 100), (320, 100)) == [False, True, True, False]


def test_the_area_of_a_tap_and_its_strokes():
    from types import SimpleNamespace

    from backend.services.edit_state import Stroke
    from backend.services.taps import _removed_area

    mask = np.zeros((50, 100), bool)
    mask[10:20, 10:20] = True
    stroke = Stroke(mode="erase", size=0.1, points=[0.8, 0.5, 0.9, 0.5])
    for action, tapped in (("remove", True), ("keep", False), ("only", False)):
        got = _removed_area(SimpleNamespace(masks=[mask], action=action), 0, [stroke], None, SIZE)
        assert (bool(got[60, 60]), bool(got[100, 340]), bool(got[10, 200])) == (tapped, True, False)


def test_work_from_before_the_first_box_stays(library, send, move, shown):
    i = send()["image_id"]
    tapped = paint(library, i, 1, (90, 90, 110, 110), 0)
    boxed = move(i, LEFT, tapped)["revision"]
    assert shown(i, boxed, IN_ITEM, (70, 70), IN_OTHER) == [False, True, False]
    assert shown(i, move(i, None, boxed)["revision"], IN_ITEM, IN_OTHER) == [False, True]


def test_the_whole_cutout_is_never_dropped(library, send, status, move, shown, monkeypatch):
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 4)
    i = send(LEFT)["image_id"]
    revision = 2
    for n in range(10):
        revision = move(i, RIGHT if n % 2 == 0 else LEFT, revision)["revision"]
    assert "1" in status(i)["cutout_sources"] and len(status(i)["cutout_sources"]) <= 5
    assert shown(i, move(i, None, revision)["revision"]) == [True, True]


# --- elsewhere

def test_nothing_in_the_box_shows_the_whole_cutout(send, status, shown):
    i = send({"x": 0.4, "y": 0.7, "w": 0.2, "h": 0.3})["image_id"]
    assert status(i)["box_result"]["empty"] is True and shown(i, 2) == [True, True]


def test_an_item_over_the_side_stays_whole_and_is_reported(send, status, shown):
    i = send({"x": 0.05, "y": 0.1, "w": 0.25, "h": 0.8})["image_id"]
    assert status(i)["box_result"]["touches"] == ["right"]
    assert shown(i, 2, (135, 100), IN_OTHER) == [True, False]


def test_what_was_cut_and_left_out_is_told(send, status, move, library, monkeypatch):
    from types import SimpleNamespace

    from backend.services import item_box

    monkeypatch.setattr(item_box, "apply_box", lambda cutout, box: SimpleNamespace(
        image=cutout.copy(), touches=["top"], cut=["bottom"], left_out=True, empty=False))
    i = send(LEFT)["image_id"]
    told = {"touches": ["top"], "cut": ["bottom"], "left_out": True, "empty": False}
    assert status(i)["box_result"] == {"revision": 2, **told}
    assert status(i)["cutout_boxes"]["2"] == {"box": LEFT, **told}
    paint(library, i, 2, (90, 90, 110, 110), 0)
    after = status(i)["box_result"]  # a tap: these two are as they were
    assert (after["cut"], after["left_out"]) == (["bottom"], True)


def test_a_collage_gets_only_the_boxed_cutout(client, library, send):
    i = send(LEFT, cut=False)["image_id"]
    layer = {"id": "a", "photo": {"imageId": i}, "frame": {"x": 0, "y": 0, "width": 1, "height": 1}}
    res = client.post("/api/collages", json={"state": {"version": 1, "output": {"width": 100, "height": 100},
                                                       "layers": [layer]}})
    assert res.status_code in (200, 201), res.text
    batch_work.process_next_photo(library)
    assert [r["number"] for r in library._all("SELECT number FROM collage_files WHERE name = 'nobg'")] == [2]


def test_retake_takes_its_own_box_and_undo_brings_the_old_one_back(client, library, send, status, move, shown):
    i = send(LEFT)["image_id"]
    client.put(f"/api/images/{i}/edit", json={"base_revision": 0, "state": {
        "version": 1, "source": {"removeBackground": True, "cutoutRevision": 2}}})
    res = client.post(f"/api/images/{i}/replace", files={"file": ("b.png", png(scene()))},
                      data={"base_revision": 1, "box": json.dumps(RIGHT)})
    assert res.status_code == 200, res.text
    assert status(i)["box"] == RIGHT and status(i)["box_result"] is None
    assert move(i, RIGHT, 2, 409)["error"]["code"] == "picture_changed"
    batch_work.process_next_photo(library)
    now = status(i)
    assert now["box"] == RIGHT and shown(i, now["version_revisions"]["nobg"]) == [False, True]
    assert client.post(f"/api/images/{i}/replace/undo", json={"base_revision": 2}).status_code == 200
    assert library._waiting_box(i) == boxes.Box(**LEFT) and status(i)["cutout_boxes"]["2"]["box"] == LEFT


def test_a_new_model_run_gets_the_box(client, send, status, shown):
    i = send(LEFT)["image_id"]
    res = client.post("/api/remove-bg", json={"image_id": i})
    assert res.status_code == 200, res.text
    after = res.json()
    assert after["box"] == LEFT and after["revision"] == after["version_revisions"]["nobg"] == 4
    assert after["cutout_boxes"]["3"] is None


def test_in_a_batch(client, library):
    b = client.post("/api/batches", json={"marketplaces": ["ebay"]}).json()["id"]
    res = client.post(f"/api/batches/{b}/photos", files={"file": ("a.png", png(scene()))}, data={"client_key": "k"})
    assert res.status_code in (200, 201), res.text
    p = res.json()["id"]
    batch_work.process_next_photo(library)
    url = f"/api/batches/{b}/photos/{p}"
    res = client.put(f"{url}/box", json={"box": LEFT, "revision": 1})
    assert res.status_code == 200 and res.json()["revision"] == 2 and res.json()["box"] == LEFT
    photo = client.get(f"/api/batches/{b}").json()["photos"][0]
    assert photo["version_revisions"] == {"nobg": 2} and photo["box_result"]["revision"] == 2
    img = Image.open(io.BytesIO(client.get(f"{url}/cutout").content))
    assert img.getpixel(IN_ITEM)[3] == 255 and img.getpixel(IN_OTHER)[3] == 0


def test_a_real_tap_keeps_the_box_and_moves_with_it(client, library, send, status, move, shown, monkeypatch):
    from .test_taps import ready

    i = send(LEFT)["image_id"]
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    url = f"/api/images/{i}"
    ready(client, url)
    body = client.post(f"{url}/select", json={"revision": 2, "points": [[0.25, 0.5]], "action": "remove"}).json()
    res = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0})
    assert res.status_code == 200, res.text
    tapped = res.json()["revision"]
    assert res.json()["box"] == LEFT and shown(i, tapped) == [False, False]
    away = move(i, RIGHT, tapped)["revision"]
    assert shown(i, away) == [False, True]
    assert shown(i, move(i, None, away)["revision"]) == [False, True]


def test_edge_contact_is_the_items_and_moving_the_box_keeps_it(send, status, move, monkeypatch):
    from backend.services import edge_check

    # The share of the photo that is solid: twice as much with the thing beside the item
    monkeypatch.setattr(edge_check, "edge_contact", lambda alpha: round(float((np.asarray(alpha) > 127).mean()), 2))
    i = send(LEFT)["image_id"]
    first = status(i)
    assert first["edge_contact"] == .08 and first["edge_check"]["revision"] == first["box_result"]["revision"]
    whole = move(i, None, first["box_result"]["revision"])
    assert whole["box"] is None and status(i)["edge_contact"] == .08
