import io
import zipfile

import pytest
from PIL import Image

from backend.errors import ApiError
from backend.services import library as library_module
from backend.services.batch_work import build_next_export, process_next_photo
from backend.services.library import Library

from .conftest import RED, png, product_photo
from .test_api import mask_b64
from .test_safety import assert_error


@pytest.fixture
def edit(client):
    def _edit(path, image_id, **body):
        res = client.post(f"/api/{path}", json={"image_id": image_id, **body})
        assert res.status_code == 200, res.text
        return res.json()
    return _edit


def erase(edit, image_id, box, **source):
    return edit("inpaint", image_id, mode="fill", mask=mask_b64((200, 200), box), **source)["revision"]


def alpha_at(client, image_id, revision, point):
    res = client.get(f"/api/images/{image_id}", params={"revision": revision})
    assert res.status_code == 200
    return Image.open(io.BytesIO(res.content)).getpixel(point)[3]


def test_every_edit_stays_available_by_number(client, upload, edit):
    i = upload(png(product_photo()))
    cut = edit("remove-bg", i)["revision"]
    first = erase(edit, i, (55, 55, 80, 80), revision=cut)
    second = erase(edit, i, (110, 110, 145, 145), revision=first)
    assert [cut, first, second] == [1, 2, 3]
    left, right = (67, 67), (127, 127)
    assert [alpha_at(client, i, r, left) < 30 for r in (cut, first, second)] == [False, True, True]
    assert [alpha_at(client, i, r, right) < 30 for r in (cut, first, second)] == [False, False, True]
    # Undo to the cutout, then edit again from there
    third = erase(edit, i, (110, 110, 145, 145), revision=cut)
    assert third == 4 and alpha_at(client, i, third, left) == 255
    res = client.get(f"/api/images/{i}")
    assert client.get(f"/api/images/{i}?version=inpainted").content != res.content


def test_preview_is_small_and_transparent(client, upload, edit, library):
    exif = Image.Exif()
    exif[0x0112] = 6
    buf = io.BytesIO()
    product_photo((2400, 1200)).save(buf, format="JPEG", exif=exif)
    i = upload(buf.getvalue(), "phone.jpg")
    edit("remove-bg", i)
    for query, mode in (("", "RGB"), ("&revision=1", "RGBA"), ("&version=nobg", "RGBA")):
        for _ in range(2):  # made once, then reused
            res = client.get(f"/api/images/{i}?size=preview{query}")
            img = Image.open(io.BytesIO(res.content))
            assert (res.headers["content-type"], img.size, img.mode) == ("image/webp", (800, 1600), mode)
    assert Image.open(io.BytesIO(client.get(f"/api/images/{i}?revision=1").content)).size == (1200, 2400)
    assert_error(client.get(f"/api/images/{i}?size=preview&revision=9"), 404, "not_found")
    small = upload(png(product_photo()))
    assert Image.open(io.BytesIO(client.get(f"/api/images/{small}?size=preview").content)).size == (200, 200)


def test_old_edits_are_dropped_but_never_the_first_cutout(client, upload, edit, library, monkeypatch):
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 3)
    i = upload(png(product_photo()))
    edit("remove-bg", i)
    for _ in range(4):
        number = erase(edit, i, (55, 55, 80, 80), revision=1)
        if number < 4:  # their previews must go too
            client.get(f"/api/images/{i}?size=preview&revision={number}")
    status = {r: client.get(f"/api/images/{i}?revision={r}").status_code for r in range(1, 6)}
    assert status == {1: 200, 2: 404, 3: 404, 4: 200, 5: 200}
    assert_error(client.get(f"/api/images/{i}?revision=2"), 404, "revision_expired")
    assert_error(client.get(f"/api/images/{i}?revision=99"), 404, "not_found")
    assert client.get(f"/api/images/{i}").status_code == 200
    folder = next(p for p in library.root.iterdir() if p.is_dir())
    assert len(list(folder.iterdir())) == 5, "original, thumbnail and three edits"
    row = library._one("SELECT stored_bytes FROM photos WHERE id = ?", i)
    assert row["stored_bytes"] == sum(p.stat().st_size for p in folder.iterdir())


def test_framed_results_keep_only_the_latest_and_do_not_push_out_edits(client, upload, edit, monkeypatch):
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 2)
    i = upload(png(product_photo()))
    edit("remove-bg", i)
    for size in (10, 20, 30):
        last = edit("crop", i, x=0, y=0, width=size, height=size)
    assert last["version_revisions"] == {"nobg": 1, "cropped": 4}
    assert Image.open(io.BytesIO(client.get(f"/api/images/{i}?version=cropped").content)).size == (30, 30)
    assert_error(client.get(f"/api/images/{i}?revision=2"), 404, "revision_expired")
    assert client.get(f"/api/images/{i}?revision=1").status_code == 200


def test_photos_and_edits_survive_a_restart(client, upload, edit, library, monkeypatch):
    i = upload(png(product_photo()), "mug.png")
    edit("remove-bg", i)
    before = client.get("/api/images").json()
    library.close()
    reopened = Library(library.root)
    monkeypatch.setattr(library_module, "_library", reopened)
    reopened.recover()
    assert client.get("/api/images").json() == before
    assert client.get(f"/api/images/{i}?revision=1").status_code == 200
    assert erase(edit, i, (55, 55, 80, 80), revision=1) == 2
    reopened.close()


def test_single_photos_stay_out_of_batches_and_the_worker(client, upload, library):
    upload(png(product_photo()))
    assert client.get("/api/batches").json() == {"batches": []}
    assert library.claim() is None


def test_background_upload(client, upload):
    photo = upload(png(product_photo()))
    res = client.post("/api/backgrounds", files={"file": ("wood.png", png(Image.new("RGB", (30, 20), RED)))})
    assert res.status_code == 201
    body = res.json()
    assert (body["width"], body["height"]) == (30, 20)
    assert Image.open(io.BytesIO(client.get(body["url"]).content)).size == (30, 20)
    assert [i["image_id"] for i in client.get("/api/images").json()["images"]] == [photo]
    assert_error(client.post("/api/remove-bg", json={"image_id": body["image_id"]}), 404, "not_found")
    assert_error(client.post("/api/backgrounds", files={"file": ("x.png", b"nope")}), 415, "unsupported_type")
    assert client.delete(body["url"]).status_code == 200


def test_owner_is_checked_on_every_image_route(client, upload, edit):
    from backend.app import app
    from backend.routers.common import current_owner

    i = upload(png(product_photo()))
    edit("remove-bg", i)
    layer = {"layers": [{"image_id": i}]}
    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        assert client.get("/api/images").json() == {"images": []}
        for query in ("", "?version=nobg", "?revision=1"):
            assert_error(client.get(f"/api/images/{i}{query}"), 404, "not_found")
        assert_error(client.delete(f"/api/images/{i}"), 404, "not_found")
        crop = {"x": 0, "y": 0, "width": 5, "height": 5}
        for path, body in [("remove-bg", {}), ("inpaint", {"mask": "x"}), ("crop", crop), ("enhance", {}), ("export", {})]:
            assert_error(client.post(f"/api/{path}", json={"image_id": i, **body}), 404, "not_found")
        assert_error(client.post("/api/compose", json=layer), 404, "not_found")
        assert_error(client.post("/api/export/batch", json={"image_ids": [i]}), 404, "not_found")
        assert client.post("/api/remove-bg/batch", json={"image_ids": [i]}).json()["results"] == [
            {"image_id": i, "error": "not found"}]
        mine = upload(png(product_photo()))
        assert_error(client.post("/api/compose", json={"layers": [{"image_id": mine}], "target_image_id": i}),
                     404, "not_found")
    finally:
        app.dependency_overrides.clear()
    assert client.get(f"/api/images/{i}?revision=1").status_code == 200


def test_database_from_another_version_is_not_touched(tmp_path):
    import sqlite3

    db = sqlite3.connect(tmp_path / "library.db")
    db.execute("CREATE TABLE batches (id TEXT)")
    db.close()
    with pytest.raises(RuntimeError, match="another version"):
        Library(tmp_path)


@pytest.fixture
def batch_photo(client, library):
    """URL of a finished photo in a batch, and a function that saves another cutout of it."""
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("mug.png", png(product_photo()))},
                        data={"client_key": "a"}).json()["id"]
    assert process_next_photo(library)

    def save(colour, **kwargs):
        img = png(Image.new("RGBA", (200, 200), (*colour, 255)))
        return library.save_revision("local", photo, "nobg", img, batch=batch, thumb=img, **kwargs)

    return f"/api/batches/{batch}/photos/{photo}", save


def test_batch_photo_keeps_numbered_cutouts(client, library, batch_photo, monkeypatch):
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 3)
    url, save = batch_photo
    batch = url.split("/photos/")[0]
    before = client.get(batch).json()["revision"]
    assert [save((0, 0, n)) for n in range(2, 6)] == [2, 3, 4, 5]
    photo = client.get(f"{batch}?since={before}").json()["photos"][0]
    assert photo["version_revisions"] == {"nobg": 5} and photo["state"] == "done"
    current = Image.open(io.BytesIO(client.get(photo["cutout_url"]).content))
    assert current.getpixel((9, 9))[:3] == (0, 0, 5)
    assert [client.get(f"{url}/cutout?revision={n}").status_code for n in range(1, 6)] == [200, 404, 404, 200, 200]
    assert_error(client.get(f"{url}/cutout?revision=2"), 404, "revision_expired")
    small = client.get(f"{url}/cutout?revision=4&size=preview")
    assert small.headers["content-type"] == "image/webp"
    folder = library.root / batch.rsplit("/", 1)[1]
    kept = [p for p in folder.iterdir() if "preview" not in p.name]
    assert len(kept) == 8, "original and thumbnail, and three cutouts with theirs"
    assert library._one("SELECT stored_bytes FROM photos")["stored_bytes"] == sum(p.stat().st_size for p in kept)


def test_planned_zip_keeps_its_cutout(client, library, batch_photo, monkeypatch):
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 2)
    url, save = batch_photo
    batch = url.split("/photos/")[0]
    save((0, 200, 0))
    export = client.post(f"{batch}/exports", json={"marketplaces": ["ebay"], "format": "png"}).json()
    save((0, 0, 200))
    save((200, 0, 0))
    assert build_next_export(library)
    body = client.get(f"{batch}/exports/{export['id']}").json()
    assert (body["status"], body["done"]) == ("done", 1)
    with zipfile.ZipFile(io.BytesIO(client.get(body["download_url"]).content)) as zf:
        img = Image.open(io.BytesIO(zf.read("mug.png"))).convert("RGB")
    assert img.getpixel((800, 800)) == (0, 200, 0)


def test_review_hint_belongs_to_the_newest_cutout(client, batch_photo):
    url, save = batch_photo

    def hint():
        photo = client.get(url.split("/photos/")[0]).json()["photos"][0]
        return photo["needs_review"], photo["doubt"]

    assert hint() == (None, None), "not checked, so nothing is claimed"
    save((0, 0, 1), review=library_module.Review(["touches_edge"], 0.7))
    assert hint() == (["touches_edge"], 0.7)
    save((0, 0, 2), review=library_module.Review([], 0.1))
    assert hint() == ([], 0.1)
    save((0, 0, 3))
    assert hint() == (None, None)


def test_full_batch_drops_old_cutouts_before_refusing_a_new_one(client, library, batch_photo, monkeypatch):
    url, save = batch_photo
    batch = url.split("/photos/")[0]
    other = client.post(f"{batch}/photos", files={"file": ("b.png", png(product_photo()))},
                        data={"client_key": "b"}).json()["id"]
    assert process_next_photo(library)
    img = png(Image.new("RGBA", (200, 200), (9, 9, 9, 255)))
    for _ in range(3):
        library.save_revision("local", other, "nobg", img, batch=batch.rsplit("/", 1)[1], thumb=img)
    for n in (2, 3, 4):
        save((0, 0, n))
    put = client.put(f"{url}/edit", json={"state": {"version": 1, "source": {"cutoutRevision": 2}}, "base_revision": 0})
    assert put.status_code == 200
    used = library._used_bytes(batch.rsplit("/", 1)[1])
    monkeypatch.setattr(library_module, "MAX_BATCH_BYTES", used + 16)  # PNGs of other colours differ by a few bytes

    def left(photo):
        return [r["number"] for r in library._all("SELECT number FROM revisions WHERE photo_id = ? ORDER BY number", photo)]

    mine = url.rsplit("/", 1)[1]
    assert (left(mine), left(other)) == ([1, 2, 3, 4], [1, 2, 3, 4])
    assert save((0, 0, 5)) == 5
    assert (left(mine), left(other)) == ([1, 2, 4, 5], [1, 2, 3, 4]), "its own first; 2 is in the saved edit"
    save((0, 0, 6))
    save((0, 0, 7))
    # Uploads may not push out anything
    res = client.post(f"{batch}/photos", files={"file": ("c.png", png(product_photo()))}, data={"client_key": "c"})
    assert_error(res, 409, "batch_full")

    # This photo has nothing left to give, so the oldest unneeded cutout of another goes
    row = library._one("SELECT SUM(bytes) n FROM revisions WHERE photo_id = ? AND number IN (6, 7)", mine)
    monkeypatch.setattr(library_module, "MAX_PIXEL_REVISIONS", 4)
    before = left(other)
    while left(other) == before:
        monkeypatch.setattr(library_module, "MAX_BATCH_BYTES", library_module.MAX_BATCH_BYTES - row["n"] // 4)
        save((0, 0, 8))
    assert left(other)[0] == 1 and left(other)[-1] == 4 and len(left(other)) < 4

    # Only needed ones remain: refuse, and lose nothing
    monkeypatch.setattr(library_module, "MAX_BATCH_BYTES", 1000)
    before, files = (left(mine), left(other)), set(library.root.glob("*/*"))
    with pytest.raises(ApiError) as exc:
        save((0, 0, 9))
    assert exc.value.code == "batch_full"
    assert (left(mine), left(other)) == before and set(library.root.glob("*/*")) == files
    assert client.get(f"{url}/cutout").status_code == 200
