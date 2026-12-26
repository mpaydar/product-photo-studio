"""The seller's box: only what is inside it is the item. The one place that decides what a box does to a cutout.

Works on the finished cutout of the whole photo and needs no model, so a box can be moved or switched off at once,
and a photo without a box never comes here. The same input always gives the same output.

- The item is the piece with the most of itself in the box. It stays whole, even where it sticks out: a seller
  doesn't aim exactly. The sides it comes up to are reported.
- Another piece, such as the second shoe, belongs to it if nearly all of it is in the box. Otherwise it goes
  completely, not just up to the box, and the result says so.
- What hangs on the item by more than a cable, such as an ear cup on its band, is the item. What hangs on it by a
  cable counts as another part of it: it goes if less than half of it is in the box, and its side is reported.
- A thin part of the item, such as a handle, stays too. Only one that leads away, to the photo's edge or to another
  thing, ends at the box: a charging cable. Those sides are reported too.
- A cable whose far end is a thing that goes, goes with it, back to where it meets the item. In doubt it stays.
- With no item in the box, the cutout stays as it was and the result says so.
"""
from typing import NamedTuple, Sequence

import cv2
import numpy as np
from PIL import Image

THIN = 0.04  # of the item's size (the square root of its area): thinner parts, such as a cable, aren't its body
CABLE = 0.02  # of the item's size: parts joined by something thicker are one thing, an ear cup on its band
ITEM_SHARE = 0.5  # the main piece counts with this much of itself in the box, or filling this much of the box
OTHER_SHARE = 0.8  # another piece belongs to the item with this much of itself in the box
NOTHING = 0.005  # of the box: less item than this is nothing found
WORTH_SAYING = 0.01  # of the item's area: less than this is a bit, not a thing: not reported, and the item's if it's close
GAP = 4  # px of the small copy: a break in a cable that still counts as one cable
NEAR = 0.01  # of the box: this close to a side counts as touching it
PHOTO_EDGE = 0.001  # of the photo: a box side this close to the photo's own edge cuts nothing
WORK_SIDE = 800  # px: the pieces are found on a small copy
BAND = 64  # px: the full-size picture is changed this many rows at a time
SIDES = ("left", "top", "right", "bottom")

Box = Sequence[float]  # x, y, w, h from 0 to 1 of the upright photo


class BoxResult(NamedTuple):
    image: Image.Image  # RGBA, the size of the photo
    touches: list[str]  # the sides the item comes up to or crosses: it stays whole there
    cut: list[str]  # the sides where something was cut off the item: a cable, or what hangs on one
    left_out: bool  # something solid was left out: another thing, or the second shoe
    empty: bool  # nothing was found in the box: the image is the cutout as it was


class _Parts(NamedTuple):
    item: np.ndarray  # the item's body
    keep: np.ndarray  # what stays, on both sides of the box
    others: np.ndarray  # what goes completely
    cables: np.ndarray  # what goes because it leads to a thing that goes
    ends: np.ndarray  # what was cut off the item: thin parts that lead away, and what hangs on them


def _disc(diameter: float) -> np.ndarray:
    size = max(3, int(round(diameter)) | 1)
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))


def _inside(box: Box, height: int, width: int) -> np.ndarray:
    x, y, w, h = box
    inside = np.zeros((height, width), bool)
    inside[round(y * height):round((y + h) * height), round(x * width):round((x + w) * width)] = True
    return inside


def _chosen(bodies: np.ndarray, pieces: np.ndarray, inside: np.ndarray) -> np.ndarray:
    """Which bodies are the item. bodies: numbered; one piece of the cutout can hold several, joined by thin parts."""
    count = int(bodies.max()) + 1
    within = np.bincount(bodies[inside], minlength=count)
    share = within / np.maximum(np.bincount(bodies.ravel(), minlength=count), 1)
    piece_of = np.zeros(count, int)
    piece_of[bodies.ravel()] = pieces.ravel()
    in_piece = np.bincount(piece_of[1:], weights=within[1:], minlength=int(pieces.max()) + 1)
    main = piece_of == in_piece.argmax()
    is_item = np.where(main, share >= ITEM_SHARE, share >= OTHER_SHARE) | (within >= ITEM_SHARE * inside.sum())
    is_item[0] = False
    if within[is_item].sum() < NOTHING * inside.sum():
        is_item[:] = False
    return is_item[bodies]


def _grown(mask: np.ndarray, by: float) -> np.ndarray:
    return cv2.dilate(mask.astype(np.uint8), _disc(2 * by)).astype(bool)


def _nearer(mask: np.ndarray, others: np.ndarray) -> np.ndarray:
    """Where mask is at least as near as others: between two things, each keeps its own soft edge."""
    if not (mask.any() and others.any()):
        return np.ones(mask.shape, bool)
    to_mask, to_others = (cv2.distanceTransform((~m).astype(np.uint8), cv2.DIST_L2, 5) for m in (mask, others))
    return to_mask <= to_others


def _parts(alpha: np.ndarray, box: Box) -> _Parts:
    """On a small copy of the mask."""
    scale = min(1.0, WORK_SIDE / max(alpha.shape))
    small = cv2.resize(alpha, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else alpha
    solid = (small > 127).astype(np.uint8)
    inside = _inside(box, *solid.shape)
    thin = THIN * float(np.sqrt((solid.astype(bool) & inside).sum()))
    count, pieces = cv2.connectedComponents(solid, connectivity=8)
    body = cv2.morphologyEx(solid, cv2.MORPH_OPEN, _disc(thin))
    thick = body.astype(bool)
    thin_piece = np.bincount(pieces.ravel(), weights=body.ravel(), minlength=count) == 0
    body[thin_piece[pieces]] = solid[thin_piece[pieces]]  # the item itself can be thin: glasses, a cable
    joined = body | cv2.morphologyEx(solid, cv2.MORPH_OPEN, _disc(CABLE / THIN * thin))
    item = _chosen(cv2.connectedComponents(joined, connectivity=8)[1] * body, pieces, inside)

    room = _grown(item, thin)  # the item with its soft edge
    has_item = np.bincount(pieces[item], minlength=count) > 0
    bit = np.bincount(pieces.ravel(), minlength=count) < WORTH_SAYING * item.sum()
    close = np.bincount(pieces[~room], minlength=count) == 0
    hanging = (body > 0) & ~item & has_item[pieces]
    others = (solid > 0) & ~(has_item | bit & close)[pieces] | hanging
    room &= _nearer(item, others) & ~others
    apart = _grown(others & ~hanging, thin) & _nearer(others, (solid > 0) & ~others)  # not a handle close to it
    gone = (apart | _grown(hanging, thin)) & ~room
    crossing = (solid > 0) & has_item[pieces] & ~room & ~inside & ~gone
    ends = _leading_away(crossing, others)
    own = _grown(crossing & ~ends, thin / 2) & ~gone & ~ends  # with its soft edge
    cables, led_to = _leading_to(solid.astype(bool) & ~others & ~thick, thick & item, others, thin)
    keep = (room | own | (inside & ~gone)) & ~(_grown(cables, thin / 2) & _nearer(cables, thick & item))
    return _Parts(item, keep, others, cables, ends | hanging | cables | led_to)


def _leading_to(slim: np.ndarray, stays: np.ndarray, goes: np.ndarray, thin: float) -> tuple[np.ndarray, np.ndarray]:
    """The cables that hang on what stays at one place only and end at a thing that goes, and those things."""
    cables, led_to = np.zeros(slim.shape, bool), np.zeros(slim.shape, bool)
    if not goes.any() or not stays.any():
        return cables, led_to
    square = np.ones((3, 3), np.uint8)
    linked = cv2.dilate(slim.astype(np.uint8), square, iterations=GAP // 2)  # a cable is often broken in a cutout
    at_stays, at_goes = (cv2.dilate(m.astype(np.uint8), square, iterations=n).astype(bool)
                         for m, n in ((stays, 1), (goes, GAP - 1)))
    things = cv2.connectedComponents(goes.astype(np.uint8), connectivity=8)[1]
    things_near = cv2.dilate(things.astype(np.float32), square, iterations=GAP - 1)
    count, runs, boxes, _ = cv2.connectedComponentsWithStats(linked, connectivity=8)
    for number in range(1, count):
        left, top, width, height, _ = boxes[number]
        if left == 0 or top == 0 or left + width == slim.shape[1] or top + height == slim.shape[0]:
            continue  # it may lead out of the photo
        part = np.s_[top:top + height, left:left + width]
        run = runs[part] == number
        start, end = run & at_stays[part], run & at_goes[part]
        if not end.any() or cv2.connectedComponents(start.astype(np.uint8), connectivity=8)[0] != 2:
            continue
        line = np.pad((run & slim[part]).astype(np.uint8), 1)
        if 2 * cv2.distanceTransform(line, cv2.DIST_L2, 5).max() > max(3.0, CABLE / THIN * thin) + 1:
            continue
        steps = _steps(run, start)
        if steps.max() >= 2 * thin and steps[end].max() >= steps.max() - thin:
            cables[part] |= run & slim[part]
            led_to |= np.isin(things, np.unique(things_near[part][end]))
    return cables, led_to


def _steps(run: np.ndarray, start: np.ndarray) -> np.ndarray:
    """How far each pixel of run is from start, along run."""
    steps, reached, count = np.zeros(run.shape, int), start.copy(), 0
    while True:
        further = cv2.dilate(reached.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool) & run & ~reached
        if not further.any():
            return steps
        count += 1
        steps[further] = count
        reached |= further


def _leading_away(crossing: np.ndarray, others: np.ndarray) -> np.ndarray:
    """The thin parts outside the box that reach the photo's own edge or another thing."""
    count, parts = cv2.connectedComponents(crossing.astype(np.uint8), connectivity=8)
    stop = cv2.dilate(others.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    stop[[0, -1]] = stop[:, [0, -1]] = True
    away = np.zeros(count, bool)
    away[np.unique(parts[stop])] = True
    away[0] = False
    return away[parts]


def _sides(mask: np.ndarray, box: Box, near: float) -> list[str]:
    """The sides of the box that mask reaches, or crosses. Not where the box lies on the photo's own edge."""
    ys, xs = np.where(mask)
    if not len(xs):
        return []
    height, width = mask.shape
    x, y, w, h = box
    reached = (x > PHOTO_EDGE and xs.min() / width <= x + near * w,
               y > PHOTO_EDGE and ys.min() / height <= y + near * h,
               x + w < 1 - PHOTO_EDGE and (xs.max() + 1) / width >= x + w - near * w,
               y + h < 1 - PHOTO_EDGE and (ys.max() + 1) / height >= y + h - near * h)
    return [side for side, yes in zip(SIDES, reached) if yes]


def _alpha(cutout: Image.Image) -> np.ndarray:
    return np.asarray(cutout.getchannel("A"))


def _cut_out(picture: Image.Image, keep: np.ndarray) -> None:
    """Clears everything outside keep, the small copy's mask, in picture itself. In bands: a second picture of a
    large photo is more memory than the server may have free. Hidden pixels lose their colour too."""
    width, height = picture.size
    rows, columns = (cv2.resize(np.arange(small, dtype=np.float32)[None], (full, 1),
                                interpolation=cv2.INTER_NEAREST)[0].astype(int)
                     for small, full in zip(keep.shape, (height, width)))
    for top in range(0, height, BAND):
        band = np.array(picture.crop((0, top, width, min(top + BAND, height))))
        band[~keep[rows[top:top + BAND]][:, columns] | (band[..., 3] == 0)] = 0
        picture.paste(Image.fromarray(band), (0, top))


def apply_box(cutout: Image.Image, box: Box, in_place: bool = False) -> BoxResult:
    """cutout: the whole photo's, RGBA at full size. What stays keeps its exact pixels.
    in_place: changes cutout itself and returns it, which needs about half the memory. Otherwise it isn't changed."""
    parts = _parts(_alpha(cutout), box)
    image = cutout if in_place else cutout.copy()
    if not parts.item.any():
        return BoxResult(image, [], [], False, True)
    _cut_out(image, parts.keep)
    return BoxResult(image, _sides(parts.item, box, NEAR), _sides(parts.ends, box, 0),
                     bool(parts.others.sum() >= WORTH_SAYING * parts.item.sum() or parts.cables.any()), False)


def box_touches(cutout: Image.Image, box: Box) -> tuple[list[str], bool]:
    """touches and empty for a cutout the seller has changed by hand. Nothing is taken away."""
    item = _parts(_alpha(cutout), box).item
    return _sides(item, box, NEAR), not item.any()
