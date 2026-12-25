"""Fine edges for a tapped area, from the accuracy work's combine step (tap/combine.py).

The tap model's outline is coarse (256 px). Near it, the cutout's own edge is used where the cutout has one
there (solid inside, empty outside); elsewhere the tapped shape's soft edge is snapped to the photo's own
edges with a guided filter (He et al.). Work is done only in a box around the area, so a 20 MP photo costs
no more than the part that changed.
"""
from typing import Callable, Optional, Sequence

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


# How far, in slacks, a tapped area must reach past the cutout before the difference is a missing part. Below that it
# is as likely the coarse outline's own error beside an edge the cutout already has.
MISSING = 2
HALO_LOW, HALO_HIGH = 64, 191  # a snapped edge is a little too soft: below 64 becomes clear, above 191 solid


def steepen(alpha: np.ndarray) -> np.ndarray:
    return np.clip((alpha - HALO_LOW) * 255 / (HALO_HIGH - HALO_LOW), 0, 255)


def add_missing(tap: np.ndarray, cutout: np.ndarray, gray_of: Callable[[tuple[int, int, int, int]], np.ndarray],
                slack: int, untouched: Optional[np.ndarray] = None, at: Sequence[tuple[int, int]] = ()) -> np.ndarray:
    """The cutout's alpha with the tapped area's missing parts added (float32 0-255). It is never lowered, and stays
    exactly as it is away from those parts. untouched: the alpha from before any change, to close pockets with.
    at: the tapped pixels. The area often covers the whole item and may be wrong far from them, so only the parts
    there are added; all of them when it's empty."""
    result = cutout.astype(np.float32)
    h, w = tap.shape
    ys, xs = np.nonzero(tap)
    if not len(xs):
        return result
    pad = 4 * slack
    top, bottom = max(0, int(ys.min()) - pad), min(h, int(ys.max()) + pad + 1)
    left, right = max(0, int(xs.min()) - pad), min(w, int(xs.max()) + pad + 1)
    box = np.s_[top:bottom, left:right]
    beyond = cv2.distanceTransform((cutout[box] <= 127).astype(np.uint8), cv2.DIST_L2, 5) > MISSING * slack
    missing = (tap[box] & beyond).astype(np.uint8)
    if at:
        missing = _parts_at(missing, [(x - left, y - top) for x, y in at], (MISSING + 2) * slack)
    if not missing.any():
        return result
    # Back to the item, over the soft edge where the part was cut off, and fading out along the edges beside it
    near = cv2.dilate(missing, _disc((MISSING + 2) * slack)).astype(np.float32)
    near = cv2.GaussianBlur(near, (0, 0), slack / 2)
    own = steepen(combine(tap[box], None, slack, gray_of((left, top, right, bottom))).astype(np.float32))
    result[box] += near * np.maximum(own - result[box], 0)
    if untouched is not None:
        _close_pockets(result[box], cutout[box], np.minimum(own, untouched[box]), slack)
    return result


def _parts_at(missing: np.ndarray, points: Sequence[tuple[int, int]], reach: int) -> np.ndarray:
    """The connected parts of a mask at these pixels: for each, the nearest one that isn't further away than reach."""
    ys, xs = np.nonzero(missing)
    if not len(xs):
        return missing
    labels = cv2.connectedComponents(missing, connectivity=8)[1]
    wanted = []
    for x, y in points:
        away = np.hypot(xs - x, ys - y)
        nearest = int(away.argmin())
        if away[nearest] <= reach:
            wanted.append(labels[ys[nearest], xs[nearest]])
    return np.isin(labels, wanted).astype(np.uint8)


def _close_pockets(alpha: np.ndarray, before: np.ndarray, own: np.ndarray, slack: int) -> None:
    """Fill, in place, what stayed empty between the item and a part just added: too narrow to count as missing, but
    closed off all around. own: what the tapped area may give there, never more than the untouched cutout had, so a
    ring's or a handle's opening stays open. An outer edge is never closed off, so it isn't touched."""
    count, labels = cv2.connectedComponents((alpha <= 127).astype(np.uint8), connectivity=4)
    added = cv2.dilate(((alpha > 127) & (before <= 127)).astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    pocket = np.zeros(count, bool)
    pocket[labels[added]] = True
    pocket[np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]])] = False  # open to the outside
    pocket[0] = False  # the item itself
    inside = pocket[labels]
    if inside.any():
        rim = cv2.dilate(inside.astype(np.uint8), _disc(slack)) > 0  # with the soft edge around it
        alpha[rim] = np.maximum(alpha, own)[rim]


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
