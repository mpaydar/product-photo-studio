"""Save all: one ZIP of the studio's photos, drawn as the editor saves them, named from their listings."""
import io
import zipfile

from PIL import Image

from .conftest import png, product_photo
from .test_safety import assert_error


def _zip(res):
    assert res.status_code == 200, res.text
    zf = zipfile.ZipFile(io.BytesIO(res.content))
    return {name: Image.open(io.BytesIO(zf.read(name))) for name in zf.namelist()}


def test_edits_are_drawn_and_files_named_from_the_listing(client, upload):
    a, b, c = (upload(png(product_photo((200, 100))), f"{n}.png") for n in ("desk", "lamp", "IMG_1"))
    edit = {"version": 1, "output": {"width": 300, "height": 300}}
    assert client.put(f"/api/images/{a}/edit", json={"state": edit, "base_revision": 0}).status_code == 200
    files = _zip(client.post("/api/export/batch", json={
        "image_ids": [a, b, c], "format": "jpg", "edits": True,
        "names": ["Dell Latitude 7490", "dell latitude 7490", ""]}))
    assert sorted(files) == ["Dell-Latitude-7490_1.jpg", "IMG_1_1.jpg", "dell-latitude-7490_2.jpg"]
    assert files["Dell-Latitude-7490_1.jpg"].size == (300, 300), "drawn from its saved edit"
    assert files["dell-latitude-7490_2.jpg"].size == (200, 100), "no edit: as it is"


def test_an_edit_that_cannot_be_drawn_leaves_only_that_photo_out(client, upload, library):
    a, b = (upload(png(product_photo()), f"{n}.png") for n in "ab")
    client.put(f"/api/images/{b}/edit", json={"state": {"version": 1}, "base_revision": 0})
    library._db.execute("UPDATE edits SET state = '{\"version\": 99}' WHERE photo_id = ?", (b,))
    res = client.post("/api/export/batch", json={"image_ids": [a, b, "missing"], "edits": True})
    assert list(_zip(res)) == ["a_1.png"]
    assert res.headers["x-skipped-images"] == f"{b},missing"


def test_names_must_match_the_photos_and_the_old_zip_is_unchanged(client, upload):
    a = upload(png(product_photo()))
    assert_error(client.post("/api/export/batch", json={"image_ids": [a], "names": ["x", "y"]}), 422,
                 "invalid_request")
    assert list(_zip(client.post("/api/export/batch", json={"image_ids": [a]}))) == ["product_1.png"]
