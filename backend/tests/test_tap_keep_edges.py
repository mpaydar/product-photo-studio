"""A tap to keep only adds what is missing: an edge the cutout already has stays exactly as it is."""
import io
from typing import Optional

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
    """keep(first, area, whole): the new alpha, and whether the tap added anything. whole is the item in the photo,
    untouched the cutout from before any change (left out: no longer stored), at the tapped places in px."""
    def run(first: np.ndarray, area: np.ndarray, whole: np.ndarray, untouched: Optional[np.ndarray] = None,
            at: tuple[tuple[int, int], ...] = ()):
        grey = (200 - soft(whole) * (120 / 255)).round().astype(np.uint8)
        photo = np.repeat(grey[..., None], 3, axis=2)
        Image.fromarray(photo).save(tmp_path / "photo.png")
        Image.fromarray(np.dstack([photo, first]), "RGBA").save(tmp_path / "cutout.png")
        if untouched is not None:
            Image.fromarray(np.dstack([photo, untouched]), "RGBA").save(tmp_path / "untouched.png")
        chosen = taps.Selection("owner", "photo", None, 1, "keep", area[None].astype(np.uint8), 0,
                                tuple((x / SIZE[0], y / SIZE[1]) for x, y in at))
        data, _, added = taps.Taps._draw(None, tmp_path / "photo.png", tmp_path / "cutout.png", chosen, 0, [],
                                               tmp_path / "untouched.png" if untouched is not None else None)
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


# A part removed with a tap: a big round piece, and a narrow neck from it to a small pocket further on
PART, POCKET = (400, 300), (400 + 11 * SLACK, 300)


def part_removed() -> np.ndarray:
    hole = np.zeros(SIZE[::-1], np.uint8)
    cv2.circle(hole, PART, 5 * SLACK, 1, -1)
    cv2.circle(hole, POCKET, round(1.5 * SLACK), 1, -1)
    cv2.line(hole, PART, POCKET, 1, SLACK)
    return hole > 0


def around(at: tuple[int, int], r: float) -> np.ndarray:
    return cv2.circle(np.zeros(SIZE[::-1], np.uint8), at, round(r), 1, -1) > 0


def test_a_surrounded_pocket_is_brought_back_too(keep):
    full, gone = soft(item()), part_removed()
    alpha, added = keep(soft(item() & ~gone), item(), item(), full)
    assert added is True
    assert alpha[gone].min() > 200, "no hole left where the item was"
    away = np.ones(SIZE[::-1], bool)
    away[:, : EDGE - 10 * SLACK] = False
    assert np.array_equal(alpha[away], full[away]), "the outer edge is the same to the pixel"


def test_an_opening_the_item_always_had_stays_open(keep):
    """A ring or a handle: the untouched cutout was already empty there."""
    ring = item() & ~around(POCKET, 1.5 * SLACK)
    alpha, added = keep(soft(ring & ~part_removed()), item(), ring, soft(ring))
    assert added is True
    assert alpha[around(POCKET, SLACK)].max() < 30


def test_nothing_is_guessed_when_the_untouched_cutout_is_gone(keep):
    alpha, added = keep(soft(item() & ~part_removed()), item(), item(), None)
    assert added is True
    assert alpha[around(POCKET, SLACK)].max() < 30


def test_a_pocket_outside_the_tapped_area_stays_empty(keep):
    area = item() & ~around(POCKET, 4 * SLACK)
    alpha, added = keep(soft(item() & ~part_removed()), area, item(), soft(item()))
    assert added is True
    assert alpha[around(POCKET, SLACK)].max() < 30


def test_a_gap_open_to_the_outside_stays_as_it_is(keep):
    slit = np.zeros(SIZE[::-1], bool)
    slit[300 - SLACK : 300 + SLACK, 400 + 11 * SLACK :] = True
    first = soft(item() & ~part_removed() & ~slit)
    alpha, added = keep(first, item(), item(), soft(item()))
    assert added is True
    far = np.s_[:, 400 + 14 * SLACK :]
    assert np.array_equal(alpha[far], first[far])


def test_a_spot_erased_elsewhere_stays_erased(keep):
    """Rubbed out with the brush on purpose: bringing back another part doesn't undo it."""
    spot = (700, 120)
    first = soft(item() & ~part_removed() & ~around(spot, 1.5 * SLACK))
    alpha, _ = keep(first, item(), item(), soft(item()))
    near = around(spot, 3 * SLACK)
    assert np.array_equal(alpha[near], first[near])


# The tapped area covers the whole item, so it can be wrong, or right, far from the tapped place
BITE = (EDGE - 2 * SLACK, 450)


def bitten(*places: tuple[int, int]) -> np.ndarray:
    return item() & ~np.logical_or.reduce([around(p, 5 * SLACK) for p in places])


def test_nothing_is_added_far_from_the_tap(keep):
    """The area runs into the background further up the item: that isn't what the seller tapped."""
    area = item()
    area[60:140, : EDGE + 8 * SLACK] = True
    first = soft(bitten(BITE))
    alpha, added = keep(first, area, item(), soft(item()), at=(BITE,))
    assert added is True and alpha[BITE[1], BITE[0]] > 250
    far = np.s_[: 450 - 12 * SLACK]
    assert np.array_equal(alpha[far], first[far])


def test_a_part_the_model_missed_from_the_start_comes_back(keep):
    whole = item() | around((EDGE + 6 * SLACK, 300), 8 * SLACK)
    first = soft(item())
    alpha, added = keep(first, whole, whole, first, at=((EDGE + 6 * SLACK, 300),))
    lost = whole & ~item()
    assert added is True
    assert alpha[lost].mean() > 0.97 * soft(whole)[lost].mean()


def test_two_missing_parts_come_back_with_a_tap_each(keep):
    other = (EDGE - 2 * SLACK, 120)
    first, full = soft(bitten(BITE, other)), soft(item())
    once, _ = keep(first, item(), item(), full, at=(BITE,))
    near = around(other, 8 * SLACK)
    assert once[BITE[1], BITE[0]] > 250 and np.array_equal(once[near], first[near])
    twice, added = keep(once, item(), item(), full, at=(other,))
    assert added is True
    assert twice[other[1], other[0]] > 250 and twice[BITE[1], BITE[0]] > 250


@pytest.mark.parametrize("margins, added", [(1.5, True), (12, False)])
def test_a_tap_beside_a_missing_part_counts_but_not_one_far_from_it(keep, margins, added):
    beside = (BITE[0] - round((5 + margins) * SLACK), BITE[1])
    first = soft(bitten(BITE))
    alpha, said = keep(first, item(), item(), soft(item()), at=(beside,))
    assert said is added
    assert (alpha[BITE[1], BITE[0]] > 250) is np.bool_(added)


def test_each_of_several_taps_brings_back_its_own_part(keep):
    other, third = (EDGE - 2 * SLACK, 120), (400, 300)
    first = soft(bitten(BITE, other, third))
    alpha, _ = keep(first, item(), item(), soft(item()), at=(BITE, other))
    assert alpha[BITE[1], BITE[0]] > 250 and alpha[other[1], other[0]] > 250
    near = around(third, 8 * SLACK)
    assert np.array_equal(alpha[near], first[near]), "nobody tapped there"


def test_a_selection_without_its_points_adds_every_missing_part(keep):
    other = (EDGE - 2 * SLACK, 120)
    alpha, _ = keep(soft(bitten(BITE, other)), item(), item(), soft(item()))
    assert alpha[BITE[1], BITE[0]] > 250 and alpha[other[1], other[0]] > 250
