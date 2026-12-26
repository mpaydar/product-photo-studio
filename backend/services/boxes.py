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

import numpy as np
from PIL import Image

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


def _invalid(message: str) -> ApiError:
    return ApiError(422, "invalid_box", message)


def read_box(value: Any) -> Optional[Box]:
    """A box from a request, or 422 invalid_box. One around the whole photo is no box."""
    if not isinstance(value, dict) or set(value) != set(Box._fields):
        raise _invalid("The box needs x, y, w and h, and nothing else.")
    numbers = [value[k] for k in Box._fields]
    if any(isinstance(n, bool) or not isinstance(n, (int, float)) or not math.isfinite(n) for n in numbers):
        raise _invalid("The box's x, y, w and h must be numbers.")
    x, y, w, h = numbers
    if min(x, y) < -SLACK or x + w > 1 + SLACK or y + h > 1 + SLACK:
        raise _invalid("The box must be inside the photo: fractions from 0 to 1.")
    left, top, right, bottom = max(x, 0.0), max(y, 0.0), min(x + w, 1.0), min(y + h, 1.0)
    if min(right - left, bottom - top) < MIN_SIDE - 1e-9:
        raise _invalid(f"Each side of the box must be at least {MIN_SIDE} of the photo.")
    if left <= SLACK and top <= SLACK and right >= 1 - SLACK and bottom >= 1 - SLACK:
        return None
    # A box well inside is kept to the digit: the app compares it with what it sent
    return Box(float(left), float(top), float(w if left == x and right == x + w else right - left),
               float(h if top == y and bottom == y + h else bottom - top))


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


def _pixels(source: Path | bytes) -> np.ndarray:
    return np.array(load_image(io.BytesIO(source) if isinstance(source, bytes) else source).convert("RGBA"))


def _png(pixels: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(pixels).save(buf, format="PNG")
    return buf.getvalue()


CHANGED, BROUGHT_BACK = 128, 255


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

    def add(self, before: np.ndarray, after: np.ndarray, by_tap: bool, removed: Optional[np.ndarray] = None) -> None:
        """What changed from one cutout to the next. by_tap: what became visible was brought back on purpose, not an
        edge drawn better. removed: the whole area a tap or stroke took away, also where the box had hidden it."""
        a, b = before[..., 3], after[..., 3]
        changed = (before != after).any(axis=-1) & ((a > 0) | (b > 0))  # a see-through pixel has no colour to compare
        if removed is not None:
            changed |= removed
        self.pixels[changed] = after[changed]
        self.where[changed] = CHANGED
        if by_tap:
            self.where[changed & (a <= 127) & (b > 127)] = BROUGHT_BACK


def draw(root: int, whole: Path | bytes, box: Optional[Box], work: Optional[Work] = None) -> Boxed:
    """The whole cutout with the seller's work and this box."""
    from backend.services import item_box
    from backend.services.batch_work import _thumb

    pixels = _pixels(whole)
    if work is not None:
        theirs = work.where > 0
        pixels[theirs] = work.pixels[theirs]
    cutout = Image.fromarray(pixels, "RGBA")
    if box is None:
        return Boxed(None, root, work, _png(pixels), _thumb(cutout))
    made = item_box.apply_box(cutout, box)
    result = made.image
    if work is not None and (work.where == BROUGHT_BACK).any():
        back = work.where == BROUGHT_BACK
        shown = np.array(result)
        shown[back] = pixels[back]
        result = Image.fromarray(shown, "RGBA")
    buf = io.BytesIO()
    result.save(buf, format="PNG")
    return Boxed(box, root, work, buf.getvalue(), _thumb(result), list(made.touches), list(made.cut),
                 bool(made.left_out), bool(made.empty))


def first_work(whole: Path, current: Path, by_tap: bool) -> Optional[Work]:
    """What the seller changed before the photo had its first box."""
    before, after = _pixels(whole), _pixels(current)
    if before.shape != after.shape:
        return None
    work = Work.none((before.shape[1], before.shape[0]))
    work.add(before, after, by_tap)
    return work


def after_change(root: int, before: Path, data: bytes, box: Optional[Box], cut: list[str], left_out: bool,
                 work: Optional[Work], by_tap: bool, removed: Optional[np.ndarray]) -> Boxed:
    """The same box around a cutout the seller changed with a tap or the edge brush."""
    from backend.services import item_box

    old, new = _pixels(before), _pixels(data)
    work = work or Work.none((new.shape[1], new.shape[0]))
    work.add(old, new, by_tap, removed)
    touches, empty = item_box.box_touches(Image.fromarray(new, "RGBA"), box) if box else ([], False)
    return Boxed(box, root, work, touches=list(touches), cut=cut, left_out=left_out, empty=bool(empty))
