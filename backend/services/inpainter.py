import io
import base64
from pathlib import Path
from typing import Optional, Tuple

import cv2
import numpy as np
import torch
from PIL import Image, ImageFile

ImageFile.LOAD_TRUNCATED_IMAGES = True

from iopaint.model_manager import ModelManager
from iopaint.schema import InpaintRequest as IOPaintInpaintRequest, HDStrategy

_model_manager: ModelManager | None = None


def get_model_manager() -> ModelManager:
    global _model_manager
    if _model_manager is None:
        if torch.cuda.is_available():
            device = torch.device("cuda")
        elif torch.backends.mps.is_available():
            device = torch.device("mps")
        else:
            device = torch.device("cpu")
        _model_manager = ModelManager(name="lama", device=device)
    return _model_manager


def _load_image_np(image_path: Path) -> np.ndarray:
    """Load image as RGB numpy array, using OpenCV for progressive JPEG support."""
    bgr = cv2.imread(str(image_path))
    if bgr is not None and bgr.mean() > 0:
        return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    img = Image.open(image_path).convert("RGB")
    return np.array(img)


def _decode_mask(mask_b64: str, target_w: int, target_h: int) -> np.ndarray:
    """Decode base64 PNG mask and resize to target dimensions."""
    mask_data = base64.b64decode(mask_b64)
    mask_img = Image.open(io.BytesIO(mask_data)).convert("L")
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


def inpaint_image(image_path: Path, mask_b64: str, mode: str = "auto") -> bytes:
    """
    Inpaint masked areas.
    mode: "auto" (detect bg and fill or use AI), "ai" (always LaMa), "fill" (always fill with detected bg color)
    """
    img_np = _load_image_np(image_path)
    h, w = img_np.shape[:2]
    mask_np = _decode_mask(mask_b64, w, h)

    # Decide whether to fill with solid color or use AI
    use_fill = False
    bgcolor = None

    if mode in ("auto", "fill"):
        bgcolor = _detect_bgcolor(img_np, mask_np)
        if bgcolor is not None:
            use_fill = True

    if mode == "ai":
        use_fill = False

    if use_fill and bgcolor is not None:
        # Simple fill: replace masked pixels with bgcolor
        result = img_np.copy()
        fill_mask = mask_np > 127

        # Apply gaussian blur to mask edges for smooth blending
        blur_mask = cv2.GaussianBlur(mask_np.astype(np.float32), (21, 21), 7)
        blur_mask = blur_mask / 255.0

        bg = np.full_like(img_np, bgcolor, dtype=np.uint8)
        # Blend: result = bg * alpha + original * (1 - alpha)
        for c in range(3):
            result[:, :, c] = (bg[:, :, c] * blur_mask + img_np[:, :, c] * (1 - blur_mask)).astype(np.uint8)

        result_img = Image.fromarray(result)
    else:
        # AI inpainting with LaMa
        config = IOPaintInpaintRequest(
            hd_strategy=HDStrategy.CROP,
            hd_strategy_crop_trigger_size=800,
            hd_strategy_crop_margin=128,
        )
        manager = get_model_manager()
        result_bgr = manager(img_np, mask_np, config)
        result_rgb = cv2.cvtColor(result_bgr, cv2.COLOR_BGR2RGB)
        result_img = Image.fromarray(result_rgb)

    buf = io.BytesIO()
    result_img.save(buf, format="PNG")
    return buf.getvalue()
