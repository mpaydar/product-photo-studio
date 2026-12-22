"""Fine edges for a tapped area, from the accuracy work's combine step (tap/combine.py).

The tap model's outline is coarse (256 px). Near it, the cutout's own edge is used where the cutout has one
there (solid inside, empty outside); elsewhere the tapped shape's soft edge is snapped to the photo's own
edges with a guided filter (He et al.). Work is done only in a box around the area, so a 20 MP photo costs
no more than the part that changed.
"""
from typing import Callable, Optional

import cv2
import numpy as np


def _disc(r: int) -> np.ndarray:
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def slack_for(size: tuple[int, int]) -> int:
    """How far, in pixels, the coarse outline may be from the true edge."""
    return max(4, round(max(size) / 1024 * 3))


def guided(guide: np.ndarray, p: np.ndarray, r: int, eps: float) -> np.ndarray:
    """p's edges snap to the edges of the grey guide (both float32, 0-1)."""
    def box(x: np.ndarray) -> np.ndarray:
        return cv2.boxFilter(x, -1, (2 * r + 1, 2 * r + 1))

    mean_i, mean_p = box(guide), box(p)
    a = (box(guide * p) - mean_i * mean_p) / (box(guide * guide) - mean_i * mean_i + eps)
    b = mean_p - a * mean_i
    return box(a) * guide + box(b)


def combine(tap: np.ndarray, cutout: Optional[np.ndarray], slack: int, gray: np.ndarray) -> np.ndarray:
    """tap: bool HxW; cutout: its alpha, uint8 HxW, or None to use the tapped shape's edge only;
    gray: the photo, float32 0-1. Returns uint8 alpha."""
    t = tap.astype(np.uint8)
    core, reach = cv2.erode(t, _disc(slack)), cv2.dilate(t, _disc(slack))
    own = cv2.GaussianBlur(t.astype(np.float32), (0, 0), max(slack / 4, 1))
    own = guided(gray, own, slack, 1e-4).clip(0, 1) * 255
    out = np.where(core > 0, 255, 0).astype(np.float32)
    band = (reach - core) > 0
    if cutout is None:
        mix = own
    else:
        solid = cv2.dilate((cutout > 200).astype(np.uint8), _disc(slack))
        empty = cv2.dilate((cutout < 55).astype(np.uint8), _disc(slack))
        trust = cv2.GaussianBlur(((solid & empty) > 0).astype(np.float32), (0, 0), slack / 2)
        mix = trust * cutout + (1 - trust) * own
    out[band] = mix[band]
    return out.clip(0, 255).astype(np.uint8)


def area_alpha(tap: np.ndarray, cutout: Optional[np.ndarray], gray_of: Callable[[tuple[int, int, int, int]], np.ndarray],
               slack: int) -> np.ndarray:
    """combine() on the box around the area only. gray_of(box) gives the photo's grey crop for a box."""
    h, w = tap.shape
    ys, xs = np.nonzero(tap)
    result = np.zeros((h, w), np.uint8)
    if not len(xs):
        return result
    pad = 4 * slack
    left, top = max(0, int(xs.min()) - pad), max(0, int(ys.min()) - pad)
    right, bottom = min(w, int(xs.max()) + pad + 1), min(h, int(ys.max()) + pad + 1)
    crop = (slice(top, bottom), slice(left, right))
    result[crop] = combine(tap[crop], None if cutout is None else cutout[crop], slack,
                           gray_of((left, top, right, bottom)))
    return result
