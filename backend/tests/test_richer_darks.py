"""Richer darks: the server draws the same bytes as the browser (richerDarks.ts). The vectors are the
quick-wins reference's (frontend/checks/richer_darks_ref.py), copied here."""
import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from backend.services import render as render_module
from backend.services.edit_state import read_edit_state
from backend.services.render import Sources, render

VECTORS = json.loads((Path(__file__).parent / "data" / "richer_darks_vectors.json").read_text())


def test_the_table_is_the_browsers():
    assert render_module.RICHER_TABLE.tolist() == VECTORS["table"]


@pytest.mark.parametrize("case", VECTORS["cases"], ids=lambda c: c["name"])
def test_the_same_bytes_as_the_browser(case):
    img = Image.frombytes("RGBA", (case["width"], case["height"]), bytes(case["input"]))
    assert np.asarray(render_module._richer_darks(img)).reshape(-1).tolist() == case["output"]


@pytest.fixture
def dark(tmp_path):
    img = Image.new("RGBA", (120, 90))
    ImageDraw.Draw(img).ellipse((20, 15, 100, 75), fill=(40, 36, 34, 255))  # a dark item, its blacks lifted
    img.save(tmp_path / "cutout.png")
    Image.new("RGB", (120, 90), (40, 36, 34)).save(tmp_path / "photo.png")
    return tmp_path


def _state(remove_background=True, **adjust):
    source = {"cutoutRevision": 1} if remove_background else {}
    return read_edit_state({"source": source, "background": {"kind": "transparent"}, "adjust": adjust,
                            "subject": {"mode": "fit", "padding": 0}, "output": {"width": 120, "height": 90}})


def test_only_on_a_cutouts_item_and_before_brightness(dark):
    sources = Sources(photo=dark / "cutout.png")
    plain = np.asarray(render(_state(), sources))
    richer = np.asarray(render(_state(richerDarks=True), sources))
    centre = (45, 60)
    assert richer[centre][:3].tolist() == [render_module.RICHER_TABLE[v] for v in plain[centre][:3]], "deeper darks"
    assert (richer[..., 3] == plain[..., 3]).all(), "alpha unchanged"
    assert (richer[0, 0] == plain[0, 0]).all(), "nothing outside the item"
    # Before brightness and contrast: the browser's order
    both = np.asarray(render(_state(richerDarks=True, brightness=0.3), sources))
    expected = render_module._adjusted(render_module._richer_darks(Image.fromarray(plain)),
                                       read_edit_state({"adjust": {"brightness": 0.3}}).adjust)
    assert (both == np.asarray(expected)).all()
    # Without a cutout it's off (the photo has no item to find)
    photo = Sources(photo=dark / "photo.png")
    assert (np.asarray(render(_state(False, richerDarks=True), photo)) ==
            np.asarray(render(_state(False), photo))).all()


def test_off_is_written_without_the_key():
    assert read_edit_state({"adjust": {}}).adjust.richerDarks is False
