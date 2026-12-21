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
    assert run([[175, 0, 20, 10, 0.9, BOWL]]) == []  # far from the item


def test_in_front_comes_first_and_only_two_are_shown():
    cable = box(90, 5, 96, 45)  # lies across the item's top edge, not named by the detector
    cutout = ITEM | cable | box(150, 40, 158, 48)  # and a piece beside it
    # As in a real photo, the item's area doesn't include what lies in front of it
    found = run([[141, 40, 20, 20, 0.7, CUP], [30, 40, 20, 20, 0.8, BOWL]], cutout=cutout, item=ITEM & ~cable)
    assert [(t["kind"], t["name"]) for t in found] == [("in_front", None), ("touching", "cup")]


def test_a_person_at_the_item_is_only_ever_a_hand():
    found = run([[100, 50, 80, 50, 0.8, PERSON]], item=ITEM & ~box(100, 50, 140, 80))  # over the item's corner
    assert [(t["kind"], t["name"]) for t in found] == [("in_front", "hand")]
    assert run([[170, 0, 30, 30, 0.9, PERSON]]) == []  # someone in the background: never mentioned


def test_the_check_comes_with_the_preparation(client, upload, library, monkeypatch):
    monkeypatch.setattr(taps_module, "CHECKS", True)
    image = upload(png(product_photo()))
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    url = f"/api/images/{image}/select"
    client.post(f"{url}/prepare")
    taps_module.get_taps()._prepared[image].done.wait(5)
    assert client.get(url).json()["checks"] is None, "no cutout yet"
    monkeypatch.delenv("STUDIO_FAKE_MODELS")
    client.post(f"/api/images/{image}/cutout")
    assert batch_work.process_next_photo(library)
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    client.get(url)  # the cutout is there now: the check starts
    taps_module.get_taps()._preparing.submit(lambda: None).result(5)
    checks = client.get(url).json()["checks"]
    assert isinstance(checks, list) and len(checks) <= 2  # the stand-in model's discs only show the flow
    assert all(set(c) == {"kind", "name", "box", "point", "mask"} for c in checks)


def test_off_unless_switched_on(client, upload, library, monkeypatch):
    image = upload(png(product_photo()))
    client.post(f"/api/images/{image}/cutout")
    assert batch_work.process_next_photo(library)
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    client.post(f"/api/images/{image}/select/prepare")
    taps_module.get_taps()._prepared[image].done.wait(5)
    assert client.get(f"/api/images/{image}/select").json()["checks"] is None
