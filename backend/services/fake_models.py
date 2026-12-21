"""Instant stand-ins for the AI models, for frontend development and tests.

Enabled by setting STUDIO_FAKE_MODELS=1. Results are deliberately crude.
"""
import os

import cv2
import numpy as np
from PIL import Image, ImageDraw


def enabled() -> bool:
    return os.environ.get("STUDIO_FAKE_MODELS") == "1"


def background_mask(img: Image.Image) -> Image.Image:
    """Keeps an ellipse in the middle of the image."""
    w, h = img.size
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).ellipse((w // 8, h // 8, w - w // 8, h - h // 8), fill=255)
    return mask


def inpaint(img_np: np.ndarray, mask_np: np.ndarray) -> np.ndarray:
    return cv2.inpaint(img_np, (mask_np > 127).astype(np.uint8), 5, cv2.INPAINT_TELEA)
