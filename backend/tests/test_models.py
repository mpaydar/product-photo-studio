"""Runs the real default model. Downloads about 220 MB on first use and needs about 6 GB of RAM.

Run with: pytest -m model
"""
import pytest

from .conftest import RED, png, product_photo


@pytest.mark.model
@pytest.mark.smoke
def test_default_model_cuts_out_a_simple_product(client, upload, fetch):
    image_id = upload(png(product_photo((400, 300))))
    assert client.post("/api/remove-bg", json={"image_id": image_id}).status_code == 200
    img = fetch(image_id, "nobg")
    assert img.size == (400, 300)
    assert img.getpixel((5, 5)) == (0, 0, 0, 0)
    assert img.getpixel((200, 150)) == (*RED, 255)
