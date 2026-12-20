import io
from pathlib import Path
from typing import Optional, Tuple

import cv2
import numpy as np
from PIL import Image, ImageFile
from rembg import remove, new_session

ImageFile.LOAD_TRUNCATED_IMAGES = True

AVAILABLE_MODELS = [
    "birefnet-general",
    "bria-rmbg",
    "birefnet-portrait",
    "birefnet-general-lite",
    "u2net",
    "u2netp",
    "u2net_human_seg",
    "isnet-general-use",
    "silueta",
]

_sessions: dict[str, object] = {}


def get_session(model_name: str):
    if model_name not in _sessions:
        _sessions[model_name] = new_session(model_name)
    return _sessions[model_name]


def _load_image(image_path: Path) -> Image.Image:
    """Load image using OpenCV (handles progressive JPEGs better) then convert to PIL."""
    bgr = cv2.imread(str(image_path))
    if bgr is not None and bgr.mean() > 0:
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        return Image.fromarray(rgb)
    # Fallback to PIL
    return Image.open(image_path).convert("RGB")


def remove_background(
    image_path: Path,
    model: str = "birefnet-general",
    bgcolor: Optional[Tuple[int, int, int, int]] = None,
) -> bytes:
    img = _load_image(image_path)
    original_size = img.size

    # Resize for model processing if too large
    MAX_MODEL_SIZE = 2048
    ratio = min(MAX_MODEL_SIZE / max(img.size), 1.0)
    if ratio < 1.0:
        processing_size = (int(img.width * ratio), int(img.height * ratio))
        img_small = img.resize(processing_size, Image.LANCZOS)
    else:
        img_small = img

    session = get_session(model)
    # Get mask at processing resolution
    mask = remove(img_small, session=session, only_mask=True, post_process_mask=True, decontaminate=True)

    # Resize mask back to original size
    if ratio < 1.0:
        mask = mask.resize(original_size, Image.LANCZOS)

    # Apply mask to original full-res image
    img_rgba = img.convert("RGBA")
    img_rgba.putalpha(mask)

    # Apply bgcolor if specified
    if bgcolor:
        bg = Image.new("RGBA", img.size, bgcolor)
        bg.paste(img_rgba, mask=img_rgba)
        result = bg.convert("RGB")
    else:
        result = img_rgba

    buf = io.BytesIO()
    fmt = "PNG"
    result.save(buf, format=fmt)
    return buf.getvalue()
