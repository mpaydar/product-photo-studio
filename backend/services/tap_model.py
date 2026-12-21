"""SAM 2.1 tiny for tap to choose. Runs inside the model process only.

Prepared as measured by the accuracy work: the photo at most 1024 px a side, squashed to 1024x1024.
"""
import logging
import os
from pathlib import Path
from typing import Optional

import numpy as np

from backend.errors import ApiError
from backend.services.bg_removal import MODEL_UNAVAILABLE, _checked

TAP_DIR = os.environ.get("STUDIO_TAP_MODEL_DIR", "")  # the folder with encoder.onnx and decoder.onnx
SHA256 = {"encoder.onnx": "765fc5c4b9b3ea4f187b7ff4d97d22984f5f37bc2ee99942ba700855fd2083bd",
          "decoder.onnx": "53fbf0faf299e4da56e6a3f8cf53f6ced6f0dd37deac77eb9e9c2b77a2a07fc1"}
logger = logging.getLogger(__name__)

SIDE = 1024
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)

_sessions: dict[str, object] = {}


def _session(name: str):
    if name not in _sessions:
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.enable_cpu_mem_arena = False  # measured at 1.2 GB at most this way
        if not TAP_DIR:
            logger.error("STUDIO_TAP_MODEL_DIR is not set, so tap to choose can't run")
            raise ApiError(503, "model_unavailable", MODEL_UNAVAILABLE)
        _sessions[name] = ort.InferenceSession(_checked(Path(TAP_DIR) / name, SHA256[name]), options,
                                               providers=["CPUExecutionProvider"])
    return _sessions[name]


def encode(rgb: np.ndarray) -> list[np.ndarray]:
    """rgb: HxWx3 uint8, already at most 1024 px a side. Returns the features f0, f1, f2."""
    from PIL import Image

    square = np.asarray(Image.fromarray(rgb).resize((SIDE, SIDE), Image.BILINEAR), np.float32) / 255
    tensor = ((square - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)
    return list(_session("encoder.onnx").run(["f0", "f1", "f2"], {"image": tensor}))


def decode(features: list[np.ndarray], points: np.ndarray, labels: np.ndarray,
           size: Optional[tuple[int, int]] = None) -> list[np.ndarray]:
    """points: Nx2 float32 in the 1024x1024 space; labels: N int32, 1 keep, 0 remove.
    Returns the three masks as 3x256x256 float32 logits, and their scores."""
    masks, scores = _session("decoder.onnx").run(["masks", "scores"], {
        "f0": features[0], "f1": features[1], "f2": features[2],
        "points": points.reshape(1, -1, 2).astype(np.float32), "labels": labels.reshape(1, -1).astype(np.int32)})
    return [masks[0].astype(np.float32), scores[0].astype(np.float32)]
