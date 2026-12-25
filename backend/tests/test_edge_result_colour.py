"""Colours after an Edge pass or a tap changed the mask: the same as in a fresh cutout with that mask."""
import io

import cv2
import numpy as np
import pytest
from PIL import Image

pytest.importorskip("pymatting")
from backend.services import bg_removal, edge_jobs, taps  # noqa: E402
from backend.services.edge_colour import SOLID  # noqa: E402

RIM = 200  # the item is left of this column
BACKGROUND = 235


@pytest.fixture(autouse=True)
def real_edge_cleaning(monkeypatch):
    monkeypatch.setattr(bg_removal.fake_models, "enabled", lambda: False)


def ramp(centre: float, width: float) -> np.ndarray:
    """A mask that goes from solid to empty around a column, over about this many pixels."""
    x = np.arange(400)
    row = np.clip((centre - x) / width + 0.5, 0, 1) * 255
    return np.tile(row.round().astype(np.uint8), (300, 1))


def rim_photo() -> tuple[np.ndarray, np.ndarray]:
    """(photo, item): a dark item with fine lines up to its rim, on a bright background, with a lens's slight blur
    where they meet. item is the same picture without the background."""
    y = np.arange(300)[:, None]
    item = np.repeat(np.where(y % 6 < 3, 40, 80), 400, axis=1).astype(np.float32)
    share = cv2.GaussianBlur((np.arange(400) < RIM).astype(np.float32)[None].repeat(300, 0), (0, 0), 1.0)
    photo = item * share + BACKGROUND * (1 - share)
    return tuple(np.repeat(p.round().astype(np.uint8)[..., None], 3, axis=2) for p in (photo, item))


def cutout(photo: np.ndarray, mask: np.ndarray) -> Image.Image:
    colours = bg_removal.clean_edges(Image.fromarray(photo), Image.fromarray(mask))
    return Image.fromarray(np.dstack([np.asarray(colours), mask]), "RGBA")


def refined(photo: np.ndarray, first: np.ndarray, then: np.ndarray) -> np.ndarray:
    """A first cutout with one mask, then an Edge pass that finds another."""
    return np.asarray(edge_jobs._compose(cutout(photo, first), photo, then))


def lines(rgb: np.ndarray) -> float:
    """How strongly the item's fine lines show, in levels."""
    return float(rgb[..., 0].astype(float).std(axis=0).mean())


def test_a_soft_rim_made_solid_gets_the_photos_own_detail_back():
    photo, _ = rim_photo()
    first, then = ramp(RIM - 8, 24), ramp(RIM, 4)
    out = refined(photo, first, then)
    solid = np.s_[:, RIM - 18 : RIM - 4]
    assert (then[solid] == 255).all() and (first[solid] < 250).any()
    assert lines(out[solid]) == pytest.approx(lines(photo[solid]), abs=0.5)
    assert np.array_equal(out[solid][..., :3], photo[solid])


def test_pixels_still_partly_see_through_keep_the_cleaned_colour():
    photo, item = rim_photo()
    then = ramp(RIM, 4)
    out = refined(photo, ramp(RIM - 8, 24), then)
    soft = (then > 60) & (then < 250)
    in_photo = np.abs(photo[soft].astype(int) - item[soft]).mean()
    assert in_photo > 40, "the photo has the background's light there"
    assert np.abs(out[soft][:, :3].astype(int) - item[soft]).mean() < in_photo / 2


def test_no_light_fringe_comes_back_at_a_dark_rim():
    photo, item = rim_photo()
    then = ramp(RIM, 4)
    out = refined(photo, ramp(RIM - 8, 24), then).astype(float)
    alpha = out[..., 3:] / 255
    on_black = out[..., :3] * alpha
    too_light = (on_black - item * alpha)[:, RIM - 20 : RIM + 20, 0].mean(axis=0)
    assert too_light.max() < 20


def test_a_part_a_tap_brings_back_joins_the_item_in_the_photos_own_colour(tmp_path):
    photo, _ = rim_photo()
    first = ramp(RIM - 60, 12)  # the cutout ends inside the item, softly
    Image.fromarray(photo).save(tmp_path / "photo.png")
    cutout(photo, first).save(tmp_path / "cutout.png")
    item = np.zeros((1, 300, 400), np.uint8)
    item[0, :, :RIM] = 1
    chosen = taps.Selection("owner", "photo", None, 1, "keep", item, 0)
    data, *_ = taps.Taps._draw(None, tmp_path / "photo.png", tmp_path / "cutout.png", chosen, 0, [])
    out = np.asarray(Image.open(io.BytesIO(data)))
    seam = np.s_[:, RIM - 75 : RIM - 45]
    assert (out[seam][..., 3] >= SOLID).all() and (first[seam] < SOLID).any()
    assert np.array_equal(out[seam][..., :3], photo[seam])
