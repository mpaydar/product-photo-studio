"""How much of one side of the photo the item touches (edge_contact), from the first cutout: high when it runs out of
the picture. Drawn masks only."""
import json

import numpy as np
import pytest

from backend.services import batch_work, edge_check
from backend.services.edge_check import edge_contact

from .conftest import png, product_photo
from .test_edge_check_status import status


def mask(w, h, *boxes):
    """Boxes as shares of the picture: left, top, right, bottom."""
    out = np.zeros((h, w), np.uint8)
    for x0, y0, x1, y1 in boxes:
        out[round(y0 * h):round(y1 * h), round(x0 * w):round(x1 * w)] = 255
    return out


@pytest.mark.parametrize("w, h", [(4330, 5773), (5773, 4330), (640, 480)])
def test_the_side_with_the_most_contact_counts(w, h):
    assert edge_contact(mask(w, h, (.2, .2, .8, .8))) == 0, "all in the picture"
    for side in ((0, .3, .5, .6), (.5, .3, 1, .6), (.3, 0, .6, .5), (.3, .5, .6, 1)):
        assert edge_contact(mask(w, h, side)) == pytest.approx(.3, abs=.005)
    assert edge_contact(mask(w, h, (0, .3, .5, .6), (.1, .5, .15, 1))) == pytest.approx(.3, abs=.005), "not all sides together"
    assert edge_contact(mask(w, h, (0, .1, .5, .2), (0, .6, .5, .8))) == pytest.approx(.3, abs=.005), "one side added up"
    assert edge_contact(mask(w, h, (0, 0, 1, 1))) == 1 and edge_contact(mask(w, h)) == 0


def test_only_the_outer_strip_and_solid_pixels_count():
    near = np.zeros((1024, 1024), np.uint8)
    near[300:600, 3:500] = 255
    assert edge_contact(near) == 0
    near[300:600, 2] = 255
    assert edge_contact(near) == pytest.approx(300 / 1024, abs=.001)
    assert edge_contact(near // 2) == 0, "half see-through"


def test_it_comes_with_the_photo_and_corrections_keep_the_first(client, library, upload, monkeypatch):
    from PIL import Image

    image_id = upload(png(product_photo((400, 400))))
    assert status(client, image_id)["edge_contact"] is None, "no cutout yet"
    monkeypatch.setattr(edge_check, "edge_contact", lambda alpha: .327)
    client.post("/api/remove-bg", json={"image_id": image_id})
    first = status(client, image_id)
    assert first["edge_contact"] == .327 and not {"edge_contact", "contact_of"} & set(first["edge_check"])
    assert client.get("/api/images").json()["images"][0]["edge_contact"] == .327
    monkeypatch.setattr(edge_check, "edge_contact", lambda alpha: .9)
    owner = library._one("SELECT b.owner FROM photos p JOIN batches b ON b.id = p.batch_id WHERE p.id = ?", image_id)["owner"]
    whole = png(Image.new("RGBA", (400, 400), (40, 40, 40, 255)))
    for source in ("tap", "edge_brush"):
        library.save_revision(owner, image_id, "nobg", whole, source=source)
        assert status(client, image_id)["edge_contact"] == .327
    client.post("/api/remove-bg", json={"image_id": image_id})
    assert status(client, image_id)["edge_contact"] in (.327, .9), "cut out anew, or the one there kept"


def test_a_cutout_from_before_was_never_measured(client, library, upload):
    from PIL import Image

    image_id = upload(png(product_photo((400, 400))))
    client.post("/api/remove-bg", json={"image_id": image_id})
    for row in library._all("SELECT number, edge_check FROM revisions WHERE photo_id = ? AND name = 'nobg'", image_id):
        old = json.loads(row["edge_check"])
        del old["edge_contact"]
        with library._tx() as db:
            db.execute("UPDATE revisions SET edge_check = ? WHERE photo_id = ? AND number = ?", (json.dumps(old), image_id, row["number"]))
    before = status(client, image_id)
    assert before["edge_contact"] is None and before["edge_check"]["check"] is False
    owner = library._one("SELECT b.owner FROM photos p JOIN batches b ON b.id = p.batch_id WHERE p.id = ?", image_id)["owner"]
    library.save_revision(owner, image_id, "nobg", png(Image.new("RGBA", (400, 400), (40, 40, 40, 255))), source="tap")
    after = status(client, image_id)
    assert after["edge_contact"] is None and after["edge_check"] is not None, "never the correction's own"


def test_a_retake_never_shows_the_old_photos_figure(client, library, upload, monkeypatch):
    """The page keeps what it knows when the field is missing, so it's always there: null until it is measured."""
    image_id = upload(png(product_photo((400, 400))))
    monkeypatch.setattr(edge_check, "edge_contact", lambda alpha: .327)
    client.post("/api/remove-bg", json={"image_id": image_id})

    def figure():
        photo = client.get("/api/images").json()["images"][0]
        assert "edge_contact" in photo and photo["edge_contact"] == status(client, image_id)["edge_contact"]
        return photo["edge_contact"]

    assert figure() == .327
    monkeypatch.setattr(edge_check, "edge_contact", lambda alpha: .02)
    new = {"files": {"file": ("p.png", png(product_photo((420, 400))))}, "data": {"base_revision": "0"}}
    res = client.post(f"/api/images/{image_id}/replace", **new)
    assert res.status_code == 200, res.text
    assert figure() is None, "not cut out yet"
    while batch_work.process_next_photo(library):
        pass
    client.post("/api/remove-bg", json={"image_id": image_id})
    assert figure() == .02
    assert client.post(f"/api/images/{image_id}/replace/undo", json={"base_revision": res.json()["edit"]["revision"]}).status_code == 200
    assert figure() == .327, "the earlier photo's own"
    monkeypatch.setattr(edge_check, "edge_contact", lambda alpha: 1 / 0)
    assert client.post(f"/api/images/{image_id}/replace", files={"file": ("q.png", png(product_photo((400, 440))))},
                       data={"base_revision": str(status(client, image_id)["edit_revision"])}).status_code == 200
    client.post("/api/remove-bg", json={"image_id": image_id})
    assert status(client, image_id)["version_revisions"].get("nobg") and figure() is None, "couldn't be measured"
