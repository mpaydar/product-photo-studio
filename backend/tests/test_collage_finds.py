"""A collage layer's edit is its own copy: after a retake, what the text read finds on the new picture is merged
into the photo's layers by the server too (a device that never opened the photo, or a server-made collage file)."""
import io

import numpy as np
import pytest
from PIL import Image, ImageDraw

from backend.services import batch_work

from .conftest import png
from .test_collages import state as collage_state
from .test_safety import assert_error
from .test_text_read import LABEL, ocr  # noqa: F401 (a fixture: OCR on these drawn lines)

SIZE = (400, 300)
SERIAL = LABEL[2]  # "S/N: CN0K4X2D7486" at [100, 130, 340, 150]
INK = (5, 5, 5)


def blank() -> Image.Image:
    return Image.new("RGB", SIZE, (235, 235, 235))


def label() -> Image.Image:
    """The drawn label: dark print where the read finds the serial, nothing dark anywhere else."""
    img = blank()
    x0, y0, x1, y1 = SERIAL["box"]
    draw = ImageDraw.Draw(img)
    for x in range(x0 + 4, x1 - 4, 9):  # letter-like strokes, so a mosaic would visibly average them away
        draw.rectangle((x, y0 + 4, x + 4, y1 - 4), fill=INK)
    return img


def layout(image):
    s = collage_state(image)
    s["output"] = {"width": SIZE[0], "height": SIZE[1]}
    return s


def read_all(library):
    while batch_work.process_next_text(library, idle=True):
        pass


def collage_file(client, library, collage):
    res = client.post(f"/api/collages/{collage}/exports", json={"format": "png"})
    if res.status_code != 202 and res.status_code != 200 and res.status_code != 201:
        return res
    assert batch_work.build_next_export(library)
    body = client.get(f"/api/collages/{collage}/exports/{res.json()['id']}").json()
    assert body["download_url"], body
    return np.array(Image.open(io.BytesIO(client.get(body["download_url"]).content)).convert("RGB"))


def inked(pixels) -> int:
    return int((pixels.max(axis=2) < 40).sum())


def retaken_collage(client, upload, library):
    image = upload(png(blank()))
    read_all(library)
    collage = client.post("/api/collages", json={"state": layout(image)}).json()["id"]
    res = client.post(f"/api/images/{image}/replace", files={"file": ("b.png", png(label()))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    return image, collage, res.json()


@pytest.mark.usefixtures("ocr")
def test_a_retake_then_its_read_never_shows_the_serial_in_a_collage_file(client, upload, library):
    image, collage, _ = retaken_collage(client, upload, library)
    pending = client.post(f"/api/collages/{collage}/exports", json={})
    assert_error(pending, 409, "text_pending")
    assert pending.json()["error"]["photo_ids"] == [image] and pending.json()["error"]["estimate_seconds"] >= 5
    assert int(pending.headers["retry-after"]) >= 1
    assert client.get(f"/api/images/{image}/text").json()["status"] == "queued", "asked for first in line"
    before = client.get(f"/api/collages/{collage}").json()["revision"]
    assert batch_work.process_next_text(library, idle=False), "the collage's read runs as a seller's would"
    after = client.get(f"/api/collages/{collage}").json()
    assert after["revision"] == before + 1, "open devices meet the new covers"
    covers = after["state"]["layers"][0]["edit"]["covers"]
    x0, y0, x1, y1 = SERIAL["box"]
    assert any(c["style"] == "mosaic" and c["x"] * SIZE[0] <= x0 and c["y"] * SIZE[1] <= y0
               and (c["x"] + c["width"]) * SIZE[0] >= x1 and (c["y"] + c["height"]) * SIZE[1] >= y1 for c in covers)
    assert inked(np.array(label())) > 500
    assert inked(collage_file(client, library, collage)) == 0, "no readable serial"


@pytest.mark.usefixtures("ocr")
def test_the_same_find_is_merged_once(client, upload, library):
    image, collage, _ = retaken_collage(client, upload, library)
    read_all(library)
    covers = client.get(f"/api/collages/{collage}").json()["state"]["layers"][0]["edit"]["covers"]
    collage_file(client, library, collage)  # merged again for the file: nothing new
    again = client.get(f"/api/collages/{collage}").json()["state"]["layers"][0]["edit"]["covers"]
    assert again == covers and len({(c["x"], c["y"]) for c in covers}) == len(covers)


@pytest.mark.usefixtures("ocr")
def test_a_find_the_seller_showed_stays_shown(client, upload, library):
    image, collage, _ = retaken_collage(client, upload, library)
    read_all(library)
    serial = next(c for c in client.get(f"/api/images/{image}/text").json()["cover"] if c["kind"] == "serial")
    assert serial["id"].endswith("-p1")
    assert client.post(f"/api/images/{image}/text/shown", json={"ids": [serial["id"]]}).json()["shown"] == [serial["id"]]
    body = client.get(f"/api/collages/{collage}").json()
    y0 = serial["box"][1] / SIZE[1]
    s, count = body["state"], len(body["state"]["layers"][0]["edit"]["covers"])
    s["layers"][0]["edit"]["covers"] = [c for c in s["layers"][0]["edit"]["covers"] if abs(c["y"] - y0) > 1e-6]
    assert len(s["layers"][0]["edit"]["covers"]) == count - 1, "Show, in the collage: its cover is taken off"
    assert client.put(f"/api/collages/{collage}", json={"state": s, "base_revision": body["revision"]}).status_code == 200
    assert inked(collage_file(client, library, collage)) > 0, "shown on purpose: not covered again"
    hidden = client.post(f"/api/images/{image}/text/shown", json={"ids": [serial["id"]], "shown": False}).json()
    assert hidden["shown"] == []
    assert inked(collage_file(client, library, collage)) == 0, "hidden again: covered"


@pytest.mark.usefixtures("ocr")
def test_undo_of_the_retake_gives_the_old_layer_back(client, upload, library):
    image, collage, res = retaken_collage(client, upload, library)
    old = client.get(f"/api/collages/{collage}").json()["state"]["layers"][0]
    read_all(library)
    undo = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": res["edit"]["revision"]})
    assert undo.status_code == 200, undo.text
    layer = client.get(f"/api/collages/{collage}").json()["state"]["layers"][0]
    assert layer["edit"].get("covers", []) == [] and layer["photo"] == old["photo"]
    read_all(library)
    assert inked(collage_file(client, library, collage)) == 0, "the old picture: nothing to hide"


def test_without_ocr_collage_files_are_made_as_before(client, upload, library):
    image = upload(png(blank()))
    collage = client.post("/api/collages", json={"state": layout(image)}).json()["id"]
    assert collage_file(client, library, collage).shape == (SIZE[1], SIZE[0], 3)
