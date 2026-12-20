import io
from pathlib import Path
from typing import Optional
import cv2
import numpy as np
from PIL import Image, ImageFile

ImageFile.LOAD_TRUNCATED_IMAGES = True


def _load_image(image_path: Path) -> Image.Image:
    """Load image using OpenCV for progressive JPEG support."""
    bgr = cv2.imread(str(image_path), cv2.IMREAD_UNCHANGED)
    if bgr is not None and bgr.mean() > 0:
        if len(bgr.shape) == 3 and bgr.shape[2] == 4:
            rgba = cv2.cvtColor(bgr, cv2.COLOR_BGRA2RGBA)
            return Image.fromarray(rgba)
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        return Image.fromarray(rgb)
    return Image.open(image_path)


def compose_images(
    layers: list[dict],  # each: {"path": Path, "x": int, "y": int, "width": int, "height": int}
    canvas_width: int = 1600,
    canvas_height: int = 1600,
    bgcolor: tuple[int, int, int] = (255, 255, 255),
) -> bytes:
    """
    Compose multiple image layers onto a canvas.
    Each layer has: path, x, y, width, height (position and size on canvas).
    Images with alpha channels (bg-removed PNGs) are composited properly.
    """
    canvas = Image.new("RGBA", (canvas_width, canvas_height), (*bgcolor, 255))

    for layer in layers:
        img = _load_image(layer["path"])

        # Resize layer to specified dimensions
        target_w = layer.get("width", img.width)
        target_h = layer.get("height", img.height)
        if (target_w, target_h) != img.size:
            img = img.resize((target_w, target_h), Image.LANCZOS)

        # Ensure RGBA for proper compositing
        if img.mode != "RGBA":
            img = img.convert("RGBA")

        # Paste onto canvas at specified position
        x = layer.get("x", 0)
        y = layer.get("y", 0)
        canvas.paste(img, (x, y), img)

    # Convert to RGB for final output
    result = Image.new("RGB", canvas.size, bgcolor)
    result.paste(canvas, mask=canvas.split()[3])

    buf = io.BytesIO()
    result.save(buf, format="PNG")
    return buf.getvalue()
