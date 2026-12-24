"""`photo.picture` in a collage's layer is written by a newer version of the server and its app. After a rollback this
version must still open, save and draw such collages: the number is kept as sent and otherwise ignored."""
import copy
import io
import json

import pytest
from PIL import Image

from .conftest import png, product_photo
from .test_collages import cut, make_file, state
from .test_replace import _replace
from .test_safety import assert_error

COVER = {"x": 0.1, "y": 0.1, "width": 0.2, "height": 0.1}


@pytest.fixture
def photos(upload):
    return [upload(png(product_photo()), f"{n}.png") for n in "ab"]


def numbered(*images, kind="layout", picture=3, cutouts=None):
    body = {**state(*images, cutouts=cutouts), "kind": kind}
    for layer in body["layers"]:
        layer["photo"]["picture"] = picture
    body["layers"][0]["edit"].update(version=2, covers=[COVER])
    return body


def without(body):
    body = copy.deepcopy(body)
    for layer in body["layers"]:
        del layer["photo"]["picture"]
    return body


def make(client, body):
    res = client.post("/api/collages", json={"state": body})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def saved(client, collage):
    return client.get(f"/api/collages/{collage}").json()["state"]


def drawn(client, library, collage, **settings):
    made = make_file(client, library, collage, format="png", **settings)
    assert made["status"] == "done", made
    return Image.open(io.BytesIO(client.get(made["download_url"]).content)).convert("RGBA")


@pytest.mark.parametrize("kind, count", [("layout", 1), ("layout", 2), ("group", 2)])
def test_the_number_is_kept_and_ignored(client, library, photos, kind, count):
    body = numbered(*photos[:count], kind=kind, cutouts={photos[0]: cut(client, library, photos[0])})
    collage, plain = make(client, body), make(client, without(body))
    assert saved(client, collage) == body and saved(client, plain) == without(body)
    for settings in ({}, {"marketplace": "ebay", "safe": True}):
        file = drawn(client, library, collage, **settings)
        assert file.tobytes() == drawn(client, library, plain, **settings).tobytes(), "the same picture"
    body["layers"][0]["photo"]["picture"] = 7
    url = f"/api/collages/{collage}"
    assert client.put(url, json={"state": body, "base_revision": 1}).status_code == 200
    assert saved(client, collage) == body
    assert client.put(url, json={"state": without(body), "base_revision": 2}).status_code == 200, "an older app drops it"
    assert saved(client, collage) == without(body)


@pytest.mark.parametrize("wrong", [-1, 1.5, 2.0, "2", True, None])
def test_any_other_type_is_refused(client, photos, wrong):
    assert_error(client.post("/api/collages", json={"state": numbered(*photos, picture=wrong)}), 422, "unsupported_edit")


def test_a_retake_and_its_undo(client, library, photos):
    body = numbered(*photos)
    collage = make(client, body)
    assert _replace(client, photos[0], 0).status_code == 200
    layer = saved(client, collage)["layers"][0]
    assert layer["edit"]["covers"] == [] and layer["photo"] == body["layers"][0]["photo"]
    assert drawn(client, library, collage).size == (200, 100)
    assert client.post(f"/api/images/{photos[0]}/replace/undo", json={"base_revision": 0}).status_code == 200
    assert saved(client, collage) == body
    assert drawn(client, library, collage).size == (200, 100)


# Exactly what the newer version (mac/be2-collage-picture) stored for a collage after a retake of A
AFTER_RETAKE = (
    '{"version":1,"output":{"width":200,"height":100},"layers":[{"id":"l0","photo":{"imageId":"A-ID","pic'
    'ture":2},"frame":{"x":0.0,"y":0,"width":0.5,"height":1},"edit":{"source":{"removeBackground":true},"'
    'version":2,"covers":[],"brush":[]}},{"id":"l1","photo":{"imageId":"B-ID"},"frame":{"x":0.5,"y":0,"wi'
    'dth":0.5,"height":1},"edit":{"source":{"removeBackground":false,"cutoutRevision":null}}}]}')


def test_a_collage_the_newer_version_stored_after_a_retake(client, library, photos):
    a, b = photos
    collage = make(client, state(a, b))
    text = AFTER_RETAKE.replace("A-ID", a).replace("B-ID", b)
    with library._tx() as db:
        db.execute("UPDATE collages SET state = ? WHERE id = ?", (text, collage))
    body = client.get(f"/api/collages/{collage}").json()
    assert body["state"] == json.loads(text) and body["state"]["layers"][0]["photo"]["picture"] == 2
    assert drawn(client, library, collage).size == (200, 100)
    assert client.put(f"/api/collages/{collage}", json={"state": body["state"], "base_revision": 1}).status_code == 200
    assert saved(client, collage) == json.loads(text)
    assert drawn(client, library, collage).size == (200, 100)
