"""A protected Erase stroke stops at the item's core, worked out the way the editor does it: the fixture in
tests/data (protect_core.json: alpha and restored in, core out) is the one the editor's worker is checked
against too."""
import base64
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image

from backend.services.edit_state import Stroke
from backend.services.render import CORE_DEPTH, _brush, protect_core

DATA = Path(__file__).parent / "data"


FIXTURE = json.loads((DATA / "protect_core.json").read_text())


def load(name: str) -> np.ndarray:
    return np.asarray(Image.open(io.BytesIO(base64.b64decode(FIXTURE[name]))))


def test_the_core_is_the_editors():
    alpha, restored, expected = load("alpha"), load("restored") > 0, load("core") > 0
    core = protect_core(alpha, restored)
    assert core.shape == alpha.shape and np.array_equal(core, expected)
    assert core[:, -1].any(), "an item cut off by the frame stays core up to the frame"
    assert not core[600:700, 1300:1420].any(), "what a Restore brought back is never core"
    assert not core[380:460, 1250:1330].any(), "half-clear parts are not core"
    assert not core[250:350, 250:350].any(), "nor a piece too small to have a core of its own"
    assert not core[alpha <= 127].any()


def test_a_core_under_5_percent_of_the_item_is_none():
    alpha = np.zeros((300, 1000), np.uint8)
    alpha[100:140, 100:140] = 255  # a 40 px square: its core is 26 × 26
    assert protect_core(alpha).sum() == 26 * 26
    alpha[200:214, 0:1000] = 255  # and a thin strap with no core of its own: 676 is now under 5% of the item
    assert not protect_core(alpha).any()


def test_at_most_1024_on_the_long_side_nothing_is_scaled():
    alpha = np.zeros((300, 1024), np.uint8)
    alpha[50:250, 100:900] = 255
    core = protect_core(alpha)
    assert core[49 + CORE_DEPTH, 500] and not core[48 + CORE_DEPTH, 500], "8 px from the last clear row"


def cutout(size=(600, 400)) -> Image.Image:
    img = Image.new("RGBA", size, (0, 0, 0, 0))
    item = Image.new("RGBA", (400, 300), (200, 30, 30, 255))
    img.paste(item, (100, 50))
    return img


def stroke(mode, protect=False):
    # straight across the middle, from the background through the item and out the other side
    return Stroke(mode=mode, size=0.1, points=[0.02, 0.5, 0.98, 0.5], protect=protect)


def test_a_protected_erase_stops_at_the_core():
    plain = np.asarray(_brush(cutout(), [stroke("erase")], None).getchannel("A"))
    kept = np.asarray(_brush(cutout(), [stroke("erase", protect=True)], None).getchannel("A"))
    assert plain[200, 300] == 0, "unprotected, it erases straight through"
    assert kept[200, 300] == 255 and kept[200, 100 + CORE_DEPTH + 2] == 255, "protected, the core stays"
    assert kept[200, 102] == 0, "but the item's rim, outside the core, is erased"
    core = protect_core(np.asarray(cutout().getchannel("A")))
    assert np.array_equal(kept[core], np.full(core.sum(), 255))


def test_restore_is_unchanged_and_ignores_protect(tmp_path):
    original = tmp_path / "o.png"
    Image.new("RGB", (600, 400), (10, 120, 10)).save(original)
    a = _brush(cutout(), [stroke("restore", protect=True)], original)
    b = _brush(cutout(), [stroke("restore")], original)
    assert a.tobytes() == b.tobytes()


def test_what_a_restore_brought_back_is_not_protected(tmp_path):
    original = tmp_path / "o.png"
    Image.new("RGB", (600, 400), (10, 120, 10)).save(original)
    wide = Stroke(mode="restore", size=0.3, points=[0.5, 0.0, 0.5, 1.0])  # a broad band of background brought back
    after = np.asarray(_brush(cutout(), [wide, stroke("erase", protect=True)], original).getchannel("A"))
    assert after[200, 300] == 0, "the restored band is erasable again, even inside the old core"
    assert after[200, 200] == 255, "the rest of the core still holds"


def test_protect_is_optional_and_off_by_default():
    assert Stroke(mode="erase", points=[0, 0, 1, 1]).protect is False
    assert Stroke.model_validate({"mode": "erase", "points": [0, 0, 1, 1], "protect": True}).protect
