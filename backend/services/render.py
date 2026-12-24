"""Draws an edit state at full size. The browser's side is frontend/src/editor/geometry.ts and render.ts.

Both are checked against the same cases (tests/render_cases.json).
"""
import io
import logging
import math
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, NamedTuple, Optional

import cv2
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, features

from backend.errors import ApiError
from backend.limits import MAX_SIDE
from backend.services.edit_state import (Adjust, Cover, EditState, Gradient, Measure, Picture, PlainColour, Shadow,
                                         Stroke, Text)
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
    draw_measures(canvas, state, photo.size, crop, place)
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


def _unturned(state: EditState, turned: Size) -> Size:
    width, height = turned
    return (height, width) if state.orient.rotate in (90, 270) else (width, height)


def _to_output(state: EditState, turned: Size, crop: Rect, place: Rect, x: float, y: float,
               clamp: bool = False) -> tuple[float, float]:
    """A point in the photo's pixels before turning, onto the output: turned, flipped, cropped and placed."""
    width, height = turned
    unturned = _unturned(state, turned)
    x, y = {0: (x, y), 90: (unturned[1] - y, x), 180: (unturned[0] - x, unturned[1] - y),
            270: (y, unturned[0] - x)}[state.orient.rotate]
    if state.orient.flip:
        x = width - x
    if clamp:
        x, y = min(max(x, 0), width), min(max(y, 0), height)  # cut at the photo's edge
    return place.x + (x - crop.x) * place.width / crop.width, place.y + (y - crop.y) * place.height / crop.height


def _cover_corners(state: EditState, turned: Size, crop: Rect, place: Rect, cover: Cover) -> list[tuple[float, float]]:
    """An angled cover's four corners on the output, in order around it: turned about the box's centre in the
    photo's pixels (so a non-square photo doesn't skew it), then mapped like any point."""
    w, h = _unturned(state, turned)
    x0, y0, x1, y1 = cover.x * w, cover.y * h, (cover.x + cover.width) * w, (cover.y + cover.height) * h
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    a = math.radians(cover.angle or 0)
    cos, sin = math.cos(a), math.sin(a)
    out = []
    for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1)):
        dx, dy = x - cx, y - cy
        out.append(_to_output(state, turned, crop, place, cx + dx * cos - dy * sin, cy + dx * sin + dy * cos))
    return out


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
        if cover.angle:
            _draw_angled_cover(canvas, state, turned, crop, place, cover, seen, unturned_height * scale)
            continue
        left, top, right, bottom = _cover_box(state, turned, crop, place, cover)
        left, top, right, bottom = max(left, seen[0]), max(top, seen[1]), min(right, seen[2]), min(bottom, seen[3])
        if left < right and top < bottom:
            if cover.style == "mosaic":
                line = (cover.line or MOSAIC_DEFAULT_LINE) * unturned_height * scale
                _mosaic(canvas, (left, top, right, bottom), max(MOSAIC_MIN_BLOCK, round(line)))
            else:
                draw.rectangle((left, top, right - 1, bottom - 1), fill=(*_rgb(cover.color), 255))


def _draw_angled_cover(canvas: Image.Image, state: EditState, turned: Size, crop: Rect, place: Rect, cover: Cover,
                       seen: tuple[int, int, int, int], photo_height: float) -> None:
    """A turned cover: the turned rectangle filled, or its mosaic laid out along the box's own edges. Its mask is
    grown by a pixel, so no part of what it hides shows where its edge cuts a pixel; cut where the photo is seen."""
    corners = _cover_corners(state, turned, crop, place, cover)
    xs, ys = [p[0] for p in corners], [p[1] for p in corners]
    left, top = max(math.floor(min(xs)) - 1, seen[0]), max(math.floor(min(ys)) - 1, seen[1])
    right, bottom = min(math.ceil(max(xs)) + 1, seen[2]), min(math.ceil(max(ys)) + 1, seen[3])
    if left >= right or top >= bottom:
        return
    mask = Image.new("L", (right - left, bottom - top))
    ImageDraw.Draw(mask).polygon([(x - left, y - top) for x, y in corners], fill=255)
    mask = mask.filter(ImageFilter.MaxFilter(3))
    if cover.style != "mosaic":
        canvas.paste(Image.new("RGBA", mask.size, (*_rgb(cover.color), 255)), (left, top), mask)
        return
    block = max(MOSAIC_MIN_BLOCK, round((cover.line or MOSAIC_DEFAULT_LINE) * photo_height))
    (ax, ay), (bx, by), _, (dx, dy) = corners  # top-left, top-right and bottom-left of the box, on the output
    w, h = max(1, round(math.hypot(bx - ax, by - ay))), max(1, round(math.hypot(dx - ax, dy - ay)))
    # The box upright: its pixel (u, v) is at a + u·(b − a)/w + v·(d − a)/h on the output
    upright_to_out = np.array([[(bx - ax) / w, (dx - ax) / h, ax], [(by - ay) / w, (dy - ay) / h, ay]], np.float64)
    rgba = np.asarray(canvas.convert("RGBA"), np.float32)
    alpha = rgba[..., 3:] / 255
    flat = rgba[..., :3] * alpha + 255 * (1 - alpha)  # on white where the photo is see-through
    upright = cv2.warpAffine(flat, upright_to_out, (w, h), flags=cv2.INTER_AREA | cv2.WARP_INVERSE_MAP,
                             borderMode=cv2.BORDER_REPLICATE)
    small = cv2.resize(upright, (max(1, round(w / block)), max(1, round(h / block))), interpolation=cv2.INTER_AREA)
    blocks = cv2.GaussianBlur(cv2.resize(small, (w, h), interpolation=cv2.INTER_NEAREST), (0, 0), block / 2,
                              borderType=cv2.BORDER_REPLICATE)
    # Back onto the output, every pixel of the region from the mosaic (the border repeats its edge blocks)
    to_region = upright_to_out.copy()
    to_region[:, 2] -= (left, top)
    back = cv2.warpAffine(blocks, to_region, (right - left, bottom - top), flags=cv2.INTER_NEAREST,
                          borderMode=cv2.BORDER_REPLICATE)
    pixels = np.dstack([np.clip(back + 0.5, 0, 255), np.full(back.shape[:2] + (1,), 255)]).astype(np.uint8)
    canvas.paste(Image.fromarray(pixels, "RGBA"), (left, top), mask)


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


def _brush(photo: Image.Image, strokes: list[Stroke], original_path: Optional[Path]) -> Image.Image:
    original = None
    if any(stroke.mode == "restore" for stroke in strokes):
        if original_path is None:
            raise FileNotFoundError("original")
        original = load_image(original_path).convert("RGBA")
        if original.size != photo.size:
            original = original.resize(photo.size, Image.Resampling.LANCZOS)
    for stroke in strokes:
        mask, corner = _stroke_mask(stroke, photo.size)
        if mask is None:
            continue
        area = (*corner, corner[0] + mask.width, corner[1] + mask.height)
        part = photo.crop(area)
        if stroke.mode == "erase":
            part.putalpha(ImageChops.multiply(part.getchannel("A"), ImageChops.invert(mask)))
        else:
            assert original is not None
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
    if stroke.edge is not None:
        _clip_to_side(mask, stroke, size, (left, top), factor)
    return Image.fromarray(mask).reduce(factor), (left, top)


def _clip_to_side(mask: np.ndarray, stroke: Stroke, size: Size, corner: Size, factor: int) -> None:
    """The straight edge: paint stays only on the first point's side of the line (on it counts as that side),
    tested at each sample's centre of the larger mask, so the line's edge is smoothed like the brush's."""
    w, h = size
    ax, ay, bx, by = stroke.edge[0] * w, stroke.edge[1] * h, stroke.edge[2] * w, stroke.edge[3] * h
    def side(px: Any, py: Any) -> Any:
        return (bx - ax) * (py - ay) - (by - ay) * (px - ax)
    first = side(stroke.points[0] * w, stroke.points[1] * h)
    if first == 0:
        return  # the first point on the line: no clip
    xs = corner[0] + (np.arange(mask.shape[1]) + 0.5) / factor
    ys = corner[1] + (np.arange(mask.shape[0]) + 0.5) / factor
    s = side(xs[None, :], ys[:, None])
    mask[(s > 0) if first < 0 else (s < 0)] = 0


# --- text


def text_shaping() -> bool:
    """Whether Pillow lays text out with Raqm, as browsers do (kerning, ligatures). Without it letters are placed
    one by one: saved pictures with text are spaced slightly differently from the editor (app start says so)."""
    return features.check_feature("raqm")


def warn_without_text_shaping() -> bool:
    """At start: say so if text won't be laid out as in the editor. Returns whether it warned."""
    if text_shaping():
        return False
    logging.getLogger(__name__).warning(
        "Pillow has no Raqm: text in saved pictures is spaced slightly differently from the editor. Install a"
        " Pillow with Raqm (the Linux wheels have it).")
    return True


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


# --- measures (version 5): a size the seller typed, as a line with ticks at its ends and a label

MEASURE_DARK = (20, 22, 26)
MEASURE_DARK_ALPHA = 0.85
MEASURE_MIN_LENGTH = 0.02  # of the photo's long side: a shorter line isn't drawn


def _hundredths(h: int) -> str:
    return str(h // 100) if h % 100 == 0 else f"{h // 100}.{(h % 100) // 10}" if h % 10 == 0 else f"{h // 100}.{h % 100:02d}"


def measure_label(measure: Measure) -> str:
    """The seller's number and unit, then the other unit to a tenth: "34 cm (13.4 in)", '15.6" (39.6 cm)'. In
    whole hundredths, so the browser and the server print the same."""
    h = round(measure.value * 100)
    t = (10 * h + 127) // 254 if measure.unit == "cm" else (254 * h + 500) // 1000
    other = "in" if measure.unit == "cm" else "cm"
    tenths = str(t // 10) if t % 10 == 0 else f"{t // 10}.{t % 10}"

    def shown(number: str, unit: str) -> str:
        return f'{number}"' if measure.kind == "screen" and unit == "in" else f"{number} {unit}"
    own = shown(_hundredths(h), measure.unit)
    return f"{own} ({shown(tenths, other)})" if t else own


def draw_measures(canvas: Image.Image, state: EditState, turned: Size, crop: Rect, place: Rect) -> None:
    """After texts. The ends are mapped like covers' but never clamped: a crop that cuts an end draws what it's
    given (the app warns before saving)."""
    if not state.measures:
        return
    u = max(max(canvas.size) / 1600, 0.5)
    width, height = _unturned(state, turned)
    for measure in state.measures:
        x1, y1, x2, y2 = measure.ends
        if math.hypot((x2 - x1) * width, (y2 - y1) * height) < MEASURE_MIN_LENGTH * max(width, height):
            continue
        a = _to_output(state, turned, crop, place, x1 * width, y1 * height)
        b = _to_output(state, turned, crop, place, x2 * width, y2 * height)
        draw_measure(canvas, a, b, measure_label(measure), u)


def _paint(canvas: Image.Image, origin: tuple[int, int], coverage: np.ndarray, colour: tuple[int, int, int],
           alpha: float) -> None:
    layer = np.zeros(coverage.shape + (4,), np.uint8)
    layer[..., :3] = colour
    layer[..., 3] = np.clip(coverage * alpha * 255 + 0.5, 0, 255).astype(np.uint8)
    canvas.alpha_composite(Image.fromarray(layer, "RGBA"), origin)


def _segments_coverage(segments: list[tuple[tuple[float, float], tuple[float, float]]], line_width: float,
                       box: tuple[int, int, int, int]) -> np.ndarray:
    """How much of each pixel of box the lines cover, with round caps: from each pixel centre's distance."""
    left, top, right, bottom = box
    ys, xs = np.mgrid[top:bottom, left:right].astype(np.float64) + 0.5
    distance = np.full(xs.shape, np.inf)
    for (ax, ay), (bx, by) in segments:
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        t = np.clip(((xs - ax) * dx + (ys - ay) * dy) / length, 0, 1) if length else 0
        distance = np.minimum(distance, np.hypot(xs - (ax + t * dx), ys - (ay + t * dy)))
    return np.clip(line_width / 2 + 0.5 - distance, 0, 1)


def draw_measure(canvas: Image.Image, a: tuple[float, float], b: tuple[float, float], label: str, u: float) -> None:
    """One measure on the output, from end a to end b in output pixels; u is the output's long side / 1600."""
    W, H = canvas.size
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy)
    px, py = -dy / length, dx / length  # at right angles to the line
    tick = 9 * u
    segments = [(a, b)] + [((e[0] - px * tick, e[1] - py * tick), (e[0] + px * tick, e[1] + py * tick)) for e in (a, b)]
    xs = [p[0] for s in segments for p in s]
    ys = [p[1] for s in segments for p in s]
    reach = 2.5 * u + 2
    box = (max(0, math.floor(min(xs) - reach)), max(0, math.floor(min(ys) - reach)),
           min(W, math.ceil(max(xs) + reach)), min(H, math.ceil(max(ys) + reach)))
    if box[0] < box[2] and box[1] < box[3]:
        _paint(canvas, box[:2], _segments_coverage(segments, 5 * u, box), MEASURE_DARK, MEASURE_DARK_ALPHA)
        _paint(canvas, box[:2], _segments_coverage(segments, 3 * u, box), (255, 255, 255), 1)
    _draw_measure_label(canvas, a, b, label, u)


def _label_place(a: tuple[float, float], b: tuple[float, float], text_width: float, u: float,
                 size: Size) -> tuple[float, float, float]:
    """The label's centre and angle (radians): read along the line, folded into (−90°, 90°], beside the middle on
    the side away from the output's centre; on the other side if it doesn't fit, else slid back inside."""
    W, H = size
    angle = math.atan2(b[1] - a[1], b[0] - a[0])
    if angle > math.pi / 2 + 1e-12:
        angle -= math.pi
    elif angle <= -math.pi / 2 + 1e-12:
        angle += math.pi
    if abs(abs(angle) - math.pi / 2) < 1e-9:
        angle = math.pi / 2  # exactly upright: reads bottom to top
    cos, sin = math.cos(angle), math.sin(angle)
    nx, ny = -sin, cos
    mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    towards_centre = (W / 2 - mx) * nx + (H / 2 - my) * ny
    if abs(towards_centre) <= 0.5:
        side = 1 if (ny < -1e-9 or (abs(ny) <= 1e-9 and nx > 0)) else -1
    else:
        side = -1 if towards_centre > 0 else 1
    half_w, half_h, gap = (text_width + 4 * u) / 2, 28 * u / 2, 28 * u

    def corners(s: int) -> list[tuple[float, float]]:
        cx, cy = mx + s * nx * gap, my + s * ny * gap
        return [(cx + i * half_w * cos + j * half_h * nx, cy + i * half_w * sin + j * half_h * ny)
                for i in (-1, 1) for j in (-1, 1)]

    def fits(points: list[tuple[float, float]]) -> bool:
        return all(-1e-6 <= x <= W + 1e-6 and -1e-6 <= y <= H + 1e-6 for x, y in points)

    for s in (side, -side):
        if fits(corners(s)):
            return mx + s * nx * gap, my + s * ny * gap, angle
    points = corners(side)
    lo_x, hi_x = min(p[0] for p in points), max(p[0] for p in points)
    lo_y, hi_y = min(p[1] for p in points), max(p[1] for p in points)
    shift_x = -lo_x if lo_x < 0 else W - hi_x if hi_x > W else 0
    shift_y = -lo_y if lo_y < 0 else H - hi_y if hi_y > H else 0
    return mx + side * nx * gap + shift_x, my + side * ny * gap + shift_y, angle


def _draw_measure_label(canvas: Image.Image, a: tuple[float, float], b: tuple[float, float], label: str,
                        u: float) -> None:
    """Bold, 28u, centred both ways: a dark outline 4u wide (round joins), then white."""
    s = LABEL_SUPERSAMPLE
    font = _font(True, 28 * u * s)
    text_width = font.getlength(label) / s
    cx, cy, angle = _label_place(a, b, text_width, u, canvas.size)
    pad = 4 * u + 2
    w, h = math.ceil(text_width + 2 * pad), math.ceil(28 * u * 1.6 + 2 * pad)
    masks = []
    for stroke in (round(2 * u * s), 0):
        big = Image.new("L", (w * s, h * s))
        ImageDraw.Draw(big).text((w * s / 2, h * s / 2), label, fill=255, font=font, anchor="mm",
                                 stroke_width=stroke, stroke_fill=255)
        masks.append(big.reduce(s))
    cos, sin = math.cos(angle), math.sin(angle)
    reach = math.hypot(w, h) / 2 + 1
    W, H = canvas.size
    left, top = max(0, math.floor(cx - reach)), max(0, math.floor(cy - reach))
    right, bottom = min(W, math.ceil(cx + reach)), min(H, math.ceil(cy + reach))
    if left >= right or top >= bottom:
        return
    # An output pixel (X, Y) of the region, back into the upright label: turned by −angle about its centre
    ox, oy = cx - left, cy - top
    coefficients = (cos, sin, w / 2 - cos * ox - sin * oy, -sin, cos, h / 2 + sin * ox - cos * oy)
    for mask, colour, alpha in zip(masks, (MEASURE_DARK, (255, 255, 255)), (MEASURE_DARK_ALPHA, 1)):
        turned = mask.transform((right - left, bottom - top), Image.Transform.AFFINE, coefficients,
                                resample=Image.Resampling.BILINEAR)
        _paint(canvas, (left, top), np.asarray(turned, np.float32) / 255, colour, alpha)
