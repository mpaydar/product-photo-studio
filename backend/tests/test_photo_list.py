"""What "Your photos" needs on any device: a light list, small thumbnails."""
import io

from PIL import Image

from backend.services import batch_work

from .conftest import png, product_photo


def test_thumbnails_of_originals_cutouts_and_collage_copies(client, library, upload):
    image_id = upload(png(product_photo((1200, 800))))
    thumb = client.get(f"/api/images/{image_id}", params={"size": "thumb"})
    assert thumb.status_code == 200 and thumb.headers["content-type"] == "image/webp"
    assert max(Image.open(io.BytesIO(thumb.content)).size) <= batch_work.THUMB_SIDE
    client.post(f"/api/images/{image_id}/cutout")
    assert batch_work.process_next_photo(library)
    number = client.get(f"/api/images/{image_id}/status").json()["version_revisions"]["nobg"]
    cut = client.get(f"/api/images/{image_id}", params={"size": "thumb", "revision": number})
    with Image.open(io.BytesIO(cut.content)) as img:
        assert img.mode == "RGBA" and max(img.size) <= batch_work.THUMB_SIDE
    state = {"version": 1, "output": {"width": 100, "height": 100}, "layers": [
        {"id": "l", "photo": {"imageId": image_id}, "frame": {"x": 0, "y": 0, "width": 1, "height": 1}}]}
    collage = client.post("/api/collages", json={"state": state}).json()["id"]
    copy = client.get(f"/api/collages/{collage}/files/{image_id}/0", params={"size": "thumb"})
    assert copy.status_code == 200 and max(Image.open(io.BytesIO(copy.content)).size) <= batch_work.THUMB_SIDE
    # Retaken: the collage's copy 0 changes, and so does its thumbnail
    res = client.post(f"/api/images/{image_id}/replace", files={"file": ("b.png", png(Image.new("RGB", (300, 600))))},
                      data={"base_revision": "0"})
    assert res.status_code == 200, res.text
    again = client.get(f"/api/collages/{collage}/files/{image_id}/0", params={"size": "thumb"})
    assert Image.open(io.BytesIO(again.content)).size[1] > Image.open(io.BytesIO(again.content)).size[0]


def test_an_unchanged_list_is_not_sent_again(client, upload):
    first = client.get("/api/images")
    assert first.json() == {"images": []} and first.headers["cache-control"] == "private, no-cache"
    same = client.get("/api/images", headers={"If-None-Match": first.headers["etag"]})
    assert same.status_code == 304 and not same.content
    upload(png(product_photo()))
    changed = client.get("/api/images", headers={"If-None-Match": first.headers["etag"]})
    assert changed.status_code == 200 and changed.json()["images"][0]["created_at"].endswith("Z")


def test_the_list_keeps_its_order_oldest_first(client, upload):
    ids = [upload(png(product_photo()), f"{n}.png") for n in "abc"]
    assert [e["image_id"] for e in client.get("/api/images").json()["images"]] == ids
