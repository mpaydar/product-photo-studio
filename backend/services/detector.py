"""Names for clutter around the item: EfficientDet-Lite2 (int8, TFLite), for the check after each photo.

Ported from the accuracy work (photo-studio-models/efficientdet-lite/dec.py): the model's raw anchors are
decoded here, then per-class NMS. Runs inside the model process for checks, and in the server for the first guess (guess.py). Needs Google's `ai-edge-litert`; without
it the check still runs, with nothing named.
"""
import io
import logging
import os
import zipfile
from pathlib import Path

import numpy as np

from backend.services.bg_removal import _checked

logger = logging.getLogger(__name__)

DETECTOR_FILE = os.environ.get("STUDIO_DETECTOR_FILE", "")  # efficientdet_lite2_int8.tflite; unset: nothing named
SHA256 = "b3f50554cb0ea559e90328845f7d9ba4d13c8bff372914d24e06bc8bb72fa896"
FIRST_SCORE = 0.25  # kept for NMS; names need SURE
MAX_FOUND = 15

_model: dict = {}


def available() -> bool:
    try:
        import ai_edge_litert.interpreter  # noqa: F401
    except ImportError:
        return False
    return bool(DETECTOR_FILE) and Path(DETECTOR_FILE).is_file()


def _anchors(side: int) -> np.ndarray:
    """(y, x, h, w) per anchor: levels 3-7, row-major cells, 3 scales by 3 aspect ratios, base 3 x stride."""
    out = []
    for level in range(3, 8):
        stride = 2 ** level
        cells = int(np.ceil(side / stride))
        for y in range(cells):
            for x in range(cells):
                for scale in (1, 2 ** (1 / 3), 2 ** (2 / 3)):
                    for ratio in (1.0, 2.0, 0.5):
                        base = 3.0 * stride * scale
                        out.append(((y + 0.5) * stride, (x + 0.5) * stride, base / np.sqrt(ratio), base * np.sqrt(ratio)))
    return np.array(out, np.float32)


def _load(threads: int = 4) -> dict:
    if not _model:
        from ai_edge_litert.interpreter import Interpreter

        path = _checked(Path(DETECTOR_FILE), SHA256)
        interpreter = Interpreter(model_path=path, num_threads=threads)
        interpreter.allocate_tensors()
        source = interpreter.get_input_details()[0]
        outputs = interpreter.get_output_details()
        labels = zipfile.ZipFile(io.BytesIO(Path(path).read_bytes())).read("labels.txt").decode().splitlines()
        _model.update(interpreter=interpreter, input=source["index"], side=int(source["shape"][1]),
                      boxes=next(o for o in outputs if o["shape"][-1] == 4),
                      scores=next(o for o in outputs if o["shape"][-1] != 4), labels=labels)
        _model["anchors"] = _anchors(_model["side"])
        assert len(_model["anchors"]) == _model["boxes"]["shape"][1]
    return _model


def _tensor(model: dict, detail: dict) -> np.ndarray:
    x = model["interpreter"].get_tensor(detail["index"])
    scale, zero = detail["quantization"]
    return (x.astype(np.float32) - zero) * scale if scale else x.astype(np.float32)


def labels() -> list[str]:
    """The class names by class id. Read from the model file itself, without the runtime."""
    return zipfile.ZipFile(DETECTOR_FILE).read("labels.txt").decode().splitlines()


def detect(rgb: np.ndarray, threads: int = 4) -> np.ndarray:
    """rgb: HxWx3 uint8. Returns rows of (x, y, width, height, score, class) in the photo's pixels."""
    from PIL import Image

    model = _load(threads)
    h, w = rgb.shape[:2]
    side = model["side"]
    square = np.asarray(Image.fromarray(rgb).resize((side, side), Image.BILINEAR), np.uint8)  # stretched, as in the app
    model["interpreter"].set_tensor(model["input"], square[None])
    model["interpreter"].invoke()
    enc, scores = _tensor(model, model["boxes"])[0], _tensor(model, model["scores"])[0]
    if scores.max() > 1 or scores.min() < 0:
        scores = 1 / (1 + np.exp(-scores))
    a = model["anchors"]
    yc, xc = enc[:, 0] * a[:, 2] + a[:, 0], enc[:, 1] * a[:, 3] + a[:, 1]
    bh, bw = np.exp(enc[:, 2]) * a[:, 2], np.exp(enc[:, 3]) * a[:, 3]
    kx, ky = side / w, side / h
    boxes = np.stack([(xc - bw / 2) / kx, (yc - bh / 2) / ky, bw / kx, bh / ky], 1)
    classes, best = scores.argmax(1), scores.max(1)
    order = [i for i in np.argsort(-best) if best[i] >= FIRST_SCORE]
    found: list[np.ndarray] = []
    for i in order:  # per-class NMS at IoU 0.5
        if any(int(f[5]) == classes[i] and _iou(f[:4], boxes[i]) > 0.5 for f in found):
            continue
        found.append(np.array([*boxes[i], best[i], classes[i]], np.float32))
        if len(found) >= MAX_FOUND:
            break
    return np.array(found, np.float32).reshape(-1, 6)


def _iou(a: np.ndarray, b: np.ndarray) -> float:
    x = max(0.0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
    y = max(0.0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    inter = x * y
    return float(inter / (a[2] * a[3] + b[2] * b[3] - inter + 1e-9))
