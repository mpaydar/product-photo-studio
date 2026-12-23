"""Instant stand-ins for the AI models, for frontend development and tests.

Enabled by setting STUDIO_FAKE_MODELS=1. Results are deliberately crude.
"""
import os

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


def enabled() -> bool:
    return os.environ.get("STUDIO_FAKE_MODELS") == "1"


def background_mask(img: Image.Image) -> Image.Image:
    """Keeps an ellipse with SIMULATED cut out of it, so nobody takes it for the real AI."""
    w, h = img.size
    mask = Image.new("L", img.size, 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((w // 8, h // 8, w - w // 8, h - h // 8), fill=255)
    font = ImageFont.load_default(max(w * 0.11, 4))
    draw.text((w / 2, h / 2), "SIMULATED", fill=0, font=font, anchor="mm", stroke_width=round(w / 250), stroke_fill=0)
    return mask


def inpaint(img_np: np.ndarray, mask_np: np.ndarray) -> np.ndarray:
    return cv2.inpaint(img_np, (mask_np > 127).astype(np.uint8), 5, cv2.INPAINT_TELEA)


def tap_masks(points: np.ndarray, labels: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Three discs around the points, small to large, as logits in the 256x256 space of the tap model."""
    centre = points.reshape(-1, 2).mean(axis=0) / 4
    yy, xx = np.mgrid[0:256, 0:256]
    distance = np.hypot(xx - centre[0], yy - centre[1])
    masks = np.stack([(radius - distance) / 4 for radius in (20, 50, 110)]).astype(np.float32)
    return masks, np.array([0.9, 0.6, 0.5], np.float32)


def text_lines(rgb: np.ndarray) -> list[dict]:
    """No text: tests that need some set their own lines (monkeypatch text_read.read_lines)."""
    return []
