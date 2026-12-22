import io
import base64
import logging
import os
from pathlib import Path
from typing import Any, Optional, Tuple

import cv2
import numpy as np
from PIL import Image

from backend.errors import ApiError
from backend.services import fake_models, model_process
from backend.services.image_io import check_upload, clear_hidden_pixels, flatten, load_image, to_png

_model_manager: Any = None
logger = logging.getLogger(__name__)

# The LaMa weights IOPaint uses, pinned: IOPaint itself only checks an md5 of what it downloaded.
# STUDIO_LAMA_FILE points to a copy; unset, IOPaint downloads it to torch's cache, and it is checked there.
LAMA_URL = "https://github.com/Sanster/models/releases/download/add_big_lama/big-lama.pt"
LAMA_MD5 = "e3aa4aaa15225a33ec84f9f4bc47e500"  # IOPaint's own check
LAMA_SHA256 = "344c77bbcb158f17dd143070d1e789f38a66c04202311ae3a258ef66667a9ea9"  # 205,669,692 bytes
LAMA_FILE = os.environ.get("STUDIO_LAMA_FILE") or None


def lama_file() -> str:
    """The checked weights file. A different file is refused (503 model_unavailable)."""
    from backend.services.bg_removal import _checked

    if LAMA_FILE:
        path = Path(LAMA_FILE)
    else:
        from iopaint.helper import download_model, get_cache_path_by_url

        path = Path(get_cache_path_by_url(LAMA_URL))
        if not path.is_file():
            download_model(LAMA_URL, LAMA_MD5)
    return _checked(path, LAMA_SHA256)


def describe_model() -> str:
    """For the start-up log: which inpainting weights will be used."""
    where = LAMA_FILE or f"torch's cache, downloaded from {LAMA_URL} when first needed"
    return f"Inpainting model: LaMa from {where} (must have sha256 {LAMA_SHA256}; checked when loaded)"


def get_model_manager() -> Any:
    global _model_manager
    if _model_manager is None:
        # Heavy imports, deferred until AI inpainting is needed
        import torch
        from iopaint.model_manager import ModelManager

        if torch.cuda.is_available():
            device = torch.device("cuda")
        elif torch.backends.mps.is_available():
            device = torch.device("mps")
        else:
            device = torch.device("cpu")
        # IOPaint read its LAMA_MODEL_URL setting when imported, and takes a local path there as is
        import iopaint.model.lama as lama_module

        lama_module.LAMA_MODEL_URL, lama_module.LAMA_MODEL_MD5 = lama_file(), LAMA_MD5
        _model_manager = ModelManager(name="lama", device=device)
    return _model_manager


def _decode_mask(mask_b64: str, target_w: int, target_h: int) -> np.ndarray:
    """Decode base64 PNG mask and resize to target dimensions."""
    try:
        mask_data = base64.b64decode(mask_b64)
        check_upload(mask_data)
        mask_img = Image.open(io.BytesIO(mask_data)).convert("L")
    except (ApiError, ValueError):
        raise ApiError(422, "invalid_mask", "The mask is not a valid image.") from None
    mask_img = mask_img.resize((target_w, target_h), Image.NEAREST)
    return np.array(mask_img)


def _detect_bgcolor(img_np: np.ndarray, mask_np: np.ndarray) -> Optional[Tuple[int, int, int]]:
    """Detect the dominant background color from unmasked border pixels.
    Returns (R, G, B) if the background is uniform, None otherwise."""
    h, w = img_np.shape[:2]
    border = max(int(min(h, w) * 0.05), 10)

    # Sample border pixels that aren't masked
    regions = [
        img_np[:border, :, :],     # top
        img_np[-border:, :, :],    # bottom
        img_np[:, :border, :],     # left
        img_np[:, -border:, :],    # right
    ]
    mask_regions = [
        mask_np[:border, :],
        mask_np[-border:, :],
        mask_np[:, :border],
        mask_np[:, -border:],
    ]

    pixels = []
    for region, m_region in zip(regions, mask_regions):
        flat_mask = m_region.reshape(-1) < 128  # unmasked pixels
        flat_pixels = region.reshape(-1, 3)
        if flat_mask.any():
            pixels.append(flat_pixels[flat_mask])

    if not pixels:
        return None

    all_pixels = np.concatenate(pixels, axis=0)
    if len(all_pixels) < 100:
        return None

    median = np.median(all_pixels, axis=0)
    std = np.std(all_pixels, axis=0)

    # If border is uniform (low std), use it as bgcolor
    if std.max() < 30:
        return tuple(median.astype(int))
    return None


def _has_transparent_background(alpha: np.ndarray, mask_np: np.ndarray) -> bool:
    """True if most unmasked border pixels are fully transparent."""
    h, w = alpha.shape
    border = max(int(min(h, w) * 0.05), 10)
    is_border = np.ones((h, w), dtype=bool)
    is_border[border:-border, border:-border] = False
    samples = alpha[is_border & (mask_np < 128)]
    return samples.size > 0 and float((samples == 0).mean()) > 0.5


def _surroundings(mask_np: np.ndarray) -> np.ndarray:
    """Boolean mask of the unpainted pixels just around the stroke."""
    radius = max(int(min(mask_np.shape) * 0.01), 5)
    painted = (mask_np > 127).astype(np.uint8)
    kernel = np.ones((2 * radius + 1, 2 * radius + 1), np.uint8)
    return (cv2.dilate(painted, kernel) - painted).astype(bool)


def _is_background_stroke(matches_background: np.ndarray, mask_np: np.ndarray) -> bool:
    """True if the stroke is mostly surrounded by background rather than by the product."""
    samples = matches_background[_surroundings(mask_np)]
    return samples.size == 0 or float(samples.mean()) > 0.5


def _inpaint_with_lama(img_np: np.ndarray, mask_np: np.ndarray) -> np.ndarray:
    if fake_models.enabled():
        return fake_models.inpaint(img_np, mask_np)
    return model_process.models.run("inpaint", {}, img_np, mask_np)


def run_lama(img_np: np.ndarray, mask_np: np.ndarray) -> np.ndarray:
    """Runs in the model process."""
    try:
        from iopaint.schema import HDStrategy, InpaintRequest
    except ImportError:
        raise ApiError(501, "not_installed", "AI repair is not installed on this server.") from None

    config = InpaintRequest(
        hd_strategy=HDStrategy.CROP,
        hd_strategy_crop_trigger_size=800,
        hd_strategy_crop_margin=128,
    )
    result_bgr = get_model_manager()(img_np, mask_np, config)
    return cv2.cvtColor(result_bgr, cv2.COLOR_BGR2RGB)


def inpaint_image(image_path: Path, mask_b64: str, mode: str = "auto") -> bytes:
    """
    Inpaint masked areas, preserving transparency.
    mode: "auto" (fill strokes on a plain background, repair strokes on the product with AI),
          "ai" (always LaMa), "fill" (always fill with the background if it is plain)
    On a cutout the background is transparent, so filling erases the masked area.
    """
    img = load_image(image_path)
    alpha = np.array(img.getchannel("A")) if img.mode == "RGBA" else None
    img_np = np.array(flatten(img))
    h, w = img_np.shape[:2]
    mask_np = _decode_mask(mask_b64, w, h)

    # Blur mask edges for smooth blending
    blend = cv2.GaussianBlur(mask_np.astype(np.float32), (21, 21), 7) / 255.0

    transparent_bg = alpha is not None and _has_transparent_background(alpha, mask_np)
    bgcolor = None if transparent_bg else _detect_bgcolor(img_np, mask_np)
    fill = mode in ("auto", "fill") and (transparent_bg or bgcolor is not None)
    if fill and mode == "auto":
        if transparent_bg:
            is_background = alpha < 128
        else:
            is_background = np.abs(img_np.astype(int) - np.array(bgcolor)).max(axis=2) < 40
        fill = _is_background_stroke(is_background, mask_np)

    if not fill:
        result = _inpaint_with_lama(img_np, mask_np)
    elif transparent_bg:
        result = np.array(img.convert("RGB"))
        alpha = (alpha * (1 - blend)).astype(np.uint8)
    else:
        weight = blend[:, :, None]
        result = (np.array(bgcolor) * weight + img_np * (1 - weight)).astype(np.uint8)

    if alpha is None:
        return to_png(Image.fromarray(result))
    return to_png(clear_hidden_pixels(Image.fromarray(np.dstack([result, alpha]))))
