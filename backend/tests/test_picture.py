import json
from pathlib import Path

import numpy as np
import pytest

from backend.errors import ApiError
from backend.services.picture_state import read_picture_state
from backend.services.render import Sources, render_picture

from .test_render import paint

SHARED = Path(__file__).parents[2] / "frontend" / "src" / "collage"
SHARED_FILE = json.loads((SHARED / "pictureCases.json").read_text())
CASES = SHARED_FILE["cases"]
REFUSED = SHARED_FILE.get("refused", [])


def draw(case, tmp_path):
    files = {key: paint(tmp_path / f"{key}.png", spec) for key, spec in case["photos"].items()}
    picture = read_picture_state(case["picture"])
    return render_picture(picture, {layer.id: Sources(photo=files[layer.photo.imageId]) for layer in picture.layers})


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_shared_cases(case, tmp_path):
    img = draw(case, tmp_path)
    assert img.size == (case["picture"]["output"]["width"], case["picture"]["output"]["height"])
    for probe in case["probes"]:
        got = img.getpixel((probe["x"], probe["y"]))
        assert np.abs(np.subtract(got, probe["rgba"])).max() <= probe.get("tolerance", 3), (probe, got)


def layer(**changes):
    return {"id": "a", "photo": {"imageId": "x"}, "frame": {"x": 0, "y": 0, "width": 1, "height": 1}, **changes}


def picture(*layers, **changes):
    return {"version": 1, "output": {"width": 100, "height": 100}, "layers": list(layers), **changes}


CUT = {"source": {"removeBackground": True, "cutoutRevision": 1}}


@pytest.mark.parametrize("state", [
    picture(layer(kind="screenshot", edit=CUT)),
    picture(layer(kind="screenshot", edit={"adjust": {"brightness": 0.1}})),
    picture(layer(kind="screenshot", edit={"brush": [{"mode": "erase", "points": [0, 0]}]})),
    picture(layer(edit={"texts": [{"id": "t", "text": "a", "lines": ["a"]}]})),
    picture(layer(edit={"output": {"width": 10, "height": 10}})),
    picture(layer(), layer()),
    picture(layer(frame={"x": 0.5, "y": 0, "width": 0.6, "height": 1})),
    picture(layer(label={"text": "a", "lines": ["a"], "corner": "free", "box": {"x": 0.9, "y": 0, "width": 0.2,
                                                                                 "height": 0.1}, "size": 0.05})),
    picture(layer(edit={"version": 1, "covers": []})),
    picture(layer(edit={"version": 2})),
    picture(layer(edit={"version": 2, "covers": [{"x": 0, "y": 0, "width": 0, "height": 0.1}]})),
    picture(layer(edit={"version": 2, "covers": [{"x": 0, "y": 0, "width": 0.1, "height": 0.1, "color": "#ff0000"}]})),
    picture(layer(), design="x" * 5000),
    picture(layer(), unknown=1),
    picture(),
], ids=["cut-out screenshot", "brightened screenshot", "brushed screenshot", "layer texts", "layer output",
        "repeated id", "frame outside", "label outside", "covers in version 1", "version 2 without covers",
        "empty cover", "cover colour", "design too large", "unknown field", "no layers"])
def test_refused(state):
    with pytest.raises(ApiError) as exc:
        read_picture_state(state)
    assert exc.value.code == "unsupported_edit"


def test_a_shared_shadow_does_not_refuse_a_screenshot():
    state = read_picture_state(picture(layer(kind="screenshot"), shadow={"opacity": 0.5}))
    assert state.layers[0].kind == "screenshot" and state.image_ids() == {"x"}


def test_emoji_in_a_label_is_refused(tmp_path):
    case = json.loads(json.dumps(next(c for c in CASES if c["name"].startswith("plain label"))))
    case["picture"]["layers"][0]["label"].update(text="Hi 🙂", lines=["Hi 🙂"])
    with pytest.raises(ApiError) as exc:
        draw(case, tmp_path)
    assert exc.value.code == "unsupported_text"


@pytest.mark.parametrize("case", REFUSED, ids=[c["name"] for c in REFUSED])
def test_shared_refusals(case):
    with pytest.raises(ApiError) as caught:
        read_picture_state(case["picture"])
    assert caught.value.code == case["code"]


def test_a_huge_turned_item_off_the_edge_needs_no_huge_image(tmp_path):
    """A group item 4 collages wide, mostly outside and turned: only what can land in the collage is drawn."""
    photo = tmp_path / "x.png"
    paint(photo, {"width": 100, "height": 100, "rects": [[0, 0, 100, 100, [200, 30, 30, 255]]]})
    for clip in (True, False):
        state = read_picture_state(picture(layer(frame={"x": -3, "y": -3, "width": 4, "height": 4}, rotate=30,
                                                 clip=clip, edit={"subject": {"mode": "manual", "scale": 1}}),
                                           kind="group", output={"width": 2000, "height": 2000}))
        img = render_picture(state, {"a": Sources(photo=photo)})
        assert img.size == (2000, 2000) and img.getpixel((100, 100))[:3] == (200, 30, 30)
