"""Habibi's barcode finder B13 (services/bars_b13.py) in the text read: off unless STUDIO_BARCODE_FINDER=b13, and
within a time limit, past which today's barcodes() covers stand and the seller is told to check. Every picture here is
drawn in the test."""
import threading
import time

import cv2
import numpy as np
import pytest

from backend.services import bars_b13, text_read
from backend.services.text_read import analyse

SECRET = b"k" * 32
BARS = [200, 200, 539, 270]  # where code() draws its bars, upright


def code(seed=3, n=46, unit=3, h=70, size=(900, 500), at=(200, 200), angle=0.0, even=False, scale=1):
    """Bars of uneven widths, as a barcode's are (even: the fins of a vent). angle turns it about the middle."""
    rng = np.random.default_rng(seed)
    img = np.full((size[1] * scale, size[0] * scale, 3), 245, np.uint8)
    x = at[0] * scale
    for i in range(n):
        w = unit * scale * (2 if even else int(rng.integers(1, 5)))
        if i % 2 == 0:
            img[at[1] * scale:(at[1] + h) * scale, x:x + w] = 20
        x += w
    if angle:
        m = cv2.getRotationMatrix2D((size[0] * scale / 2, size[1] * scale / 2), angle, 1)
        img = cv2.warpAffine(img, m, (size[0] * scale, size[1] * scale), borderValue=(245, 245, 245))
    return img


def _inside(inner, outer):
    return outer[0] <= inner[0] and outer[1] <= inner[1] and inner[2] <= outer[2] and inner[3] <= outer[3]


def barcode_covers(result):
    return [c for c in result["cover"] if c["kind"] == "barcode"]


@pytest.fixture
def finder(monkeypatch):
    monkeypatch.setattr(text_read, "BARCODE_FINDER", True)
    monkeypatch.setattr(text_read, "_finding", None)


def test_off_unless_asked_for(monkeypatch):
    def never(*args):
        raise AssertionError("the finder ran")

    monkeypatch.setattr(bars_b13, "find", never)
    monkeypatch.setattr(text_read, "barcodes", lambda rgb: [[100, 100, 300, 160]])
    result, _ = analyse([], code(), SECRET)
    (cover,) = barcode_covers(result)
    assert (cover["apply"], cover["box"]) == (True, text_read._barcode_cover([100, 100, 300, 160], (900, 500)))
    assert result["summary"]["check_serials"] is True, "as before"


def test_a_barcode_is_covered_with_its_padding_and_needs_no_check(finder):
    result, _ = analyse([], code(), SECRET)
    (cover,) = barcode_covers(result)
    assert cover["apply"] and cover["conf"] == "high" and _inside(BARS, cover["box"]), cover
    assert result["summary"]["check_serials"] is False


def test_a_tilted_barcode_is_covered_whole(finder):
    img = code(angle=20)
    m = cv2.getRotationMatrix2D((450, 250), 20, 1)
    corners = np.array([[BARS[0], BARS[1], 1], [BARS[2], BARS[1], 1], [BARS[2], BARS[3], 1], [BARS[0], BARS[3], 1]]) @ m.T
    result, _ = analyse([], img, SECRET)
    (cover,) = barcode_covers(result)
    box = [corners[:, 0].min(), corners[:, 1].min(), corners[:, 0].max(), corners[:, 1].max()]
    assert cover["apply"] and _inside(box, cover["box"]), (cover, box)


def test_even_fins_are_not_a_barcode(finder):
    result, _ = analyse([], code(even=True), SECRET)
    assert barcode_covers(result) == [] and result["summary"]["check_serials"] is False


def test_a_big_photo_is_looked_at_smaller_and_covered_at_its_own_size(finder):
    result, _ = analyse([], code(scale=4), SECRET)  # 3600 x 2000
    (cover,) = barcode_covers(result)
    assert cover["apply"] and _inside([v * 4 for v in BARS], cover["box"]), cover
    assert cover["box"][2] <= 3600 and cover["box"][3] <= 2000


def test_one_it_isnt_sure_of_is_offered_and_says_check(finder, monkeypatch):
    monkeypatch.setattr(bars_b13, "find", lambda rgb, lines, old: ([], [(450.0, 250.0, 100.0, 40.0, 30.0)]))
    result, _ = analyse([], code(), SECRET)
    (cover,) = barcode_covers(result)
    assert (cover["apply"], cover["conf"]) == (False, "medium") and _inside([400, 230, 500, 270], cover["box"])
    assert result["summary"]["check_serials"] is True


def test_one_of_todays_boxes_it_isnt_sure_of_stays_covered_as_today_and_says_check(finder, monkeypatch):
    """Moe: the app doesn't show check yet, so a bar covered today is never left readable."""
    old = [100, 100, 300, 160]
    monkeypatch.setattr(text_read, "barcodes", lambda rgb: [old])
    monkeypatch.setattr(bars_b13, "find", lambda rgb, lines, boxes: ([], [(200.0, 130.0, 200.0, 60.0, 0.0)]))
    result, _ = analyse([], code(), SECRET)
    (cover,) = barcode_covers(result)
    assert (cover["apply"], cover["box"]) == (True, text_read._barcode_cover(old, (900, 500)))
    assert result["summary"]["check_serials"] is True


@pytest.mark.parametrize("trouble", ["slow", "fails"])
def test_too_slow_or_failing_falls_back_to_todays_covers_and_check(finder, monkeypatch, trouble):
    old = [100, 100, 300, 160]
    monkeypatch.setattr(text_read, "barcodes", lambda rgb: [old])
    monkeypatch.setattr(text_read, "BARCODE_SECONDS", 0.05)
    release, calls = threading.Event(), []

    def find(rgb, lines, boxes):
        calls.append(1)
        if trouble == "fails":
            raise ValueError("broken")
        release.wait(5)
        return [(450.0, 250.0, 100.0, 40.0, 0.0)], []

    monkeypatch.setattr(bars_b13, "find", find)
    try:
        for _ in range(2):  # the second while the first still runs: not queued behind it
            started = time.monotonic()
            result, _ = analyse([], code(), SECRET)
            assert time.monotonic() - started < 2
            (cover,) = barcode_covers(result)
            assert (cover["apply"], cover["box"]) == (True, text_read._barcode_cover(old, (900, 500)))
            assert result["summary"]["check_serials"] is True
        assert len(calls) == (2 if trouble == "fails" else 1)
    finally:
        release.set()
        if text_read._finding is not None:
            text_read._finding.exception(timeout=5)  # done, either way


def test_the_text_reader_lines_reach_it_at_its_size(finder, monkeypatch):
    seen = {}

    def find(rgb, lines, boxes):
        seen.update(shape=rgb.shape, lines=lines)
        return [], []

    monkeypatch.setattr(bars_b13, "find", find)
    line = {"text": "S/N: 7Q2K9X41M8", "conf": 0.95, "box": [400, 400, 1200, 480], "line_height": 80,
            "quad": [[400, 400], [1200, 400], [1200, 480], [400, 480]]}
    analyse([line], code(scale=4), SECRET)
    assert max(seen["shape"][:2]) == 1920
    (got,) = seen["lines"]
    assert got["box"] == pytest.approx([v * 1920 / 3600 for v in line["box"]])
    assert got["quad"][1] == pytest.approx([1200 * 1920 / 3600, 400 * 1920 / 3600])
    assert line["box"] == [400, 400, 1200, 480], "the reader's own lines are left as they were"
