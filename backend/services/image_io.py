"""Shared image loading and alpha handling.

Every service loads images through load_image, so EXIF orientation, transparency
and unusual colour modes are treated the same way everywhere.
"""
import io
from pathlib import Path

import numpy as np
from PIL import Image, ImageFile, ImageOps

ImageFile.LOAD_TRUNCATED_IMAGES = True

WHITE = (255, 255, 255)


def load_image(image_path: Path) -> Image.Image:
    """Load an image upright, as RGBA if it has transparency and RGB otherwise."""
    with Image.open(image_path) as source:
        img = ImageOps.exif_transpose(source)
    if img.mode.startswith("I"):
        # 16-bit greyscale: Pillow would clip instead of scaling down to 8 bits.
        img = Image.fromarray((np.array(img) >> 8).clip(0, 255).astype(np.uint8))
    has_alpha = "A" in img.getbands() or "a" in img.getbands() or "transparency" in img.info
    return img.convert("RGBA" if has_alpha else "RGB")


def flatten(img: Image.Image, bgcolor: tuple[int, int, int] = WHITE) -> Image.Image:
    """Composite onto a solid colour. Plain convert("RGB") would reveal hidden pixels."""
    if img.mode != "RGBA":
        return img.convert("RGB")
    canvas = Image.new("RGBA", img.size, (*bgcolor, 255))
    return Image.alpha_composite(canvas, img).convert("RGB")


def clear_hidden_pixels(img: Image.Image) -> Image.Image:
    """Zero the colour of fully transparent pixels so removed content is not recoverable."""
    if img.mode != "RGBA":
        return img
    arr = np.array(img)
    arr[arr[:, :, 3] == 0] = 0
    return Image.fromarray(arr)


def paste_layer(canvas: Image.Image, layer: Image.Image, x: int, y: int) -> Image.Image:
    """Alpha-composite a layer onto an RGBA canvas; offsets may be negative."""
    overlay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    overlay.paste(layer.convert("RGBA"), (x, y))
    return Image.alpha_composite(canvas, overlay)


def to_png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
