from pathlib import Path
from typing import Optional, Tuple

import numpy as np
from PIL import Image, ImageChops

from backend.services import fake_models, model_process
from backend.services.edge_colour import clean_edges
from backend.services.image_io import clear_hidden_pixels, flatten, load_image, to_png

# Only models whose weights are published under a license that allows commercial use.
# bria-rmbg (CC BY-NC 4.0) needs a paid agreement with BRIA. The u2net, silueta and isnet
# weights have no confirmed license. BiRefNet is tagged MIT; its training-data terms are
# an open question.
DEFAULT_MODEL = "birefnet-general-lite"
AVAILABLE_MODELS = [
    DEFAULT_MODEL,
    "birefnet-general",
    "birefnet-portrait",
]

_sessions: dict[str, object] = {}


def get_session(model_name: str):
    if model_name not in AVAILABLE_MODELS:
        raise ValueError(f"Unsupported background removal model: {model_name}")
    if model_name not in _sessions:
        # Heavy imports, deferred until a model is needed
        import onnxruntime as ort
        from rembg import new_session

        # Return memory after each image. By default ONNX Runtime keeps its peak
        # allocation, and a second BiRefNet run can then exhaust an 11 GB machine.
        options = ort.SessionOptions()
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        _sessions[model_name] = new_session(model_name, sess_opts=options)
    return _sessions[model_name]


def _stretch_levels(value: int) -> int:
    """Make near-solid areas solid and near-empty areas empty, keeping soft edges between.

    BiRefNet marks solid areas as about 254 and leaves faint traces in the background.
    """
    low, high = 8, 247
    return max(0, min(255, round((value - low) * 255 / (high - low))))


def run_model(rgb: np.ndarray, model: str) -> np.ndarray:
    """The raw mask. Runs in the model process."""
    from rembg import remove

    # Not post_process_mask: it thresholds the mask, leaving jagged edges and no fine hair
    mask = remove(Image.fromarray(rgb), session=get_session(model), only_mask=True)
    return np.array(mask.convert("L"))


def _predict_mask(img: Image.Image, model: str) -> Image.Image:
    if fake_models.enabled():
        return fake_models.background_mask(img)
    mask = model_process.models.run("mask", {"model": model}, np.array(img))
    return Image.fromarray(mask).point(_stretch_levels)


def remove_background(
    image_path: Path,
    model: str = DEFAULT_MODEL,
    bgcolor: Optional[Tuple[int, int, int, int]] = None,
) -> bytes:
    img = load_image(image_path)
    rgb = flatten(img)

    # Resize for model processing if too large
    MAX_MODEL_SIZE = 2048
    ratio = min(MAX_MODEL_SIZE / max(rgb.size), 1.0)
    if ratio < 1.0:
        small_size = (max(int(rgb.width * ratio), 1), max(int(rgb.height * ratio), 1))
        model_input = rgb.resize(small_size, Image.LANCZOS)
    else:
        model_input = rgb

    mask = _predict_mask(model_input, model).convert("L")
    if mask.size != rgb.size:
        mask = mask.resize(rgb.size, Image.LANCZOS)

    # Areas that were already transparent in the upload stay transparent
    if img.mode == "RGBA":
        mask = ImageChops.darker(mask, img.getchannel("A"))

    # Apply mask to original full-res image, without the old background's colour in its edges
    cutout = (img if fake_models.enabled() else clean_edges(rgb, mask)).convert("RGBA")
    if img.mode == "RGBA":  # pixels that were already see-through have their own colour, without a background
        cutout.paste(img, mask=img.getchannel("A").point(lambda a: 0 if a == 255 else 255))
    cutout.putalpha(mask)

    if bgcolor:
        bg = Image.new("RGBA", cutout.size, bgcolor)
        return to_png(Image.alpha_composite(bg, cutout).convert("RGB"))
    return to_png(clear_hidden_pixels(cutout))
