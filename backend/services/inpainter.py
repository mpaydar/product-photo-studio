import io
import base64
from pathlib import Path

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


def inpaint_image(image_path: Path, mask_b64: str) -> bytes:
    # Load image as RGB numpy array
    img_np = _load_image_np(image_path)

    # Decode mask from base64 PNG
    mask_data = base64.b64decode(mask_b64)
    mask_img = Image.open(io.BytesIO(mask_data)).convert("L")
    mask_img = mask_img.resize((img_np.shape[1], img_np.shape[0]), Image.NEAREST)
    # LaMa model expects [H, W] 2D mask (255 = area to repaint)
    mask_np = np.array(mask_img)

    config = IOPaintInpaintRequest(
        hd_strategy=HDStrategy.CROP,
        hd_strategy_crop_trigger_size=800,
        hd_strategy_crop_margin=128,
    )

    manager = get_model_manager()
    # Returns BGR image
    result_bgr = manager(img_np, mask_np, config)
    result_rgb = cv2.cvtColor(result_bgr, cv2.COLOR_BGR2RGB)

    result_img = Image.fromarray(result_rgb)
    buf = io.BytesIO()
    result_img.save(buf, format="PNG")
    return buf.getvalue()
