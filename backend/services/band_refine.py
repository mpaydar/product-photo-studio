"""Seller-guided edge refine: the seller brushes over an unclear or thin edge, and only that band changes.

From the image work's study (edge-brush-research-2026-12-22.md), on six scenes with an exact reference:
- refine(): runs the cutout model again on a crop around the band and merges its answer inside the band only.
  It matched or beat the first cutout in every scene at 32-64 px bands and kept 2-4 px cables. One model
  run per refine, so it runs after the seller pauses or taps Done, for all strokes at once.
- snap(): no model. GrabCut inside the band decides the line, closed-form matting softens a 2 px ring
  except on thin parts. 0.1-3 s, but wrong on a black bezel against a bright screen, so it is only the
  fallback for when the cutout model can't run. Its random start is fixed, so the same strokes give the same
  answer.
Both give up (keep the old edge) when more than GIVE_UP of the band would flip: the edge is too hard to tell
apart, and the seller is pointed to Bring back or Erase instead.
"""
import logging
import time
from typing import Callable, Iterable, Optional

import cv2
import numpy as np

logger = logging.getLogger(__name__)

OUTPUT_SIDE = 1600  # band widths are given in image pixels at this long side (the app's output size)
MIN_BAND, WIDEN_TO, MAX_BAND = 24, 32, 128  # narrower than MIN_BAND is widened to WIDEN_TO
PAD_SHARE = 0.15  # the model's crop reaches this share of the item's long side beyond the band
MIN_PAD = 64  # ...and at least this many pixels: a thin crop made the model take a screen for the item
FEATHER_SHARE = 0.3  # the seam fades over this share of the band's half width, inside the band
GIVE_UP = 0.40  # more than this share of the band flipping: keep the old edge
SEED = 0


def band_width(width_at_output: float, size: tuple[int, int]) -> int:
    """The band's width in the photo's own pixels. size: (width, height)."""
    w = WIDEN_TO if width_at_output < MIN_BAND else min(width_at_output, MAX_BAND)
    return max(1, round(w * max(size) / OUTPUT_SIDE))


def band_from_strokes(strokes: Iterable, size: tuple[int, int], width_at_output: float) -> np.ndarray:
    """strokes: polylines [[x, y], ...] in the photo's pixels (an edge check stretch's points work as they are).
    Returns the band as bool HxW."""
    band = np.zeros((size[1], size[0]), np.uint8)
    thickness = band_width(width_at_output, size)
    for stroke in strokes:
        pts = np.asarray(stroke, np.float64).reshape(-1, 2).round().astype(np.int32)
        if len(pts) == 1:
            cv2.circle(band, tuple(int(v) for v in pts[0]), max(1, thickness // 2), 1, -1)
        elif len(pts):
            cv2.polylines(band, [pts.reshape(-1, 1, 2)], False, 1, thickness)
    return band > 0


def _result(alpha: np.ndarray, old: np.ndarray, band: np.ndarray, started: float, how: str) -> dict:
    inside = int(band.sum())
    flipped = float(((alpha[band] > 127) != (old[band] > 127)).sum() / inside) if inside else 0.0
    applied = inside > 0 and flipped <= GIVE_UP
    seconds = time.monotonic() - started
    logger.info("Band refine (%s): flipped %.3f of %d px, %.2f s, %s", how, flipped, inside, seconds,
                "applied" if applied else "not applied")
    return {"alpha": alpha if applied else old, "applied": applied, "flipped": round(flipped, 4),
            "seconds": round(seconds, 2)}


def _box(band: np.ndarray, pad: int) -> tuple[int, int, int, int]:
    ys, xs = np.nonzero(band)
    h, w = band.shape
    return max(0, ys.min() - pad), min(h, ys.max() + pad + 1), max(0, xs.min() - pad), min(w, xs.max() + pad + 1)


def _pad(alpha: np.ndarray, band: np.ndarray) -> int:
    ys, xs = np.nonzero(alpha > 127)
    long_side = max(np.ptp(ys), np.ptp(xs)) + 1 if len(xs) else max(band.shape)
    return max(MIN_PAD, round(PAD_SHARE * long_side))


def merge(old: np.ndarray, new: np.ndarray, band: np.ndarray) -> np.ndarray:
    """new replaces old inside the band only, fading in from the band's edge so there is no seam.
    Outside the band, old is kept exactly."""
    depth = cv2.distanceTransform(np.pad(band, 1).astype(np.uint8), cv2.DIST_L2, 5)[1:-1, 1:-1]
    feather = max(2.0, FEATHER_SHARE * float(depth.max()))
    weight = np.clip(depth / feather, 0, 1)
    out = old.astype(np.float32) * (1 - weight) + new.astype(np.float32) * weight
    return np.where(band, out.round(), old).clip(0, 255).astype(np.uint8)


def refine(rgb: np.ndarray, alpha: np.ndarray, band: np.ndarray,
           predict: Callable[[np.ndarray], np.ndarray]) -> dict:
    """rgb: HxWx3 uint8 photo (upright); alpha: HxW uint8 current cutout; band: HxW bool.
    predict: the cutout model on an RGB crop, returning its alpha at the crop's size (uint8).
    Returns {"alpha", "applied", "flipped", "seconds"}."""
    started = time.monotonic()
    if not band.any():
        return _result(alpha, alpha, band, started, "model")
    y0, y1, x0, x1 = _box(band, _pad(alpha, band))
    crop = np.asarray(predict(np.ascontiguousarray(rgb[y0:y1, x0:x1])), np.uint8)
    new = alpha.copy()
    new[y0:y1, x0:x1] = crop
    return _result(merge(alpha, new, band), alpha, band, started, "model")


def _disc(r: int) -> np.ndarray:
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def snap(rgb: np.ndarray, alpha: np.ndarray, band: np.ndarray, iterations: int = 5) -> dict:
    """The model-free fallback: GrabCut inside the band, then a soft 2 px edge from closed-form matting except
    on thin parts. Same arguments and result as refine()."""
    from pymatting import estimate_alpha_cf

    started = time.monotonic()
    if not band.any():
        return _result(alpha, alpha, band, started, "snap")
    width = 2 * float(cv2.distanceTransform(np.pad(band, 1).astype(np.uint8), cv2.DIST_L2, 5).max())
    y0, y1, x0, x1 = _box(band, max(48, round(2 * width)))
    a, inside = alpha[y0:y1, x0:x1], band[y0:y1, x0:x1]
    marks = np.where(a > 127, cv2.GC_FGD, cv2.GC_BGD).astype(np.uint8)
    marks[inside] = np.where(a[inside] > 127, cv2.GC_PR_FGD, cv2.GC_PR_BGD)
    if (marks == cv2.GC_FGD).any() and (marks == cv2.GC_BGD).any():
        cv2.setRNGSeed(SEED)
        bgd, fgd = np.zeros((1, 65)), np.zeros((1, 65))
        cv2.grabCut(cv2.cvtColor(np.ascontiguousarray(rgb[y0:y1, x0:x1]), cv2.COLOR_RGB2BGR), marks, None,
                    bgd, fgd, iterations, cv2.GC_INIT_WITH_MASK)
    hard = np.isin(marks, (cv2.GC_FGD, cv2.GC_PR_FGD)).astype(np.uint8)
    soft = hard.astype(np.float64)
    thick = cv2.dilate((cv2.distanceTransform(hard, cv2.DIST_L2, 3) > 3).astype(np.uint8), _disc(3)) > 0
    outside_thin = (hard == 0) & (cv2.dilate(hard, _disc(3)) == 0)
    ring = ((cv2.dilate(hard, _disc(2)) - cv2.erode(hard, _disc(2))) > 0) & inside & (thick | outside_thin)
    if ring.any():
        trimap = soft.copy()
        trimap[ring] = 0.5
        soft[ring] = estimate_alpha_cf(rgb[y0:y1, x0:x1].astype(np.float64) / 255, trimap)[ring]
    new = alpha.copy()
    new[y0:y1, x0:x1] = (soft * 255).round().clip(0, 255).astype(np.uint8)
    return _result(merge(alpha, new, band), alpha, band, started, "snap")


def crop_box(alpha: np.ndarray, band: np.ndarray) -> Optional[tuple[int, int, int, int]]:
    """The crop refine() gives the model, as (top, bottom, left, right), or None for an empty band."""
    return _box(band, _pad(alpha, band)) if band.any() else None
