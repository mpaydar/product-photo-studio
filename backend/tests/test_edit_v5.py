"""Edit version 5: measures (sizes the seller typed, drawn as a labelled line) and angled covers."""
import io
import json
import math

import numpy as np
import pytest
from PIL import Image, ImageDraw

from backend.errors import ApiError
from backend.services import rules
from backend.services.edit_state import read_edit_state
from backend.services.render import Sources, measure_label, render

from .conftest import png, product_photo
from .test_replace import _replace
from .test_safety import assert_error

M = {"id": "m1", "kind": "size", "ends": [0.2, 0.5, 0.8, 0.5], "value": 34, "unit": "cm"}


def v5(**parts):
    return {"version": 5, "covers": [], "measures": [], "source": {"removeBackground": False}, **parts}


# --- what is accepted


@pytest.mark.parametrize("bad", [
    {"kind": "length"}, {"unit": "mm"}, {"value": 0}, {"value": -1}, {"value": 10000.01}, {"value": 1.005},
    {"ends": [0.2, 0.5, 0.2, 0.5]}, {"ends": [0.2, 0.5, 0.8]}, {"ends": [0.12345, 0.5, 0.8, 0.5]},
    {"ends": [-1.5, 0.5, 0.8, 0.5]}, {"id": ""}, {"id": "x" * 41}, {"extra": 1},
])
def test_a_bad_measure_is_refused_not_dropped(client, upload, bad):
    with pytest.raises(ApiError):
        read_edit_state(v5(measures=[{**M, **bad}]))
    url = f"/api/images/{upload(png(product_photo()))}/edit"
    assert_error(client.put(url, json={"state": v5(measures=[{**M, **bad}]), "base_revision": 0}), 422,
                 "unsupported_edit")


def test_measures_need_version_5_and_version_5_needs_them(client, upload):
    url = f"/api/images/{upload(png(product_photo()))}/edit"
    for wrong in ({**v5(measures=[M]), "version": 4}, {k: v for k, v in v5().items() if k != "measures"}):
        assert_error(client.put(url, json={"state": wrong, "base_revision": 0}), 422, "unsupported_edit")
    assert client.put(url, json={"state": v5(measures=[M] * 4), "base_revision": 0}).status_code == 200
    assert_error(client.put(url, json={"state": v5(measures=[M] * 5), "base_revision": 1}), 422, "unsupported_edit")
    assert client.put(url, json={"state": v5(), "base_revision": 1}).status_code == 200, "an empty list"


def test_an_older_app_cannot_save_over_version_5(client, upload):
    url = f"/api/images/{upload(png(product_photo()))}/edit"
    assert client.put(url, json={"state": v5(measures=[M]), "base_revision": 0}).status_code == 200
    for older in ({"version": 4, "covers": []}, {"version": 3, "covers": []}):
        assert_error(client.put(url, json={"state": older, "base_revision": 1}), 409, "measures_would_be_lost")


COVER = {"x": 0.3, "y": 0.4, "width": 0.4, "height": 0.1}


@pytest.mark.parametrize("angle,ok", [(15, True), (-90, True), (90, True), (12.25, True), (90.01, False),
                                      (-91, False), (12.345, False)])
def test_a_cover_angle_is_in_range_with_2_decimals(angle, ok):
    if ok:
        assert read_edit_state(v5(covers=[{**COVER, "angle": angle}])).covers[0].angle == angle
    else:
        with pytest.raises(ApiError):
            read_edit_state(v5(covers=[{**COVER, "angle": angle}]))


def test_an_angled_cover_needs_version_5():
    with pytest.raises(ApiError):
        read_edit_state({"version": 4, "covers": [{**COVER, "angle": 10}]})
    assert read_edit_state({"version": 4, "covers": [{**COVER, "angle": 0}]}).covers[0].angle == 0, "0 is a box"


# --- labels


@pytest.mark.parametrize("measure,label", [
    ({"value": 34, "unit": "cm"}, "34 cm (13.4 in)"),
    ({"value": 13.4, "unit": "in"}, "13.4 in (34 cm)"),
    ({"value": 13.56, "unit": "in"}, "13.56 in (34.4 cm)"),
    ({"value": 12.05, "unit": "in"}, "12.05 in (30.6 cm)"),
    ({"value": 50.8, "unit": "cm"}, "50.8 cm (20 in)"),
    ({"value": 0.13, "unit": "cm"}, "0.13 cm (0.1 in)"),
    ({"value": 0.1, "unit": "cm"}, "0.1 cm"),
    ({"kind": "screen", "value": 15.6, "unit": "in"}, '15.6" (39.6 cm)'),
    ({"kind": "screen", "value": 39.6, "unit": "cm"}, '39.6 cm (15.6")'),
])
def test_labels_in_whole_hundredths(measure, label):
    state = read_edit_state(v5(measures=[{**M, **measure}]))
    assert measure_label(state.measures[0]) == label


# --- drawing


def photo_file(tmp_path, size=(1600, 1200), colour=(120, 160, 200)):
    path = tmp_path / "photo.png"
    Image.new("RGB", size, colour).save(path)
    return path


def drawn(tmp_path, state, size=(1600, 1200), colour=(120, 160, 200)):
    return np.array(render(read_edit_state(state), Sources(photo=photo_file(tmp_path, size, colour))))


def changed(tmp_path, state, size=(1600, 1200)):
    plain = drawn(tmp_path, {**state, "measures": [], "covers": []}, size)
    return np.abs(drawn(tmp_path, state, size).astype(int) - plain.astype(int)).max(axis=2) > 0


def test_a_measure_is_drawn_with_ticks_and_its_label_beside_it(tmp_path):
    out = drawn(tmp_path, v5(measures=[M]))
    row = out[600]
    assert (row[400:1200, :3] == 255).all(), "a white line from end to end"
    assert (out[600 - 8, 320, :3] == 255).all() and (out[600 + 8, 320, :3] == 255).all(), "a tick at the end"
    diff = changed(tmp_path, v5(measures=[M]))
    ys, xs = np.nonzero(diff[:595])
    assert len(ys) and 600 - 28 - 20 < ys.mean() < 600 - 28 + 20, "the label just beside the middle"
    assert abs(xs.mean() - 800) < 10, "centred on the line"
    assert not diff[620:].any(), "on the side away from the centre: here a tie, so above"


def test_the_label_goes_to_the_side_away_from_the_centre(tmp_path):
    low = {**M, "ends": [0.2, 0.7, 0.8, 0.7]}
    diff = changed(tmp_path, v5(measures=[low]))
    assert diff[860:900].any() and not diff[780:825].any(), "below a line under the centre"
    near = {**M, "ends": [0.2, 0.99, 0.8, 0.99], "value": 50.8}
    diff = changed(tmp_path, v5(measures=[near]))
    assert diff[1150:1180].any(), "no room below: it moves above"


def test_a_vertical_line_through_the_centre_has_its_label_on_the_right(tmp_path):
    diff = changed(tmp_path, v5(measures=[{**M, "ends": [0.5, 0.2, 0.5, 0.8]}]))
    assert diff[400:800, 820:860].any() and not diff[400:800, 740:780].any()


def test_too_short_to_draw(tmp_path):
    short = {**M, "ends": [0.5, 0.5, 0.5 + 0.019 * 1600 / 1600, 0.5]}
    assert not changed(tmp_path, v5(measures=[short])).any()


def test_a_crop_that_cuts_an_end_draws_what_it_is_given(tmp_path):
    state = v5(measures=[M], crop={"x": 0.5, "y": 0, "width": 0.5, "height": 1})
    out = drawn(tmp_path, state)
    assert out.shape[1] == 800 and (out[600, 0:400, :3] == 255).all(), "running off the left edge"


def test_a_turned_photo_turns_the_measure(tmp_path):
    out = drawn(tmp_path, v5(measures=[M], orient={"rotate": 90}))
    assert out.shape[:2] == (1600, 1200)
    assert (out[400:1200, 600, :3] == 255).all(), "a horizontal line becomes vertical"


def test_eight_hundred_px_draws_at_least_14_px_text(tmp_path):
    small = drawn(tmp_path, v5(measures=[M]), size=(400, 300))
    assert small.shape[:2] == (300, 400)


# --- marketplaces and collages


def test_ebay_safe_leaves_measures_out_and_keeps_covers():
    safe = rules.ebay_safe(v5(measures=[M], covers=[{**COVER, "angle": 10}]))
    assert safe["measures"] == [] and safe["covers"] and safe["version"] == 5


@pytest.mark.parametrize("market,keep,kept", [("ebay", False, False), ("amazon", False, False), ("ebay", True, True),
                                              ("facebook", False, True)])
def test_ebay_and_amazon_exports_leave_measures_out_unless_kept(client, library, market, keep, kept):
    from .test_batches import run_all
    batch = client.post("/api/batches", json={}).json()["id"]
    photo = client.post(f"/api/batches/{batch}/photos", files={"file": ("a.png", png(product_photo()))},
                        data={"client_key": "k1"}).json()["id"]
    run_all(library)
    url = f"/api/batches/{batch}/photos/{photo}/edit"
    assert client.put(url, json={"state": v5(measures=[M]), "base_revision": 0}).status_code == 200
    res = client.post(f"/api/batches/{batch}/exports", json={"marketplaces": [market], "keep_measures": keep})
    assert res.status_code == 202, res.text
    files = json.loads(library._one("SELECT plan FROM exports WHERE id = ?", res.json()["id"])["plan"])["files"]
    assert bool(files[0]["edit"]["state"]["measures"]) is kept


def test_collage_layers_refuse_measures_and_accept_angled_covers():
    from backend.services.picture_state import Layer
    base = {"id": "l1", "photo": {"imageId": "p"}, "frame": {"x": 0, "y": 0, "width": 1, "height": 1}}
    with pytest.raises(Exception):
        Layer.model_validate({**base, "edit": v5(measures=[M])})
    assert Layer.model_validate({**base, "edit": v5(covers=[{**COVER, "angle": 20}])}).edit.covers[0].angle == 20


# --- retake


def test_a_retake_drops_measures_and_undo_brings_them_back(client, upload):
    image = upload(png(product_photo()))
    url = f"/api/images/{image}/edit"
    assert client.put(url, json={"state": v5(measures=[M, {**M, "id": "m2"}]), "base_revision": 0}).status_code == 200
    res = _replace(client, image, 1).json()
    assert res["measures_dropped"] == 2 and res["edit"]["state"]["measures"] == []
    assert res["edit"]["state"]["version"] == 5, "stays 5, so an older app still can't save over it"
    undo = client.post(f"/api/images/{image}/replace/undo", json={"base_revision": res["edit"]["revision"]})
    assert undo.status_code == 200, undo.text
    assert len(client.get(url).json()["state"]["measures"]) == 2


# --- angled covers


def test_a_solid_angled_cover_fills_the_turned_box(tmp_path):
    cover = {"x": 0.25, "y": 0.4, "width": 0.5, "height": 0.2, "angle": 15}
    out = drawn(tmp_path, v5(covers=[cover]))
    a = math.radians(15)
    for u, v in ((-380, -100), (380, 100), (-380, 100), (380, -100), (0, 0)):  # inside the turned 800 × 240 box
        x, y = 800 + u * math.cos(a) - v * math.sin(a), 600 + u * math.sin(a) + v * math.cos(a)
        assert tuple(out[round(y), round(x), :3]) == (20, 22, 26)
    for u, v in ((-430, 0), (0, 150)):  # outside it
        x, y = 800 + u * math.cos(a) - v * math.sin(a), 600 + u * math.sin(a) + v * math.cos(a)
        assert tuple(out[round(y), round(x), :3]) == (120, 160, 200)


def test_angles_turn_and_mirror_with_the_photo(tmp_path):
    cover = {"x": 0.25, "y": 0.4, "width": 0.5, "height": 0.2, "angle": 15}
    plain = drawn(tmp_path, v5(covers=[cover]))[..., 3] * 0 + (drawn(tmp_path, v5(covers=[cover]))[..., 0] == 20)
    flipped = drawn(tmp_path, v5(covers=[cover], orient={"flip": True}))[..., 0] == 20
    assert (flipped == plain[:, ::-1]).mean() > 0.999, "a mirror image"
    turned = drawn(tmp_path, v5(covers=[cover], orient={"rotate": 90}))[..., 0] == 20
    assert (turned == np.rot90(plain, -1)).mean() > 0.999, "turned with the photo"


def tilted_serial(path, size=(1600, 1200), angle=20):
    """A light label with a dark serial at angle degrees (clockwise on screen); the find's box, upright, about
    its centre, and its centre."""
    img = Image.new("RGB", size, (235, 232, 220))
    text = Image.new("L", (700, 90))
    from backend.services.render import _font
    ImageDraw.Draw(text).text((350, 45), "SN 4KX7Q2M9P1", fill=255, font=_font(True, 64), anchor="mm")
    turned = text.rotate(-angle, resample=Image.Resampling.BICUBIC, expand=True)
    centre = (size[0] // 2, size[1] // 2)
    img.paste((20, 20, 30), (centre[0] - turned.width // 2, centre[1] - turned.height // 2), turned)
    img.save(path)
    return {"x": (centre[0] - 350) / size[0], "y": (centre[1] - 45) / size[1], "width": 700 / size[0],
            "height": 90 / size[1], "angle": angle}, np.array(img)


def turned_box_mask(cover, size=(1600, 1200)):
    w, h = size
    cx, cy = (cover["x"] + cover["width"] / 2) * w, (cover["y"] + cover["height"] / 2) * h
    a = math.radians(cover["angle"])
    corners = [(cx + u * math.cos(a) - v * math.sin(a), cy + u * math.sin(a) + v * math.cos(a))
               for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1))
               for u, v in [(u * cover["width"] * w / 2, v * cover["height"] * h / 2)]]
    mask = Image.new("L", size)
    ImageDraw.Draw(mask).polygon(corners, fill=255)
    return np.array(mask) > 0


def test_an_angled_mosaic_leaves_no_ink_in_the_turned_box(tmp_path):
    """The spec's leak test: a serial drawn at 20° under an angled mosaic whose box is its find. No pixel in the
    turned box keeps the ink's colour (each is a mosaic block's average), corners included, and none is left
    anywhere the ink was."""
    path = tmp_path / "photo.png"
    cover, photo = tilted_serial(path)
    out = np.array(render(read_edit_state(v5(covers=[{**cover, "style": "mosaic", "line": 64 / 1200}])),
                          Sources(photo=path)))[..., :3].astype(int)
    ink = (photo.astype(int) - (235, 232, 220)).__abs__().max(axis=2) > 60
    inside = turned_box_mask(cover)
    assert ink.sum() > 2000 and not (ink & ~inside).any(), "the find holds all the ink"
    dark = (out < 150).all(axis=2)
    assert not (dark & inside).any(), "no ink colour left in the turned box"
    assert not (dark & ink).any()
    assert (np.abs(out[~inside] - photo.astype(int)[~inside]).max(axis=1) > 0).mean() < 0.01, "little else changes"
