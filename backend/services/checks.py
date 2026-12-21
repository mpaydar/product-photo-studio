"""The check after each photo (smart camera, stage 1): what to move out of the photo.

UX spec "Smart camera: what to move out of the photo" (21 December 2026), stage 1. At most two things in front of, touching or near
the item. A thing is named only when the detector is sure; otherwise the app says "Something here". The item
itself is never named, and no person is: a person's box at the item is only ever "hand".
Found in two ways: the detector's boxes, and pieces the background removal kept that aren't the item (cables
and tissues, which the detector can't name).
"""
from typing import Callable, Optional

import cv2
import numpy as np

from backend.services.taps import covered

SURE = 0.4
# Detector class names, and the word the app shows. Anything else is never named
SHOWN = {"bowl": "bowl", "spoon": "spoon", "fork": "fork", "knife": "knife", "cup": "cup", "bottle": "bottle",
         "wine glass": "glass", "scissors": "scissors", "remote": "remote", "mouse": "mouse", "keyboard": "keyboard",
         "cell phone": "phone", "book": "papers", "handbag": "bag", "backpack": "backpack", "potted plant": "plant",
         "banana": "banana", "apple": "apple", "sandwich": "sandwich", "toothbrush": "toothbrush", "clock": "clock",
         "vase": "vase", "teddy bear": "toy"}
SURFACES = {"bed", "couch", "chair", "bench", "dining table", "toilet"}  # what things stand on, never clutter
HAND = "person"
ITEM_SHARE = 0.5  # a box this much on the item is the item, whatever the detector calls it
TOUCHING = 0.01  # of the photo's diagonal
NEAR = 0.05  # of the photo's width
PIECE = 0.0008  # pieces of the cutout smaller than this share of the photo are left alone (a 4 px cable is thin)
MAX_SHOWN = 2
KIND_ORDER = {"in_front": 0, "touching": 1, "near": 2}

Decode = Callable[[tuple[int, int]], list[np.ndarray]]  # a point to the tap model's areas there, small to large


def _box_mask(box: tuple[float, float, float, float], shape: tuple[int, int]) -> np.ndarray:
    h, w = shape
    x, y, bw, bh = box
    mask = np.zeros(shape, bool)
    mask[max(0, int(y)):min(h, int(np.ceil(y + bh))), max(0, int(x)):min(w, int(np.ceil(x + bw)))] = True
    return mask


def _kind(mask: np.ndarray, item: np.ndarray) -> Optional[str]:
    h, w = item.shape
    if covered(mask, item):
        return "in_front"
    outside = (~item).astype(np.uint8)
    distance = cv2.distanceTransform(outside, cv2.DIST_L2, 3)  # from the item
    gap = float(distance[mask].min()) if mask.any() else np.inf
    if gap <= TOUCHING * float(np.hypot(w, h)):
        return "touching"
    if gap <= NEAR * w:
        return "near"
    return None  # far from the item: not mentioned


def item_point(cutout: np.ndarray) -> tuple[int, int]:
    """Where the item probably is: of the points well inside the cutout (at least half as deep as the
    deepest), the one nearest the photo's centre. Sellers frame the item; the deepest point alone favours
    big furniture around it."""
    distance = cv2.distanceTransform(np.pad(cutout.astype(np.uint8), 1), cv2.DIST_L2, 3)[1:-1, 1:-1]
    ys, xs = np.nonzero(distance >= 0.5 * distance.max())
    h, w = cutout.shape
    i = int(np.argmin((xs - w / 2) ** 2 + (ys - h / 2) ** 2))
    return int(xs[i]), int(ys[i])


def _point_inside(mask: np.ndarray) -> tuple[int, int]:
    """The point deepest inside, so a tap there lands on the thing."""
    distance = cv2.distanceTransform(np.pad(mask.astype(np.uint8), 1), cv2.DIST_L2, 3)[1:-1, 1:-1]
    y, x = np.unravel_index(int(distance.argmax()), distance.shape)
    return int(x), int(y)


def _thing_mask(box: tuple, item: np.ndarray, decode: Decode) -> np.ndarray:
    """The tap model's area for a detector box: the largest area at the box's centre that stays near the box and
    isn't mostly the item. The box itself if none is."""
    x, y, bw, bh = box
    h, w = item.shape
    centre = (min(w - 1, max(0, int(x + bw / 2))), min(h - 1, max(0, int(y + bh / 2))))
    near_box = _box_mask((x - 0.2 * bw, y - 0.2 * bh, 1.4 * bw, 1.4 * bh), item.shape)
    for area in reversed(decode(centre)):  # it may lie inside the item's area: a bowl in front of a stand
        size = area.sum()
        if size and (area & near_box).sum() >= 0.9 * size and size < 0.5 * item.sum():
            return area
    return _box_mask(box, item.shape)  # the box itself: it may lie in the item's area, as a bowl before a stand


def item_area(areas: list[np.ndarray], cutout: np.ndarray) -> Optional[np.ndarray]:
    """The item: the tap model's largest area at the cutout's deepest point that lies mostly in the cutout.
    No border rule here: in a close-up the item runs off the photo."""
    for area in sorted(areas, key=lambda a: -int(a.sum())):
        if area.any() and (area & cutout).sum() >= 0.7 * area.sum():
            return area
    return None


def _part_of_item(piece: np.ndarray, item: np.ndarray, cutout: np.ndarray, decode: Decode) -> bool:
    """A piece the item's area missed, such as a laptop's lid edge, is not clutter: the tap model's largest
    area there that lies in the cutout is mostly the item."""
    whole = item_area(decode(_point_inside(piece)), cutout)
    return whole is not None and (whole & item).sum() > 0.5 * whole.sum()


def _bounds(mask: np.ndarray) -> tuple[float, float, float, float]:
    ys, xs = np.nonzero(mask)
    return float(xs.min()), float(ys.min()), float(xs.max() + 1 - xs.min()), float(ys.max() + 1 - ys.min())


def _iou(a: tuple, b: tuple) -> float:
    x = max(0.0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
    y = max(0.0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    inter = x * y
    return inter / (a[2] * a[3] + b[2] * b[3] - inter + 1e-9)


def find(item: np.ndarray, cutout: np.ndarray, detections: np.ndarray, names: list[str],
         decode: Decode) -> list[dict]:
    """item: the item's mask; cutout: what the background removal kept (bool); detections: rows of
    (x, y, width, height, score, class) in the same pixels. Returns up to two things, most important first:
    {"kind", "name" or None, "mask", "point"}."""
    found: list[dict] = []
    if not item.any():
        return found
    item_box = _bounds(item)
    for x, y, bw, bh, score, cls in detections:
        name = names[int(cls)] if int(cls) < len(names) else ""
        if score < SURE or name in SURFACES or (name not in SHOWN and name != HAND):
            continue
        box = (float(x), float(y), float(bw), float(bh))
        if name != HAND and _iou(box, item_box) >= ITEM_SHARE:
            continue  # the item itself, misnamed (an iMac as "tv", an earbud case as "mouse")
        mask = _box_mask(box, item.shape) & ~item if name == HAND else _thing_mask(box, item, decode)
        if mask.any():
            found.append({"name": "hand" if name == HAND else SHOWN[name], "mask": mask})
    # A named thing inside the item's area, such as a bowl in front of a stand, is not the item
    for thing in found:
        item = item & ~thing["mask"]
    named = []
    for thing in found:
        thing["kind"] = _kind(thing["mask"], item)
        if thing["kind"] and not (thing["name"] == "hand" and thing["kind"] == "near"):
            named.append(thing)
    found = named
    # What the background removal kept besides the item and the named things: often a cable or a tissue
    smallest = PIECE * item.size
    taken = item.copy()
    for thing in found:
        taken |= thing["mask"]
    rest = cutout & ~cv2.dilate(taken.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(rest.astype(np.uint8), connectivity=8)
    for i in range(1, count):
        if stats[i, cv2.CC_STAT_AREA] < smallest:
            continue
        # Grown back by the pixel taken off at the item's edge, so contact with the item counts
        piece = cv2.dilate((labels == i).astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool) & cutout
        if _part_of_item(piece, item, cutout, decode):
            continue
        kind = _kind(piece, item)
        if kind:
            found.append({"kind": kind, "name": None, "mask": piece})
    found.sort(key=lambda t: (KIND_ORDER[t["kind"]], -int(t["mask"].sum())))
    for thing in found:
        thing["point"] = _point_inside(thing["mask"])
    return found[:MAX_SHOWN]
