"""Mosaic covers (edit state version 3): blocks at least a text line tall, then a blur, so what's under them can't
be read back. A solid cover stays the default."""
import numpy as np
import pytest
from PIL import Image

from backend.errors import ApiError
from backend.services.edit_state import read_edit_state
from backend.services.render import Sources, render

from .conftest import png, product_photo

W, H = 400, 300
COVER = {"x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5, "style": "mosaic", "line": 0.1}  # 30 px text


def state(*covers, version=3):
    return read_edit_state({"version": version, "source": {"removeBackground": False}, "covers": list(covers)})


def drawn(tmp_path, pixels, *covers):
    path = tmp_path / "photo.png"
    Image.fromarray(pixels).save(path)
    return np.array(render(state(*covers), Sources(photo=path)))


def checker(cell):
    yy, xx = np.mgrid[0:H, 0:W]
    on = ((yy // cell + xx // cell) % 2).astype(bool)
    return np.where(on[..., None], 255, 0).astype(np.uint8).repeat(3, axis=2)


def test_what_is_under_a_mosaic_is_gone(tmp_path):
    """A fine pattern and flat grey with the same block averages come out the same: nothing finer than a block
    survives, so there is nothing to read back."""
    fine = drawn(tmp_path, checker(1), COVER)
    flat = drawn(tmp_path, np.full((H, W, 3), 127, np.uint8), COVER)
    inside = (slice(90, 210), slice(115, 285))  # away from the cover's edge, where the photo around it blurs in
    assert np.abs(fine[inside].astype(int) - flat[inside].astype(int)).max() <= 2
    assert (fine[inside][..., 3] == 255).all()


def test_outside_the_cover_nothing_changes(tmp_path):
    pixels = checker(3)
    out = drawn(tmp_path, pixels, COVER)
    plain = drawn(tmp_path, pixels)
    mask = np.ones((H, W), bool)
    mask[75:225, 100:300] = False
    assert (out[mask] == plain[mask]).all()
    assert not (out[~mask] == plain[~mask]).all()


def test_blocks_are_at_least_a_text_line_tall_and_never_under_8_px(tmp_path):
    """Letters smaller than a block are mixed together: a 12 px pattern under 30 px text blocks is flattened,
    and with a tiny line the block is still 8 px."""
    big = drawn(tmp_path, checker(12), COVER)[100:200, 130:270, :3]
    assert big.std() < 20
    tiny = drawn(tmp_path, checker(2), {**COVER, "line": 0.001})[100:200, 130:270, :3]
    assert tiny.std() < 20


def test_a_mosaic_over_a_see_through_cutout_is_opaque(tmp_path):
    pixels = np.zeros((H, W, 4), np.uint8)  # transparent
    pixels[100:200, 100:300] = (200, 30, 30, 255)
    path = tmp_path / "cut.png"
    Image.fromarray(pixels).save(path)
    img = np.array(render(read_edit_state({"version": 3, "covers": [COVER]}), Sources(photo=path)))
    assert (img[80:220, 105:295, 3] == 255).all()


def test_styles_need_version_3_and_version_3_needs_covers():
    with pytest.raises(ApiError):
        state(COVER, version=2)
    with pytest.raises(ApiError):
        read_edit_state({"version": 3})
    assert state({"x": 0, "y": 0, "width": 0.1, "height": 0.1}).covers[0].style == "solid"
    assert state(COVER).covers[0].style == "mosaic"
    with pytest.raises(ApiError):
        state({**COVER, "style": "swirl"})


def test_the_server_keeps_a_version_3_edit(client, upload):
    image_id = upload(png(product_photo()))
    edit = {"version": 3, "source": {"removeBackground": False}, "covers": [COVER]}
    res = client.put(f"/api/images/{image_id}/edit", json={"state": edit, "base_revision": 0})
    assert res.status_code == 200, res.text
    assert client.get(f"/api/images/{image_id}/edit").json()["state"]["covers"][0]["style"] == "mosaic"
    assert client.post(f"/api/images/{image_id}/render", json={"state": edit}).status_code == 200
