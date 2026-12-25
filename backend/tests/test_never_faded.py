"""A cutout never fades the item: solid pixels keep the photo's own tones, and nothing inside it turns see-through.

Everything after the model runs for real, through the API: the mask's levels, the colour cleaning, a tap to bring back,
a tap to remove, an Edge stroke, and saving. Only the models are stand-ins, with an outline that is known here."""
import sys
import time

import cv2
import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, edge_jobs

from .conftest import png

SIZE = 800
BLUE = (30, 60, 200)
SOLID = 250  # as edge_colour.SOLID
DEEP = 15  # px inside the item's outline: past any soft rim
yy, xx = np.mgrid[0:SIZE, 0:SIZE]
ITEM = ((xx - 400) / 260) ** 2 + ((yy - 400) / 220) ** 2 <= 1


def drawn_photo() -> np.ndarray:
    """A grey item with every tone from near black to near white and fine lines, on blue."""
    tones = 8 + 230 * (xx - 140) / 520 + np.where((xx + yy) % 6 < 3, 0, 9)
    return np.where(ITEM[..., None], np.clip(tones, 0, 255)[..., None], BLUE).astype(np.uint8)


PHOTO = drawn_photo()


def as_from_the_model(img, **_) -> Image.Image:
    """Like BiRefNet: 254 where it's solid, faint traces outside, and a soft rim a few px inside the real outline."""
    inside = cv2.distanceTransform(ITEM.astype(np.uint8), cv2.DIST_L2, 5)
    return Image.fromarray(np.clip((inside - 2) / 6 * 254, 3, 254).round().astype(np.uint8))


def check(cutout: Image.Image, item: np.ndarray = ITEM, photo: np.ndarray = PHOTO) -> None:
    """item: where the item is known to be. Its solid pixels are the photo's, and nothing deep inside is see-through."""
    out = np.asarray(cutout.convert("RGBA")).astype(int)
    alpha = out[..., 3]
    deep = cv2.distanceTransform(item.astype(np.uint8), cv2.DIST_L2, 5) > DEEP
    solid = item & (alpha >= SOLID)
    assert deep.sum() > 50_000 and solid.sum() > 50_000, "there is an item to look at"
    off = np.abs(out[..., :3] - photo).max(axis=2)[solid]
    assert off.max() <= 1, f"{(off > 1).sum()} solid pixels differ from the photo, by up to {off.max()} levels"
    see_through = (alpha[deep] < SOLID).mean()
    assert see_through < 0.001, f"{see_through:.2%} of the item's inside is see-through"


@pytest.fixture
def photo(client, upload, library, monkeypatch):
    """The drawn photo with its first cutout."""
    pytest.importorskip("pymatting")
    monkeypatch.setattr(sys.modules["rembg"], "remove", as_from_the_model)
    image_id = upload(png(Image.fromarray(PHOTO)))
    client.post(f"/api/images/{image_id}/cutout")
    assert batch_work.process_next_photo(library)
    return image_id


def revision(client, photo):
    return client.get(f"/api/images/{photo}/status").json()["version_revisions"]["nobg"]


def tap(client, monkeypatch, photo, action, at, brush=()):
    """A tap with the stand-in tap model (a disc of 62 px), its result drawn with the real edges and colours."""
    url = f"/api/images/{photo}"
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    client.post(f"{url}/select/prepare")
    for _ in range(200):
        if client.get(f"{url}/select").json()["status"] == "ready":
            break
        time.sleep(0.02)
    body = client.post(f"{url}/select", json={"revision": revision(client, photo), "action": action,
                                              "points": [[at[0] / SIZE, at[1] / SIZE]]}).json()
    monkeypatch.delenv("STUDIO_FAKE_MODELS")
    res = client.post(f"{url}/select/apply", json={"selection_id": body["selection_id"], "area": 0, "brush": list(brush)})
    assert res.status_code == 200, res.text
    return res.json()


def test_the_first_cutout(photo, fetch):
    check(fetch(photo, "nobg"))


def test_after_a_part_is_erased_and_tapped_back(client, photo, fetch, monkeypatch):
    erased = {"mode": "erase", "size": 0.1, "points": [0.5, 0.5, 0.5, 0.5]}  # 80 px across
    assert tap(client, monkeypatch, photo, "keep", (400, 400), [erased])["added"] is True
    check(fetch(photo, "nobg"))


def test_after_a_tap_to_remove(client, photo, fetch, monkeypatch):
    before = np.asarray(fetch(photo, "nobg").getchannel("A"))
    tap(client, monkeypatch, photo, "remove", (400, 190))
    after = fetch(photo, "nobg")
    assert before[230, 400] == 255 and np.asarray(after.getchannel("A"))[230, 400] == 0
    check(after, ITEM & (np.hypot(xx - 400, yy - 190) > 75))


def test_after_an_edge_stroke(client, photo, fetch, monkeypatch):
    """The stroke finds the real outline, a few px outside the first one: the soft rim there becomes solid."""
    grey = lambda crop: ((np.ptp(crop.astype(int), axis=2) < 40) * 255).astype(np.uint8)  # noqa: E731
    monkeypatch.setattr(edge_jobs, "_predict", grey)
    before = np.asarray(fetch(photo, "nobg").getchannel("A"))
    job = client.post(f"/api/images/{photo}/edge", json={"revision": revision(client, photo), "strokes": [
        {"points": [[300, 197], [400, 180], [500, 197]], "width": 48}]}).json()
    for _ in range(500):
        state = client.get(f"/api/images/{photo}/edge/{job['job_id']}").json()["state"]
        if state not in ("queued", "running"):
            break
        time.sleep(0.01)
    assert state == "done"
    after = fetch(photo, "nobg")
    solid = np.asarray(after.getchannel("A")) >= SOLID
    assert (solid & (before < SOLID)).sum() > 300, "the stroke made part of the soft rim solid"
    check(after)
