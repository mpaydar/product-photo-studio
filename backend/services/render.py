"""Draws an edit state at full size. The browser's side is frontend/src/editor/geometry.ts and render.ts.

Both are checked against the same cases (tests/render_cases.json).
"""
import io
import math
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import NamedTuple, Optional

import cv2
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

from backend.errors import ApiError
from backend.limits import MAX_SIDE
from backend.services.edit_state import Adjust, Cover, EditState, Gradient, Picture, PlainColour, Shadow, Stroke, Text
from backend.services.image_io import flatten, load_image, save_plain

FONTS = Path(__file__).parents[1] / "assets" / "fonts"
FONT_ASCENT, FONT_DESCENT = 1984 / 2048, 494 / 2048
LINE_HEIGHT = 1.2
VISIBLE_ALPHA = 20
# The product's box is found on a small copy, as in the browser, so specks don't count in one and not the other
BOX_SCAN_SIDE = 1024
# Soft shadows are blurred at a size where the blur is this wide. More pixels would not be visible
SHADOW_SIGMA = 8.0

Size = tuple[int, int]


class Rect(NamedTuple):
    x: float
    y: float
    width: float
    height: float


@dataclass
class Sources:
    """Files an edit is drawn from."""
    photo: Path  # the cutout, or the photo with its background
    original: Optional[Path] = None  # for restore strokes
    background: Optional[Path] = None


def _round(value: float) -> int:
    return math.floor(value + 0.5)  # as in JavaScript


def _whole(width: float, height: float) -> Size:
    return max(1, _round(width)), max(1, _round(height))


def output_size(state: EditState, cropped: Size, longest_side: Optional[int] = None) -> Size:
    width, height = (state.output.width, state.output.height) if state.output else cropped
    if longest_side:
        scale = longest_side / max(width, height)
    else:
        scale = min(1.0, MAX_SIDE / max(width, height))
    return _whole(width * scale, height * scale)


def render(state: EditState, sources: Sources, longest_side: Optional[int] = None) -> Image.Image:
    """RGBA. longest_side draws the same picture at another size."""
    check_texts(state.texts)
    photo, crop, cropped = _prepare(state, sources)
    out = output_size(state, cropped, longest_side)
    place = _place(state, photo, crop, cropped, out)

    canvas = _background(state, out, sources.background)
    if state.shadow and state.source.removeBackground:
        canvas.alpha_composite(_shadow(state.shadow, photo.getchannel("A"), crop, place, out))
    subject = _view(photo, crop, place, Rect(0, 0, *out), out)
    canvas.alpha_composite(_toned(subject, state))
    _draw_covers(canvas, state, photo.size, crop, place)
    for text in state.texts:
        _draw_text(canvas, text)
    return canvas


def _prepare(state: EditState, sources: Sources) -> tuple[Image.Image, Rect, Size]:
    """The photo brushed and turned, and its crop in its pixels."""
    photo = load_image(sources.photo).convert("RGBA")
    if state.strokes:
        photo = _brush(photo, state.strokes, sources.original)
    if state.orient.rotate:
        turn = {90: Image.Transpose.ROTATE_270, 180: Image.Transpose.ROTATE_180, 270: Image.Transpose.ROTATE_90}
        photo = photo.transpose(turn[state.orient.rotate])  # Pillow turns counterclockwise
    if state.orient.flip:
        photo = photo.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    width, height = photo.size
    crop = Rect(state.crop.x * width, state.crop.y * height, state.crop.width * width, state.crop.height * height)
    return photo, crop, _whole(crop.width, crop.height)


# --- collages


LABEL_STYLES = {"plain": ((255, 255, 255), (20, 22, 26), 0.25), "highlight": ((198, 40, 40), (255, 255, 255), 0.5)}
LABEL_SUPERSAMPLE = 4


def frame_pixels(frame, out: Size) -> tuple[int, int, int, int]:
    """Each edge rounded on its own, so neighbours never leave a gap."""
    return (_round(frame.x * out[0]), _round(frame.y * out[1]),
            _round((frame.x + frame.width) * out[0]), _round((frame.y + frame.height) * out[1]))


def render_picture(picture, sources: dict[str, Sources], background: Optional[Path] = None) -> Image.Image:
    """A collage, RGBA. `sources` gives each layer's files by layer id. Photos are loaded one at a time."""
    check_texts(picture.texts)
    for layer in picture.layers:
        if layer.label:
            check_texts([Text(id="label", text=layer.label.text, lines=layer.label.lines, bold=True)])
    out = (picture.output.width, picture.output.height)
    canvas = _background(picture, out, background)
    for layer in picture.layers:
        _draw_layer(canvas, picture, layer, sources[layer.id])
    for layer in picture.layers:
        if layer.label:
            _draw_label(canvas, layer.label, picture.labels.style)
    for text in picture.texts:
        _draw_text(canvas, text)
    return canvas


def _draw_layer(canvas: Image.Image, picture, layer, sources: Sources) -> None:
    frame = frame_pixels(layer.frame, canvas.size)
    if frame[2] <= frame[0] or frame[3] <= frame[1]:
        return
    inside = frame[0] >= 0 and frame[1] >= 0 and frame[2] <= canvas.width and frame[3] <= canvas.height
    if not layer.rotate or inside:
        _draw_layer_on(canvas, picture, layer, sources, frame, min(canvas.size))
        return
    # A turned group item hanging off the edge: parts outside the collage can turn into it. Drawn on a larger
    # image that holds every pixel that can land in the collage, bounded by the collage's own size.
    source = _turned_back(canvas.size, frame, layer.rotate)
    if layer.clip:
        source = _intersect(source, Rect(frame[0], frame[1], frame[2] - frame[0], frame[3] - frame[1]))
    if source is None:  # nothing of it can turn into sight
        return
    x0, y0 = math.floor(min(0, source.x)), math.floor(min(0, source.y))
    x1 = math.ceil(max(canvas.width, source.x + source.width))
    y1 = math.ceil(max(canvas.height, source.y + source.height))
    work = Image.new("RGBA", (x1 - x0, y1 - y0))
    shifted = (frame[0] - x0, frame[1] - y0, frame[2] - x0, frame[3] - y0)
    _draw_layer_on(work, picture, layer, sources, shifted, min(canvas.size))
    canvas.alpha_composite(work.crop((-x0, -y0, -x0 + canvas.width, -y0 + canvas.height)))


def _intersect(a: Optional[Rect], b: Rect) -> Optional[Rect]:
    if a is None:
        return None
    left, top = max(a.x, b.x), max(a.y, b.y)
    right, bottom = min(a.x + a.width, b.x + b.width), min(a.y + a.height, b.y + b.height)
    return Rect(left, top, right - left, bottom - top) if right > left and bottom > top else None


def _turned_back(size: Size, frame: tuple[int, int, int, int], degrees: float) -> Rect:
    """Where the pixels that land in the collage after turning come from: the collage turned back about the
    frame's centre, with a margin for the resampling."""
    cx, cy = (frame[0] + frame[2]) / 2, (frame[1] + frame[3]) / 2
    a = math.radians(-degrees)
    xs, ys = [], []
    for x, y in ((0, 0), (size[0], 0), (0, size[1]), size):
        xs.append(cx + (x - cx) * math.cos(a) - (y - cy) * math.sin(a))
        ys.append(cy + (x - cx) * math.sin(a) + (y - cy) * math.cos(a))
    return Rect(min(xs) - 3, min(ys) - 3, max(xs) - min(xs) + 6, max(ys) - min(ys) + 6)


def _draw_layer_on(canvas: Image.Image, picture, layer, sources: Sources, frame: tuple[int, int, int, int],
                   collage_side: int) -> None:
    """`frame` in the canvas's pixels; it may reach outside it (group items). Only what the canvas shows is
    drawn, so a frame far larger than the collage needs no more memory."""
    state = layer.edit
    left, top, right, bottom = frame
    size = (right - left, bottom - top)
    # Everything of a clipped layer is drawn on an image of the frame; otherwise on one of the whole collage
    whole = Rect(0, 0, *canvas.size)
    region = _intersect(whole, Rect(left, top, *size)) if layer.clip else whole
    if region is None:
        return
    photo, crop, cropped = _prepare(state, sources)
    local = _place(state, photo, crop, cropped, size)
    place = Rect(local.x + left - region.x, local.y + top - region.y, local.width, local.height)
    out = (int(region.width), int(region.height))
    drawn = Image.new("RGBA", out)
    seen = _intersect(region, Rect(left, top, *size))  # the part of the frame's own background that shows
    if seen is not None and state.background.kind != "transparent":
        view = Rect(seen.x - left, seen.y - top, seen.width, seen.height)
        drawn.paste(_background(state, size, sources.background, view),
                    (int(seen.x - region.x), int(seen.y - region.y)))
    transparent = state.background.kind == "transparent"
    if layer.rotate:
        _draw_turned(canvas, picture, layer, state, photo, crop, place, region, drawn, frame, collage_side)
        return
    if picture.shadow and layer.is_cutout and transparent:
        drawn.alpha_composite(_shadow(picture.shadow, photo.getchannel("A"), crop, place, out, collage_side))
    elif state.shadow and layer.is_cutout:
        drawn.alpha_composite(_shadow(state.shadow, photo.getchannel("A"), crop, place, out, min(size)))
    subject, turned = _view(photo, crop, place, Rect(0, 0, *out), out), photo.size
    del photo  # one photo in memory at a time
    drawn.alpha_composite(_toned(subject, state))
    _draw_covers(drawn, state, turned, crop, place)
    canvas.alpha_composite(drawn, (int(region.x), int(region.y)))


def _turn(img: Image.Image, degrees: float, centre: tuple[float, float]) -> Image.Image:
    """Clockwise on screen, about a point. Premultiplied, so edges don't darken."""
    return img.convert("RGBa").rotate(-degrees, Image.Resampling.BICUBIC, center=centre).convert("RGBA")


def _draw_turned(canvas: Image.Image, picture, layer, state, photo: Image.Image, crop: Rect, place: Rect, region: Rect,
                 drawn: Image.Image, frame: tuple[int, int, int, int], collage_side: int) -> None:
    """A group item turned about its frame's centre: drawn as usual, then turned, then its shadow cast below it,
    in the collage's directions (one light)."""
    left, top, right, bottom = frame
    centre = ((left + right) / 2, (top + bottom) / 2)
    out = (int(region.width), int(region.height))
    subject, turned = _view(photo, crop, place, Rect(0, 0, *out), out), photo.size
    del photo
    drawn.alpha_composite(_toned(subject, state))
    _draw_covers(drawn, state, turned, crop, place)
    whole = Image.new("RGBA", canvas.size)
    whole.alpha_composite(drawn, (int(region.x), int(region.y)))
    whole = _turn(whole, layer.rotate, centre)
    shadow = picture.shadow if picture.shadow and state.background.kind == "transparent" else state.shadow
    if shadow and layer.is_cutout:
        item = Image.new("L", canvas.size)
        item.paste(subject.getchannel("A"), (int(region.x), int(region.y)))
        item = item.rotate(-layer.rotate, Image.Resampling.BICUBIC, center=centre)
        side = collage_side if shadow is picture.shadow else min(right - left, bottom - top)
        whole_rect = Rect(0, 0, *canvas.size)
        cast = _shadow(shadow, item, whole_rect, whole_rect, canvas.size, side)
        if layer.clip:  # cut at the turned frame, as an unturned frame cuts it
            inside = Image.new("L", canvas.size)
            inside.paste(255, frame)
            inside = inside.rotate(-layer.rotate, Image.Resampling.BICUBIC, center=centre)
            cast.putalpha(ImageChops.multiply(cast.getchannel("A"), inside))
        canvas.alpha_composite(cast)
    canvas.alpha_composite(whole)


def _draw_label(canvas: Image.Image, label, style: str) -> None:
    fill, ink, radius = LABEL_STYLES[style]
    width, height = canvas.size
    left, top, right, bottom = frame_pixels(label.box, canvas.size)
    if right <= left or bottom <= top:
        return
    # A rounded box, smoothed by drawing it larger and scaling it down
    k = LABEL_SUPERSAMPLE
    mask = Image.new("L", ((right - left) * k, (bottom - top) * k))
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, mask.width - 1, mask.height - 1),
                                           radius=radius * label.box.height * height * k, fill=255)
    box = Image.new("RGBA", (right - left, bottom - top), (*fill, 0))
    box.putalpha(mask.resize(box.size, Image.Resampling.BOX))
    canvas.alpha_composite(box, (left, top))
    size = label.size * height
    middle = (label.box.y + label.box.height / 2) * height
    baseline = middle + size * (FONT_ASCENT - FONT_DESCENT) / 2
    centre = (label.box.x + label.box.width / 2) * width
    first, last = max(0, math.floor(baseline - size * 1.5)), min(height, math.ceil(baseline + size))
    if first >= last or not label.lines[0].strip():
        return
    text_mask = Image.new("L", (width, last - first))
    ImageDraw.Draw(text_mask).text((centre, baseline - first), label.lines[0], fill=255, font=_font(True, size),
                                   anchor="ms")
    layer = Image.new("RGBA", text_mask.size, (*ink, 0))
    layer.putalpha(text_mask)
    canvas.alpha_composite(layer, (0, first))


def encode(img: Image.Image, fmt: str, quality: int) -> tuple[bytes, str]:
    """Returns the file and its media type. JPG has no transparency, so it gets a white background."""
    buf = io.BytesIO()
    if fmt == "jpg":
        save_plain(flatten(img), buf, "JPEG", quality=quality)
        return buf.getvalue(), "image/jpeg"
    if img.getextrema()[3][0] == 255:
        img = img.convert("RGB")
    if fmt == "webp":
        save_plain(img, buf, "WEBP", quality=quality)
        return buf.getvalue(), "image/webp"
    save_plain(img, buf, "PNG")
    return buf.getvalue(), "image/png"


# --- placing


def _place(state: EditState, photo: Image.Image, crop: Rect, cropped: Size, out: Size) -> Rect:
    """Where the cropped photo goes, in output pixels."""
    subject = state.subject
    if subject.mode == "manual":
        scale = min(out[0] / cropped[0], out[1] / cropped[1]) * subject.scale
        width, height = cropped[0] * scale, cropped[1] * scale
        return Rect(out[0] * subject.x - width / 2, out[1] * subject.y - height / 2, width, height)
    box = Rect(0, 0, 1, 1)
    if state.source.removeBackground:
        box = _visible_box(photo.getchannel("A"), crop, cropped) or box
    padding = subject.padding * min(out)
    scale = min((out[0] - 2 * padding) / (box.width * cropped[0]), (out[1] - 2 * padding) / (box.height * cropped[1]))
    width, height = cropped[0] * scale, cropped[1] * scale
    return Rect(out[0] / 2 - (box.x + box.width / 2) * width, out[1] / 2 - (box.y + box.height / 2) * height,
                width, height)


def _visible_box(alpha: Image.Image, crop: Rect, cropped: Size) -> Optional[Rect]:
    scale = min(1.0, BOX_SCAN_SIDE / max(cropped))
    size = _whole(cropped[0] * scale, cropped[1] * scale)
    small = _view(alpha, crop, Rect(0, 0, *size), Rect(0, 0, *size), size)
    box = small.point(lambda a: 255 if a > VISIBLE_ALPHA else 0).getbbox()
    if box is None:
        return None
    left, top, right, bottom = box
    return Rect(left / size[0], top / size[1], (right - left) / size[0], (bottom - top) / size[1])


def _view(img: Image.Image, crop: Rect, place: Rect, view: Rect, size: Size) -> Image.Image:
    """What is seen through `view` when the crop is drawn at `place`, as an image of `size` pixels.

    Only the visible part is scaled, so a product placed far larger than the output needs no more memory.
    """
    result = Image.new(img.mode, size)
    spans, box = [], []
    for start, length, origin, extent, pixels, view_start, view_length in (
        (place.x, place.width, crop.x, crop.width, size[0], view.x, view.width),
        (place.y, place.height, crop.y, crop.height, size[1], view.y, view.height),
    ):
        ratio = pixels / view_length
        start, length = (start - view_start) * ratio, length * ratio
        first, last = max(0, _round(start)), min(pixels, max(_round(start + length), _round(start) + 1))
        if first >= last:
            return result  # out of sight
        spans.append((first, last))
        box.append([min(max(origin + (edge - start) / length * extent, origin), origin + extent) for edge in (first, last)])
    (left, right), (top, bottom) = spans
    (x0, x1), (y0, y1) = box
    target = (right - left, bottom - top)
    # Rounding errors must not push the box outside the image, nor blur an unscaled photo
    source = (max(0, round(x0, 6)), max(0, round(y0, 6)), min(img.width, round(x1, 6)), min(img.height, round(y1, 6)))
    if source[2] <= source[0] or source[3] <= source[1]:
        return result
    shrinking = target[0] < source[2] - source[0]
    method = Image.Resampling.LANCZOS if shrinking else Image.Resampling.BICUBIC
    result.paste(img.resize(target, method, box=source), (left, top))
    return result


# --- layers


def _rgb(colour: str) -> tuple[int, int, int]:
    return int(colour[1:3], 16), int(colour[3:5], 16), int(colour[5:7], 16)


def _background(state, out: Size, picture: Optional[Path], view: Optional[Rect] = None) -> Image.Image:
    """The background of an image of `out` pixels; with `view`, only that part of it (whole pixels)."""
    view = view or Rect(0, 0, *out)
    shown = (int(view.width), int(view.height))
    background = state.background
    if isinstance(background, PlainColour):
        return Image.new("RGBA", shown, (*_rgb(background.color), 255))
    if isinstance(background, Gradient):
        return _gradient(background, out, view)
    if isinstance(background, Picture):
        if picture is None:
            raise FileNotFoundError("background")
        img = load_image(picture).convert("RGBA")
        scale = max(out[0] / img.width, out[1] / img.height)
        width, height = img.width * scale, img.height * scale
        place = Rect((out[0] - width) / 2, (out[1] - height) / 2, width, height)
        return _view(img, Rect(0, 0, *img.size), place, view, shown)
    return Image.new("RGBA", shown)


def _gradient(gradient: Gradient, out: Size, view: Optional[Rect] = None) -> Image.Image:
    width, height = out
    vx, vy, vw, vh = (int(v) for v in (view or Rect(0, 0, *out)))
    angle = math.radians(gradient.angle)
    dx, dy = math.sin(angle), -math.cos(angle)
    length = abs(width * dx) + abs(height * dy)
    start, end = np.array(_rgb(gradient.start), np.float32), np.array(_rgb(gradient.end), np.float32)
    across = (np.arange(vx, vx + vw, dtype=np.float32) + 0.5 - width / 2) * dx
    pixels = np.full((vh, vw, 4), 255, np.uint8)
    for row, y in enumerate(range(vy, vy + vh)):
        t = np.clip((across + (y + 0.5 - height / 2) * dy) / length + 0.5, 0, 1)
        pixels[row, :, :3] = start + (end - start) * t[:, None] + 0.5
    return Image.fromarray(pixels)


def _shadow(shadow: Shadow, alpha: Image.Image, crop: Rect, place: Rect, out: Size,
            side: Optional[float] = None) -> Image.Image:
    """`side` is what lengths are measured from: the output's shorter side, or a collage's."""
    side = side or min(out)
    sigma = shadow.blur * side
    shrink = max(1.0, sigma / SHADOW_SIGMA)
    margin = math.ceil(3 * sigma / shrink) * shrink
    # The shadow can come from a part of the product that is outside the picture
    view = Rect(-shadow.offsetX * side - margin, -shadow.offsetY * side - margin,
                out[0] + 2 * margin, out[1] + 2 * margin)
    size = _whole(view.width / shrink, view.height / shrink)
    soft = _view(alpha, crop, place, view, size)
    if sigma > 0:
        soft = soft.filter(ImageFilter.GaussianBlur(sigma / shrink))
    if margin:
        sx, sy = size[0] / view.width, size[1] / view.height
        box = (margin * sx, margin * sy, (margin + out[0]) * sx, (margin + out[1]) * sy)
        soft = soft.resize(out, Image.Resampling.BICUBIC, box=box)
    layer = Image.new("RGBA", out)
    layer.putalpha(soft.point([_round(a * shadow.opacity) for a in range(256)]))
    return layer


def _cover_box(state: EditState, turned: Size, crop: Rect, place: Rect, cover: Cover) -> tuple[int, int, int, int]:
    """A cover in output pixels: widened to whole pixels, so no part of what it hides shows at its edges."""
    width, height = turned
    unturned = (height, width) if state.orient.rotate in (90, 270) else (width, height)
    corners = []
    for u, v in ((cover.x, cover.y), (cover.x + cover.width, cover.y + cover.height)):
        x, y = u * unturned[0], v * unturned[1]
        x, y = {0: (x, y), 90: (unturned[1] - y, x), 180: (unturned[0] - x, unturned[1] - y),
                270: (y, unturned[0] - x)}[state.orient.rotate]
        if state.orient.flip:
            x = width - x
        x, y = min(max(x, 0), width), min(max(y, 0), height)  # cut at the photo's edge
        corners.append((place.x + (x - crop.x) * place.width / crop.width,
                        place.y + (y - crop.y) * place.height / crop.height))
    (x0, y0), (x1, y1) = corners
    return (math.floor(min(x0, x1)), math.floor(min(y0, y1)), math.ceil(max(x0, x1)), math.ceil(max(y0, y1)))


def _draw_covers(canvas: Image.Image, state: EditState, turned: Size, crop: Rect, place: Rect) -> None:
    """Solid, over the cutout's transparent parts too, and only where the photo is seen."""
    if not state.covers:
        return
    seen = (math.floor(max(place.x, 0)), math.floor(max(place.y, 0)),
            math.ceil(min(place.x + place.width, canvas.width)), math.ceil(min(place.y + place.height, canvas.height)))
    draw = ImageDraw.Draw(canvas)
    unturned_height = turned[0] if state.orient.rotate in (90, 270) else turned[1]
    scale = place.height / crop.height if state.orient.rotate in (0, 180) else place.width / crop.width
    for cover in state.covers:
        left, top, right, bottom = _cover_box(state, turned, crop, place, cover)
        left, top, right, bottom = max(left, seen[0]), max(top, seen[1]), min(right, seen[2]), min(bottom, seen[3])
        if left < right and top < bottom:
            if cover.style == "mosaic":
                line = (cover.line or MOSAIC_DEFAULT_LINE) * unturned_height * scale
                _mosaic(canvas, (left, top, right, bottom), max(MOSAIC_MIN_BLOCK, round(line)))
            else:
                draw.rectangle((left, top, right - 1, bottom - 1), fill=(*_rgb(cover.color), 255))


MOSAIC_MIN_BLOCK = 8  # px at the output size
MOSAIC_DEFAULT_LINE = 0.02  # of the photo's height, when the cover doesn't say how tall its text is


def _mosaic(canvas: Image.Image, box: tuple[int, int, int, int], block: int) -> None:
    """Averages square blocks at least a text line tall, which is many-to-one: each block mixes whole letters, so
    nothing is left to undo. Then a blur of half a block hides the block edges that known-font attacks need.
    Opaque, like a solid cover, so what it hides can't show through a transparent background."""
    left, top, right, bottom = box
    region = np.asarray(canvas.crop(box).convert("RGBA"), np.float32)
    h, w = region.shape[:2]
    a = region[..., 3:] / 255
    rgb = region[..., :3] * a + 255 * (1 - a)  # on white where the photo is see-through
    small = cv2.resize(rgb, (max(1, round(w / block)), max(1, round(h / block))), interpolation=cv2.INTER_AREA)
    blocks = cv2.resize(small, (w, h), interpolation=cv2.INTER_NEAREST)
    out = cv2.GaussianBlur(blocks, (0, 0), block / 2, borderType=cv2.BORDER_REPLICATE)
    pixels = np.dstack([np.clip(out + 0.5, 0, 255), np.full((h, w, 1), 255)]).astype(np.uint8)
    canvas.paste(Image.fromarray(pixels, "RGBA"), (left, top))


def _toned(subject: Image.Image, state: EditState) -> Image.Image:
    """Richer darks (cutouts only), then brightness and contrast: the browser's order (render.ts preparedSubject)."""
    if state.adjust.richerDarks and state.source.removeBackground:
        subject = _richer_darks(subject)
    return _adjusted(subject, state.adjust)


# The browser's table (frontend/src/editor/richerDarks.ts): blacks lowered 5%, then contrast 1.1 about the middle
RICHER_TABLE = np.array([int(np.floor(min(max((max(0.0, (v / 255 - 0.05) / 0.95) - 0.5) * 1.1 + 0.5, 0.0), 1.0) * 255
                                       + 0.5)) for v in range(256)], np.int32)
RICHER_ITEM_ALPHA, RICHER_SPAN = 128, 2  # item pixels; a 5x5 window


def _richer_darks(img: Image.Image) -> Image.Image:
    """Each colour moves toward the table by the share of item pixels around it (s of 25), so the edge blends:
    (c * (25 - s) + T[c] * s + 12) // 25, integers, the same bytes as the browser. Alpha unchanged."""
    data = np.asarray(img.convert("RGBA"))
    item = np.pad((data[..., 3] >= RICHER_ITEM_ALPHA).astype(np.int32), RICHER_SPAN + 1)
    sums = item.cumsum(0).cumsum(1)
    k = 2 * RICHER_SPAN + 1
    h, w = data.shape[:2]
    s = sums[k:k + h, k:k + w] - sums[:h, k:k + w] - sums[k:k + h, :w] + sums[:h, :w]
    if not s.any():
        return img
    rgb = data[..., :3].astype(np.int32)
    s3 = s[..., None]
    toned = (rgb * (25 - s3) + RICHER_TABLE[rgb] * s3 + 12) // 25
    out = data.copy()
    out[..., :3] = np.where(s3 > 0, toned, rgb).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def _adjusted(img: Image.Image, adjust: Adjust) -> Image.Image:
    if adjust.brightness == 0 and adjust.contrast == 0:
        return img
    gamma, slope = 2**-adjust.brightness, 2**adjust.contrast
    table = [_round(min(max(((v / 255) ** gamma - 0.5) * slope + 0.5, 0), 1) * 255) for v in range(256)]
    return img.point(table * 3 + list(range(256)))


# --- brush


# The item's core, which a protected Erase stroke stops at. The editor computes the same in its worker, so what
# it shows is what is saved: change both together (UX's protected core, Accuracy's thresholds).
CORE_SIDE = 1024  # worked out with the long side at most this
CORE_ALPHA = 250  # this opaque or more
CORE_DEPTH = 8  # and at least this far (Euclidean, at CORE_SIDE) from any pixel with alpha 127 or less
CORE_SMALLEST = 0.05  # a core under this share of the item (alpha over 127) is no core: a small item


def protect_core(alpha: np.ndarray, restored: Optional[np.ndarray] = None) -> np.ndarray:
    """The core of a cutout's alpha (uint8, h × w) as a bool mask of the same size. `restored` (bool, h × w): what
    Restore strokes brought back, which is never core.

    With the long side L over CORE_SIDE, alpha and restored are first scaled to round(w · CORE_SIDE / L) ×
    round(h · CORE_SIDE / L) by area (OpenCV INTER_AREA; restored counts where the result is over 0). The core
    is then scaled back nearest: pixel (x, y) takes small (floor(x · sw / w), floor(y · sh / h)). Outside the
    picture counts as item, not background: an item cut off by the frame stays core up to the frame."""
    h, w = alpha.shape
    long_side = max(h, w)
    size = (w, h) if long_side <= CORE_SIDE else (max(1, round(w * CORE_SIDE / long_side)),
                                                  max(1, round(h * CORE_SIDE / long_side)))
    small = alpha if size == (w, h) else cv2.resize(alpha, size, interpolation=cv2.INTER_AREA)
    inside = small > 127
    depth = cv2.distanceTransform(inside.astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    core = (small >= CORE_ALPHA) & (depth >= CORE_DEPTH)
    if restored is not None and restored.any():
        back = restored.astype(np.uint8) * 255
        core &= ~((back if size == (w, h) else cv2.resize(back, size, interpolation=cv2.INTER_AREA)) > 0)
    if core.sum() < CORE_SMALLEST * inside.sum():
        return np.zeros((h, w), bool)
    if size == (w, h):
        return core
    rows = np.minimum(np.arange(h) * size[1] // h, size[1] - 1)
    cols = np.minimum(np.arange(w) * size[0] // w, size[0] - 1)
    return core[rows[:, None], cols[None, :]]


def _brush(photo: Image.Image, strokes: list[Stroke], original_path: Optional[Path]) -> Image.Image:
    original = None
    if any(stroke.mode == "restore" for stroke in strokes):
        if original_path is None:
            raise FileNotFoundError("original")
        original = load_image(original_path).convert("RGBA")
        if original.size != photo.size:
            original = original.resize(photo.size, Image.Resampling.LANCZOS)
    restored = None  # what Restore strokes so far painted, for the core of a later protected erase
    for stroke in strokes:
        mask, corner = _stroke_mask(stroke, photo.size)
        if mask is None:
            continue
        area = (*corner, corner[0] + mask.width, corner[1] + mask.height)
        part = photo.crop(area)
        if stroke.mode == "erase":
            if stroke.protect:  # the core of the photo as the strokes before this one left it
                core = protect_core(np.asarray(photo.getchannel("A")), restored)
                window = core[area[1]:area[3], area[0]:area[2]]
                mask = Image.fromarray(np.where(window, 0, np.asarray(mask)).astype(np.uint8))
            part.putalpha(ImageChops.multiply(part.getchannel("A"), ImageChops.invert(mask)))
        else:
            assert original is not None
            if any(s.mode == "erase" and s.protect for s in strokes):
                if restored is None:
                    restored = np.zeros((photo.height, photo.width), bool)
                restored[area[1]:area[3], area[0]:area[2]] |= np.asarray(mask) > 0
            patch = original.crop(area)
            patch.putalpha(ImageChops.multiply(patch.getchannel("A"), mask))
            part.alpha_composite(patch)
        photo.paste(part, corner)
    return photo


def _stroke_mask(stroke: Stroke, size: Size) -> tuple[Optional[Image.Image], Size]:
    """The painted area inside the photo and its top left corner."""
    points = np.array(stroke.points, np.float64).reshape(-1, 2) * size
    line = max(1.0, stroke.size * min(size))
    reach = line / 2 + 2
    left, top = (max(0, math.floor(v - reach)) for v in points.min(axis=0))
    right, bottom = (min(limit, math.ceil(v + reach)) for limit, v in zip(size, points.max(axis=0)))
    if left >= right or top >= bottom:
        return None, (0, 0)
    width, height = right - left, bottom - top
    # Draw larger and scale down for smooth edges. OpenCV's own smoothing makes lines a pixel too wide
    factor = 4 if width * height < 2_000_000 else 2
    mask = np.zeros((height * factor, width * factor), np.uint8)
    # OpenCV counts from the middle of a pixel and takes positions in 1/16 pixel
    fixed = np.round(((points - (left, top)) * factor - 0.5) * 16).astype(np.int32)
    if len(fixed) > 1:
        cv2.polylines(mask, [fixed.reshape(-1, 1, 2)], False, 255, _round(line * factor), cv2.LINE_8, 4)
    for end in (fixed[0], fixed[-1]):
        cv2.circle(mask, (int(end[0]), int(end[1])), round(line * factor / 2 * 16), 255, -1, cv2.LINE_8, 4)
    return Image.fromarray(mask).reduce(factor), (left, top)


# --- text


@lru_cache(maxsize=8)
def _font(bold: bool, size: float) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONTS / ("Inter-Bold.ttf" if bold else "Inter-Regular.ttf"), size)


@lru_cache(maxsize=4096)
def _has_letter(letter: str, bold: bool) -> bool:
    font = _font(bold, 32)
    drawn, missing = font.getmask(letter), font.getmask("\uffff")
    return (drawn.size, bytes(drawn)) != (missing.size, bytes(missing))


def check_texts(texts: list[Text]) -> None:
    """The browser borrows letters from other fonts, which the server does not have."""
    for text in texts:
        for letter in "".join(text.lines):
            if not _has_letter(letter, text.bold):
                raise ApiError(422, "unsupported_text", f"The server can't draw the character “{letter}”.")


def _draw_text(canvas: Image.Image, text: Text) -> None:
    width, height = canvas.size
    size = text.size * height
    line_height = size * LINE_HEIGHT
    top = text.y * height - line_height * len(text.lines) / 2
    x = text.x * width + {"left": -0.5, "center": 0, "right": 0.5}[text.align] * text.maxWidth * width
    baseline = (line_height - size * (FONT_ASCENT + FONT_DESCENT)) / 2 + size * FONT_ASCENT
    font = _font(text.bold, size)
    anchor = {"left": "ls", "center": "ms", "right": "rs"}[text.align]
    for i, line in enumerate(text.lines):
        y = top + i * line_height + baseline
        first, last = max(0, math.floor(y - size * 1.5)), min(height, math.ceil(y + size))
        if first >= last or not line.strip():
            continue
        mask = Image.new("L", (width, last - first))
        ImageDraw.Draw(mask).text((x, y - first), line, fill=255, font=font, anchor=anchor)
        layer = Image.new("RGBA", mask.size, (*_rgb(text.color), 0))
        layer.putalpha(mask)
        canvas.alpha_composite(layer, (0, first))
