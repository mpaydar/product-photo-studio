"""The detector's first guess at what a photo shows, for the listing cards while its cutout runs.

Runs in the server process on its own thread, right after the upload, so it never waits for the cutout model:
about 0.4 s alone and 0.5-0.7 s beside a running cutout on a 4-thread computer. Once per photo; a guess
lost in a restart becomes none. Without the detector every guess is none.
"""
import io
import logging
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

import numpy as np
from PIL import Image, ImageOps

from backend.services import detector, fake_models
from backend.services.rules import guess_categories

logger = logging.getLogger(__name__)

SURE = 0.4  # as the check's names
MIN_AREA = 0.03  # of the photo: something small in the background doesn't name the item
THREADS = 2  # the cutout keeps the rest
_worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="guess")


def available() -> bool:
    return not fake_models.enabled() and detector.available()


def queue(library, photo_id: str, data: bytes) -> None:
    """Mark the photo's guess pending and make it. `data` is the uploaded file."""
    if not available():
        return
    library.set_guess(photo_id, None, pending=True)
    _worker.submit(_run, library, photo_id, data)


def _run(library, photo_id: str, data: bytes) -> None:
    try:
        result = guess(data)
    except Exception:
        logger.exception("Guessing photo %s failed", photo_id)
        result = None
    library.set_guess(photo_id, result)


def _detect(rgb: np.ndarray) -> tuple[np.ndarray, list[str]]:
    return detector.detect(rgb, THREADS), detector.labels()


def guess(data: bytes) -> Optional[dict]:
    """{label, category, score}: the surest detection that names a listing category, or None."""
    img = Image.open(io.BytesIO(data))
    img.draft("RGB", (896, 896))  # a JPEG decodes at a fraction of its size: the model sees 448 px
    rgb = np.asarray(ImageOps.exif_transpose(img).convert("RGB"))
    rows, names = _detect(rgb)
    categories, area = guess_categories(), rgb.shape[0] * rgb.shape[1]
    best = None
    for _, _, width, height, score, cls in rows:
        label = names[int(cls)] if int(cls) < len(names) else ""
        if score < SURE or label not in categories or width * height < MIN_AREA * area:
            continue
        if best is None or score > best["score"]:
            best = {"label": label, "category": categories[label], "score": round(float(score), 2)}
    return best
