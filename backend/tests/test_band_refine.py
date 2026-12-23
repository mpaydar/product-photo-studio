"""Band refine on six drawn scenes with an exact reference: a dark lip on granite, a black bezel against a bright
screen, thin dark cables, white earbuds on white, a watch strap on leather, a console on a dark couch.

Without models: the merge, the band, the crop and giving up, with a stand-in model that knows the answer.
With the real cutout model (pytest -m model): refine() against the first cutout on every scene.
"""
import cv2
import numpy as np
import pytest

from backend.services.band_refine import (GIVE_UP, MIN_PAD, PAD_SHARE, band_from_strokes, band_width, crop_box,
                                          merge, refine, snap)


def _texture(h, w, colour, grain, scale, seed):
    rng = np.random.default_rng(seed)
    n = cv2.resize(rng.normal(0, 1, (h // scale + 2, w // scale + 2)).astype(np.float32), (w, h),
                   interpolation=cv2.INTER_CUBIC) + rng.normal(0, 0.5, (h, w)).astype(np.float32)
    return (np.array(colour, np.float32)[None, None] + grain * n[..., None]).clip(0, 255)


def _shape(h, w, draw):
    """Antialiased: drawn at 4x and shrunk."""
    big = np.zeros((h * 4, w * 4), np.uint8)
    draw(big)
    return cv2.resize(big, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def _scene(name):
    """rgb uint8, reference alpha uint8, strokes (where a seller brushes), thin (bool: the cables) or None."""
    h, w, seed = 900, 1200, sum(map(ord, name))
    thin = None
    P = lambda pts: (np.array(pts) * 4).astype(np.int32)  # noqa: E731
    if name == "lip_on_granite":
        a = _shape(h, w, lambda m: cv2.fillPoly(m, [P([[250, 200], [950, 200], [1000, 700], [200, 700]])], 255))
        fg = np.full((h, w, 3), 70.0)
        fg[600:] = 52  # the lip is darker, like the granite
        bg = _texture(h, w, (54, 53, 52), 9, 6, seed)
        strokes = [[[200, 700], [1000, 700]]]
    elif name == "bezel_on_screen":
        a = _shape(h, w, lambda m: cv2.fillPoly(m, [P([[300, 100], [900, 100], [900, 520], [300, 520]]),
                                                    P([[250, 520], [950, 520], [1000, 700], [200, 700]])], 255))
        fg = np.full((h, w, 3), 38.0)
        fg[520:] = 70
        fg[110:510, 310:890] = _texture(400, 580, (236, 236, 240), 4, 20, seed)  # a 10 px bezel round the screen
        bg = _texture(h, w, (44, 44, 46), 7, 8, seed + 1)
        strokes = [[[300, 100], [900, 100]], [[300, 100], [300, 520]], [[900, 100], [900, 520]]]
    elif name == "cables_dark":
        body = _shape(h, w, lambda m: cv2.ellipse(m, (1600, 1800), (1200, 700), 0, 0, 360, 255, -1))
        strokes, cab = [], np.zeros((h * 4, w * 4), np.uint8)
        for i, width in enumerate((2, 3, 4)):
            t = np.linspace(0, 1, 200)
            pts = np.stack([680 + t * 480, 330 + i * 120 + 80 * np.sin(t * 4 + i) * t], 1)
            cv2.polylines(cab, [P(pts).reshape(-1, 1, 2)], False, 255, width * 4, cv2.LINE_AA)
            strokes.append(pts.tolist())
        cable = cv2.resize(cab, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        a = np.maximum(body, cable)
        fg = np.full((h, w, 3), 34.0)
        bg = _texture(h, w, (52, 50, 48), 6, 50, seed)
        thin = (cable > 0.5) & (body < 0.5)
    elif name == "earbuds_on_white":
        a = _shape(h, w, lambda m: [cv2.ellipse(m, c, (360, 500), 20, 0, 360, 255, -1) for c in ((1800, 1800), (3000, 1800))])
        fg = np.full((h, w, 3), 240.0)
        bg = _texture(h, w, (228, 228, 226), 5, 30, seed)
        strokes = [[[400, 200], [540, 330], [560, 600]]]
    elif name == "watch_on_leather":
        a = _shape(h, w, lambda m: (cv2.circle(m, (2400, 1800), 700, 255, -1),
                                    cv2.rectangle(m, (2100, 0), (2700, 3600), 255, -1)))
        fg = np.full((h, w, 3), 30.0)
        fg[:, 520:680] = 40
        bg = _texture(h, w, (40, 36, 34), 6, 24, seed)
        strokes = [[[525, 0], [525, 300]], [[675, 600], [675, 899]]]
    elif name == "console_on_couch":
        a = _shape(h, w, lambda m: cv2.rectangle(m, (800, 1200), (4000, 2600), 255, -1))
        fg = np.full((h, w, 3), 45.0)
        fg[:, 200:330] = (220, 40, 40)
        fg[:, 870:1000] = (40, 170, 220)
        bg = _texture(h, w, (49, 48, 50), 8, 40, seed)
        strokes = [[[330, 650], [870, 650]]]
    rgb = (fg * a[..., None] + bg * (1 - a[..., None])).round().clip(0, 255).astype(np.uint8)
    return rgb, (a * 255).round().astype(np.uint8), strokes, thin


SCENES = ["lip_on_granite", "bezel_on_screen", "cables_dark", "earbuds_on_white", "watch_on_leather",
          "console_on_couch"]


def _iou(est, ref, band):
    e, r = est[band] > 127, ref[band] > 127
    return (e & r).sum() / max((e | r).sum(), 1)


def _damaged(ref, band):
    """The first cutout's typical failure: the item's edge pulled in where it looks like the background."""
    return np.where(band, cv2.erode(ref, np.ones((15, 15), np.uint8)), ref)


def test_band_width_is_widened_capped_and_scaled():
    assert band_width(16, (1600, 1200)) == 32
    assert band_width(48, (1600, 1200)) == 48
    assert band_width(400, (1600, 1200)) == 128
    assert band_width(48, (4000, 3000)) == 120  # sizes are at the 1600 px output


def test_band_follows_the_strokes():
    band = band_from_strokes([[[100, 100], [500, 100]]], (800, 600), 32)
    ys, xs = np.nonzero(band)
    assert 84 <= ys.min() and ys.max() <= 116 and xs.min() >= 84 and xs.max() <= 516
    assert band_from_strokes([[[50, 60]]], (800, 600), 32)[60, 50]  # a tap is a dot
    assert not band_from_strokes([], (800, 600), 32).any()


def test_merge_changes_only_the_band_and_fades_in():
    old = np.zeros((200, 200), np.uint8)
    new = np.full((200, 200), 255, np.uint8)
    band = np.zeros((200, 200), bool)
    band[:, 80:120] = True
    out = merge(old, new, band)
    assert (out[~band] == 0).all()
    row = out[100, 80:120].astype(int)
    assert row[20] == 255 and 0 < row[0] < 128  # full at the centre, faint at the band's edge
    assert np.abs(np.diff(row)).max() <= 64  # no hard seam


@pytest.mark.parametrize("name", SCENES)
def test_refine_puts_the_model_answer_in_the_band_only(name):
    rgb, ref, strokes, _ = _scene(name)
    band = band_from_strokes(strokes, (rgb.shape[1], rgb.shape[0]), 48)
    current = _damaged(ref, band)
    box = crop_box(current, band)
    oracle = lambda crop: ref[box[0]:box[1], box[2]:box[3]]  # noqa: E731 - a model that knows the answer
    out = refine(rgb, current, band, oracle)
    assert out["applied"]
    assert (out["alpha"][~band] == current[~band]).all()
    assert _iou(out["alpha"], ref, band) > _iou(current, ref, band)
    core = cv2.erode(band.astype(np.uint8), np.ones((17, 17), np.uint8)) > 0  # past the seam's fade
    assert _iou(out["alpha"], ref, core) > 0.99


def test_the_model_sees_the_item_around_the_band():
    rgb, ref, strokes, _ = _scene("bezel_on_screen")
    band = band_from_strokes(strokes[:1], (rgb.shape[1], rgb.shape[0]), 32)
    seen = []
    refine(rgb, ref, band, lambda crop: (seen.append(crop.shape[:2]), np.zeros(crop.shape[:2], np.uint8))[1])
    top, bottom, left, right = crop_box(ref, band)
    assert seen == [(bottom - top, right - left)]
    pad = max(MIN_PAD, round(PAD_SHARE * 800))  # the drawn laptop is 800 px across
    ys, xs = np.nonzero(band)
    H, W = ref.shape
    assert top == max(0, ys.min() - pad) and bottom == min(H, ys.max() + pad + 1)
    assert left == max(0, xs.min() - pad) and right == min(W, xs.max() + pad + 1)
    assert pad == 120


def test_too_many_flips_keep_the_old_edge():
    rgb, ref, strokes, _ = _scene("lip_on_granite")
    band = band_from_strokes(strokes, (rgb.shape[1], rgb.shape[0]), 64)
    out = refine(rgb, ref, band, lambda crop: 255 - np.zeros(crop.shape[:2], np.uint8))
    assert out["flipped"] > GIVE_UP and not out["applied"]
    assert (out["alpha"] == ref).all()


def test_an_empty_band_changes_nothing():
    rgb, ref, _, _ = _scene("watch_on_leather")
    out = refine(rgb, ref, np.zeros(ref.shape, bool), lambda crop: pytest.fail("no model run for nothing"))
    assert (out["alpha"] == ref).all() and out["flipped"] == 0


def test_snap_gives_the_same_answer_twice():
    rgb, ref, strokes, _ = _scene("console_on_couch")
    band = band_from_strokes(strokes, (rgb.shape[1], rgb.shape[0]), 48)
    current = _damaged(ref, band)
    a, b = snap(rgb, current, band), snap(rgb, current, band)
    assert (a["alpha"] == b["alpha"]).all()


@pytest.mark.parametrize("name", ["lip_on_granite", "earbuds_on_white", "watch_on_leather", "console_on_couch"])
def test_snap_brings_back_a_lookalike_edge(name):
    rgb, ref, strokes, _ = _scene(name)
    band = band_from_strokes(strokes, (rgb.shape[1], rgb.shape[0]), 48)
    current = _damaged(ref, band)
    out = snap(rgb, current, band)
    assert (out["alpha"][~band] == current[~band]).all()
    assert _iou(out["alpha"], ref, band) >= _iou(current, ref, band)


def test_snap_keeps_thin_cables():
    rgb, ref, strokes, thin = _scene("cables_dark")
    band = band_from_strokes(strokes, (rgb.shape[1], rgb.shape[0]), 32)
    out = snap(rgb, ref, band)
    assert (out["alpha"][thin & band] > 127).mean() > 0.95


@pytest.mark.model
@pytest.mark.parametrize("name", SCENES)
def test_refine_with_the_real_model_is_no_worse_than_the_first_cutout(name):
    from PIL import Image

    from backend.services import bg_removal

    def model(rgb):
        raw = bg_removal.run_model(np.ascontiguousarray(rgb), bg_removal.DEFAULT_MODEL)
        return np.asarray(Image.fromarray(raw).point(bg_removal._stretch_levels).resize((rgb.shape[1], rgb.shape[0])))

    rgb, ref, strokes, thin = _scene(name)
    first = model(rgb)
    band = band_from_strokes(strokes, (rgb.shape[1], rgb.shape[0]), 48)
    out = refine(rgb, first, band, model)
    print(name, "first", round(_iou(first, ref, band), 3), "refined", round(_iou(out["alpha"], ref, band), 3), out)
    assert _iou(out["alpha"], ref, band) >= _iou(first, ref, band) - 0.01
    if thin is not None:
        assert (out["alpha"][thin & band] > 127).mean() > 0.9

