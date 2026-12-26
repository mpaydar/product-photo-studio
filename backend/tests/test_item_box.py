"""The box (services/item_box.py): only what is inside it is the item. Boxes are x, y, w, h from 0 to 1."""
import numpy as np
import pytest
from PIL import Image

from backend.services.item_box import apply_box, box_touches

ITEM = (100, 50, 220, 150)
OTHER = (280, 60, 380, 140)
CABLE = (220, 98, 400, 101)
AROUND_ITEM = (0.2, 0.1, 0.45, 0.8)  # 80 to 260 of 400, 20 to 180 of 200


def scene(*things: tuple[int, int, int, int]) -> np.ndarray:
    """A 400x200 mask with solid rectangles: left, top, right, bottom."""
    mask = np.zeros((200, 400), np.uint8)
    for left, top, right, bottom in things:
        mask[top:bottom, left:right] = 255
    return mask


def cutout(mask: np.ndarray) -> Image.Image:
    image = Image.new("RGBA", mask.shape[::-1], (200, 120, 40, 0))
    image.putalpha(Image.fromarray(mask))
    return image


def boxed(mask: np.ndarray, box) -> tuple[np.ndarray, list, list, bool]:
    got = apply_box(cutout(mask), box)
    return np.asarray(got.image.getchannel("A")), got.touches, got.cut, got.empty


def test_another_thing_outside_is_gone():
    alpha, touches, cut, empty = boxed(scene(ITEM, OTHER), AROUND_ITEM)

    assert np.array_equal(alpha, scene(ITEM))
    assert (touches, cut, empty) == ([], [], False)


def test_another_thing_mostly_outside_leaves_no_torn_corner():
    alpha, touches, cut, _ = boxed(scene(ITEM, OTHER), (0.2, 0.1, 0.55, 0.8))  # the box ends at 300

    assert np.array_equal(alpha, scene(ITEM))
    assert (touches, cut) == ([], [])


def test_another_thing_joined_by_a_cable_goes_too():
    alpha, touches, _, _ = boxed(scene(ITEM, OTHER, (220, 98, 280, 101)), (0.2, 0.1, 0.55, 0.8))

    assert np.array_equal(alpha[:, :220], scene(ITEM)[:, :220]) and not alpha[:, 285:].any()
    assert touches == []


def test_an_item_that_sticks_out_stays_whole_and_is_reported():
    alpha, touches, cut, _ = boxed(scene(ITEM), (0.2, 0.1, 0.3, 0.8))  # the box ends at 200

    assert np.array_equal(alpha, scene(ITEM))
    assert (touches, cut) == (["right"], [])


def test_an_item_larger_than_the_cameras_frame_stays_whole():
    big = scene((20, 10, 380, 190))
    alpha, touches, _, _ = boxed(big, (0.11, 0.11, 0.78, 0.78))

    assert np.array_equal(alpha, big)
    assert touches == ["left", "top", "right", "bottom"]


def test_a_cable_ends_at_the_box_and_is_reported():
    alpha, touches, cut, _ = boxed(scene(ITEM, CABLE), AROUND_ITEM)

    assert np.array_equal(alpha, scene(ITEM, (220, 98, 260, 101)))
    assert (touches, cut) == ([], ["right"])


def test_a_handle_outside_the_box_stays():
    cup = scene(ITEM, (220, 70, 262, 73), (259, 70, 262, 130), (220, 127, 262, 130))
    alpha, touches, cut, _ = boxed(cup, (0.2, 0.1, 0.4, 0.8))  # the box ends at 240

    assert np.array_equal(alpha, cup)
    assert (touches, cut) == ([], [])


def test_a_thin_item_is_an_item_too():
    glasses = scene((100, 98, 300, 101))
    alpha, touches, _, _ = boxed(glasses, (0.2, 0.1, 0.5, 0.8))  # the box ends at 280

    assert np.array_equal(alpha, glasses)
    assert touches == ["right"]


def test_almost_touching_counts():
    assert boxed(scene(ITEM), (0.2, 0.1, 0.3525, 0.8))[1] == ["right"]  # 1 px of room in a 141 px box
    assert boxed(scene(ITEM), (0.2, 0.1, 0.4, 0.8))[1] == []


def test_the_photos_own_edge_is_not_a_touch():
    assert boxed(scene((0, 50, 120, 200)), (0, 0.1, 0.5, 0.9))[1] == []


def test_soft_edges_stay_as_they_are():
    soft = scene(ITEM)
    soft[50:150, 218:224] = (230, 190, 140, 90, 40, 10)

    assert np.array_equal(boxed(soft, AROUND_ITEM)[0], soft)
    assert np.array_equal(boxed(soft, (0.2, 0.1, 0.3, 0.8))[0], soft)  # also where the item sticks out


def test_a_large_photo_gives_the_same_as_a_small_one():
    large = np.kron(scene(ITEM, OTHER), np.ones((10, 10), np.uint8))

    assert np.array_equal(boxed(large, AROUND_ITEM)[0], np.kron(scene(ITEM), np.ones((10, 10), np.uint8)))


def test_a_box_around_everything_changes_nothing():
    everything = scene(ITEM, OTHER, CABLE)

    assert np.array_equal(boxed(everything, (0, 0, 1, 1))[0], everything)


@pytest.mark.parametrize("things", [[], [ITEM]])
def test_nothing_in_the_box_leaves_the_cutout_as_it_was(things):
    alpha, touches, cut, empty = boxed(scene(*things), (0.7, 0.1, 0.2, 0.2))

    assert empty and np.array_equal(alpha, scene(*things)) and touches == cut == []


def test_a_speck_is_nothing():
    assert boxed(scene(ITEM, (300, 30, 303, 33)), (0.7, 0.1, 0.2, 0.5))[3]


def test_a_box_on_part_of_a_large_item_chooses_all_of_it():
    big = scene((20, 10, 380, 190))
    alpha, touches, _, empty = boxed(big, (0.4, 0.4, 0.2, 0.2))

    assert np.array_equal(alpha, big) and not empty and len(touches) == 4


def test_both_shoes_stay():
    pair = scene((90, 50, 160, 150), (180, 50, 250, 150))

    assert np.array_equal(boxed(pair, AROUND_ITEM)[0], pair)


def test_what_stays_keeps_its_pixels_and_the_rest_leaves_no_trace():
    photo = Image.fromarray(np.random.default_rng(1).integers(1, 255, (200, 400, 3), np.uint8)).convert("RGBA")
    photo.putalpha(Image.fromarray(scene(ITEM, OTHER)))
    before = photo.tobytes()

    got = apply_box(photo, AROUND_ITEM)

    kept = scene(ITEM) > 0
    assert photo.tobytes() == before and got.image.size == photo.size
    assert np.array_equal(np.asarray(got.image)[kept], np.asarray(photo)[kept])
    assert not np.asarray(got.image)[~kept].any()
    assert apply_box(photo, AROUND_ITEM).image.tobytes() == got.image.tobytes()


def test_touches_of_a_cutout_changed_by_hand():
    assert box_touches(cutout(scene(ITEM)), (0.2, 0.1, 0.3, 0.8)) == (["right"], False)
    assert box_touches(cutout(scene(OTHER)), AROUND_ITEM) == ([], True)


@pytest.mark.parametrize("right, stays", [(0.70, True), (0.60, False)])  # all but 10 px of it, or none
def test_the_second_shoe_needs_nearly_all_of_itself_in_the_box(right, stays):
    first, second = (100, 50, 220, 150), (240, 70, 290, 130)
    got = apply_box(cutout(scene(first, second)), (0.2, 0.1, right - 0.2, 0.8))

    assert np.array_equal(np.asarray(got.image.getchannel("A")), scene(first, second) if stays else scene(first))
    assert got.left_out is not stays


def test_nothing_is_left_out_when_only_a_cable_ends():
    assert apply_box(cutout(scene(ITEM, CABLE)), AROUND_ITEM).left_out is False


def test_a_bit_of_cable_goes_without_a_message():
    got = apply_box(cutout(scene(ITEM, (300, 98, 330, 101))), AROUND_ITEM)

    assert np.array_equal(np.asarray(got.image.getchannel("A")), scene(ITEM))
    assert got.left_out is False
