"""Rule D1: "Check the edges" shows where the outline is low-contrast AND the cutout model was unsure there, on
UNSURE_SHARE of the outline or more, however short the low-contrast part is (C1 also asked for TRIGGER of it).

test_the_recorded_sets needs photos that are not in git. It runs only with STUDIO_EDGE_SETS set to folders separated
by ":", each with judge.csv (photo, share, unsure_share; D1 flags unsure_share >= 0.006), photos/<photo>.jpg and in/<photo>_alpha.png and
_output.npy (the model's output, 1x1x1024x1024)."""
import csv
import os
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageOps

from backend.services import batch_work, bg_removal, edge_check as rule
from backend.services.edge_check import edge_check

from .conftest import png
from .test_edge_check import _photo
from .test_edge_check_status import dark_on_dark, status


def _sure(alpha):
    return np.where(alpha > 127, 254, 0).astype(np.uint8)


def _unsure_at(alpha, rows, value=200):
    """Sure everywhere, but only fairly sure of the item in these rows."""
    raw = _sure(alpha)
    raw[rows][alpha[rows] > 127] = value
    return raw


def test_a_low_contrast_outline_the_model_was_sure_of_is_not_flagged():
    rgb, alpha = _photo(left_bg=70, right_bg=70)
    before, now = edge_check(rgb, alpha), edge_check(rgb, alpha, _sure(alpha))
    assert before["check"] is True and now["check"] is False
    assert {**now, "check": True} == before, "only the flag differs: the stretches are still there for the editor"


def test_flagged_where_the_model_was_unsure_on_the_low_contrast_part():
    rgb, alpha = _photo(left_bg=70, right_bg=70)
    assert edge_check(rgb, alpha, _unsure_at(alpha, slice(250, 330)))["check"] is True


def test_unsure_only_where_the_outline_is_clear_does_not_count():
    rgb, alpha = _photo(left_bg=70, right_bg=240)  # the left half is low-contrast, the right half clear
    raw = _sure(alpha)
    raw[250:550, 600:700] = 200
    assert edge_check(rgb, alpha)["check"] is True
    assert edge_check(rgb, alpha, raw)["check"] is False
    raw[250:550, 300:400] = 200
    assert edge_check(rgb, alpha, raw)["check"] is True


def test_unsure_outside_the_outline_counts_too():
    rgb, alpha = _photo(left_bg=70, right_bg=70)
    raw = _sure(alpha)
    raw[250:550, 280:300] = 55  # it half saw something just outside: a dropped rim
    assert edge_check(rgb, alpha, raw)["check"] is True


def test_a_short_low_contrast_stretch_the_model_was_unsure_of_is_flagged():
    """D1: no share of TRIGGER needed. C1 missed these: a little dark cable or corner lost on a dark patch."""
    rgb, alpha = _photo()
    rgb[250:300, 270:300] = 60  # a dark patch beside 50 px of the item's left side: 3.5% of the outline
    out = edge_check(rgb, alpha, _unsure_at(alpha, slice(250, 300)))
    assert 0 < out["share"] < rule.TRIGGER and out["check"] is True
    assert edge_check(rgb, alpha, _sure(alpha))["check"] is False, "sure there: not flagged"
    assert edge_check(rgb, alpha)["check"] is False, "without the model's doubt, the share rule"


def test_being_unsure_never_flags_a_clear_outline():
    rgb, alpha = _photo(left_bg=240, right_bg=240)
    assert edge_check(rgb, alpha, np.full_like(alpha, 128))["check"] is False


def test_the_raw_mask_may_have_another_size():
    rgb, alpha = _photo(size=(1600, 2000), item=(600, 500, 1400, 1100), left_bg=70, right_bg=70)
    for raw, flagged in ((_sure(alpha), False), (_unsure_at(alpha, slice(500, 800)), True)):
        small = np.asarray(Image.fromarray(raw).resize((1000, 800), Image.Resampling.LANCZOS))
        assert edge_check(rgb, alpha, small)["check"] is flagged


# --- through the app


@pytest.fixture
def model_says(monkeypatch):
    """The model's raw mask: the middle half of the photo at this value."""
    def _set(value: int) -> None:
        def run_model(rgb, model):
            h, w = rgb.shape[:2]
            raw = np.zeros((h, w), np.uint8)
            raw[h // 4:h - h // 4, w // 4:w - w // 4] = value
            return raw

        monkeypatch.setattr(bg_removal, "run_model", run_model)
    return _set


def _at_once(client, library, image_id, **body):
    res = client.post("/api/remove-bg", json={"image_id": image_id, **body})
    assert res.status_code == 200, res.text


def _queued(client, library, image_id, **body):
    assert client.post(f"/api/images/{image_id}/cutout", json=body).status_code == 202
    while batch_work.process_next_photo(library):
        pass


@pytest.mark.parametrize("cut", [_at_once, _queued])
@pytest.mark.parametrize("value, flagged", [(254, False), (200, True)])
def test_every_way_to_a_cutout_uses_the_models_own_doubt(client, library, upload, model_says, cut, value, flagged):
    model_says(value)
    image_id = upload(png(dark_on_dark()))
    cut(client, library, image_id)
    check = status(client, image_id)["edge_check"]
    assert check["check"] is flagged and check["share"] > 0.9 and check["stretches"]


def test_a_model_the_rule_was_not_tested_on_keeps_the_contrast_rule(tmp_path, model_says):
    """Requests may ask only for the lite model (bg_removal.PUBLIC_MODELS); another one, run from code, gives no
    raw mask, so its cutouts keep C1's contrast rule."""
    model_says(254)
    dark_on_dark().save(tmp_path / "p.png")
    assert bg_removal.predict(tmp_path / "p.png").raw is not None
    assert bg_removal.predict(tmp_path / "p.png", model="birefnet-general").raw is None


def test_the_stand_in_models_keep_the_contrast_rule(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_FAKE_MODELS", "1")
    dark_on_dark().save(tmp_path / "p.png")
    assert bg_removal.predict(tmp_path / "p.png").raw is None


def test_a_cutout_not_made_by_the_model_keeps_the_contrast_rule(client, library, upload, model_says):
    model_says(254)
    image_id = upload(png(dark_on_dark()))
    _at_once(client, library, image_id)
    assert status(client, image_id)["edge_check"]["check"] is False
    cutout = library.image_path("local", image_id, "nobg").read_bytes()
    library.save_revision("local", image_id, "nobg", cutout, source="edge_brush", based_on=1)
    assert status(client, image_id)["edge_check"]["check"] is True


# --- the recorded photo sets

SETS = [Path(p) for p in os.environ.get("STUDIO_EDGE_SETS", "").split(":") if p]


@pytest.mark.skipif(not SETS, reason="set STUDIO_EDGE_SETS to the recorded sets")
@pytest.mark.parametrize("folder", SETS, ids=lambda p: p.name)
def test_the_recorded_sets(folder):
    """The app flags exactly the photos rule D1 flags on the recorded numbers."""
    wanted, got, shares = set(), set(), {}
    with open(folder / "judge.csv") as f:
        rows = list(csv.DictReader(f))
    assert rows
    for row in rows:
        name = row["photo"]
        alpha = Image.open(folder / "in" / f"{name}_alpha.png").convert("L")
        photo = ImageOps.exif_transpose(Image.open(folder / "photos" / f"{name}.jpg")).convert("RGB")
        if photo.size != alpha.size:
            photo = photo.resize(alpha.size, Image.Resampling.LANCZOS)
        out = edge_check(np.asarray(photo), np.asarray(alpha), _as_rembg(folder / "in" / f"{name}_output.npy", alpha.size))
        if float(row["unsure_share"]) >= rule.UNSURE_SHARE:
            wanted.add(name)
        if out["check"]:
            got.add(name)
        shares[name] = (out["share"], float(row["share"]))
    assert got == wanted
    assert all(a == b for a, b in shares.values()), "the contrast part is unchanged"


def _as_rembg(output: Path, size: tuple[int, int]) -> np.ndarray:
    """The raw mask as rembg returns it to the app: sigmoid, stretched to 0-255, at the size the model was given."""
    p = 1 / (1 + np.exp(-np.load(output).squeeze()))
    p = (p - p.min()) / (p.max() - p.min())
    ratio = min(1.0, 2048 / max(size))
    at = tuple(max(int(side * ratio), 1) for side in size)
    return np.asarray(Image.fromarray((p * 255).astype(np.uint8)).resize(at, Image.Resampling.LANCZOS))


def test_the_limits_are_the_tested_ones():
    assert (rule.TRIGGER, rule.DOUBT, rule.UNSURE_SHARE) == (0.12, 0.05, 0.006)
