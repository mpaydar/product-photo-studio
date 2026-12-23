import json

import numpy as np

from backend.services.edge_check import DARK, TRIGGER, edge_check


def _photo(size=(800, 1000), item=(300, 250, 700, 550), item_grey=60, left_bg=240, right_bg=240):
    """A grey rectangle (x0, y0, x1, y1) on a background whose left and right halves can differ."""
    h, w = size
    rgb = np.empty((h, w, 3), np.uint8)
    rgb[:, : w // 2] = left_bg
    rgb[:, w // 2:] = right_bg
    x0, y0, x1, y1 = item
    rgb[y0:y1, x0:x1] = item_grey
    alpha = np.zeros((h, w), np.uint8)
    alpha[y0:y1, x0:x1] = 255
    return rgb, alpha


def test_dark_item_on_white_needs_no_check():
    out = edge_check(*_photo(left_bg=240, right_bg=240))
    assert out["share"] == 0 and not out["check"]
    assert out["stretches"] == [] and out["box"] is None


def test_dark_item_on_dark_surface_is_flagged_all_round():
    out = edge_check(*_photo(left_bg=70, right_bg=70))
    assert out["share"] > 0.95 and out["check"]
    b = out["box"]
    assert abs(b["x"] - 300) <= 3 and abs(b["y"] - 250) <= 3
    assert abs(b["x"] + b["width"] - 700) <= 3 and abs(b["y"] + b["height"] - 550) <= 3


def test_only_the_dark_side_is_returned():
    # Left half of the background is as dark as the item, right half is white
    out = edge_check(*_photo(left_bg=70, right_bg=240))
    assert 0.35 < out["share"] < 0.65 and out["check"]
    b = out["box"]
    assert b["x"] + b["width"] <= 500 + 10  # nothing from the white side
    assert b["fraction"]["x"] == round(b["x"] / 1000, 4)
    longest = out["stretches"][0]
    assert all(x <= 510 for x, _ in longest["points"])
    assert len(longest["points"]) >= 3  # a polyline, not a single point
    assert longest["box"]["x"] + longest["box"]["width"] <= 510


def test_outline_on_the_photo_border_does_not_count():
    # The item runs off the bottom of the photo; that cut edge is not the item's outline
    out = edge_check(*_photo(item=(300, 250, 700, 800), left_bg=240, right_bg=240))
    assert out["share"] == 0 and not out["check"]
    out = edge_check(*_photo(item=(300, 0, 700, 800), item_grey=60, left_bg=70, right_bg=70))
    assert out["share"] > 0.95  # only the left and right sides are counted, and both are dark


def test_coordinates_are_in_the_photos_own_pixels():
    out = edge_check(*_photo(size=(3000, 4000), item=(1200, 1000, 2800, 2200), left_bg=70, right_bg=70))
    b = out["box"]
    assert abs(b["x"] - 1200) <= 12 and abs(b["x"] + b["width"] - 2800) <= 12
    assert abs(b["fraction"]["y"] - 1000 / 3000) < 0.005


def test_empty_and_full_masks():
    rgb, alpha = _photo()
    for a in (np.zeros_like(alpha), np.full_like(alpha, 255)):
        assert edge_check(rgb, a) == {"share": 0.0, "check": False, "stretches": [], "box": None,
                                      "rim_dropped_share": 0.0}


def test_small_specks_are_ignored():
    rgb, alpha = _photo(left_bg=240, right_bg=240)
    rgb[50:54, 50:54] = 240
    alpha[50:54, 50:54] = 255  # a 4 px speck on white, same colour as the background
    assert edge_check(rgb, alpha)["share"] == 0


def test_trigger_is_a_share():
    assert 0 < TRIGGER < 1


def test_same_brightness_but_different_colour_is_not_flagged():
    # White-ish earbuds on light wood: similar brightness, clearly different colour
    rgb, alpha = _photo(item_grey=200)
    rgb[alpha == 0] = (225, 175, 120)  # wood: about as bright as the item, but brown
    assert edge_check(rgb, alpha)["share"] == 0


def test_each_stretch_says_how_dark_it_is():
    dark = edge_check(*_photo(item_grey=40, left_bg=50, right_bg=50))["stretches"]
    light = edge_check(*_photo(item_grey=200, left_bg=210, right_bg=210))["stretches"]
    assert dark and light
    assert all(s["luminance"] < DARK for s in dark)
    assert all(s["luminance"] > DARK for s in light)
    assert abs(dark[0]["luminance"] - 45 / 255) < 0.02


def test_stretches_come_longest_first():
    rgb, alpha = _photo(left_bg=70, right_bg=240)
    rgb[:400, 500:] = 70  # also dark: the top right quarter, so a second, shorter stretch
    out = edge_check(rgb, alpha)
    lengths = [s["box"]["width"] + s["box"]["height"] for s in out["stretches"]]
    assert lengths == sorted(lengths, reverse=True)


def test_result_is_plain_json():
    out = edge_check(*_photo(left_bg=70, right_bg=240))
    assert json.loads(json.dumps(out)) == out


def _laptop_lid(screen_on: bool):
    """A dark lid with a 10 px rim round a screen, on a dark surface: the rim blends into the surface."""
    rgb = np.full((800, 1000, 3), 45, np.uint8)
    rgb[150:650, 200:800] = 40  # the lid and its rim
    rgb[160:640, 210:790] = 235 if screen_on else 30  # the screen, 10 px in
    alpha = np.zeros((800, 1000), np.uint8)
    alpha[150:650, 200:800] = 255
    return rgb, alpha


def test_a_dark_rim_round_a_lit_screen_is_bright_inside():
    out = edge_check(*_laptop_lid(screen_on=True))
    assert out["stretches"]
    assert all(s["bright_inside"] for s in out["stretches"])


def test_a_dark_item_with_a_dark_screen_is_not_bright_inside():
    out = edge_check(*_laptop_lid(screen_on=False))
    assert out["stretches"]
    assert not any(s["bright_inside"] for s in out["stretches"])


def test_a_light_stretch_is_never_bright_inside():
    rgb, alpha = _laptop_lid(screen_on=True)
    rgb[rgb == 45] = 225  # a light surface
    rgb[150:650, 200:800][rgb[150:650, 200:800] == 40] = 220  # a light rim
    out = edge_check(rgb, alpha)
    assert not any(s["bright_inside"] for s in out["stretches"])


def test_a_cut_away_rim_shows_as_rim_dropped():
    rgb, alpha = _laptop_lid(screen_on=True)
    assert edge_check(rgb, alpha)["rim_dropped_share"] == 0  # the rim is kept
    dropped = np.zeros_like(alpha)
    dropped[160:640, 210:790] = 255  # the cutout stops at the screen's edge
    assert edge_check(rgb, dropped)["rim_dropped_share"] > 0.9


def test_empty_masks_have_no_dropped_rim():
    rgb = np.zeros((100, 100, 3), np.uint8)
    assert edge_check(rgb, np.zeros((100, 100), np.uint8))["rim_dropped_share"] == 0.0
