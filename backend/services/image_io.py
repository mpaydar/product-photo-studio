"""Shared image loading and alpha handling.

Every service loads images through load_image, so EXIF orientation, transparency
and unusual colour modes are treated the same way everywhere.
"""
import io
from pathlib import Path
from typing import BinaryIO

import numpy as np
from PIL import Image, ImageCms, ImageOps

from backend.errors import ApiError
from backend.limits import MAX_IMAGE_PIXELS

WHITE = (255, 255, 255)


# MPO is a JPEG with extra pictures inside, which many phones produce
EXTENSIONS = {"JPEG": ".jpg", "MPO": ".jpg", "PNG": ".png", "WEBP": ".webp"}


def check_upload(data: bytes) -> str:
    """Validate an uploaded image by its content and return the extension to store it under."""
    try:
        img = Image.open(io.BytesIO(data), formats=["JPEG", "PNG", "WEBP"])
    except Image.DecompressionBombError:
        raise ApiError(413, "image_too_large", _TOO_MANY_PIXELS) from None
    except Exception:
        raise ApiError(415, "unsupported_type", "Not a readable JPEG, PNG or WebP image.") from None
    with img:
        # The header is enough for the size, so oversized images are never decoded
        if img.width * img.height > MAX_IMAGE_PIXELS:
            raise ApiError(413, "image_too_large", _TOO_MANY_PIXELS)
        extension = EXTENSIONS.get(img.format or "")
        if extension is None:
            raise ApiError(415, "unsupported_type", "Not a readable JPEG, PNG or WebP image.")
        try:
            img.load()
        except Exception:
            raise ApiError(400, "invalid_image", "The image is damaged or incomplete.") from None
    return extension


_TOO_MANY_PIXELS = f"The image is larger than {MAX_IMAGE_PIXELS // 1_000_000} megapixels."


def load_image(image_path: Path | BinaryIO) -> Image.Image:
    """Load an image upright, in sRGB, as RGBA if it has transparency and RGB otherwise."""
    with Image.open(image_path) as source:
        img = ImageOps.exif_transpose(source)
    if img.mode.startswith("I"):
        # 16-bit greyscale: Pillow would clip instead of scaling down to 8 bits.
        img = Image.fromarray((np.array(img) >> 8).clip(0, 255).astype(np.uint8))
    has_alpha = "A" in img.getbands() or "a" in img.getbands() or "transparency" in img.info
    profile = img.info.get("icc_profile")
    img = img.convert("RGBA" if has_alpha else "RGB")
    return to_srgb(img, profile) if profile else img


_SRGB = ImageCms.createProfile("sRGB")


def to_srgb(img: Image.Image, profile: bytes) -> Image.Image:
    """iPhones save in Display P3 by default. Files are saved without a profile, which means sRGB, so the
    colours are converted here; dropping the profile alone would shift them. A broken profile is ignored."""
    try:
        source = ImageCms.ImageCmsProfile(io.BytesIO(profile))
        if ImageCms.getProfileDescription(source).strip() in ("sRGB", "sRGB IEC61966-2.1", "sRGB IEC61966-2-1"):
            return img
        return ImageCms.profileToProfile(img, source, _SRGB, outputMode=img.mode)
    except (ImageCms.PyCMSError, OSError, ValueError):
        return img


def save_plain(img: Image.Image, fp, format: str, **options) -> None:
    """Every image the app writes goes through here: no EXIF (location, camera, time), XMP, IPTC, comments or
    colour profile, whatever the format's defaults. The pixels are sRGB (load_image converts them)."""
    img.info = {}
    img.save(fp, format=format, exif=b"", **options)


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
    """For stored results. On a 20 MP cutout, level 3 writes in about half the time and is 11% larger."""
    buf = io.BytesIO()
    save_plain(img, buf, "PNG", compress_level=3)
    return buf.getvalue()
