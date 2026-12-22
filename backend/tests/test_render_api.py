import io
import zipfile

import pytest
from PIL import Image

from backend.services.batch_work import build_next_export, process_next_photo

from .conftest import RED, png, product_photo
from .test_safety import assert_error


def opened(res):
    assert res.status_code == 200, res.text
    return Image.open(io.BytesIO(res.content))


def test_render_single_photo(client, upload):
    i = upload(png(product_photo()))
    client.post("/api/remove-bg", json={"image_id": i})
    back = client.post("/api/backgrounds", files={"file": ("b.png", png(Image.new("RGB", (30, 20), RED)))}).json()["image_id"]
    state = {"version": 1, "source": {"cutoutRevision": 1}, "output": {"width": 5000, "height": 40},
             "background": {"kind": "image", "imageId": back}}
    for fmt, kind in (("jpg", "JPEG"), ("png", "PNG"), ("webp", "WEBP")):
        img = opened(client.post(f"/api/images/{i}/render", json={"state": state, "format": fmt}))
        assert (img.format, img.size) == (kind, (5000, 40))
        assert abs(img.convert("RGB").getpixel((10, 10))[0] - RED[0]) < 8
    # Without a cutout: the photo with its background, at its own size
    assert opened(client.post(f"/api/images/{i}/render", json={"state": {"version": 1}})).size == (200, 200)

    url = f"/api/images/{i}/render"
    assert_error(client.post(url, json={"state": {"glow": 1}}), 422, "unsupported_edit")
    assert_error(client.post(url, json={"state": {"source": {"cutoutRevision": 9}}}), 404, "not_found")
    missing = {"background": {"kind": "image", "imageId": "gone"}}
    assert_error(client.post(url, json={"state": missing}), 404, "not_found")
    emoji = {"texts": [{"id": "t", "text": "🎉", "lines": ["🎉"]}]}
    assert_error(client.post(url, json={"state": emoji}), 422, "unsupported_text")


def test_render_checks_the_owner(client, upload):
    from backend.app import app
    from backend.routers.common import current_owner

    mine = upload(png(product_photo()))
    app.dependency_overrides[current_owner] = lambda: "someone-else"
    try:
        theirs = upload(png(product_photo()))
        assert_error(client.post(f"/api/images/{mine}/render", json={"state": {}}), 404, "not_found")
        state = {"background": {"kind": "image", "imageId": mine}}
        assert_error(client.post(f"/api/images/{theirs}/render", json={"state": state}), 404, "not_found")
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def batch(client, library):
    """URL of a batch with three finished photos, and their ids."""
    url = f"/api/batches/{client.post('/api/batches', json={}).json()['id']}"
    ids = [client.post(f"{url}/photos", files={"file": (f"{n}.png", png(product_photo()))},
                       data={"client_key": n}).json()["id"] for n in "abc"]
    while process_next_photo(library):
        pass
    return url, ids


def save(client, url, photo, state):
    res = client.put(f"{url}/photos/{photo}/edit", json={"state": {"version": 1, **state}, "base_revision": 0})
    assert res.status_code == 200


def export(client, library, url, marketplace="ebay"):
    res = client.post(f"{url}/exports", json={"marketplaces": [marketplace], "format": "png"})
    assert res.status_code == 202, res.text
    build_next_export(library)
    body = client.get(f"{url}/exports/{res.json()['id']}").json()
    if not body["download_url"]:
        return body, {}
    with zipfile.ZipFile(io.BytesIO(client.get(body["download_url"]).content)) as zf:
        return body, {n: Image.open(io.BytesIO(zf.read(n))).convert("RGBA") for n in zf.namelist()}


BLUE = {"kind": "color", "color": "#0000ff"}
CUT = {"cutoutRevision": 1}


def test_zip_draws_saved_edits(client, library, batch):
    url, (a, b, _) = batch
    save(client, url, a, {"source": CUT, "background": BLUE, "output": {"width": 400, "height": 300}})
    save(client, url, b, {"source": CUT, "background": BLUE, "later": "something new"})
    body, files = export(client, library, url)
    assert (body["status"], body["done"], body["total"]) == ("done", 2, 2)
    assert sorted(files) == ["a.png", "c.png"]
    assert files["a.png"].size == (1600, 1200) and files["a.png"].getpixel((5, 5)) == (0, 0, 255, 255)
    assert files["c.png"].getpixel((5, 5)) == (255, 255, 255, 255)
    assert body["skipped"] == [{"photo_id": b, "reason": "edit_not_drawn"}]
    assert body["skipped_counts"]["edit_not_drawn"] == 1
    render = client.post(f"{url}/photos/{a}/render", json={"state": {"source": CUT, "background": BLUE}, "format": "png"})
    assert opened(render).getpixel((1, 1))[:3] == (0, 0, 255)


def test_zip_reports_a_background_deleted_before_it_was_built(client, library, batch):
    url, (a, _, _) = batch
    back = client.post("/api/backgrounds", files={"file": ("b.png", png(Image.new("RGB", (30, 20), RED)))}).json()
    save(client, url, a, {"source": CUT, "background": {"kind": "image", "imageId": back["image_id"]}})
    res = client.post(f"{url}/exports", json={"marketplaces": ["ebay"], "format": "jpg"}).json()
    assert res["total"] == 3
    client.delete(back["url"])
    build_next_export(library)
    body = client.get(f"{url}/exports/{res['id']}").json()
    assert (body["status"], body["done"], body["total"]) == ("done", 2, 2)
    assert body["skipped"] == [{"photo_id": a, "reason": "edit_not_drawn"}]


def test_nothing_drawable_is_refused(client, library, batch):
    url, ids = batch
    for photo in ids:
        save(client, url, photo, {"later": 1})
    res = client.post(f"{url}/exports", json={"marketplaces": ["ebay"], "format": "jpg"})
    assert_error(res, 409, "nothing_to_export")
    assert "edits" in res.json()["detail"]


def test_amazon_stays_white_and_says_what_changed(client, library, batch):
    url, (a, b, _) = batch
    text = [{"id": "t", "text": "New", "lines": ["New"]}]
    save(client, url, a, {"source": CUT, "background": BLUE, "texts": text})
    save(client, url, b, {"source": CUT, "background": {"kind": "color", "color": "#FFFFFF"}})
    body, files = export(client, library, url, "amazon")
    assert files["a.png"].size == (2000, 2000) and files["a.png"].getpixel((5, 5)) == (255, 255, 255, 255)
    assert body["warnings"] == [{"photo_id": a, "code": "background_made_white"}, {"photo_id": a, "code": "text_not_allowed"}]
