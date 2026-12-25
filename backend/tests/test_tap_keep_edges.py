"""A tap to keep only adds what is missing: an edge the cutout already has stays exactly as it is."""
import io

import cv2
import numpy as np
import pytest
from PIL import Image

from backend.services import tap_edges, taps

SIZE = (2048, 600)
EDGE = 900  # the item is left of this column
SLACK = tap_edges.slack_for(SIZE)


def soft(mask: np.ndarray) -> np.ndarray:
    return cv2.GaussianBlur(mask.astype(np.float32) * 255, (0, 0), 1.5).round().astype(np.uint8)


def item() -> np.ndarray:
    mask = np.zeros(SIZE[::-1], bool)
    mask[:, :EDGE] = True
    return mask


@pytest.fixture
def keep(tmp_path):
    """keep(first, area, whole): the new alpha, and whether the tap added anything. whole is the item in the photo."""
    def run(first: np.ndarray, area: np.ndarray, whole: np.ndarray):
        grey = (200 - soft(whole) * (120 / 255)).round().astype(np.uint8)
        photo = np.repeat(grey[..., None], 3, axis=2)
        Image.fromarray(photo).save(tmp_path / "photo.png")
        Image.fromarray(np.dstack([photo, first]), "RGBA").save(tmp_path / "cutout.png")
        chosen = taps.Selection("owner", "photo", None, 1, "keep", area[None].astype(np.uint8), 0)
        data, _, added = taps.Taps._draw(None, tmp_path / "photo.png", tmp_path / "cutout.png", chosen, 0, [])
        if data is None:  # nothing to save: the picture stays the first one
            assert added is False
            return first, added
        return np.asarray(Image.open(io.BytesIO(data)).getchannel("A")), added
    return run


def too_wide(margins: float) -> np.ndarray:
    """The item with part of its outline this many margins too far out, as the tap model's coarse outline can be."""
    area = item()
    area[150:450, : EDGE + round(margins * SLACK)] = True
    return area


def hard_steps(alpha: np.ndarray) -> int:
    a = alpha.astype(int)
    return sum(np.count_nonzero(np.abs(np.diff(a, axis=axis)) > 200) for axis in (0, 1))


def pieces(alpha: np.ndarray) -> int:
    return cv2.connectedComponents((alpha > 20).astype(np.uint8), connectivity=8)[0] - 1


def test_no_steps_in_a_good_edge(keep):
    first = soft(item())
    assert hard_steps(first) == 0
    assert hard_steps(keep(first, too_wide(1.5), item())[0]) == 0


def test_no_loose_strip_beside_a_good_edge(keep):
    assert pieces(keep(soft(item()), too_wide(1.5), item())[0]) == 1


@pytest.mark.parametrize("margins", [0, 1, 1.5, 2])
def test_a_good_edge_stays_exactly_as_it_is(keep, margins):
    first = soft(item())
    alpha, added = keep(first, too_wide(margins), item())
    assert np.array_equal(alpha, first)
    assert added is False, "the page can say so"


def test_a_missing_part_comes_back_and_the_rest_of_the_edge_stays(keep):
    bitten = item()
    cv2.circle(hole := np.zeros(SIZE[::-1], np.uint8), (EDGE, 300), 5 * SLACK, 1, -1)
    bitten[hole > 0] = False
    first, full = soft(bitten), soft(item())
    alpha, added = keep(first, item(), item())
    lost = (hole > 0) & item()
    assert added is True
    assert alpha[lost].mean() > 0.97 * full[lost].mean()
    assert (alpha >= first).all(), "keeping never takes anything away"
    far = np.ones(SIZE[::-1], bool)
    far[300 - 12 * SLACK : 300 + 12 * SLACK] = False
    assert np.array_equal(alpha[far], first[far])


def test_a_missing_cable_comes_back(keep):
    whole = item()
    whole[296:304, EDGE : EDGE + 400] = True
    first, full = soft(item()), soft(whole)
    alpha, added = keep(first, whole, whole)
    cable = np.s_[296:304, EDGE + 2 * SLACK : EDGE + 390]
    assert added is True
    assert alpha[cable].mean() > 0.9 * full[cable].mean()


def test_a_sliver_too_thin_for_a_tap_says_nothing_was_added(keep):
    whole = item()
    whole[150:450, : EDGE + round(1.5 * SLACK)] = True
    first = soft(item())
    alpha, added = keep(first, whole, whole)
    assert added is False
    assert np.array_equal(alpha, first)


def test_a_few_pixels_are_not_added_behind_the_sellers_back(keep):
    """Too little to see counts as nothing: then the picture stays exactly as it was."""
    whole = item()
    whole[298:303, : EDGE + round(2.5 * SLACK)] = True
    first = soft(item())
    alpha, added = keep(first, whole, whole)
    assert added is False
    assert np.array_equal(alpha, first)
