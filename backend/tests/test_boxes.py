"""The box round the item: accepted with an upload, kept with the photo, moved without a model run (boxes.py)."""
import io
import json
import math
import time

import numpy as np
import pytest
from PIL import Image

from backend.errors import ApiError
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
def move(client, status):
    """As the page does: from the version on the screen, knowing all versions, unless newest says otherwise."""
    def _move(i, box, revision, code=200, newest=0):
        known = [int(n) for n in status(i)["cutout_boxes"]]
        res = client.put(f"/api/images/{i}/box", json={
            "box": box, "revision": revision, "newest_revision": newest or max(known, default=None)})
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
    assert after["box_result"] == {"revision": 2, "touches": [], "cut": [], "left_out": True, "empty": False, "error": None}
    assert after["cutout_boxes"] == {"1": None, "2": {"box": LEFT, "touches": [], "cut": [], "left_out": True, "empty": False, "error": None}}
    assert after["cutout_sources"]["2"] == {"source": "box", "based_on": 1}
    assert shown(i, 1) == [True, True] and shown(i, 2) == [True, False]
    photo = Image.open(io.BytesIO(client.get(f"/api/images/{i}").content))
    assert photo.size == SIZE and photo.getpixel(IN_OTHER)[:3] == (30, 160, 40)  # the photo is kept whole


@pytest.mark.parametrize("bad", [
    "no json", "[]", "null", '"x"', "{}", '{"x":0,"y":0,"w":1}', json.dumps({**LEFT, "z": 1}),
    json.dumps({**LEFT, "w": 0}), json.dumps({**LEFT, "w": -0.2}), json.dumps({**LEFT, "w": 0.04}),
    json.dumps({**LEFT, "w": 1.2}), json.dumps({**LEFT, "x": -0.1}), json.dumps({**LEFT, "x": 0.7}),
    json.dumps({**LEFT, "x": "0.1"}), json.dumps({**LEFT, "x": True}), json.dumps({**LEFT, "x": math.nan}),
    json.dumps({**LEFT, "h": math.inf}), json.dumps({**LEFT, "x": 10**400}), json.dumps({**LEFT, "x": None}),
    json.dumps({**LEFT, "x": [0.1]}), '{"x":1' + "0" * 5000 + ',"y":0,"w":0.5,"h":0.5}', "[" * 100000])
def test_a_bad_box_never_costs_the_photo(client, send, status, move, bad):
    image = send(bad)
    assert image["box_error"]["code"] == "invalid_box" and image["box"] is None
    assert status(image["image_id"])["version_revisions"] == {"nobg": 1}
    if bad == "null":  # "use the whole photo" there
        return
    res = client.put(f"/api/images/{image['image_id']}/box", headers={"Content-Type": "application/json"},
                     content='{"revision": 1, "newest_revision": 1, "box": ' + bad + "}")
    assert 400 <= res.status_code < 500
    assert status(image["image_id"])["version_revisions"] == {"nobg": 1}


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
    assert client.put("/api/images/nope/box", json={"box": None, "newest_revision": None}).status_code == 404
    assert client.put(f"/api/images/{i}/box", json={"box": None, "revision": 0, "newest_revision": 2}).status_code == 422
    for body in ({"revision": 2, "newest_revision": 2}, {"box": None, "revision": 2},
                 {"box": None, "revision": 2**63, "newest_revision": 2},  # more than the database can hold
                 {"box": None, "revision": 2, "newest_revision": None}):  # the box left out isn't "remove"
        assert client.put(f"/api/images/{i}/box", json=body).status_code == 422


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

    monkeypatch.setattr(item_box, "apply_box", lambda cutout, box, in_place=False: SimpleNamespace(
        image=cutout.copy(), touches=["top"], cut=["bottom"], left_out=True, empty=False))
    i = send(LEFT)["image_id"]
    told = {"touches": ["top"], "cut": ["bottom"], "left_out": True, "empty": False, "error": None}
    assert status(i)["box_result"] == {"revision": 2, **told}
    assert status(i)["cutout_boxes"]["2"] == {"box": LEFT, **told}
    paint(library, i, 2, (90, 90, 110, 110), 0)


def test_what_a_tap_brings_back_is_no_longer_left_out(library, send, status, move):
    i = send(LEFT)["image_id"]
    hole = paint(library, i, 2, (90, 90, 110, 110), 0)
    assert status(i)["box_result"]["left_out"] is True  # another tap: still out
    back = paint(library, i, hole, OTHER, 255)
    assert status(i)["box_result"]["left_out"] is False
    assert move(i, {**LEFT, "w": 0.45}, back)["box_result"]["left_out"] is False
    assert status(i)["cutout_boxes"]["2"]["left_out"] is True  # Undo: as it was there


def test_a_cut_cable_brought_back_is_no_longer_cut():
    whole, shown = np.zeros((100, 200, 4), np.uint8), np.zeros((100, 200, 4), np.uint8)
    for picture in (whole, shown):
        picture[30:70, 20:80, 3] = 255
    shown[49:51, 80:90, 3] = whole[49:51, 80:200, 3] = 255  # the cable, cut at the box
    box = boxes.Box(0.05, 0.1, 0.4, 0.8)
    made = boxes.draw(1, png(Image.fromarray(whole)), box)
    assert (made.cut, made.left_out) == (["right"], False)
    assert boxes._still_out(whole[..., 3], shown[..., 3], box, ["right"], False) == (["right"], False)
    assert boxes._still_out(whole[..., 3], whole[..., 3], box, ["right"], False) == ([], False)
    whole[80:95, 20:80, 3] = 255  # another thing, still out, beside the cable that is back
    shown[49:51, 80:200, 3] = 255
    assert boxes._still_out(whole[..., 3], shown[..., 3], box, ["right"], True) == ([], True)


@pytest.mark.parametrize("size", [8, 40])  # a small and a large thing on the cable
def test_a_thing_that_went_with_its_cable_stays_left_out_until_it_is_back(size):
    whole = np.zeros((200, 400, 4), np.uint8)
    thing = np.s_[100 - size // 2:100 + size // 2, 290:290 + size, 3]
    whole[60:140, 140:220, 3] = whole[99:101, 220:290, 3] = whole[thing] = 255
    whole[150:170, 150:170, 3] = 255  # something the seller brings back first, not what the box took away
    box = boxes.Box(0.2, 0.1, 0.5, 0.8)
    file = png(Image.fromarray(whole))
    first = boxes.draw(1, file, box)
    assert (first.cut, first.left_out) == (["right"], True)

    work = boxes.Work.none((400, 200))
    work.where[150:170, 150:170], work.pixels[150:170, 150:170] = boxes.BROUGHT_BACK, whole[150:170, 150:170]
    other = boxes.draw(1, file, box, work)
    assert (other.cut, other.left_out) == (["right"], True)

    work.where[90:110, 215:240], work.pixels[90:110, 215:240] = boxes.BROUGHT_BACK, whole[90:110, 215:240]
    some = boxes.draw(1, file, box, work)  # a part of the cable only
    assert (some.cut, some.left_out) == (["right"], True)

    work.where[70:130, 215:340], work.pixels[70:130, 215:340] = boxes.BROUGHT_BACK, whole[70:130, 215:340]
    back = boxes.draw(1, file, box, work)
    assert (back.cut, back.left_out) == ([], False)


# --- space

def stored(library, i):
    """The photo's counted bytes, and what is really there."""
    photo = library._one("SELECT * FROM photos WHERE id = ?", i)
    files = sum(p.stat().st_size for p in library._photo_files(photo["batch_id"], photo)
                if not p.name.endswith(("-preview.webp", "-medium.webp")))
    work = library._one("SELECT COALESCE(SUM(LENGTH(pixels) + LENGTH(mask)), 0) n, COUNT(*) c FROM cutout_work"
                        " WHERE photo_id = ?", i)
    return photo["stored_bytes"], files + work["n"], work["c"]


def test_the_sellers_work_is_counted_and_stored_once(library, send, move, monkeypatch):
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 6)
    i = send(LEFT)["image_id"]
    revision = paint(library, i, 2, (62, 62, 138, 138), 255)
    for n in range(20):
        revision = move(i, RIGHT if n % 2 == 0 else LEFT, revision)["revision"]
        counted, there, copies = stored(library, i)
        assert counted == there and copies == 1
    for n in range(8):  # new work each time: what no kept version has goes
        revision = paint(library, i, revision, (62, 62, 70 + n, 70), 0)
    counted, there, copies = stored(library, i)
    assert counted == there and copies <= 6


# --- going back to the version before the box, and forward again

NEW_TABLES = {"other_versions", "item_boxes", "cutout_boxes", "cutout_work"}


def test_the_box_only_adds_tables(tmp_path):
    """An older version opens the library as before: same schema number, and no change to a table it knows."""
    assert library_module.SCHEMA_VERSION == 9
    lib = library_module.Library(tmp_path / "library")
    tables = {r["name"] for r in lib._all("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert NEW_TABLES <= tables
    assert not lib._all("SELECT name FROM sqlite_master WHERE type = 'trigger'")
    for table in tables - NEW_TABLES:
        assert not any("box" in c["name"] or c["name"] == "work" for c in lib._all(f"PRAGMA table_info({table})"))
        assert not {f["table"] for f in lib._all(f"PRAGMA foreign_key_list({table})")} & NEW_TABLES
    for table in NEW_TABLES:  # an older version deletes a photo: these go too
        keys = [(f["table"], f["on_delete"]) for f in lib._all(f"PRAGMA foreign_key_list({table})")]
        assert keys == [("photos", "CASCADE")]
    lib.close()


TRIAL_TABLES = """
CREATE TABLE item_boxes (
    photo_id TEXT PRIMARY KEY REFERENCES photos ON DELETE CASCADE, x REAL NOT NULL, y REAL NOT NULL,
    w REAL NOT NULL, h REAL NOT NULL
);
CREATE TABLE cutout_boxes (
    photo_id TEXT NOT NULL REFERENCES photos ON DELETE CASCADE, number INTEGER NOT NULL, root INTEGER NOT NULL,
    x REAL, y REAL, w REAL, h REAL, touches TEXT NOT NULL, cut TEXT NOT NULL,
    left_out INTEGER NOT NULL, empty INTEGER NOT NULL, PRIMARY KEY (photo_id, number)
);
"""  # as at ea1e070


@pytest.mark.parametrize("filled", [False, True])
def test_box_tables_of_a_trial_get_the_missing_columns(library, send, status, move, shown, filled):
    i = send(LEFT)["image_id"]
    tapped = paint(library, i, 2, (90, 90, 110, 110), 0)
    db = library._db
    kept = {"item_boxes": "photo_id, x, y, w, h",
            "cutout_boxes": "photo_id, number, root, x, y, w, h, touches, cut, left_out, empty"}
    for table, columns in kept.items():
        db.execute(f"CREATE TEMP TABLE was_{table} AS SELECT {columns} FROM {table}")
        db.execute(f"DROP TABLE {table}")
    db.executescript(TRIAL_TABLES)
    if filled:
        for table in kept:
            db.execute(f"INSERT INTO {table} SELECT * FROM was_{table}")
    library._complete_box_tables()
    library._complete_box_tables()  # and nothing more on the next start
    if filled:
        assert status(i)["box"] == LEFT and library._waiting_box(i) == boxes.Box(**LEFT)
        moved = move(i, None, tapped)
        assert shown(i, moved["revision"]) == [False, True]  # the seller's tap is still known
    else:
        assert not library._all("SELECT 1 FROM cutout_boxes")
    assert send(RIGHT)["image_id"] and move(i, RIGHT, 1)["box"] == RIGHT


def test_box_tables_that_cannot_be_completed_are_left_alone(library, send, caplog):
    send(LEFT)
    library._db.execute("ALTER TABLE cutout_boxes RENAME COLUMN touches TO other")
    rows = [tuple(r) for r in library._all("SELECT * FROM cutout_boxes")]
    library._complete_box_tables()
    assert rows and [tuple(r) for r in library._all("SELECT * FROM cutout_boxes")] == rows
    assert "cutout_boxes in library.db has other columns" in caplog.text


def as_the_older_version_saves(library, i, number):
    """It writes no box and no work for a version it makes."""
    for table in ("cutout_boxes", "cutout_work"):
        library._db.execute(f"DELETE FROM {table} WHERE photo_id = ? AND number = ?", (i, number))


def test_a_tap_made_by_the_older_version_keeps_its_box(library, send, status, move, shown):
    i = send(LEFT)["image_id"]
    first = paint(library, i, 2, (90, 90, 110, 110), 0)
    old = paint(library, i, first, (60, 60, 70, 140), 0)
    as_the_older_version_saves(library, i, old)
    points = (IN_ITEM, (65, 100), (130, 100), IN_OTHER)
    assert status(i)["box"] == LEFT and status(i)["box_result"]["revision"] == old
    after = paint(library, i, old, (130, 60, 140, 80), 0)  # and a tap on top of it by this one
    for start in (old, after):
        whole = move(i, None, start)["revision"]
        assert shown(i, whole, *points) == [False, False, True, True]


def test_a_photo_retaken_by_the_older_version_does_not_get_the_old_box(library, send, status):
    i = send(LEFT)["image_id"]
    library._db.execute("UPDATE photos SET upload_bytes = upload_bytes + 1 WHERE id = ?", (i,))  # all it changes here
    assert library._waiting_box(i) is None
    library._db.execute("UPDATE photos SET upload_bytes = upload_bytes - 1 WHERE id = ?", (i,))  # and its Undo
    assert library._waiting_box(i) == boxes.Box(**LEFT)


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
    assert move(i, RIGHT, 2, 409, newest=2)["error"]["code"] == "picture_changed"
    batch_work.process_next_photo(library)
    now = status(i)
    assert now["box"] == RIGHT and shown(i, now["version_revisions"]["nobg"]) == [False, True]
    assert client.post(f"/api/images/{i}/replace/undo", json={"base_revision": 2}).status_code == 200
    assert library._waiting_box(i) == boxes.Box(**LEFT) and status(i)["cutout_boxes"]["2"]["box"] == LEFT


def retake(client, i, base, **data):
    res = client.post(f"/api/images/{i}/replace", data={"base_revision": base, **data},
                      files={"file": ("b.png", png(scene().resize((800, 400))))})
    assert res.status_code == 200, res.text
    return res.json()["edit"]["revision"]


def undo_retake(client, i, base):
    res = client.post(f"/api/images/{i}/replace/undo", json={"base_revision": base})
    assert res.status_code == 200, res.text


def test_an_undone_retake_leaves_no_version_the_page_could_take(client, library, send, status, move):
    i = send(LEFT)["image_id"]
    use(client, i, 2)
    base = retake(client, i, 1, box=json.dumps(RIGHT))
    assert status(i)["cutout_boxes"] == {}  # not the earlier photo's
    batch_work.process_next_photo(library)
    high = max(int(n) for n in status(i)["cutout_boxes"])
    assert high > 3 and move(i, None, 2, 409, newest=high)["error"]["code"] == "picture_changed"
    undo_retake(client, i, base)
    assert list(status(i)["cutout_boxes"]) == ["1", "2"] and status(i)["box"] == LEFT
    assert move(i, None, high, 409, newest=high)["error"]["code"] == "picture_changed"  # the retaken photo's
    moved = move(i, None, 2, newest=high)  # the page where the retake was undone knows the high number
    assert moved["revision"] > high and moved["cutout_boxes"].keys() == {"1", "2", str(moved["revision"])}
    assert Image.open(library.image_path("local", i, revision=moved["revision"])).size == SIZE
    again = move(i, RIGHT, 2, newest=moved["revision"])["revision"]
    tapped = paint(library, i, again, (290, 90, 310, 110), 0)
    assert move(i, LEFT, again, 409, newest=again)["error"]["code"] == "cutout_changed"
    assert move(i, LEFT, again, newest=tapped)["box"] == LEFT


def test_the_earlier_own_highest_number_is_enough_after_an_undone_retake(client, library, send, move):
    i = send(LEFT)["image_id"]
    use(client, i, 2)
    base = retake(client, i, 1)
    batch_work.process_next_photo(library)
    undo_retake(client, i, base)
    assert move(i, RIGHT, 2, newest=2)["box"] == RIGHT


def test_versions_of_an_earlier_photo_stay_out_when_the_undo_time_is_over(client, library, send, status, monkeypatch):
    i = send(LEFT)["image_id"]
    retake(client, i, 0, box=json.dumps(RIGHT))
    real = library_module.time.time
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(library_module.time, "time", lambda: real() + 25 * 3600)
        client.get(f"/api/images/{i}/status")  # used, so the photo itself is kept
        library.cleanup_expired()
    assert not library._one("SELECT 1 FROM revisions WHERE photo_id = ? AND name = ?", i, library_module.REPLACED)
    assert status(i)["cutout_boxes"] == {} and status(i)["box"] == RIGHT and status(i)["box_result"] is None


def test_two_retakes_and_one_undo(client, library, send, status):
    i = send(LEFT)["image_id"]
    use(client, i, 2)
    base = retake(client, i, 1)
    batch_work.process_next_photo(library)
    second = list(status(i)["cutout_boxes"])
    base = retake(client, i, base)
    batch_work.process_next_photo(library)
    assert second and not set(second) & set(status(i)["cutout_boxes"])
    undo_retake(client, i, base)
    assert list(status(i)["cutout_boxes"]) == second


def test_a_removal_chosen_before_a_retake_and_its_undo_keeps_the_photos_own_box(client, library, send, shown, choose):
    i = send(LEFT)["image_id"]
    use(client, i, 2)
    remove = choose(i)
    base = retake(client, i, 1, box=json.dumps(RIGHT))
    batch_work.process_next_photo(library)
    undo_retake(client, i, base)
    res = remove()
    if res.status_code == 200:
        assert res.json()["box"] == LEFT and shown(i, res.json()["revision"]) == [False, False]
    else:
        assert res.status_code in (404, 409)


# --- two things at once

def at_the_same_time(monkeypatch, during):
    """during() runs once, while the next box is being drawn."""
    memory, waiting = library_module._box_memory, [during]

    def slow(*args, **more):  # boxes are drawn one at a time, so it's before the drawing itself
        if waiting:
            waiting.pop()()
        return memory(*args, **more)

    monkeypatch.setattr(library_module, "_box_memory", slow)


def test_a_change_the_page_does_not_know_is_refused(library, send, status, move):
    i = send(LEFT)["image_id"]
    tapped = paint(library, i, 2, (90, 90, 110, 110), 0)
    before = status(i)
    assert move(i, RIGHT, 2, 409, newest=2)["error"]["code"] == "cutout_changed"
    assert status(i) == before
    assert move(i, RIGHT, 2, newest=tapped)["revision"] == tapped + 1  # an older version on purpose, after an Undo


def test_two_boxes_at_once(send, status, move, monkeypatch):
    i = send(LEFT)["image_id"]
    first = []
    at_the_same_time(monkeypatch, lambda: first.append(move(i, None, 2)))
    assert move(i, RIGHT, 2, 409)["error"]["code"] == "cutout_changed"
    assert first[0]["revision"] == 3 and first[0]["box"] is None
    now = status(i)
    assert now["box"] is None and list(now["cutout_boxes"]) == ["1", "2", "3"]


def test_two_requests_from_two_threads(client, send, status):
    from concurrent.futures import ThreadPoolExecutor

    i = send(LEFT)["image_id"]
    wide = {**LEFT, "w": 0.45}
    with ThreadPoolExecutor(2) as pool:
        answers = list(pool.map(lambda box: client.put(f"/api/images/{i}/box", json={
            "box": box, "revision": 2, "newest_revision": 2}), (RIGHT, wide)))
    assert sorted(a.status_code for a in answers) == [200, 409]
    won = next(a.json() for a in answers if a.status_code == 200)
    assert status(i)["box"] == won["box"] and list(status(i)["cutout_boxes"]) == ["1", "2", "3"]


def test_a_tap_saved_while_the_box_is_drawn(library, send, status, move, shown, monkeypatch):
    i = send(LEFT)["image_id"]
    at_the_same_time(monkeypatch, lambda: paint(library, i, 2, (90, 90, 110, 110), 0))
    assert move(i, None, 2, 409)["error"]["code"] == "cutout_changed"
    assert status(i)["box"] == LEFT and shown(i, 3) == [False, False]


@pytest.mark.parametrize("source", ["tap", "edge_brush"])
def test_a_box_moved_while_a_tap_or_stroke_is_worked_out(library, send, status, move, shown, source):
    i = send(LEFT)["image_id"]
    newest = library.newest_cutout(i)
    move(i, None, 2)
    img = np.array(Image.open(library.image_path("local", i, revision=2)).convert("RGBA"))
    img[90:110, 90:110] = 0
    made = library.save_revision("local", i, "nobg", png(Image.fromarray(img)), source=source, based_on=2, newest=newest)
    assert status(i)["box"] is None and status(i)["version_revisions"]["nobg"] == made
    assert shown(i, made, IN_ITEM, (70, 70), IN_OTHER) == [False, True, True]  # both


def test_a_box_moved_during_a_real_tap(client, send, status, move, shown, monkeypatch):
    from backend.services import taps

    from .test_taps import ready

    i = send(LEFT)["image_id"]
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    url = f"/api/images/{i}"
    ready(client, url)
    body = client.post(f"{url}/select", json={"revision": 2, "points": [[0.25, 0.5]], "action": "remove"}).json()
    draw = taps.Taps._draw

    def slow(*args):
        move(i, None, 2)
        return draw(*args)

    monkeypatch.setattr(taps.Taps, "_draw", slow)
    res = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0}).json()
    assert res["box"] is None and status(i)["version_revisions"]["nobg"] == res["revision"]
    assert shown(i, res["revision"]) == [False, True]


def test_a_box_moved_during_a_real_edge_stroke(client, library, send, status, move, monkeypatch):
    from backend.services import edge_jobs

    from .test_edge_brush import finished, grown

    i = send(LEFT)["image_id"]

    def slow(crop):
        if len(status(i)["cutout_boxes"]) == 2:
            move(i, None, 2)
        return grown(crop)

    monkeypatch.setattr(edge_jobs, "_predict", slow)
    url = f"/api/images/{i}"
    job = client.post(f"{url}/edge", json={"revision": 2, "strokes": [{"points": [[70, 60], [130, 60]], "width": 48}]})
    done = finished(client, url, job.json()["job_id"])
    assert done["state"] == "done", done
    now = status(i)
    assert now["box"] is None and now["version_revisions"]["nobg"] == done["revision"]
    assert [v["source"] for v in now["cutout_sources"].values()] == ["model", "box", "box", "edge_brush", "box"]


@pytest.fixture
def memory(monkeypatch):
    """Called with "moves", there is no memory to move a box from now on, and with "all" none for a tap either."""
    from backend.services import model_process

    check, short = library_module._box_memory, [""]

    def checked(*args, work=False, **more):
        if short[0] == "all" or short[0] == "moves" and not work:
            raise model_process.LowMemory
        return check(*args, work=work, **more)

    monkeypatch.setattr(library_module, "_box_memory", checked)
    return lambda what: short.__setitem__(0, what)


@pytest.mark.parametrize("wanted", [RIGHT, None])
def test_a_move_during_a_real_tap_without_memory_is_told(client, send, status, move, shown, monkeypatch, memory,
                                                         wanted):
    """The tap's version can't get the moved box: it says so, with the box they want, and trying again works."""
    from backend.services import taps

    from .test_taps import ready

    i = send(LEFT)["image_id"]
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    url = f"/api/images/{i}"
    ready(client, url)
    body = client.post(f"{url}/select", json={"revision": 2, "points": [[0.25, 0.5]], "action": "remove"}).json()
    draw = taps.Taps._draw

    def slow(*args):
        move(i, wanted, 2)
        memory("moves")
        return draw(*args)

    monkeypatch.setattr(taps.Taps, "_draw", slow)
    res = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0}).json()
    made = res["revision"]
    told = {"touches": [], "cut": [], "left_out": False, "empty": False,
            "error": {"code": "box_failed", "message": library_module.BOX_FAILED}}
    assert res["box"] == wanted and res["box_result"] == {"revision": made, **told}
    now = status(i)  # and after loading it again
    assert (now["box"], now["box_result"], now["version_revisions"]["nobg"]) == (wanted, res["box_result"], made)
    assert now["cutout_boxes"][str(made)] == {"box": wanted, **told}
    assert shown(i, made) == [False, False]  # the tap is there, still in the earlier box
    memory("")
    again = move(i, wanted, made)
    assert again["box"] == wanted and (again["box_result"] or {"error": None})["error"] is None
    assert shown(i, again["revision"]) == [False, True]  # the tap's work and the moved box


def test_a_removing_tap_without_memory_is_refused_and_can_be_sent_again(client, send, status, shown, choose, memory):
    """What it takes away can reach under what the box hides: only now is that known. So nothing is saved."""
    i = send(LEFT)["image_id"]
    remove, before = choose(i), status(i)
    memory("all")
    for _ in range(3):
        refused = remove()
        assert refused.status_code == 503 and refused.json()["error"]["code"] == "low_memory" and status(i) == before
    memory("")
    res = remove().json()  # the same choice
    assert res["box"] == LEFT and shown(i, res["revision"]) == [False, False]


def test_a_tap_that_brings_back_is_saved_without_memory(client, library, send, status, move, shown, memory):
    """It shows what they did, and nothing says that something failed. The next move keeps it, also after an Undo."""
    i = send(LEFT)["image_id"]
    known = paint(library, i, 2, (90, 90, 110, 110), 0)
    assert status(i)["box_result"]["left_out"] is True
    memory("all")
    made = paint(library, i, known, OTHER, 255, removed=np.zeros(SIZE[::-1], bool))
    now = status(i)
    assert now["box"] == LEFT and now["version_revisions"]["nobg"] == made and shown(i, made) == [False, True]
    assert now["box_result"] == {  # not known yet, so no hint rather than an old one
        "revision": made, "touches": [], "cut": [], "left_out": False, "empty": False, "error": None}
    for source in ("tap", "edge_brush"):  # what this one changed isn't worked out yet: no second on top
        with pytest.raises(ApiError) as refused:
            paint(library, i, made, (60, 60, 70, 70), 255, source=source)
        assert refused.value.code == "low_memory" and status(i) == now
    memory("")
    more = paint(library, i, made, (60, 60, 70, 70), 0)  # with room: both are recorded
    places = [IN_ITEM, (65, 65), IN_OTHER]
    assert shown(i, move(i, {**LEFT, "w": 0.45}, more)["revision"], *places) == [False, False, True]
    use(client, i, made)  # Undo
    assert shown(i, move(i, {**LEFT, "w": 0.35}, made)["revision"], *places) == [False, True, True]
    use(client, i, known)
    assert shown(i, move(i, {**LEFT, "w": 0.35}, known)["revision"], *places) == [False, True, False]


def area(*parts):
    mask = np.zeros(SIZE[::-1], bool)
    for x0, y0, x1, y1 in parts:
        mask[y0:y1, x0:x1] = True
    return mask


HALF, STROKE = (60, 60, 90, 140), ((130, 60, 200, 140), 255, "edge_brush", None)
HIDDEN = (260, 60, 300, 140)
CHANGES = {
    "removed, partly hidden": [(HALF, 0, "tap", area(HALF, HIDDEN))],
    "removed, only what is seen": [(HALF, 0, "tap", area(HALF))],
    "brought back": [(OTHER, 255, "tap", None)],
    "a stroke draws an edge outside": [STROKE],
    "tap, then stroke": [((90, 90, 95, 95), 0, "tap", None), STROKE],
    "stroke, then tap": [STROKE, ((90, 90, 95, 95), 0, "tap", None)],
    "brought back, then removed with hidden": [(OTHER, 255, "tap", None), (HIDDEN, 0, "tap", area(HIDDEN))],
}


@pytest.mark.parametrize("to", [None, RIGHT, {**LEFT, "w": 0.3}], ids=["whole", "right", "smaller"])
@pytest.mark.parametrize("changes", CHANGES)
def test_the_same_with_and_without_memory(library, send, move, memory, changes, to):
    """By Habibi. A change refused for lack of memory is sent again, as the page does."""
    pictures = []
    for short in ("", "all"):
        i = send(LEFT)["image_id"]
        last = 2
        for where, alpha, source, removed in CHANGES[changes]:
            memory(short)
            try:
                last = paint(library, i, last, where, alpha, source=source, removed=removed)
            except ApiError as exc:
                assert exc.code == "low_memory"
                memory("")
                last = paint(library, i, last, where, alpha, source=source, removed=removed)
        memory("")
        path = library.image_path("local", i, revision=move(i, to, last)["revision"])
        pictures.append(np.array(Image.open(path).convert("RGBA")))
    assert (pictures[0] == pictures[1]).all()


@pytest.mark.parametrize("wanted", [RIGHT, None])
def test_a_tap_without_memory_while_the_box_moves_is_refused(library, send, status, move, memory, wanted):
    """Both can't be kept without room: a clear answer before anything is saved."""
    i = send(LEFT)["image_id"]
    newest = library.newest_cutout(i)
    move(i, wanted, 2)
    before, files = status(i), sorted(p.name for p in library.root.rglob("*"))
    memory("all")
    data = library.image_path("local", i, revision=2).read_bytes()
    with pytest.raises(ApiError) as refused:  # also one that takes nothing away
        library.save_revision("local", i, "nobg", data, source="tap", based_on=2, newest=newest)
    assert refused.value.code == "low_memory"
    assert status(i) == before and sorted(p.name for p in library.root.rglob("*")) == files


@pytest.mark.parametrize("box_ends, outcome", [(True, ("done", "refine", None)), (False, ("failed", None, "low_memory"))])
def test_an_edge_stroke_waits_for_the_box_being_drawn(client, send, monkeypatch, box_ends, outcome):
    """Another photo's box takes the memory for a moment: the stroke gets the model or says so, never the quick edge."""
    import threading

    from backend.services import edge_jobs, model_process

    from .test_edge_brush import finished, grown

    i = send()["image_id"]
    models = model_process.models
    monkeypatch.delenv("STUDIO_FAKE_MODELS", raising=False)
    monkeypatch.setattr(edge_jobs, "_predict", grown)
    monkeypatch.setattr(model_process, "BOX_IN_THE_WAY_SECONDS", 5 if box_ends else 0.2)
    monkeypatch.setattr(models, "_memory", lambda: (models._needed("cutout"), 0))
    monkeypatch.setattr(models, "has_memory", model_process.ModelProcess.has_memory.__get__(models))
    monkeypatch.setattr(models, "_box_takes", 500)
    if box_ends:
        threading.Timer(0.4, lambda: setattr(models, "_box_takes", 0)).start()
    url = f"/api/images/{i}"
    job = client.post(f"{url}/edge", json={"revision": 1, "strokes": [{"points": [[70, 60], [130, 60]], "width": 48}]})
    done = finished(client, url, job.json()["job_id"])
    assert (done["state"], done["method"], done["error"]) == outcome


@pytest.fixture
def stroke(client, status, move, monkeypatch, memory):
    """Sends the same edge stroke on version 2. stroke(during=...) runs something once, while it is worked out."""
    from backend.services import edge_jobs

    from .test_edge_brush import finished, grown

    waiting = []

    def slow(crop):
        if waiting:
            waiting.pop()()
        return grown(crop)

    monkeypatch.setattr(edge_jobs, "_predict", slow)

    def send_it(i, during=None, wait=True):
        waiting[:] = [during] if during else []
        url = f"/api/images/{i}"
        job = client.post(f"{url}/edge", json={"revision": 2, "strokes": [
            {"points": [[70, 60], [130, 60]], "width": 48}]}).json()["job_id"]
        return finished(client, url, job) if wait else lambda: finished(client, url, job)
    return send_it


@pytest.mark.parametrize("wanted", [RIGHT, None])
@pytest.mark.parametrize("times", [1, 3])
def test_a_stroke_sent_again_after_low_memory_keeps_the_moved_box(send, status, move, memory, stroke, wanted, times):
    i = send(LEFT)["image_id"]

    def during():
        move(i, wanted, 2)
        memory("all")

    assert stroke(i, during)["error"] == "low_memory"
    for _ in range(times - 1):
        assert stroke(i)["error"] == "low_memory" and status(i)["box"] == wanted
    memory("")
    done = stroke(i)
    now = status(i)
    assert done["state"] == "done" and now["version_revisions"]["nobg"] == done["revision"]
    assert now["box"] == wanted and "edge_brush" in {v["source"] for v in now["cutout_sources"].values()}


def test_a_stroke_sent_again_while_the_first_still_runs_keeps_the_moved_box(send, status, move, memory, stroke):
    """The connection was lost: the page doesn't know that the server has it."""
    i = send(LEFT)["image_id"]
    second = []

    def during():
        move(i, RIGHT, 2)
        second.append(stroke(i, during=lambda: memory(""), wait=False))
        memory("all")

    assert stroke(i, during)["error"] == "low_memory"
    assert second[0]()["state"] == "done" and status(i)["box"] == RIGHT


def test_a_stroke_without_memory_saves_nothing(send, status, memory, stroke):
    i = send(LEFT)["image_id"]
    before = status(i)
    memory("all")
    assert stroke(i)["error"] == "low_memory" and status(i) == before
    memory("")
    assert stroke(i)["state"] == "done"


def test_a_stroke_without_low_memory_before_it_is_as_before(send, status, move, stroke):
    i = send(LEFT)["image_id"]
    assert stroke(i)["state"] == "done"
    move(i, RIGHT, 2, newest=status(i)["version_revisions"]["nobg"])
    assert stroke(i)["state"] == "done"  # on version 2 again, on purpose, after an Undo: its box
    assert status(i)["box"] == LEFT


def test_a_tap_on_a_version_waiting_for_its_box_keeps_both(library, send, status, move, shown, memory):
    i = send(LEFT)["image_id"]
    newest = library.newest_cutout(i)
    move(i, RIGHT, 2)
    memory("moves")
    img = np.array(Image.open(library.image_path("local", i, revision=2)).convert("RGBA"))
    img[90:110, 90:110] = 0
    made = library.save_revision("local", i, "nobg", png(Image.fromarray(img)), source="edge_brush", based_on=2,
                                 newest=newest)
    more = paint(library, i, made, (60, 60, 80, 80), 0)
    assert status(i)["box"] == RIGHT and status(i)["box_result"]["error"]["code"] == "box_failed"
    memory("")
    assert shown(i, move(i, None, more)["revision"], IN_ITEM, (70, 70), IN_OTHER) == [False, False, True]


def test_a_tap_by_an_older_app_on_such_a_version_keeps_what_the_box_hid(library, send, move, shown, memory):
    """After going back: that app leaves no row, so what it changed is worked out from the picture it changed."""
    i = send(LEFT)["image_id"]
    newest = library.newest_cutout(i)
    move(i, RIGHT, 2)
    memory("moves")
    data = library.image_path("local", i, revision=2).read_bytes()
    made = library.save_revision("local", i, "nobg", data, source="edge_brush", based_on=2, newest=newest)
    more = paint(library, i, made, (90, 90, 110, 110), 0)
    library._db.execute("DELETE FROM cutout_boxes WHERE photo_id = ? AND number = ?", (i, more))
    library._db.execute("DELETE FROM cutout_work WHERE photo_id = ? AND number = ?", (i, more))
    memory("")
    assert shown(i, move(i, None, more)["revision"]) == [False, True]


def test_moved_while_a_new_cutout_was_drawn_without_memory_for_it(library, send, status, move, shown, monkeypatch, memory):
    i = send(LEFT, cut=False)["image_id"]
    draw = boxes.draw

    def slow(*args):
        move(i, RIGHT, None)
        memory("moves")
        return draw(*args)

    monkeypatch.setattr(boxes, "draw", slow)
    batch_work.process_next_photo(library)
    now = status(i)
    assert now["box"] == RIGHT and now["box_result"]["error"]["code"] == "box_failed" and shown(i, 2) == [True, False]
    monkeypatch.setattr(boxes, "draw", draw)
    memory("")
    assert shown(i, move(i, RIGHT, 2)["revision"]) == [False, True]


# --- Undo

def use(client, i, revision):
    base = client.get(f"/api/images/{i}/edit").json()["revision"]
    res = client.put(f"/api/images/{i}/edit", json={"base_revision": base, "state": {
        "version": 1, "source": {"removeBackground": True, "cutoutRevision": revision}}})
    assert res.status_code == 200, res.text


def test_after_an_undo_the_old_box_counts(client, send, status, move, shown):
    i = send(LEFT)["image_id"]
    use(client, i, 2)
    moved = move(i, RIGHT, 2)
    assert (moved["revision"], moved["box"], moved["box_result"]["revision"]) == (3, RIGHT, 3)  # before it is saved
    use(client, i, 3)
    assert status(i)["box"] == RIGHT
    use(client, i, 2)  # Undo
    now = status(i)
    assert now["box"] == LEFT and now["box_result"]["revision"] == 2 and now["version_revisions"]["nobg"] == 3
    again = client.post("/api/remove-bg", json={"image_id": i}).json()  # a new model run: the box on the screen
    assert again["box"] == LEFT and shown(i, again["revision"]) == [True, False]
    assert move(i, None, 2)["box"] is None  # and moving on from the older version works


@pytest.fixture
def choose(client, monkeypatch):
    """Choose the left thing on version 2, to remove it. Returns what presses "Remove"."""
    from .test_taps import ready

    def _choose(i):
        monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
        url = f"/api/images/{i}"
        ready(client, url)
        choice = client.post(f"{url}/select", json={"revision": 2, "points": [[0.25, 0.5]], "action": "remove"}).json()
        return lambda **more: client.post(f"{url}/select/apply",
                                          json={"selection_id": choice["selection_id"], "area": 0, **more})
    return _choose


def test_a_box_moved_between_choosing_and_removing(client, send, status, move, shown, choose):
    i = send(LEFT)["image_id"]
    use(client, i, 2)
    remove = choose(i)
    moved = move(i, None, 2)["revision"]  # on another device, before or after its edit is saved
    res = remove().json()
    assert res["box"] is None and shown(i, res["revision"]) == [False, True]
    use(client, i, moved)
    res = remove(instead_of=res["revision"]).json()
    assert res["box"] is None and shown(i, res["revision"]) == [False, True]


def test_an_old_choice_after_a_move_and_its_undo_asks_again(client, send, status, move, shown, choose):
    i = send(LEFT)["image_id"]
    use(client, i, 2)
    remove = choose(i)
    use(client, i, move(i, None, 2)["revision"])
    use(client, i, 2)  # Undo
    before = status(i)
    res = remove()
    assert (res.status_code, res.json()["error"]["code"]) == (409, "cutout_changed")
    assert "Tap again" in res.json()["error"]["message"]
    assert status(i) == before
    res = choose(i)().json()  # choosing again works, with the box on the screen
    assert res["box"] == LEFT and shown(i, res["revision"]) == [False, False]


def test_an_edit_saved_after_choosing_is_no_reason_to_ask_again(client, send, choose):
    i = send(LEFT)["image_id"]
    use(client, i, 2)
    remove = choose(i)
    use(client, i, 2)
    assert remove().json()["box"] == LEFT


def test_a_full_batch_keeps_the_work_a_moved_box_goes_on_using(library, send, move, shown):
    i = send(LEFT)["image_id"]
    tapped = paint(library, i, 2, (90, 90, 110, 110), 0)
    move(i, RIGHT, 2)  # after an Undo of the tap: the newest version, without it
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(library, "_make_room", lambda batch, photo, incoming: library._droppable(photo))
        first = move(i, None, tapped)["revision"]  # after another Undo, not saved
    assert not library._one("SELECT 1 FROM revisions WHERE photo_id = ? AND number = ?", i, tapped)
    assert shown(i, first) == [False, True]
    assert shown(i, move(i, LEFT, first)["revision"]) == [False, False]
    counted, there, copies = stored(library, i)
    assert counted == there and copies == 1


@pytest.mark.parametrize("key", ["cutoutRevision", "originalRevision"])
def test_a_version_number_that_cannot_exist(client, library, send, status, key):
    i = send(LEFT)["image_id"]
    huge = {"version": 1, "source": {"removeBackground": True, "cutoutRevision": 2, key: 2**70}}
    for url, call in ((f"/api/images/{i}/edit", {"base_revision": 0, "state": huge}),
                      (f"/api/images/{i}/render", {"state": huge})):
        res = client.request("PUT" if url.endswith("edit") else "POST", url, content=json.dumps(call),
                             headers={"Content-Type": "application/json"})
        assert res.status_code == 422, res.text
    library._db.execute("REPLACE INTO edits VALUES (?, 1, ?)", (i, json.dumps(huge)))  # saved before this check
    assert client.get("/api/images").status_code == 200 and status(i)["box"] == LEFT
    use(client, i, 2)  # and it can be repaired


# --- when the box fails

@pytest.fixture
def no_box_memory(monkeypatch):
    """No room for a box. Returns the switch: call it with True when there is room again."""
    from backend.services import model_process

    room = [False]
    monkeypatch.delenv("STUDIO_FAKE_MODELS", raising=False)
    monkeypatch.setattr(model_process.models, "has_box_memory", lambda needed: room[0])
    monkeypatch.setattr(model_process, "BOX_WAIT_SECONDS", 0.05)
    monkeypatch.setattr(model_process, "BOX_MOVE_WAIT_SECONDS", 0.05)
    return lambda now: room.__setitem__(0, now)


def test_without_memory_for_the_box_the_photo_is_cut_out_whole(library, send, status, move, shown, no_box_memory):
    first, other = send(LEFT, cut=False)["image_id"], send(cut=False)["image_id"]
    assert batch_work.process_next_photo(library) and batch_work.process_next_photo(library)  # nobody waits for it
    assert status(other)["version_revisions"] == {"nobg": 1}
    now = status(first)
    assert now["box"] == LEFT and now["box_result"]["error"]["code"] == "box_failed" and shown(first, 1) == [True, True]
    refused = move(first, LEFT, 1, 503)  # "Try again", still no room: a clear answer, and nothing changed
    assert refused["error"]["code"] == "low_memory" and status(first) == now
    no_box_memory(True)
    again = move(first, LEFT, 1)
    assert again["box_result"]["error"] is None and shown(first, again["revision"]) == [True, False]


@pytest.mark.parametrize("box", [None, boxes.Box(0.05, 0.1, 0.45, 0.8), boxes.Box(0.45, 0.0, 0.02, 0.02)])
@pytest.mark.parametrize("worked", [False, True])
def test_drawing_in_place_gives_the_same_files_and_keeps_its_sources(box, worked, tmp_path):
    """Large photos are drawn in bands to save memory: the same as whole copies would give."""
    from backend.services import item_box
    from backend.services.batch_work import _thumb

    pixels = np.random.default_rng(3).integers(0, 256, (200, 300, 4), np.uint8)
    pixels[..., 3] = 0
    pixels[40:160, 30:130, 3] = pixels[60:150, 190:270, 3] = 255
    source, work = tmp_path / "whole.png", None
    Image.fromarray(pixels).save(source, dpi=(72, 72))
    stored = source.read_bytes()
    expected = pixels.copy()
    if worked:
        work = boxes.Work.none((300, 200))
        work.where[50:80, 40:70], work.where[70:140, 200:240] = boxes.CHANGED, boxes.BROUGHT_BACK
        work.pixels[70:140, 200:240] = (1, 2, 3, 255)
        expected[work.where > 0] = work.pixels[work.where > 0]
        kept = work.pixels.copy(), work.where.copy()
    if box:
        expected = np.array(item_box.apply_box(Image.fromarray(expected), box).image)
        if worked:
            expected[70:140, 200:240] = (1, 2, 3, 255)
    for whole in (source, stored):
        made = boxes.draw(1, whole, box, work)
        assert made.data == boxes._png(expected) and made.thumb == _thumb(Image.fromarray(expected))
    assert source.read_bytes() == stored
    if worked:
        assert (work.pixels == kept[0]).all() and (work.where == kept[1]).all()


def test_a_photo_with_a_box_never_holds_up_the_others(client, library, send, status, move, monkeypatch):
    """With the real memory checks: room for the model, 1 MB short for the box as well."""
    from backend.services import model_process

    models, process = model_process.models, model_process.ModelProcess
    monkeypatch.setattr(models, "_loaded", {"cutout": 0.0})
    monkeypatch.setattr(models, "current", "cutout")  # another photo is in the model
    room = [model_process.memory_needed("cutout") + model_process.box_need(200 * 200) - 1]
    monkeypatch.setattr(models, "_memory", lambda: (room[0], 0))
    for name in ("has_memory", "has_box_memory"):  # conftest says yes to both
        monkeypatch.setattr(models, name, getattr(process, name).__get__(models))
    monkeypatch.setattr(model_process, "BOX_WAIT_SECONDS", 0.05)
    monkeypatch.delenv("STUDIO_FAKE_MODELS", raising=False)
    before, boxed, behind = (send(box, cut=False)["image_id"] for box in (None, LEFT, None))
    batch = client.post("/api/batches", json={}).json()["id"]
    client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(scene()))}, data={"client_key": "k"})
    client.post(f"/api/batches/{batch}/start", json={})
    while batch_work.process_next_photo(library):
        pass
    assert library.waiting_reason is None
    assert all(status(i)["version_revisions"] == {"nobg": 1} for i in (before, boxed, behind))
    assert [p["state"] for p in client.get(f"/api/batches/{batch}").json()["photos"]] == ["done"]
    assert status(boxed)["box_result"]["error"]["code"] == "box_failed" and status(boxed)["error"] is None
    room[0] += 100
    assert move(boxed, LEFT, 1)["box_result"]["error"] is None


@pytest.mark.parametrize("box", [LEFT, None])
def test_the_box_is_drawn_before_the_next_photo_is_in_the_model(library, send, status, monkeypatch, box):
    """1000 MB are free beside the idle model: enough for a box, but not while the next photo is in the model."""
    import threading

    from backend.services import model_process

    models, process, finish, predict = model_process.models, model_process.ModelProcess, bg_removal.finish, bg_removal.predict
    monkeypatch.setattr(batch_work, "OVERLAP", True)
    monkeypatch.setattr(models, "_loaded", {"cutout": 0.0})
    monkeypatch.setattr(models, "_memory", lambda: (1000, model_process.memory_needed("cutout") - 1000))
    for name in ("has_memory", "has_box_memory"):
        monkeypatch.setattr(models, name, getattr(process, name).__get__(models))
    monkeypatch.setattr(model_process, "BOX_WAIT_SECONDS", 0.05)
    monkeypatch.delenv("STUDIO_FAKE_MODELS", raising=False)
    third, seen = threading.Event(), []

    def running(source, model=None):
        seen.append("run")
        if len([s for s in seen if s == "run"]) == 3:
            third.set()
        with models._starting("cutout"):
            time.sleep(0.15)
            return predict(source)

    def finishing(source, bgcolor=None):
        if seen.count("finish") == 1:  # the second photo
            seen.append("third already runs" if third.wait(1) else "third waits")
        seen.append("finish")
        return finish(source)

    monkeypatch.setattr(bg_removal, "predict", running)
    monkeypatch.setattr(bg_removal, "finish", finishing)
    ids = [send(b, cut=False)["image_id"] for b in (LEFT, box, LEFT)]
    while batch_work.process_next_photo(library):
        pass
    batch_work.wait_finished()
    for i, wanted in zip(ids, (LEFT, box, LEFT)):
        now = status(i)
        assert now["box"] == wanted and (now["box_result"] or {"error": None})["error"] is None
    assert ("third waits" if box else "third already runs") in seen  # without a box as early as before


def test_a_tap_goes_first_while_a_box_is_drawn(library, send, status, monkeypatch):
    """The queue waits for the box, but not with the model in its hands, and then lets the tap go first."""
    from backend.services import model_process

    models, draw, free = model_process.models, boxes.draw, []
    monkeypatch.setattr(batch_work, "OVERLAP", True)
    monkeypatch.setattr(models, "taps_waiting", 0)

    def drawing(*args):
        models.taps_waiting = 1
        free.append(not models.busy)
        return draw(*args)

    monkeypatch.setattr(boxes, "draw", drawing)
    ids = [send(b, cut=False)["image_id"] for b in (LEFT, None)]
    assert batch_work.process_next_photo(library) and free == [True]
    assert batch_work.process_next_photo(library) is False and status(ids[1])["version_revisions"] == {}
    models.taps_waiting = 0
    assert batch_work.process_next_photo(library)
    batch_work.wait_finished()


def test_moving_a_box_without_memory_changes_nothing(library, send, status, move, no_box_memory):
    no_box_memory(True)
    i = send(LEFT)["image_id"]
    no_box_memory(False)
    before, files = status(i), sorted(p.name for p in library.root.rglob("*"))
    for box in (RIGHT, None):
        assert move(i, box, 2, 503)["error"]["code"] == "low_memory"
    assert status(i) == before and sorted(p.name for p in library.root.rglob("*")) == files


def test_the_wait_for_box_memory_ends_when_there_is_room(monkeypatch):
    import threading

    from backend.services import model_process

    process = model_process.ModelProcess(["true"])
    memory = [599, 0]
    monkeypatch.setattr(process, "_memory", lambda: tuple(memory))
    with pytest.raises(model_process.LowMemory):
        with process.box_memory(0, 600):
            pass
    threading.Timer(0.1, lambda: memory.__setitem__(0, 600)).start()
    with process.box_memory(5, 600):
        with pytest.raises(model_process.LowMemory):  # one box at a time
            with process.box_memory(0.05, 600):
                pass
    process._loaded["cutout"] = 0.0
    assert process.has_box_memory(600)  # loaded, but not running: it checks for itself before its next run
    process.current = "cutout"  # running: it may still grow to its need
    assert not process.has_box_memory(600)
    memory[1] = model_process.memory_needed("cutout")
    assert process.has_box_memory(600)


def test_a_smaller_photo_needs_less_memory_for_its_box():
    from backend.services.model_process import box_need

    assert (box_need(25_000_000), box_need(25_000_000, work=True)) == (500, 600)
    assert (box_need(12_000_000), box_need(12_000_000, work=True)) == (292, 340)


FAILED = {"touches": [], "cut": [], "left_out": False, "empty": False}


def no_room_for_the_box(monkeypatch, library):
    from backend.errors import ApiError

    check, draw = library._check_disk, boxes.draw
    drawn = []

    def full(incoming=0):
        if drawn:
            raise ApiError(507, "storage_full", "The disk is full.")
        check(incoming)

    monkeypatch.setattr(library, "_check_disk", full)
    monkeypatch.setattr(boxes, "draw", lambda *a: drawn.append(1) or draw(*a))


def broken(monkeypatch, library):
    def fail(*args):
        raise RuntimeError("broken")
    monkeypatch.setattr(boxes, "draw", fail)


@pytest.mark.parametrize("trouble", [no_room_for_the_box, broken])
@pytest.mark.parametrize("batch", [False, True])
def test_a_box_that_fails_never_costs_the_cutout(client, library, send, status, move, shown, trouble, batch):
    image = send(LEFT, cut=False)
    i = image["image_id"]
    folder = library._one("SELECT batch_id FROM photos WHERE id = ?", i)["batch_id"]
    if batch:  # the same photo as one of a batch
        library._db.execute("UPDATE batches SET kind = 'batch', marketplaces = '[\"ebay\"]' WHERE id = ?", (folder,))
    with pytest.MonkeyPatch.context() as patch:
        trouble(patch, library)
        assert batch_work.process_next_photo(library)
    photo = library._one("SELECT * FROM photos WHERE id = ?", i)
    assert (photo["state"], photo["error"]) == ("done", None)
    info = library.photo_box("local", folder, i, None) if batch else status(i)
    assert info["box"] == LEFT and list(info["cutout_boxes"]) == ["1"]
    result = info["box_result"]
    assert result["error"]["code"] == "box_failed" and result["error"]["message"]
    assert {k: result[k] for k in FAILED} == FAILED and info["cutout_boxes"]["1"]["error"] == result["error"]
    counted, there, _ = stored(library, i)
    assert counted == there and len(list((library.root / folder).glob("*.png"))) == 2  # photo and cutout, no half-written box
    url = f"/api/batches/{folder}/photos/{i}" if batch else f"/api/images/{i}"
    again = client.put(f"{url}/box", json={"box": LEFT, "revision": 1, "newest_revision": 1}).json()  # "Try again"
    assert again["revision"] == 2 and again["box_result"]["error"] is None and again["box"] == LEFT


def test_a_move_that_fails_changes_nothing(library, send, status, move, monkeypatch):
    from backend.errors import ApiError

    i = send(LEFT)["image_id"]
    before, files = status(i), sorted(p.name for p in library.root.rglob("*"))
    monkeypatch.setattr(library, "_make_room", lambda *a: (_ for _ in ()).throw(ApiError(409, "batch_full", "Full.")))
    assert move(i, RIGHT, 2, 409)["error"]["code"] == "batch_full"
    assert status(i) == before and sorted(p.name for p in library.root.rglob("*")) == files


def test_a_full_batch_keeps_a_new_cutout_without_the_box(client, library, send, status, monkeypatch):
    from backend.errors import ApiError

    i = send(LEFT)["image_id"]
    make_room, tries = library._make_room, []

    def full_for_two(batch, photo, incoming):
        tries.append(incoming)
        if len(tries) == 1:
            raise ApiError(409, "batch_full", "Full.")
        return make_room(batch, photo, incoming)

    monkeypatch.setattr(library, "_make_room", full_for_two)
    after = client.post("/api/remove-bg", json={"image_id": i}).json()
    assert tries[1] < tries[0] and after["revision"] == 3
    assert after["box_result"]["error"]["code"] == "box_failed" and after["box"] == LEFT
    assert after["edge_check"] and after["edge_check"]["revision"] == 3
    plain = send()["image_id"]  # the check is of the whole cutout, as without a box
    whole = status(plain)["edge_check"]
    assert {k: v for k, v in after["edge_check"].items() if k != "revision"} == {
        k: v for k, v in whole.items() if k != "revision"}
    counted, there, _ = stored(library, i)
    assert counted == there


def test_old_box_rows_go_with_their_versions(library, send, move, monkeypatch):
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 4)
    i = send(LEFT)["image_id"]
    revision = 2
    for n in range(8):
        revision = move(i, RIGHT if n % 2 == 0 else LEFT, revision)["revision"]
    kept = {r["number"] for r in library._all("SELECT number FROM revisions WHERE photo_id = ?", i)}
    assert {r["number"] for r in library._all("SELECT number FROM cutout_boxes")} <= kept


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
    res = client.put(f"{url}/box", json={"box": LEFT, "revision": 1, "newest_revision": 1})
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


def test_a_box_version_always_leads_to_the_whole_model_cutout(library, send, move):
    """How a tap to bring something back finds the model's own edge, also in the version before the box."""
    from backend.services.taps import get_taps

    i = send(LEFT)["image_id"]
    moved = move(i, RIGHT, 2)["revision"]
    tapped = paint(library, i, moved, (270, 70, 280, 80), 0)
    whole = move(i, None, tapped)["revision"]
    before = send()["image_id"]
    later = move(before, LEFT, 1)["revision"]
    for photo, revision in ((i, 2), (i, moved), (i, tapped), (i, whole), (before, later)):
        assert get_taps()._untouched("local", photo, revision, None) == library.image_path("local", photo, revision=1)
