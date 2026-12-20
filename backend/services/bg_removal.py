import io
from pathlib import Path
from typing import Optional, Tuple

from PIL import Image, ImageFile
from rembg import remove, new_session

ImageFile.LOAD_TRUNCATED_IMAGES = True

AVAILABLE_MODELS = [
    "bria-rmbg",
    "birefnet-general",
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


def remove_background(
    image_path: Path,
    model: str = "bria-rmbg",
    bgcolor: Optional[Tuple[int, int, int, int]] = None,
) -> bytes:
    img = Image.open(image_path).convert("RGB")
    session = get_session(model)
    result = remove(
        img,
        session=session,
        bgcolor=bgcolor,
        post_process_mask=True,
    )
    buf = io.BytesIO()
    result.save(buf, format="PNG")
    return buf.getvalue()
