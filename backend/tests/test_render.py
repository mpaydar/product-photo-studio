import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from backend.errors import ApiError
from backend.services.edit_state import read_edit_state
from backend.services.render import FONTS, Sources, render, text_shaping

HERE = Path(__file__).parent
SHARED = HERE.parents[1] / "frontend" / "src" / "editor"
CASES = json.loads((HERE / "render_cases.json").read_text())["cases"]


def paint(path, spec):
    pixels = np.zeros((spec["height"], spec["width"], 4), np.uint8)
    for x, y, w, h, rgba in spec["rects"]:
        pixels[y:y + h, x:x + w] = rgba
    Image.fromarray(pixels).save(path)
    return path


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_shared_cases(case, tmp_path):
    files = {key: paint(tmp_path / f"{key}.png", case[key]) for key in ("photo", "original", "background") if key in case}
    img = render(read_edit_state(case["state"]), Sources(**files))
    assert list(img.size) == case["size"]
    for probe in case["probes"]:
        got = img.getpixel((probe["x"], probe["y"]))
        assert np.abs(np.subtract(got, probe["rgba"])).max() <= probe.get("tolerance", 3), (probe, got)
    if ink := case.get("ink"):
        rows = np.flatnonzero((np.array(img)[..., :3] < 128).all(axis=2).any(axis=1))
        assert abs(rows[0] - ink["top"]) <= ink["tolerance"]
        assert abs(rows[-1] + 1 - ink["bottom"]) <= ink["tolerance"]


@pytest.mark.skipif(not (SHARED / "renderCases.json").exists(), reason="The editor is not on this branch yet")
def test_browser_uses_the_same_cases_and_fonts():
    assert json.loads((SHARED / "renderCases.json").read_text())["cases"] == CASES
    for font in ("Inter-Regular.ttf", "Inter-Bold.ttf"):
        assert (SHARED / "fonts" / font).read_bytes() == (FONTS / font).read_bytes()


@pytest.fixture
def cutout(tmp_path):
    img = Image.new("RGBA", (400, 300))
    ImageDraw.Draw(img).ellipse((100, 60, 300, 240), fill=(180, 60, 40, 255))
    img.save(tmp_path / "cutout.png")
    return Sources(photo=tmp_path / "cutout.png")


CUT = {"source": {"cutoutRevision": 1}}


def test_other_sizes_show_the_same_picture(cutout):
    # Without Raqm (Pillow's text shaping, missing from some Mac wheels) small text is laid out letter by letter
    # and lands slightly off: 1.079 against 1, on a Mac and on Linux with Layout.BASIC forced. The text is left
    # out there; everything else is still compared (the app warns at start that text is spaced differently)
    texts = [{"id": "t", "text": "Winter sale", "lines": ["Winter", "sale"]}] if text_shaping() else []
    state = read_edit_state({
        **CUT, "background": {"kind": "gradient", "from": "#ffffff", "to": "#88aacc", "angle": 30},
        "subject": {"mode": "fit", "padding": 0.2}, "adjust": {"brightness": 0.3, "contrast": 0.2},
        "shadow": {"opacity": 0.4, "blur": 0.03, "offsetX": 0.01, "offsetY": 0.03}, "output": {"width": 800, "height": 600},
        "texts": texts,
    })
    full, small = render(state, cutout), render(state, cutout, longest_side=200)
    assert (full.size, small.size) == ((800, 600), (200, 150))
    difference = np.abs(np.asarray(full.resize(small.size, Image.LANCZOS), int) - np.asarray(small, int))
    assert difference.mean() < 1


def test_huge_product_and_shadow_from_outside_the_picture(cutout):
    state = read_edit_state({
        **CUT, "background": {"kind": "color", "color": "#ffffff"}, "output": {"width": 300, "height": 300},
        "subject": {"mode": "manual", "x": -0.2, "y": 0.5, "scale": 0.5},
        "shadow": {"opacity": 1, "blur": 0, "offsetX": 0.5, "offsetY": 0},
    })
    img = render(state, cutout)
    assert img.getpixel((90, 150))[:3] == (0, 0, 0), "the product is out of sight but its shadow is not"
    big = render(read_edit_state({**CUT, "subject": {"mode": "manual", "scale": 10},
                                  "output": {"width": 300, "height": 300}}), cutout)
    assert big.getpixel((5, 5)) == (180, 60, 40, 255)


@pytest.mark.parametrize("change", [
    {"glow": 1}, {"background": {"kind": "video"}}, {"adjust": {"brightness": 3}}, {"crop": {"x": 0.6, "width": 0.6}},
    {"output": {"width": 6000, "height": 10}}, {"brush": [{"mode": "erase", "points": [0.1, 0.2, 0.3]}]},
    {"texts": [{"id": "a", "text": "x", "lines": ["x"], "italic": True}]}, {"version": 2},
])
def test_unknown_edits_are_refused(change):
    with pytest.raises(ApiError) as exc:
        read_edit_state(change)
    assert (exc.value.status_code, exc.value.code) == (422, "unsupported_edit")


@pytest.mark.parametrize("text, ok", [("Très bon – 50 % €", True), ("Привет", True), ("Sale 🎉", False), ("特売", False)])
def test_letters_the_font_lacks_are_refused(cutout, text, ok):
    state = read_edit_state({"texts": [{"id": "t", "text": text, "lines": [text]}]})
    if ok:
        render(state, cutout)
    else:
        with pytest.raises(ApiError) as exc:
            render(state, cutout)
        assert exc.value.code == "unsupported_text"


def test_text_edges_are_not_darkened_on_transparency(cutout):
    state = read_edit_state({"output": {"width": 300, "height": 100}, "subject": {"mode": "manual", "x": -1},
                             "texts": [{"id": "t", "text": "Sale", "lines": ["Sale"], "y": 0.5, "size": 0.6, "color": "#ffffff"}]})
    pixels = np.array(render(state, cutout))
    soft = (pixels[..., 3] > 20) & (pixels[..., 3] < 235)
    assert soft.sum() > 50 and pixels[soft][:, :3].min() >= 250



def test_a_server_without_raqm_says_so_at_start(monkeypatch, caplog):
    import logging

    from backend.services import render as render_module

    with caplog.at_level(logging.WARNING):
        monkeypatch.setattr(render_module, "text_shaping", lambda: True)
        assert not render_module.warn_without_text_shaping()
        monkeypatch.setattr(render_module, "text_shaping", lambda: False)
        assert render_module.warn_without_text_shaping()
    assert [r.getMessage()[:20] for r in caplog.records] == ["Pillow has no Raqm: "]
