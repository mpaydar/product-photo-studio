"""Where the cutout's outline is a guess: stretches where the item and the surface next to it look alike
(close in both brightness and colour).

A dark item on a dark surface (a space-grey laptop on granite, a black controller on a dark desk) has outline
stretches with almost no brightness step between inside and outside. There the cutout model guesses, and it
often drops a dark rim or leaves a ragged edge. No automatic step can tell that rim from a dark surface, so
the app asks the seller to look ("Check the edges") and opens Fix there; Fix's "Bring back" restores from
the original.

Alike does not mean wrong: the model is often sure of such an outline, and right. So for a cutout the model just
made, the app suggests the check where the model was also unsure along part of that outline: on UNSURE_SHARE of the
outline or more, however little of it is low-contrast (rule D1). Rule C1 asked for a low-contrast share of TRIGGER
too; it cut false alarms from 9 to 1 and from 4 to 0 on sets 2 and 3, but missed 6 of 7 bad cutouts there.
Set 4 (40 lite cutouts, graded blind by two scorers before the rules were run, against a pass mark frozen before
any output existed: cutq-set4 PASSMARK-frozen.txt, flags-set4.txt, grades-set4.csv) chose between them: of 10 not
usable, today's contrast check caught 3 with 5 false alarms on 24 untouched; C1 caught 3 with 0; D1 caught 4 with 0.
Both passed; D1 by the tie-break (fewer missed). It still misses most bad cutouts: no suggestion never means that a
cutout is good.

edge_check() measures it on the cutout's own mask, in well under a second, and returns:
  share     - share of the outline (0-1) that is low-contrast, photo borders left out
  check     - with the model's raw mask: low-contrast with the model unsure there on UNSURE_SHARE of the outline or
              more (D1); without it (a cutout changed by hand, another model): share >= TRIGGER
  stretches - the low-contrast stretches, longest first, each {"points": polyline [[x, y], ...] in the photo's
              pixels, "box": its bounding box, "luminance": 0-1 mean brightness on both sides of it,
              "bright_inside": a dark stretch with a much brighter inside 8-40 px in, like a rim round a lit screen}.
              UX: zoom to each box in turn; below DARK say the item is dark on a dark surface, otherwise that
              its edges blend into the background
  rim_dropped_share - share of the outline with a lit screen just inside (luminance > 0.6) and dark just
              outside (< 0.25): the outline sits on a screen's edge with its black rim cut away. Also high for
              any bright item on a dark surface, so UX uses it only on screen-on shots of screens (>= 10%)
  box       - the bounding box of all stretches, in the photo's pixels and as fractions of its size, or None
"""
from typing import Optional

import cv2
import numpy as np

WORK = 1024        # measured at this long side
LOW_STEP = 24      # colour difference (RGB distance, 0-441) below which inside and outside look alike
RING = (2, 8)      # px from the outline (at WORK size) whose brightness counts as inside / outside
DEEP = (8, 40)     # px further inside, where a lit screen behind a dark rim shows
RIM_BRIGHT, RIM_DARK = 0.6, 0.25  # a dropped rim: the outline has a lit screen just inside and dark just outside
BRIGHT_STEP = 0.35  # a dark stretch is "bright inside" when DEEP is this much brighter (luminance) than the stretch
SMOOTH = 13        # px window along which the ring brightness is averaged
MIN_STRETCH = 0.02  # stretches shorter than this share of the outline are noise
GAP = 6            # low stretches separated by at most this many outline points are one stretch
MIN_PIECE = 0.01   # pieces of the item smaller than this share of it are ignored
TRIGGER = 0.12     # UX: without the model's doubt, suggest "Check the edges" from this share up
DOUBT = 0.05       # the model was unsure: 2 * min(p, 1 - p) averaged beside the outline is over this (1: a coin toss)
UNSURE_SHARE = 0.006  # with it: suggest if this share of the outline is low-contrast with the model unsure right there
DARK = 0.25        # UX: a stretch darker than this (luminance) gets the "dark" wording
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)  # Rec. 709 weights on the 8-bit (sRGB-encoded) values
MAX_STRETCHES = 5


def _ring_mean(rgb: np.ndarray, ring: np.ndarray, size: int = 0) -> np.ndarray:
    size = size or SMOOTH
    num = cv2.blur(rgb * ring[..., None], (size, size))
    den = cv2.blur(ring, (size, size))
    return num / np.maximum(den, 1e-3)[..., None]


def _runs(flags: np.ndarray) -> list[tuple[int, int]]:
    """Runs of True along a closed outline, as (start, length), merged across short gaps and the wrap-around."""
    n = len(flags)
    if flags.all():
        return [(0, n)]
    if not flags.any():
        return []
    start = int(np.argmin(flags))  # begin on a False point, so no run wraps
    f = np.roll(flags, -start)
    runs, i = [], 0
    while i < n:
        if f[i]:
            j = i
            while j < n and f[j]:
                j += 1
            runs.append([i, j - i])
            i = j
        else:
            i += 1
    merged: list[list[int]] = []
    for r in runs:
        if merged and r[0] - (merged[-1][0] + merged[-1][1]) <= GAP:
            merged[-1][1] = r[0] + r[1] - merged[-1][0]
        else:
            merged.append(r)
    return [((s + start) % n, length) for s, length in merged]


def _unsure(raw: np.ndarray, size: tuple[int, int], rings: list[np.ndarray]) -> np.ndarray:
    """Where the model was unsure just inside or just outside the outline, whichever is more."""
    p = cv2.resize(raw.astype(np.float32) / 255, size, interpolation=cv2.INTER_AREA)
    doubt = 2 * np.minimum(p, 1 - p)
    window = (SMOOTH, SMOOTH)
    return np.maximum(*(cv2.blur(doubt * ring, window) / np.maximum(cv2.blur(ring, window), 1e-3)
                        for ring in rings)) > DOUBT


def edge_check(rgb: np.ndarray, alpha: np.ndarray, raw: Optional[np.ndarray] = None) -> dict:
    """rgb: HxWx3 uint8 photo; alpha: HxW uint8 cutout mask of the same size; raw: the model's own uint8 mask of the
    photo before the levels step, at any size. Without it (a cutout changed by hand, a model the rule was not tested
    on) contrast alone decides."""
    H, W = alpha.shape
    f = min(1.0, WORK / max(H, W))
    size = (max(1, round(W * f)), max(1, round(H * f)))
    small = cv2.resize(rgb, size, interpolation=cv2.INTER_AREA).astype(np.float32)
    item = cv2.resize(alpha, size, interpolation=cv2.INTER_AREA) > 127
    empty = {"share": 0.0, "check": False, "stretches": [], "box": None, "rim_dropped_share": 0.0}
    if not item.any() or item.all():
        return empty
    d_in = cv2.distanceTransform(item.astype(np.uint8), cv2.DIST_L2, 5)
    d_out = cv2.distanceTransform((~item).astype(np.uint8), cv2.DIST_L2, 5)
    rings = [((d > RING[0]) & (d <= RING[1])).astype(np.float32) for d in (d_in, d_out)]
    inside, outside = (_ring_mean(small, ring) for ring in rings)
    low = np.linalg.norm(inside - outside, axis=2) < LOW_STEP

    contours, _ = cv2.findContours(item.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    total = int(item.sum())
    contours = [c[:, 0, :] for c in contours if cv2.contourArea(c) >= MIN_PIECE * total]
    w, h = size
    in_luma, out_luma = inside @ LUMA / 255, outside @ LUMA / 255
    rim = (in_luma > RIM_BRIGHT) & (out_luma < RIM_DARK)
    counted = lows = rims = 0
    pieces: list[np.ndarray] = []
    low_points: list[np.ndarray] = []
    for c in contours:
        on_border = (c[:, 0] <= 1) | (c[:, 1] <= 1) | (c[:, 0] >= w - 2) | (c[:, 1] >= h - 2)
        flags = low[c[:, 1], c[:, 0]] & ~on_border
        counted += int((~on_border).sum())
        lows += int(flags.sum())
        low_points.append(c[flags])
        rims += int((rim[c[:, 1], c[:, 0]] & ~on_border).sum())
        for s, length in _runs(flags):
            pieces.append(np.take(c, np.arange(s, s + length), axis=0, mode="wrap"))
    if counted == 0:
        return empty
    share = lows / counted
    if raw is None:
        check = share >= TRIGGER
    else:
        at = np.concatenate(low_points)
        check = bool(len(at)) and bool(_unsure(raw, size, rings)[at[:, 1], at[:, 0]].sum() / counted >= UNSURE_SHARE)
    pieces = [p for p in pieces if len(p) >= MIN_STRETCH * counted]
    pieces.sort(key=len, reverse=True)
    scale = np.array([W / w, H / h])
    luma = (inside + outside) @ LUMA / 2 / 255  # both sides of the outline, 0 (black) to 1 (white)
    deep = _ring_mean(small, ((d_in > DEEP[0]) & (d_in <= DEEP[1])).astype(np.float32), 2 * DEEP[1] + 1) @ LUMA / 255
    stretches = []
    for p in pieces[:MAX_STRETCHES]:
        simple = cv2.approxPolyDP(p.reshape(-1, 1, 2).astype(np.int32), 2.0, False)[:, 0, :]
        points = [[round(float(x)), round(float(y))] for x, y in simple * scale]
        stretches.append({"points": points, "box": _box(points, W, H),
                          "luminance": round(float(luma[p[:, 1], p[:, 0]].mean()), 3),
                          "bright_inside": _bright_inside(luma, deep, p)})
    box = _box([pt for s in stretches for pt in s["points"]], W, H) if stretches else None
    return {"share": round(share, 3), "check": check, "stretches": stretches, "box": box,
            "rim_dropped_share": round(rims / counted, 3)}


def _bright_inside(luma: np.ndarray, deep: np.ndarray, p: np.ndarray) -> bool:
    """A dark stretch with something much brighter just inside it: a dark rim round a lit screen (the bezel case).
    UX picks "Turn the screen off for this shot, or fix the rim" over the paper retake for these."""
    rim = float(luma[p[:, 1], p[:, 0]].mean())
    return bool(rim < DARK and float(np.median(deep[p[:, 1], p[:, 0]])) - rim >= BRIGHT_STEP)


def _box(points: list, W: int, H: int) -> dict:
    """Bounding box in the photo's pixels, and as fractions of its size."""
    pts = np.array(points, float)
    x0, y0 = (float(v) for v in pts.min(0))  # plain floats, so the result serialises to JSON
    x1, y1 = (float(v) for v in pts.max(0))
    return {"x": int(x0), "y": int(y0), "width": int(x1 - x0), "height": int(y1 - y0),
            "fraction": {"x": round(x0 / W, 4), "y": round(y0 / H, 4),
                         "width": round((x1 - x0) / W, 4), "height": round((y1 - y0) / H, 4)}}
