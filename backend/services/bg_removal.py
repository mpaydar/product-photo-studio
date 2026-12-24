import hashlib
import logging
import os
from pathlib import Path
from typing import Callable, NamedTuple, Optional, Tuple

import numpy as np
from PIL import Image, ImageChops

from backend.errors import ApiError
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
# What requests from outside may ask for: only the pinned lite file, whose sha256 is checked and whose memory check
# (MIN_MEMORY_MB) is measured. The others are rembg's unchecked downloads, several times larger: kept for tests and
# trials run from code, never chosen by a request, nor by a batch stored before requests were limited.
PUBLIC_MODELS = [DEFAULT_MODEL]


def public_model(name: str) -> str:
    """The model a job may run: a stored name that isn't public (from before requests were limited) runs as lite."""
    return name if name in PUBLIC_MODELS else DEFAULT_MODEL

# Exported from the author's BiRefNet_lite (commit 2ae66b9) at ONNX opset 22 with native deformable convolutions:
# it matches the author's PyTorch output (checked on 5 public photos: no pixel changes side) and needs about 2.1 GB
# per photo instead of 6.4 GB for rembg's file, whose emulated convolutions drift slightly (IoU 0.964 on one).
# Kept out of git; set STUDIO_MODEL_FILE to its path. Without it, or with another file, no cutout runs: photos wait
# and the log says why. Never rembg's own download instead (unchecked, larger, a different file).
LITE_FILE = os.environ.get("STUDIO_MODEL_FILE") or None
MODEL_UNAVAILABLE = "Background removal isn't set up correctly on this computer."
LITE_SHA256 = "80427554304ad7ff373b9efa69a97ed2d78106332a0ef82d812d75681cdbb954"

_sessions: dict[str, object] = {}
logger = logging.getLogger(__name__)
# Tests replace rembg with a fake (conftest.py) and run it without the pinned file: only they set this
UNPINNED_FOR_TESTS = False
_problem_for: Optional[tuple] = None  # (path, size, mtime) the answer below is for: hashing 187 MB once, not per photo
_problem: Optional[str] = None


def _checked(path: Path, expected: str = "") -> str:
    """Never load a model file other than the one that was measured."""
    digest = hashlib.sha256()
    if not path.is_file():
        logger.error("The model file %s does not exist", path)
        raise ApiError(503, "model_unavailable", MODEL_UNAVAILABLE)
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    if digest.hexdigest() != (expected or LITE_SHA256):
        logger.error("%s is not the expected model file (sha256 %s), so it is not loaded", path, digest.hexdigest())
        raise ApiError(503, "model_unavailable", MODEL_UNAVAILABLE)
    return str(path)


def describe_model() -> str:
    """For the start-up log: which cutout model file will be used."""
    if LITE_FILE:
        return f"Cutout model: {LITE_FILE} (must have sha256 {LITE_SHA256}; checked when loaded)"
    return ("Cutout model: STUDIO_MODEL_FILE is not set, so no cutout runs: photos wait. "
            f"Set it to the pinned {DEFAULT_MODEL} file (sha256 {LITE_SHA256}) in production")


def model_problem() -> Optional[str]:
    """Why cutouts can't run now, or None. The pinned file is checked once per change of the file, not per photo."""
    global _problem_for, _problem
    if fake_models.enabled() or UNPINNED_FOR_TESTS:
        return None
    if not LITE_FILE:
        return f"STUDIO_MODEL_FILE is not set: cutouts need the pinned {DEFAULT_MODEL} file (sha256 {LITE_SHA256})"
    path = Path(LITE_FILE)
    try:
        st = path.stat()
        key = (str(path), st.st_size, st.st_mtime_ns)
    except OSError:
        return f"The model file {path} (STUDIO_MODEL_FILE) does not exist"
    if key != _problem_for:
        try:
            _checked(path)
            _problem = None
        except ApiError:
            _problem = f"{path} (STUDIO_MODEL_FILE) is not the pinned {DEFAULT_MODEL} file (sha256 {LITE_SHA256})"
        _problem_for = key
    return _problem


def _lite_session(options):
    from rembg.sessions.birefnet_general_lite import BiRefNetSessionGeneralLite

    path = _checked(Path(LITE_FILE))

    class Local(BiRefNetSessionGeneralLite):
        @classmethod
        def download_models(cls, *args, **kwargs):
            return path

    return Local(DEFAULT_MODEL, options)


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
        if model_name == DEFAULT_MODEL and LITE_FILE:
            _sessions[model_name] = _lite_session(options)
        elif model_name == DEFAULT_MODEL and not UNPINNED_FOR_TESTS:  # never rembg's own lite download instead
            logger.error("STUDIO_MODEL_FILE is not set, so the cutout model is not loaded")
            raise ApiError(503, "model_unavailable", MODEL_UNAVAILABLE)
        else:
            _sessions[model_name] = new_session(model_name, sess_opts=options)
            _log_rembg_file(model_name)
    return _sessions[model_name]


def _log_rembg_file(model_name: str) -> None:
    """rembg's own download is not checked: at least record which file it was."""
    home = os.environ.get("U2NET_HOME") or os.path.join(os.path.expanduser("~"), ".u2net")
    path = Path(home) / f"{model_name}.onnx"
    if path.is_file():
        digest = hashlib.sha256()
        with open(path, "rb") as f:
            for block in iter(lambda: f.read(1 << 20), b""):
                digest.update(block)
        logger.warning("Loaded rembg's own %s, not a checked file: %s, sha256 %s", model_name, path, digest.hexdigest())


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


def _predict_masks(img: Image.Image, model: str) -> Tuple[Image.Image, Optional[np.ndarray]]:
    """The mask to cut with, and the model's raw one (None from the stand-ins)."""
    if fake_models.enabled():
        return fake_models.background_mask(img), None
    raw = model_process.models.run("mask", {"model": model}, np.array(img))
    return Image.fromarray(raw).point(_stretch_levels), raw


def _predict_mask(img: Image.Image, model: str) -> Image.Image:
    return _predict_masks(img, model)[0]


def remove_background(
    image_path: Path,
    model: str = DEFAULT_MODEL,
    bgcolor: Optional[Tuple[int, int, int, int]] = None,
    on_stage: Optional[Callable[[str], None]] = None,
    on_raw: Optional[Callable[[Optional[np.ndarray]], None]] = None,
) -> bytes:
    """on_stage("edges") is called when the model is done and the edges are cleaned, for honest progress; on_raw
    gets the model's raw mask for the edge check (Predicted.raw)."""
    predicted = predict(image_path, model)
    if on_raw:
        on_raw(predicted.raw)
    if on_stage:
        on_stage("edges")
    return finish(predicted, bgcolor)


class Predicted(NamedTuple):
    img: Image.Image  # the upload
    rgb: Image.Image
    mask: Image.Image  # at full size
    raw: Optional[np.ndarray]  # the model's own mask, at most 2048 px, for the edge check: only from the model its
    # rule was tested on. Never stored


def predict(image_path: Path, model: str = DEFAULT_MODEL) -> Predicted:
    """The model's part (in the model process's turn). finish() does the rest, which needs no model: the batch
    worker runs it alongside the next photo's model run."""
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

    mask, raw = _predict_masks(model_input, model)
    mask = mask.convert("L")
    if mask.size != rgb.size:
        mask = mask.resize(rgb.size, Image.LANCZOS)

    # Areas that were already transparent in the upload stay transparent
    if img.mode == "RGBA":
        mask = ImageChops.darker(mask, img.getchannel("A"))
    return Predicted(img, rgb, mask, raw if model == DEFAULT_MODEL else None)


def finish(predicted: Predicted, bgcolor: Optional[Tuple[int, int, int, int]] = None) -> bytes:
    """The mask applied to the full-size photo, without the old background's colour in its edges, as a PNG."""
    img, rgb, mask, _ = predicted
    cutout = (img if fake_models.enabled() else clean_edges(rgb, mask)).convert("RGBA")
    if img.mode == "RGBA":  # pixels that were already see-through have their own colour, without a background
        cutout.paste(img, mask=img.getchannel("A").point(lambda a: 0 if a == 255 else 255))
    cutout.putalpha(mask)

    if bgcolor:
        bg = Image.new("RGBA", cutout.size, bgcolor)
        return to_png(Image.alpha_composite(bg, cutout).convert("RGB"))
    return to_png(clear_hidden_pixels(cutout))
