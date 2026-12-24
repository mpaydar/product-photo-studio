import io

import numpy as np
import pytest
from PIL import Image

pytest.importorskip("pymatting")
from backend.services.edge_colour import SOLID, clean_edges  # noqa: E402


def _photo():
    """A grey product with a soft edge, photographed on green, crossing tile borders."""
    y, x = np.mgrid[0:900, 0:1000]
    alpha = np.clip((350 - np.hypot(x - 500, y - 450)) / 12 + 0.5, 0, 1)
    rgb = alpha[..., None] * 120 + (1 - alpha[..., None]) * np.array([30, 170, 60])
    return rgb.round().astype(np.uint8), (alpha * 255).round().astype(np.uint8)


def test_background_colour_leaves_the_edges():
    rgb, alpha = _photo()
    out = np.asarray(clean_edges(Image.fromarray(rgb), Image.fromarray(alpha)))
    edge = (alpha > 60) & (alpha < 200)
    assert np.abs(rgb[edge].astype(int) - 120).mean() > 15
    assert np.abs(out[edge].astype(int) - 120).mean() < 5


def test_solid_and_empty_pixels_are_unchanged():
    rgb, alpha = _photo()
    out = np.asarray(clean_edges(Image.fromarray(rgb), Image.fromarray(alpha)))
    rest = (alpha >= SOLID) | (alpha == 0)
    assert np.array_equal(out[rest], rgb[rest])


def test_uploads_that_are_already_cut_out_keep_their_edge_colours(monkeypatch, tmp_path):
    from backend.services import bg_removal

    _, alpha = _photo()
    upload = Image.new("RGBA", (1000, 900), (200, 40, 40, 255))
    upload.putalpha(Image.fromarray(alpha))
    upload.save(tmp_path / "cut.png")
    monkeypatch.setattr(bg_removal.fake_models, "enabled", lambda: False)
    monkeypatch.setattr(bg_removal, "_predict_masks", lambda img, model: (Image.new("L", img.size, 255), None))
    out = np.asarray(Image.open(io.BytesIO(bg_removal.remove_background(tmp_path / "cut.png"))))
    assert (out[alpha > 0][:, :3] == (200, 40, 40)).all()
