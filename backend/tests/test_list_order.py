"""GET /api/images lists photos in the order they were uploaded, oldest first, every time: sellers shoot the
hero first, and next/previous follows this list."""
import time

from .conftest import png, product_photo


def test_the_list_keeps_upload_order(client, upload, monkeypatch):
    clock = time.time
    ids = [upload(png(product_photo()), f"p{i}.png") for i in range(3)]
    # Photos uploaded within the same clock tick still keep their order
    now = time.time()
    monkeypatch.setattr(time, "time", lambda: now)
    ids += [upload(png(product_photo()), f"s{i}.png") for i in range(3)]
    monkeypatch.setattr(time, "time", clock)
    for _ in range(2):  # a reload gets the same order
        assert [i["image_id"] for i in client.get("/api/images").json()["images"]] == ids
