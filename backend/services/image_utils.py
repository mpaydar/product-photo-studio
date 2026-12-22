import io
import zipfile
from pathlib import Path
from typing import Optional

import cv2
import numpy as np
from PIL import Image, ImageOps

from backend.errors import ApiError
from backend.services.image_io import clear_hidden_pixels, flatten, load_image, paste_layer, save_plain, to_png


SHADOW_OPACITY = 40  # out of 255, before blurring

PLATFORM_PRESETS = {
    "ebay": {"output_size": 1600, "padding_pct": 0.05, "shadow": False},
    "facebook": {"output_size": 1200, "padding_pct": 0.08, "shadow": False},
    "square": {"output_size": 1080, "padding_pct": 0.12, "shadow": False},
    "amazon": {"output_size": 2000, "padding_pct": 0.05, "shadow": False},
}


def crop_and_resize(
    image_path: Path,
    x: int, y: int, w: int, h: int,
    output_width: Optional[int] = None,
    output_height: Optional[int] = None,
) -> bytes:
    img = load_image(image_path)
    # Stay inside the image, so a wrong box cannot allocate a huge canvas
    box = (max(x, 0), max(y, 0), min(x + w, img.width), min(y + h, img.height))
    if box[0] >= box[2] or box[1] >= box[3]:
        raise ApiError(422, "invalid_crop", "The crop area is outside the image.")
    cropped = img.crop(box)
    if output_width and output_height:
        cropped = cropped.resize((output_width, output_height), Image.LANCZOS)
    return to_png(clear_hidden_pixels(cropped))


def export_image(
    image_path: Path,
    fmt: str = "png",
    quality: int = 95,
    size: Optional[tuple[int, int]] = None,
) -> tuple[bytes, str]:
    """Returns (file_bytes, media_type). JPG has no transparency, so it gets a white background."""
    img = clear_hidden_pixels(load_image(image_path))
    if size and size != img.size:
        # ImageOps.pad fits without stretching; RGBA padding is transparent
        img = clear_hidden_pixels(
            ImageOps.pad(img.convert("RGBA"), size, Image.LANCZOS, color=(0, 0, 0, 0))
        )

    buf = io.BytesIO()
    if fmt == "jpg":
        save_plain(flatten(img), buf, "JPEG", quality=quality)
        return buf.getvalue(), "image/jpeg"
    elif fmt == "webp":
        save_plain(img, buf, "WEBP", quality=quality)
        return buf.getvalue(), "image/webp"
    else:
        save_plain(img, buf, "PNG")
        return buf.getvalue(), "image/png"


def marketplace_enhance(
    image_path: Path,
    output_size: int = 1600,
    padding_pct: float = 0.10,
    bgcolor: tuple[int, int, int] = (255, 255, 255),
    shadow: bool = True,
) -> bytes:
    """Frame a stored image as PNG. Without a visible product it is returned as it is."""
    img = load_image(image_path)
    framed = frame_product(img, output_size, padding_pct, bgcolor, shadow)
    return to_png(framed or img)


def frame_product(
    img: Image.Image,
    output_size: int,
    padding_pct: float,
    bgcolor: tuple[int, int, int],
    shadow: bool,
) -> Optional[Image.Image]:
    """
    Create a marketplace-ready product photo, or None if there is no visible product:
    - Auto-crop to the product bounding box (trims transparent/bg edges)
    - Center the product in a square canvas with padding
    - Add a subtle drop shadow for a professional floating effect
    """
    img = img.convert("RGBA")

    # Find the product bounding box (non-background area)
    arr = np.array(img)

    # Detect non-bg pixels: either by alpha or by color difference from bgcolor
    if arr.shape[2] == 4:
        # Use alpha channel — anything with alpha > 20 is product
        alpha = arr[:, :, 3]
        mask = alpha > 20
    else:
        # Color-based: pixels that differ from bgcolor
        diff = np.abs(arr[:, :, :3].astype(int) - np.array(bgcolor).reshape(1, 1, 3))
        mask = diff.sum(axis=2) > 30

    # Find bounding box of product pixels
    rows = np.any(mask, axis=1)
    cols = np.any(mask, axis=0)
    if not rows.any() or not cols.any():
        return None

    rmin, rmax = np.where(rows)[0][[0, -1]]
    cmin, cmax = np.where(cols)[0][[0, -1]]

    # Crop to product bounding box
    product = img.crop((cmin, rmin, cmax + 1, rmax + 1))
    pw, ph = product.size

    # Calculate canvas size with padding
    padding = int(output_size * padding_pct)
    available = output_size - 2 * padding

    # Scale product to fit in the available area
    scale = min(available / pw, available / ph)
    new_w = max(int(pw * scale), 1)
    new_h = max(int(ph * scale), 1)
    product = product.resize((new_w, new_h), Image.LANCZOS)

    # Create square canvas
    canvas = Image.new("RGBA", (output_size, output_size), (*bgcolor, 255))

    # Center product position
    x_offset = (output_size - new_w) // 2
    y_offset = (output_size - new_h) // 2

    if shadow:
        # Create drop shadow
        shadow_img = Image.new("RGBA", (output_size, output_size), (0, 0, 0, 0))
        # Extract alpha from product as shadow shape
        product_alpha = product.getchannel("A")
        shadow_layer = Image.new("RGBA", product.size, (0, 0, 0, 0))
        shadow_layer.putalpha(product_alpha.point(lambda a: a * SHADOW_OPACITY // 255))
        # Offset shadow slightly down and right
        shadow_offset_x = int(output_size * 0.008)
        shadow_offset_y = int(output_size * 0.012)
        shadow_img.paste(shadow_layer, (x_offset + shadow_offset_x, y_offset + shadow_offset_y))
        # Blur the shadow
        shadow_arr = np.array(shadow_img)
        blur_radius = max(int(output_size * 0.02), 3)
        shadow_alpha = shadow_arr[:, :, 3].astype(np.float32)
        shadow_alpha = cv2.GaussianBlur(shadow_alpha, (blur_radius * 2 + 1, blur_radius * 2 + 1), blur_radius)
        shadow_arr[:, :, 3] = shadow_alpha.astype(np.uint8)
        shadow_img = Image.fromarray(shadow_arr)
        canvas = Image.alpha_composite(canvas, shadow_img)

    # Paste product onto canvas
    canvas = paste_layer(canvas, product, x_offset, y_offset)
    return canvas.convert("RGB")


def export_zip(
    image_paths: list[Path],
    fmt: str = "png",
    quality: int = 95,
    size: Optional[tuple[int, int]] = None,
) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, path in enumerate(image_paths):
            data, _ = export_image(path, fmt, quality, size)
            ext = {"jpg": ".jpg", "webp": ".webp"}.get(fmt, ".png")
            zf.writestr(f"product_{i+1}{ext}", data)
    return buf.getvalue()
