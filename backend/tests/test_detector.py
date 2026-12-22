"""The clutter detector. Marked tests need ai-edge-litert (requirements-detector.txt) and STUDIO_DETECTOR_FILE
pointing to efficientdet_lite2_int8.tflite; the naming rules themselves are tested in test_checks.py."""
import numpy as np
import pytest

from backend.services import detector, model_process


def test_without_the_model_file_nothing_is_named(monkeypatch):
    monkeypatch.setattr(detector, "DETECTOR_FILE", "")
    assert not detector.available()


def _photo() -> np.ndarray:
    """Synthetic: a white desk with a dark block and a red disc. Any answer must be well formed."""
    photo = np.full((480, 640, 3), 235, np.uint8)
    photo[150:330, 120:330] = (40, 40, 45)
    yy, xx = np.mgrid[:480, :640]
    photo[(yy - 240) ** 2 + (xx - 470) ** 2 < 60 ** 2] = (200, 30, 30)
    return photo


@pytest.mark.detector
def test_the_model_loads_with_its_90_coco_labels():
    assert detector.available(), "install requirements-detector.txt and set STUDIO_DETECTOR_FILE"
    names = detector.labels()
    assert len(names) == 90
    assert (names[0], names[46], names[76]) == ("person", "cup", "cell phone")  # COCO ids, with gaps


@pytest.mark.detector
def test_detections_are_well_formed_rows_in_photo_pixels():
    rows = detector.detect(_photo())
    assert rows.ndim == 2 and rows.shape[1] == 6 and len(rows) <= detector.MAX_FOUND
    for x, y, w, h, score, cls in rows:
        assert 0 <= x and 0 <= y and w > 0 and h > 0 and x + w <= 641 and y + h <= 481
        assert detector.FIRST_SCORE <= score <= 1 and 0 <= cls < 90


@pytest.mark.detector
def test_the_model_process_runs_it_and_gives_it_back():
    try:
        rows = model_process.models.run("detect", {}, _photo())
        assert rows.shape[1] == 6
        np.testing.assert_allclose(rows, detector.detect(_photo()), atol=1e-4)
    finally:
        model_process.models.stop()
