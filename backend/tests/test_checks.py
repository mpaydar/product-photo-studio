"""The check after each photo: which things to mention, named only when sure. Drawn masks, a stand-in model."""
import numpy as np

from backend.services import batch_work, taps as taps_module
from backend.services.checks import find

from .conftest import png, product_photo

NAMES = ["person", "cup", "mouse", "dining table", "tv", "bowl"]
PERSON, CUP, MOUSE, TABLE, TV, BOWL = range(6)


def box(x0, y0, x1, y1, size=(100, 200)):
    m = np.zeros(size, bool)
    m[y0:y1, x0:x1] = True
    return m


ITEM = box(60, 20, 140, 80)


def area_of(detections):
    """The stand-in tap model: the detection's own box at its centre."""
    def decode(point):
        for x, y, w, h, *_ in detections:
            if x <= point[0] <= x + w and y <= point[1] <= y + h:
                return [box(int(x), int(y), int(x + w), int(y + h))]
        return []
    return decode


def run(detections, cutout=ITEM, item=ITEM):
    detections = np.array(detections, np.float32).reshape(-1, 6)
    return find(item, cutout, detections, NAMES, area_of(detections))


def test_a_sure_thing_touching_is_named_and_the_item_never_is():
    found = run([[141, 40, 20, 20, 0.7, CUP], [60, 20, 80, 60, 0.9, MOUSE], [55, 15, 90, 70, 0.95, TV]])
    assert [(t["kind"], t["name"]) for t in found] == [("touching", "cup")]
    x, y = found[0]["point"]
    assert 141 <= x < 161 and 40 <= y < 60


def test_unsure_surfaces_and_far_things_are_left_out():
    assert run([[141, 40, 20, 20, 0.39, CUP]]) == []  # not sure enough
    assert run([[0, 80, 200, 20, 0.9, TABLE]]) == []  # what the item stands on
    assert run([[175, 0, 20, 10, 0.39, BOWL]]) == []  # far from the item and not sure


def test_in_front_comes_first_and_only_two_are_shown():
    cable = box(90, 5, 96, 45)  # lies across the item's top edge, not named by the detector
    cutout = ITEM | cable | box(150, 40, 158, 48)  # and a piece beside it
    # As in a real photo, the item's area doesn't include what lies in front of it
    found = run([[141, 40, 20, 20, 0.7, CUP], [30, 40, 20, 20, 0.8, BOWL]], cutout=cutout, item=ITEM & ~cable)
    assert [(t["kind"], t["name"]) for t in found] == [("in_front", None), ("touching", "cup")]


def test_a_sure_thing_elsewhere_is_also_in_the_photo_and_comes_last():
    far_bowl = [175, 0, 20, 10, 0.9, BOWL]
    assert [(t["kind"], t["name"]) for t in run([far_bowl])] == [("also", "bowl")]
    found = run([far_bowl, [141, 40, 20, 20, 0.7, CUP], [35, 40, 20, 20, 0.8, BOWL]])  # 6 px away: near
    assert [(t["kind"], t["name"]) for t in found] == [("touching", "cup"), ("near", "bowl")], "two at most"
    assert run([[0, 0, 200, 15, 0.9, TABLE]]) == [], "a surface never is"


def test_a_person_at_the_item_is_only_ever_a_hand():
    found = run([[100, 50, 80, 50, 0.8, PERSON]], item=ITEM & ~box(100, 50, 140, 80))  # over the item's corner
    assert [(t["kind"], t["name"]) for t in found] == [("in_front", "hand")]
    assert run([[170, 0, 30, 30, 0.9, PERSON]]) == []  # someone in the background: never mentioned


def test_a_hand_only_when_sure_and_on_the_item():
    hand = ITEM & ~box(100, 50, 140, 80)  # the hand hides the item's corner
    unsure = run([[100, 50, 80, 50, 0.45, PERSON]], item=hand)
    assert [t["name"] for t in unsure] == [None], "unsure: never named a hand; what the cutout kept is still shown"
    # A chair with clothes beside the item (laptop-close.jpg): sure enough, but barely over the item's outline
    assert run([[0, 0, 62, 100, 0.8, PERSON]]) == []
    assert run([[0, 0, 62, 100, 0.8, PERSON]], cutout=ITEM | box(30, 30, 59, 70)) != [], \
        "what the cutout kept there is still shown, as a piece without a name"
    assert [t["name"] for t in run([[0, 0, 62, 100, 0.8, PERSON]], cutout=ITEM | box(30, 30, 59, 70))] == [None]
    assert [t["name"] for t in run([[100, 50, 80, 50, 0.5, PERSON]], item=hand)] == ["hand"]


def test_a_table_the_cutout_kept_is_never_clutter():
    table = box(40, 80, 160, 100)  # the cutout kept the table under the item
    assert run([[40, 80, 120, 20, 0.6, TABLE]], cutout=ITEM | table) == []
    assert [t["name"] for t in run([], cutout=ITEM | table)] == [None], "without the detector it is a piece"


def test_a_piece_shaped_like_an_unsure_table_is_the_table():
    legs = box(40, 80, 160, 100) & ~box(45, 80, 155, 95)  # thin: the tap model only finds bits of it
    found_bits = lambda point: [box(point[0], point[1], point[0] + 1, point[1] + 1)]  # noqa: E731
    table = np.array([[40, 80, 120, 20, 0.33, TABLE]], np.float32)
    assert find(ITEM, ITEM | legs, table, NAMES, found_bits) == []
    cable = box(100, 80, 140, 83)  # touches the item and lies on the table, much smaller than it
    assert [t["kind"] for t in find(ITEM, ITEM | cable, table, NAMES, found_bits)] == ["touching"]


def test_a_piece_inside_the_items_own_box_is_part_of_it():
    edge = box(60, 80, 140, 84)  # the item's bottom edge, which its area missed
    assert run([[60, 20, 80, 64, 0.8, MOUSE]], cutout=ITEM | edge) == []
    assert [t["kind"] for t in run([], cutout=ITEM | edge)] == ["touching"], "without the box it is a piece"


def _ready_photo(client, upload, library, monkeypatch):
    image = upload(png(product_photo()))
    client.post(f"/api/images/{image}/cutout")
    assert batch_work.process_next_photo(library)
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    client.post(f"/api/images/{image}/select/prepare")
    taps_module.get_taps()._prepared[image].done.wait(5)
    return image, client.get(f"/api/images/{image}/status").json()["version_revisions"]["nobg"]


def test_the_check_runs_on_the_item_the_seller_chose(client, upload, library, monkeypatch):
    image, revision = _ready_photo(client, upload, library, monkeypatch)
    url = f"/api/images/{image}/select"
    assert client.get(url).json()["checks"] is None, "nothing is checked before the seller chooses"
    for body in ({"revision": revision, "points": [[0.5, 0.5]]}, {"revision": revision}):  # a keep tap, or "that's my item"
        response = client.post(f"{url}/check", json=body)
        assert response.status_code == 200, response.text
        checks = response.json()["checks"]
        assert isinstance(checks, list) and len(checks) <= 2  # the stand-in model's discs only show the flow
        assert all(set(c) == {"kind", "name", "box", "point", "mask"} for c in checks)
        assert client.get(url).json()["checks"] == checks
    # A tap on the table chooses background: the cutout is the item then, as without taps
    assert client.post(f"{url}/check", json={"revision": revision, "points": [[0.02, 0.02]]}).json()["checks"] == checks
    assert client.post(f"{url}/check", json={"revision": revision, "points": []}).status_code == 422
    assert client.post(f"{url}/check", json={"revision": revision + 9}).status_code == 404


def test_off_when_switched_off(client, upload, library, monkeypatch):
    image, revision = _ready_photo(client, upload, library, monkeypatch)
    monkeypatch.setattr(taps_module, "CHECKS", False)
    assert client.post(f"/api/images/{image}/select/check", json={"revision": revision}).json() == {"checks": []}
