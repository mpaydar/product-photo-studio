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

from backend.services.rules import surfaces
from backend.services.taps import covered

SURE = 0.4
# Detector class names, and the word the app shows. Anything else is never named
SHOWN = {"bowl": "bowl", "spoon": "spoon", "fork": "fork", "knife": "knife", "cup": "cup", "bottle": "bottle",
         "wine glass": "glass", "scissors": "scissors", "remote": "remote", "mouse": "mouse", "keyboard": "keyboard",
         "cell phone": "phone", "book": "papers", "handbag": "bag", "backpack": "backpack", "potted plant": "plant",
         "banana": "banana", "apple": "apple", "sandwich": "sandwich", "toothbrush": "toothbrush", "clock": "clock",
         "vase": "vase", "teddy bear": "toy"}
SURFACES = surfaces()  # what things stand on, never clutter: backend/rules/surfaces.json, shared
SURFACE_SURE = 0.3  # surfaces are never shown, only left out of the pieces, so a lower bar is safe
PATCH = 0.25  # a tap-model area under this share of its detector box is only a patch of the thing
ITEM_BOX = 0.7  # a piece this much inside the item's own detector box is a part of the item
HAND = "person"
# A person's box is named "hand" only when sure and on the item: a chair with clothes on it scored 0.43 beside a
# laptop. Below this, or only touching, it's left to the cutout's pieces, which show what's there without a name.
HAND_SURE = 0.5
HAND_ON_ITEM = 0.05  # of the item's outline (convex hull) under the box: a hand in front cuts into the item's mask


def _hull(mask: np.ndarray) -> np.ndarray:
    points = cv2.findNonZero(mask.astype(np.uint8))
    hull = np.zeros(mask.shape, np.uint8)
    cv2.fillPoly(hull, [cv2.convexHull(points)], 1)
    return hull.astype(bool) | mask
ITEM_SHARE = 0.5  # a box this much on the item is the item, whatever the detector calls it
TOUCHING = 0.01  # of the photo's diagonal
NEAR = 0.05  # of the photo's width
PIECE = 0.0008  # pieces of the cutout smaller than this share of the photo are left alone (a 4 px cable is thin)
MAX_SHOWN = 2
# "also": a sure, allow-listed thing elsewhere in the photo. eBay buyers read anything shown as included
KIND_ORDER = {"in_front": 0, "touching": 1, "near": 2, "also": 3}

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


def _point_inside(mask: np.ndarray) -> tuple[int, int]:
    """The point deepest inside, so a tap there lands on the thing."""
    distance = cv2.distanceTransform(np.pad(mask.astype(np.uint8), 1), cv2.DIST_L2, 3)[1:-1, 1:-1]
    y, x = np.unravel_index(int(distance.argmax()), distance.shape)
    return int(x), int(y)


def _thing_mask(box: tuple, item: np.ndarray, decode: Decode, surface: bool = False,
                cutout: Optional[np.ndarray] = None) -> np.ndarray:
    """The tap model's area for a detector box: the largest area at the box's centre that stays near the box and
    isn't mostly the item. Else, or when that area is a small patch of the box (the inside of a bowl), what the
    cutout kept in the box."""
    x, y, bw, bh = box
    h, w = item.shape
    centre = (min(w - 1, max(0, int(x + bw / 2))), min(h - 1, max(0, int(y + bh / 2))))
    near_box = _box_mask((x - 0.2 * bw, y - 0.2 * bh, 1.4 * bw, 1.4 * bh), item.shape)
    for area in reversed(decode(centre)):  # it may lie inside the item's area: a bowl in front of a stand
        size = area.sum()
        if size and (area & near_box).sum() >= 0.9 * size:
            if surface and (area & item).sum() < 0.5 * size:  # a table may be far bigger than the item
                return area & ~item
            if not surface and size < 0.5 * item.sum():
                if size >= PATCH * bw * bh:
                    return area
                break
    if surface:  # its box holds the item and what lies on the table: no stand-in
        return np.zeros_like(item)
    in_box = _box_mask(box, item.shape)  # it may lie in the item's area, as a bowl before a stand
    return in_box & cutout if cutout is not None and (in_box & cutout).any() else in_box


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
    surfaces = np.zeros_like(item)
    item_boxes = np.zeros_like(item)  # the detector's boxes around the item itself, whatever it calls it
    surface_boxes: list[tuple] = []
    outline = _hull(item)
    for x, y, bw, bh, score, cls in detections:
        name = names[int(cls)] if int(cls) < len(names) else ""
        box = (float(x), float(y), float(bw), float(bh))
        if score >= SURFACE_SURE and _iou(box, item_box) >= ITEM_SHARE:  # widened: an edge may stick out
            item_boxes |= _box_mask((x - 0.05 * bw, y - 0.05 * bh, 1.1 * bw, 1.1 * bh), item.shape)
        if score >= SURFACE_SURE and name in SURFACES:
            surface_boxes.append(box)  # a table or chair the cutout kept: never clutter, never named
            surfaces |= _thing_mask(box, item, decode, surface=True) & ~item
            continue
        if score < SURE or (name not in SHOWN and name != HAND):
            continue
        if name != HAND and _iou(box, item_box) >= ITEM_SHARE:
            continue  # the item itself, misnamed (an iMac as "tv", an earbud case as "mouse")
        if name == HAND:
            in_box = _box_mask(box, item.shape)
            if score < HAND_SURE or (in_box & outline).sum() < HAND_ON_ITEM * outline.sum():
                continue
        mask = in_box & ~item if name == HAND else _thing_mask(box, item, decode, cutout=cutout)
        if mask.any():
            found.append({"name": "hand" if name == HAND else SHOWN[name], "mask": mask})
    # A named thing inside the item's area, such as a bowl in front of a stand, is not the item
    for thing in found:
        item = item & ~thing["mask"]
    named = []
    for thing in found:
        thing["kind"] = _kind(thing["mask"], item)
        if thing["name"] == "hand":  # a hand only at the item; people elsewhere are never mentioned
            if thing["kind"] in ("in_front", "touching"):
                named.append(thing)
            continue
        thing["kind"] = thing["kind"] or "also"
        named.append(thing)
    found = named
    # What the background removal kept besides the item and the named things: often a cable or a tissue
    smallest = PIECE * item.size
    taken = item | surfaces
    for thing in found:
        taken |= thing["mask"]
    rest = cutout & ~cv2.dilate(taken.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(rest.astype(np.uint8), connectivity=8)
    for i in range(1, count):
        if stats[i, cv2.CC_STAT_AREA] < smallest:
            continue
        # Grown back by the pixel taken off at the item's edge, so contact with the item counts
        piece = cv2.dilate((labels == i).astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool) & cutout
        if (piece & item_boxes).sum() >= ITEM_BOX * piece.sum():
            continue
        if any(_iou(_bounds(piece), b) >= ITEM_SHARE for b in surface_boxes):
            continue  # wicker or legs the tap model can't take whole: the piece has the surface's shape
        if _part_of_item(piece, item, cutout, decode):
            continue
        kind = _kind(piece, item)
        if kind:
            found.append({"kind": kind, "name": None, "mask": piece})
    found.sort(key=lambda t: (KIND_ORDER[t["kind"]], t["name"] is None, -int(t["mask"].sum())))
    for thing in found:
        thing["point"] = _point_inside(thing["mask"])
    return found[:MAX_SHOWN]
