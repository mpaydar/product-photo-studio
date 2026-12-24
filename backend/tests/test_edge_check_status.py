"""The edge check ("Check the edges") comes with the cutout status, for single and batch photos, and is made
again for every new cutout. Choices are counted with nothing about the photo or the seller."""
import json

import numpy as np
import pytest
from PIL import Image

from backend.services import batch_work, bg_removal

from .conftest import png, product_photo
from .test_safety import assert_error


@pytest.fixture(autouse=True)
def unsure_model(monkeypatch):
    """The stand-in model keeps the middle half, as in conftest, but isn't sure of it: only then is a low-contrast
    outline flagged (test_edge_check_sure.py)."""
    def run_model(rgb, model):
        h, w = rgb.shape[:2]
        raw = np.zeros((h, w), np.uint8)
        raw[h // 4:h - h // 4, w // 4:w - w // 4] = 200
        return raw

    monkeypatch.setattr(bg_removal, "run_model", run_model)


def dark_on_dark(size=(400, 400)):
    """A dark grey item on a slightly darker desk: its outline is a guess (the fake cutout keeps the middle)."""
    w, h = size
    img = Image.new("RGB", size, (34, 34, 36))
    img.paste((44, 44, 46), (w // 4, h // 4, w - w // 4, h - h // 4))
    return img


def status(client, image_id):
    return client.get(f"/api/images/{image_id}/status").json()


def test_a_dark_item_on_a_dark_desk_is_flagged_with_where(client, upload):
    image_id = upload(png(dark_on_dark()))
    assert status(client, image_id)["edge_check"] is None, "no cutout yet"
    assert client.post("/api/remove-bg", json={"image_id": image_id}).status_code == 200
    check = status(client, image_id)["edge_check"]
    assert check["check"] is True and check["share"] > 0.9
    box = check["box"]
    assert 80 <= box["x"] <= 110 and 80 <= box["y"] <= 110 and 180 <= box["width"] <= 220
    assert box["fraction"]["x"] == round(box["x"] / 400, 4) or abs(box["fraction"]["x"] - box["x"] / 400) < 0.01
    stretch = check["stretches"][0]
    assert stretch["box"]["width"] > 0 and stretch["luminance"] < 0.25, "dark wording"
    assert all(s["box"] for s in check["stretches"])
    lengths = [len(s["points"]) for s in check["stretches"]]
    assert lengths == sorted(lengths, reverse=True) or len(lengths) == 1


def test_a_clear_outline_needs_no_check(client, upload):
    image_id = upload(png(product_photo((400, 400))))
    client.post("/api/remove-bg", json={"image_id": image_id})
    check = status(client, image_id)["edge_check"]
    assert check["check"] is False and check["share"] == 0 and check["stretches"] == [] and check["box"] is None
    assert client.get("/api/images").json()["images"][0]["edge_check"] == check


def test_queued_cutouts_and_batch_photos_have_it(client, library, upload):
    image_id = upload(png(dark_on_dark()))
    client.post(f"/api/images/{image_id}/cutout")
    while batch_work.process_next_photo(library):
        pass
    assert status(client, image_id)["edge_check"]["check"] is True
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("d.png", png(dark_on_dark()))},
                        data={"client_key": "d"}).json()
    assert photo["edge_check"] is None
    while batch_work.process_next_photo(library):
        pass
    photos = client.get(f"/api/batches/{batch}").json()["photos"]
    assert photos[0]["edge_check"]["check"] is True


def test_each_cutout_has_its_own_check_shown_with_its_revision(client, library, upload):
    image_id = upload(png(dark_on_dark()))
    client.post("/api/remove-bg", json={"image_id": image_id})
    first = status(client, image_id)
    assert first["edge_check"]["check"] and first["edge_check"]["revision"] == first["version_revisions"]["nobg"]
    # A hand-made cutout that keeps the whole photo: its outline is the photo's border, which never counts
    owner = library._one("SELECT b.owner FROM photos p JOIN batches b ON b.id = p.batch_id WHERE p.id = ?",
                         image_id)["owner"]
    library.save_revision(owner, image_id, "nobg", png(Image.new("RGBA", (400, 400), (40, 40, 40, 255))))
    now = status(client, image_id)
    assert now["edge_check"]["share"] == 0 and now["edge_check"]["revision"] == now["version_revisions"]["nobg"]
    rows = library._all("SELECT edge_check FROM revisions WHERE photo_id = ? AND name = 'nobg'", image_id)
    assert all(json.loads(r["edge_check"])["share"] is not None for r in rows)
    # A retake: the check stays with whichever cutout the status shows
    res = client.post(f"/api/images/{image_id}/replace", files={"file": ("p.png", png(product_photo((400, 400))))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    after = status(client, image_id)
    shown = after["version_revisions"].get("nobg")
    assert (after["edge_check"] or {}).get("revision") == shown


def test_a_broken_cutout_never_stops_the_save(client, library, upload, monkeypatch):
    from backend.services import edge_check

    monkeypatch.setattr(edge_check, "edge_check", lambda rgb, alpha: 1 / 0)
    image_id = upload(png(dark_on_dark()))
    assert client.post("/api/remove-bg", json={"image_id": image_id}).status_code == 200
    assert status(client, image_id)["edge_check"] is None


def test_choices_are_plain_counts(client, library):
    assert client.get("/api/edge-check/choices").json() == {"check_edges": 0, "keep_as_is": 0, "trigger": 0.12}
    for choice in ("check_edges", "check_edges", "keep_as_is"):
        client.post("/api/edge-check/choices", json={"choice": choice})
    assert client.get("/api/edge-check/choices").json() == {"check_edges": 2, "keep_as_is": 1, "trigger": 0.12}
    assert_error(client.post("/api/edge-check/choices", json={"choice": "photo-123"}), 422, "invalid_request")
    rows = [tuple(r) for r in library._all("SELECT * FROM counters")]
    assert rows == [("edges.check_edges", 2), ("edges.keep_as_is", 1)], "nothing else is kept"
