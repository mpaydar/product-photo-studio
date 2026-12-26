"""The same promise as test_never_faded.py, with the real cutout model on two real photos: the item is never faded.

A failure means that cutouts lose colour or turn see-through: don't go live with it.
Run with: pytest -m smoke tests/test_never_faded_real.py (needs STUDIO_MODEL_FILE)
"""
from pathlib import Path

import cv2
import numpy as np
import pytest
from PIL import Image

from .test_never_faded import check

PHOTOS = Path(__file__).parent / "fixtures"


@pytest.mark.model
@pytest.mark.smoke
@pytest.mark.parametrize("name, share", [("camera.jpg", 0.46), ("boots.jpg", 0.36)])  # dark and hard, light and soft
def test_a_real_cutout_is_not_faded(client, upload, fetch, name, share):
    image_id = upload((PHOTOS / name).read_bytes(), name)
    res = client.post("/api/remove-bg", json={"image_id": image_id})
    assert res.status_code == 200, res.text
    cutout = fetch(image_id, "nobg")
    # The item is all that lies inside its outline: neither has an opening, so a see-through patch in it counts
    kept = (np.asarray(cutout.getchannel("A")) > 127).astype(np.uint8)
    outlines, _ = cv2.findContours(kept, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    item = np.zeros_like(kept)
    cv2.drawContours(item, [c for c in outlines if cv2.contourArea(c) > 500], -1, 1, cv2.FILLED)
    assert item.mean() == pytest.approx(share, abs=0.05), "the model found the item"
    check(cutout, item > 0, np.asarray(Image.open(PHOTOS / name).convert("RGB")).astype(int))
