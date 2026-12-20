import io
import zipfile
from pathlib import Path
from typing import Optional

import cv2
import numpy as np
from PIL import Image, ImageFilter, ImageDraw


def crop_and_resize(
    image_path: Path,
    x: int, y: int, w: int, h: int,
    output_width: Optional[int] = None,
    output_height: Optional[int] = None,
) -> bytes:
    img = Image.open(image_path)
    cropped = img.crop((x, y, x + w, y + h))
    if output_width and output_height:
        cropped = cropped.resize((output_width, output_height), Image.LANCZOS)
    buf = io.BytesIO()
    cropped.save(buf, format="PNG")
    return buf.getvalue()


def export_image(
    image_path: Path,
    fmt: str = "png",
    quality: int = 95,
) -> tuple[bytes, str]:
    """Returns (file_bytes, media_type)."""
    img = Image.open(image_path)

    buf = io.BytesIO()
    if fmt == "jpg":
        img = img.convert("RGB")
        img.save(buf, format="JPEG", quality=quality)
        return buf.getvalue(), "image/jpeg"
    elif fmt == "webp":
        img.save(buf, format="WEBP", quality=quality)
        return buf.getvalue(), "image/webp"
    else:
        img.save(buf, format="PNG")
        return buf.getvalue(), "image/png"


def _load_image(image_path: Path) -> Image.Image:
    """Load image using OpenCV for progressive JPEG support, then convert to PIL."""
    bgr = cv2.imread(str(image_path), cv2.IMREAD_UNCHANGED)
    if bgr is not None and bgr.mean() > 0:
        if bgr.shape[2] == 4:
            rgba = cv2.cvtColor(bgr, cv2.COLOR_BGRA2RGBA)
            return Image.fromarray(rgba)
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        return Image.fromarray(rgb)
    return Image.open(image_path)


def marketplace_enhance(
    image_path: Path,
    output_size: int = 1600,
    padding_pct: float = 0.10,
    bgcolor: tuple[int, int, int] = (255, 255, 255),
    shadow: bool = True,
) -> bytes:
    """
    Create a marketplace-ready product photo:
    - Auto-crop to the product bounding box (trims transparent/bg edges)
    - Center the product in a square canvas with padding
    - Add a subtle drop shadow for a professional floating effect
    """
    img = _load_image(image_path)
    if img.mode != "RGBA":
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
        # No product found, return as-is
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return buf.getvalue()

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
    new_w = int(pw * scale)
    new_h = int(ph * scale)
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
        product_alpha = product.split()[3] if product.mode == "RGBA" else None
        if product_alpha:
            shadow_layer = Image.new("RGBA", product.size, (0, 0, 0, 40))
            shadow_layer.putalpha(product_alpha)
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
    canvas.paste(product, (x_offset, y_offset), product if product.mode == "RGBA" else None)

    # Convert to RGB for final output
    final = Image.new("RGB", canvas.size, bgcolor)
    final.paste(canvas, mask=canvas.split()[3])

    buf = io.BytesIO()
    final.save(buf, format="PNG")
    return buf.getvalue()


def export_zip(image_paths: list[Path], fmt: str = "png", quality: int = 95) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, path in enumerate(image_paths):
            data, _ = export_image(path, fmt, quality)
            ext = {"jpg": ".jpg", "webp": ".webp"}.get(fmt, ".png")
            zf.writestr(f"product_{i+1}{ext}", data)
    return buf.getvalue()
