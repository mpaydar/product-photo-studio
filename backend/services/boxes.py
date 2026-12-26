"""The box: the part of a photo that holds the item. What is outside it isn't part of the item. See docs/images-api.md.

What a box does to a cutout is item_box.py. This is the rest: reading a box, and moving it without losing the
seller's own work. Every box is made from the whole cutout, which is kept as a version of its own.
"""
import io
import json
import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, NamedTuple, Optional

import cv2
import numpy as np
from PIL import ExifTags, Image

from backend.errors import ApiError
from backend.services.image_io import load_image

MIN_SIDE = 0.05
SLACK = 0.001  # a camera's rounding; more over the edge than this is a mistake


class Box(NamedTuple):
    """Fractions of the upright photo, from its top left."""
    x: float
    y: float
    w: float
    h: float

    def json(self) -> dict[str, float]:
        return self._asdict()


@dataclass
class Boxed:
    """A cutout with its box applied. box None: the whole photo, after a box was removed."""
    box: Optional[Box]
    root: int  # the version with the whole cutout
    work: Optional["Work"] = None
    data: bytes = b""
    thumb: bytes = b""
    touches: list[str] = field(default_factory=list)  # sides the item reaches: it was kept whole there
    cut: list[str] = field(default_factory=list)  # sides where something thin, such as a cable, was cut off
    left_out: bool = False  # a separate piece beside the item was left out
    empty: bool = False  # nothing was found in the box: the whole cutout stays
    work_of: Optional[int] = None  # the version this same work is stored with already
    failed: bool = False  # `box` is the one wanted, but couldn't be put on: shown whole, or with the box from before


def _invalid(message: str) -> ApiError:
    return ApiError(422, "invalid_box", message)


def read_box(value: Any) -> Optional[Box]:
    """A box from a request, or 422 invalid_box. One around the whole photo is no box."""
    if not isinstance(value, dict) or set(value) != set(Box._fields):
        raise _invalid("The box needs x, y, w and h, and nothing else.")
    numbers = [value[k] for k in Box._fields]
    try:
        x, y, w, h = (math.nan if isinstance(n, (bool, str)) else float(n) for n in numbers)
    except (OverflowError, TypeError, ValueError):  # a whole number too large for a float; null, a list
        x = y = w = h = math.nan
    if not all(math.isfinite(n) for n in (x, y, w, h)):
        raise _invalid("The box's x, y, w and h must be numbers.")
    if min(x, y) < -SLACK or x + w > 1 + SLACK or y + h > 1 + SLACK:
        raise _invalid("The box must be inside the photo: fractions from 0 to 1.")
    left, top, right, bottom = max(x, 0.0), max(y, 0.0), min(x + w, 1.0), min(y + h, 1.0)
    if min(right - left, bottom - top) < MIN_SIDE - 1e-9:
        raise _invalid(f"Each side of the box must be at least {MIN_SIDE} of the photo.")
    if left <= SLACK and top <= SLACK and right >= 1 - SLACK and bottom >= 1 - SLACK:
        return None
    # A box well inside is kept to the digit: the app compares it with what it sent
    return Box(left, top, w if left == x and right == x + w else right - left,
               h if top == y and bottom == y + h else bottom - top)


def read_box_text(text: Optional[str], files: int = 1) -> tuple[Optional[Box], Optional[dict]]:
    """An upload's form field: JSON. The box, and what was wrong with it: a bad box never costs the seller the photo,
    which is then saved without one."""
    if text is None:
        return None, None
    try:
        if files != 1:
            raise _invalid("A box is for one file at a time.")
        try:
            value = json.loads(text)
        except (ValueError, RecursionError):
            raise _invalid("The box isn't valid JSON.") from None
        return read_box(value), None
    except ApiError as exc:
        return None, {"code": exc.code, "message": exc.detail}


def _own_picture(source: Path | bytes) -> Image.Image:
    """A cutout to change in place. The app's own files need none of load_image's copies, each 100 MB at 25 MP."""
    file = io.BytesIO(source) if isinstance(source, bytes) else source
    img = Image.open(file)
    if img.mode != "RGBA" or "icc_profile" in img.info or img.getexif().get(ExifTags.Base.Orientation, 1) != 1:
        img.close()
        img = load_image(io.BytesIO(source) if isinstance(source, bytes) else source).convert("RGBA")
    img.load()
    img.info = {}  # nothing of it is written into the new file
    return img


def _put(img: Image.Image, pixels: np.ndarray, where: np.ndarray) -> None:
    """img gets these pixels where `where` is set, band by band, in place."""
    for top in range(0, img.height, BAND):
        chosen = where[top:top + BAND]
        if chosen.any():
            band = np.array(img.crop((0, top, img.width, top + len(chosen))))
            band[chosen] = pixels[top:top + BAND][chosen]
            img.paste(Image.fromarray(band), (0, top))


def _png(pixels: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(pixels).save(buf, format="PNG")
    return buf.getvalue()


CHANGED, BROUGHT_BACK = 128, 255
BAND = 64  # rows of a full-size picture changed at a time


@dataclass
class Work:
    """The seller's own changes to a cutout: each pixel they set, as they made it. Kept apart from the picture, as the
    picture shows only what the box leaves: work outside it would be forgotten when the box moves away and back."""
    pixels: np.ndarray  # RGBA, the photo's size
    where: np.ndarray  # 0, CHANGED or BROUGHT_BACK (it stays also outside the box)

    def pack(self) -> Optional[tuple[int, int, bytes, bytes]]:
        """Only the part with changes, as PNGs; None without any."""
        ys, xs = np.nonzero(self.where.any(axis=1))[0], np.nonzero(self.where.any(axis=0))[0]
        if not len(xs):
            return None
        part = np.s_[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1]
        pixels = self.pixels[part].copy()
        pixels[self.where[part] == 0] = 0
        return int(xs[0]), int(ys[0]), _png(pixels), _png(self.where[part])

    @staticmethod
    def unpack(size: tuple[int, int], left: int, top: int, pixels: bytes, where: bytes) -> "Work":
        work = Work.none(size)
        mask = np.array(Image.open(io.BytesIO(where)))
        part = np.s_[top:top + mask.shape[0], left:left + mask.shape[1]]
        work.pixels[part], work.where[part] = np.array(Image.open(io.BytesIO(pixels))), mask
        return work

    @staticmethod
    def none(size: tuple[int, int]) -> "Work":
        return Work(np.zeros((size[1], size[0], 4), np.uint8), np.zeros((size[1], size[0]), np.uint8))

    def add(self, before: Image.Image, after: Image.Image, by_tap: bool, removed: Optional[np.ndarray] = None) -> None:
        """What changed from one cutout to the next. by_tap: what became visible was brought back on purpose, not an
        edge drawn better. removed: the whole area a tap or stroke took away, also where the box had hidden it."""
        for top in range(0, before.height, BAND):  # a whole picture as an array would take two more copies
            rows = np.s_[top:top + BAND]
            part = (0, top, before.width, min(top + BAND, before.height))
            old, new, where = np.asarray(before.crop(part)), np.asarray(after.crop(part)), self.where[rows]
            a, b = old[..., 3], new[..., 3]
            changed = (old != new).any(axis=-1) & ((a > 0) | (b > 0))  # a see-through pixel has no colour to compare
            if removed is not None:
                changed |= removed[rows]
            self.pixels[rows][changed] = new[changed]
            where[changed] = CHANGED
            if by_tap:
                where[changed & (a <= 127) & (b > 127)] = BROUGHT_BACK


def _still_out(whole: np.ndarray, shown: np.ndarray, box: Box, cut: list[str],
               left_out: bool) -> tuple[list[str], bool]:
    """What the box took away, after the seller brought something back: only what is still missing is reported.
    Both are the alpha only. whole: with the seller's work. item_box says which parts the box takes away from it, and why."""
    from backend.services import item_box

    if not cut and not left_out:
        return cut, left_out
    parts = item_box._parts(whole, box)
    size = parts.item.shape[::-1]  # its small copy
    visible = cv2.resize(shown, size, interpolation=cv2.INTER_AREA) > 127
    missing = (cv2.resize(whole, size, interpolation=cv2.INTER_AREA) > 127) & ~visible
    things = (parts.others & missing).sum() >= item_box.WORTH_SAYING * parts.item.sum()
    left_out = left_out and bool(things or _not_back(parts.cables, missing).any())
    sides = item_box._sides(_not_back(parts.ends, missing), box, 0)
    return [side for side in cut if side in sides], left_out


def _not_back(parts: np.ndarray, missing: np.ndarray) -> np.ndarray:
    """What is missing of these parts, without the thin rim a brush can leave of one that is back."""
    count, pieces = cv2.connectedComponents(parts.astype(np.uint8), connectivity=8)
    gone = np.bincount(pieces[missing], minlength=count) >= 0.1 * np.bincount(pieces.ravel(), minlength=count)
    gone[0] = False
    return gone[pieces] & missing


def draw(root: int, whole: Path | bytes, box: Optional[Box], work: Optional[Work] = None) -> Boxed:
    """The whole cutout with the seller's work and this box."""
    from backend.services import item_box
    from backend.services.batch_work import _thumb

    img = _own_picture(whole)  # the one full-size picture here: everything changes it in place
    if work is not None:
        _put(img, work.pixels, work.where > 0)
    touches, cut, left_out, empty = [], [], False, False
    if box is not None:
        back = work.where == BROUGHT_BACK if work is not None else None
        before = np.array(img.getchannel("A")) if back is not None and back.any() else None
        made = item_box.apply_box(img, box, in_place=True)
        img, touches, cut = made.image, list(made.touches), list(made.cut)
        left_out, empty = bool(made.left_out), bool(made.empty)
        if before is not None:
            _put(img, work.pixels, back)
            cut, left_out = _still_out(before, np.array(img.getchannel("A")), box, cut, left_out)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return Boxed(box, root, work, buf.getvalue(), _thumb(img, in_place=True), touches, cut, left_out, empty)


def first_work(whole: Path, current: Path, by_tap: bool) -> Optional[Work]:
    """What the seller changed before the photo had its first box."""
    before, after = _own_picture(whole), _own_picture(current)
    if before.size != after.size:
        return None
    work = Work.none(before.size)
    work.add(before, after, by_tap)
    return work


def grown_work(work: Optional[Work], before: Path | bytes, after: Path | bytes, by_tap: bool,
               removed: Optional[np.ndarray] = None) -> Work:
    """The work, with what changed from one cutout to the next."""
    old, new = _own_picture(before), _own_picture(after)
    work = work or Work.none(new.size)
    if old.size == new.size:
        work.add(old, new, by_tap, removed)
    return work


def after_change(root: int, whole: Path, before: Path, data: bytes, box: Optional[Box], cut: list[str], left_out: bool,
                 work: Optional[Work], by_tap: bool, removed: Optional[np.ndarray]) -> Boxed:
    """The same box around a cutout the seller changed with a tap or the edge brush."""
    from backend.services import item_box

    work = grown_work(work, before, data, by_tap, removed)
    touches, empty = [], False
    if box:
        picture = _own_picture(data)
        touches, empty = item_box.box_touches(picture, box)
        if cut or left_out:
            new = np.array(picture.getchannel("A"))
            del picture
            everything = np.array(_own_picture(whole).getchannel("A"))
            theirs = work.where > 0
            everything[theirs] = work.pixels[..., 3][theirs]
            cut, left_out = _still_out(everything, new, box, cut, left_out)
    return Boxed(box, root, work, touches=list(touches), cut=cut, left_out=left_out, empty=bool(empty))
