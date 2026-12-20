import io
import zipfile
from pathlib import Path
from typing import Optional

from PIL import Image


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


def export_zip(image_paths: list[Path], fmt: str = "png", quality: int = 95) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, path in enumerate(image_paths):
            data, _ = export_image(path, fmt, quality)
            ext = {"jpg": ".jpg", "webp": ".webp"}.get(fmt, ".png")
            zf.writestr(f"product_{i+1}{ext}", data)
    return buf.getvalue()
