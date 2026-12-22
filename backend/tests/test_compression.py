"""Text goes compressed to browsers that accept it; photos are never compressed again."""
from .conftest import png, product_photo


def test_text_is_compressed_and_photos_are_not(client, upload):
    image_id = upload(png(product_photo((600, 600))))
    for _ in range(30):
        upload(png(product_photo()))
    listed = client.get("/api/images", headers={"Accept-Encoding": "gzip"})
    assert listed.headers.get("content-encoding") == "gzip" and listed.json()["images"]
    assert "accept-encoding" in listed.headers.get("vary", "").lower()
    photo = client.get(f"/api/images/{image_id}", headers={"Accept-Encoding": "gzip"})
    assert "content-encoding" not in photo.headers and photo.content[:4] == b"\x89PNG"
    assert "content-encoding" not in client.get("/api/health", headers={"Accept-Encoding": "gzip"}).headers
