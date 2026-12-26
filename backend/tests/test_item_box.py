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
    alpha, touches, _, _ = boxed(scene(ITEM, OTHER, (220, 98, 280, 100)), (0.2, 0.1, 0.55, 0.8))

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


@pytest.mark.parametrize("gap", [10, 20, 30, 40])
def test_a_close_neighbour_leaves_no_strip(gap):
    item, other = (1000, 1000, 2200, 2200), (2200 + gap, 1000, 3200, 2200)
    mask, alone = (np.zeros((3000, 4000), np.uint8) for _ in range(2))
    for left, top, right, bottom in (item, other):
        mask[top:bottom, left:right] = 255
    alone[1000:2200, 1000:2200] = 255
    got = apply_box(cutout(mask), (0.2, 0.25, 0.37, 0.6))  # 800 to 2280

    assert np.array_equal(np.asarray(got.image.getchannel("A")), alone)
    assert got.left_out is True


def test_the_soft_edge_of_a_close_neighbour_goes_too():
    mask = scene(ITEM, (225, 60, 380, 140))
    mask[60:140, 224] = 90
    alpha, *_ = boxed(mask, AROUND_ITEM)

    assert np.array_equal(alpha, scene(ITEM))


def test_a_loose_bit_of_the_item_close_to_it_stays():
    mask = scene(ITEM, (221, 100, 223, 103))
    alpha, *_ = boxed(mask, (0.2, 0.1, 0.35, 0.8))  # the box ends at 220

    assert np.array_equal(alpha, mask)


LEFT_CUP, RIGHT_CUP = (60, 90, 140, 180), (240, 90, 320, 180)


def test_an_ear_cup_on_its_band_stays():
    phones = scene(LEFT_CUP, RIGHT_CUP, (96, 30, 100, 90), (280, 30, 284, 90), (96, 30, 284, 34))
    got = apply_box(cutout(phones), (0.1, 0.1, 0.55, 0.85))  # the box ends at 260: a quarter of the right cup

    assert np.array_equal(np.asarray(got.image.getchannel("A")), phones)
    assert (got.cut, got.left_out) == ([], False)


def test_a_thing_taken_off_its_thin_cable_is_reported_as_cut():
    got = apply_box(cutout(scene(ITEM, OTHER, (220, 99, 280, 100))), (0.2, 0.1, 0.55, 0.8))

    assert not np.asarray(got.image.getchannel("A"))[:, 285:].any()
    assert (got.cut, got.left_out) == (["right"], True)


REEL, TO_REEL, TO_MOUSE, MOUSE = (240, 92, 256, 108), (220, 99, 240, 101), (256, 99, 290, 101), (290, 80, 330, 120)
TO_300 = (0.2, 0.1, 0.55, 0.8)


def result(box, *things):
    got = apply_box(cutout(scene(*things)), box)
    return np.asarray(got.image.getchannel("A")), got


@pytest.mark.parametrize("gap", [0, 2])  # a cable in a cutout is often broken
def test_a_cable_goes_with_the_mouse_it_leads_to_but_only_up_to_the_reel(gap):
    broken = (256, 99, 270, 101), (270 + gap, 99, 290 - gap, 101)
    alpha, got = result(TO_300, ITEM, TO_REEL, REEL, *broken, MOUSE)

    assert np.array_equal(alpha, scene(ITEM, TO_REEL, REEL))
    assert (got.cut, got.left_out) == (["right"], True)


def test_a_cord_that_ends_freely_stays():
    alpha, got = result(TO_300, ITEM, (220, 99, 280, 101))

    assert np.array_equal(alpha, scene(ITEM, (220, 99, 280, 101)))
    assert (got.cut, got.left_out) == ([], False)


def test_a_cord_that_leaves_the_photo_ends_at_the_box_only():
    alpha, got = result(TO_300, ITEM, (220, 99, 400, 101), (300, 130, 340, 170))

    assert np.array_equal(alpha, scene(ITEM, (220, 99, 300, 101)))
    assert got.cut == ["right"]


@pytest.mark.parametrize("left, stays", [(250, True), (290, False)])
def test_a_cord_shares_the_fate_of_its_adapter(left, stays):
    cord, adapter = (220, 99, left, 101), (left, 88, left + 40, 112)
    alpha, got = result(TO_300, ITEM, cord, adapter)

    assert np.array_equal(alpha, scene(ITEM, cord, adapter) if stays else scene(ITEM))
    assert (got.cut, got.left_out) == (([], False) if stays else (["right"], True))


def test_a_handle_that_touches_another_thing_stays():
    handle = (220, 70, 262, 72), (260, 70, 262, 130), (220, 128, 262, 130)
    alpha, _ = result((0.2, 0.1, 0.5, 0.8), ITEM, *handle, (264, 80, 340, 120))

    assert np.array_equal(alpha, scene(ITEM, *handle))


def test_an_antenna_that_only_passes_another_thing_stays():
    antenna = (158, 10, 160, 50), (158, 10, 230, 12)
    alpha, _ = result((0.2, 0.02, 0.4, 0.93), ITEM, *antenna, (164, 0, 200, 8))

    assert np.array_equal(alpha[9:], scene(ITEM, *antenna)[9:])


def test_a_headphone_band_stays():
    phones = LEFT_CUP, RIGHT_CUP, (96, 30, 100, 90), (280, 30, 284, 90), (96, 30, 284, 34)
    alpha, got = result((0.1, 0.1, 0.6, 0.85), *phones)

    assert np.array_equal(alpha, scene(*phones)) and got.cut == []


@pytest.mark.parametrize("thick, gap, stays", [(12, 10, False), (12, 40, True), (45, 10, True)])
def test_an_antenna_whose_tip_almost_touches_a_thing_that_goes(thick, gap, stays):
    """Accepted: it can't be told from a cable, so it goes, and is reported. GAP and CABLE keep this rare."""
    mask, kept = (np.zeros((3000, 4000), np.uint8) for _ in range(2))
    for picture in (mask, kept):
        picture[1000:2200, 1000:2200] = 255
    mask[1500:1500 + thick, 2200:2600] = 255
    mask[1300:1800, 2600 + gap:3400] = 255
    if stays:
        kept[1500:1500 + thick, 2200:2600] = 255
    got = apply_box(cutout(mask), (0.2, 0.25, 0.47, 0.6))  # 800 to 2680

    assert np.array_equal(np.asarray(got.image.getchannel("A")), kept)
    assert (got.cut, got.left_out) == ([] if stays else ["right"], True)


@pytest.mark.parametrize("things", [(ITEM, OTHER), (OTHER,)])  # with an item in the box, and with nothing in it
def test_in_place_gives_the_same_without_a_second_picture(things):
    given = cutout(scene(*things))
    copied = apply_box(given, AROUND_ITEM)
    assert given.tobytes() == cutout(scene(*things)).tobytes()  # not changed unless asked

    got = apply_box(given, AROUND_ITEM, in_place=True)

    assert got.image is given and got.image.tobytes() == copied.image.tobytes()
    assert got[1:] == copied[1:]
