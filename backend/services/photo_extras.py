"""What the iPhone app may send with a photo to help find its edge: a depth map. See docs/images-api.md, "Depth".

Private like the photo, and never part of it: kept in files of their own beside the original, deleted with it, and given
out by no address. A bad one never costs the seller the photo. Only recorded for now: no cutout uses them.
"""
import io
import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, NamedTuple, Optional

import numpy as np
from fastapi import Request
from PIL import Image
from starlette.datastructures import UploadFile

logger = logging.getLogger(__name__)

MAX_BYTES = 2 * 1024 * 1024
MAX_INFO_BYTES = 8 * 1024
MIN_SIDE, MAX_SIDE = 32, 2048
MAX_POINTS = 1024 * 1024  # of a depth map; an iPhone's has 768 x 576 at most
SHAPE_SLACK = 0.02  # how far its shape may be from the photo's: a map turned by a quarter is far more
KINDS = {"depth": ".bin"}
FIELDS = {"depth": ("depth", "depth_info")}
_NAME = re.compile(r"[A-Za-z0-9_.-]{1,64}")


@dataclass
class Extra:
    kind: str
    data: bytes
    info: dict[str, Any]  # only the fields read here: nothing else that was sent is kept


class Sent(NamedTuple):
    """The form fields as they came: checked once the photo is known (check)."""
    data: Optional[bytes]
    info: Optional[str]
    problem: Optional[str] = None


class _Bad(Exception):
    pass


async def read_form(request: Request, files: int = 1) -> dict[str, Sent]:
    """The fields that were sent. Read from the form itself: declared as parameters, a field of the wrong type would
    refuse the whole upload."""
    form, out = await request.form(), {}
    for kind, (file_field, info_field) in FIELDS.items():
        parts, infos = form.getlist(file_field), form.getlist(info_field)
        if not parts and not infos:
            continue
        if files != 1:
            out[kind] = Sent(None, None, "It is for one photo at a time.")
        elif len(parts) != 1 or not isinstance(parts[0], UploadFile) or len(infos) != 1 or not isinstance(infos[0], str):
            out[kind] = Sent(None, None, f"Send one file {file_field} and one text {info_field}.")
        else:
            data = await parts[0].read(MAX_BYTES + 1)
            too_large = len(data) > MAX_BYTES or len(infos[0].encode("utf-8", "replace")) > MAX_INFO_BYTES
            out[kind] = Sent(None, None, "It is too large.") if too_large else Sent(data, infos[0])
    return out


def check(sent: dict[str, Sent], photo: bytes, width: int, height: int) -> tuple[list[Extra], dict[str, dict]]:
    """Those fit to keep, and what to add to the answer about the others (depth_error). photo: the
    upload as it came, for its rotation tag; width and height: the upright photo's."""
    good, errors = [], {}
    for kind, part in sent.items():
        try:
            if part.problem:
                raise _Bad(part.problem)
            assert part.data is not None and part.info is not None
            info = _object(part.info)
            extra = _depth(part.data, info)
            if abs(extra.info["width"] * height / (extra.info["height"] * width) - 1) > SHAPE_SLACK:
                raise _Bad("Its shape isn't the photo's.")
            if extra.info["applied_orientation"] != _orientation(photo):
                raise _Bad("It was turned another way than the photo.")
            good.append(extra)
        except _Bad as exc:
            message = str(exc)
        except Exception as exc:  # whatever is wrong with it, the photo is saved. Never what it holds, in the log
            logger.warning("Could not read the %s sent with a photo: %s", kind, type(exc).__name__)
            message = "It could not be read."
        else:
            continue
        field = FIELDS[kind][0]
        logger.info("A photo is saved without its %s: %s", kind, message)
        errors[f"{field}_error"] = {"code": f"invalid_{field}", "message": message}
    return good, errors


def _orientation(photo: bytes) -> int:
    """The photo's rotation tag, 1 without a usable one: how load_image turns it."""
    with Image.open(io.BytesIO(photo)) as img:
        tag = img.getexif().get(0x0112, 1)
    return tag if tag in range(1, 9) else 1


def _object(text: str) -> dict:
    try:
        value = json.loads(text)
    except (ValueError, RecursionError):
        raise _Bad("Its info isn't valid JSON.") from None
    if not isinstance(value, dict) or type(value.get("v")) is not int or value["v"] != 1:
        raise _Bad("Its info needs \"v\": 1.")
    return value


def _whole(info: dict, name: str, low: int, high: int) -> int:
    value = info.get(name)
    if type(value) is not int or not low <= value <= high:
        raise _Bad(f"{name} must be a whole number from {low} to {high}.")
    return value


def _number(info: dict, name: str, low: float, high: float) -> float:
    value = info.get(name)
    if type(value) not in (int, float) or not low <= value <= high:  # NaN too
        raise _Bad(f"{name} must be a number from {low:g} to {high:g}.")
    return float(value)


def _one_of(info: dict, name: str, *values: Any) -> Any:
    for value in values:
        if type(info.get(name)) is type(value) and info[name] == value:
            return value
    raise _Bad(f"{name} must be one of: {', '.join(json.dumps(v) for v in values)}.")


def _source(info: dict) -> str:
    value = info.get("source")
    if not isinstance(value, str) or not _NAME.fullmatch(value):
        raise _Bad("source must be a short name.")
    return value


def _depth(data: bytes, info: dict) -> Extra:
    width, height = (_whole(info, side, MIN_SIDE, MAX_SIDE) for side in ("width", "height"))
    if width * height > MAX_POINTS:
        raise _Bad(f"It has more than {MAX_POINTS} points.")
    if len(data) != width * height * 2:
        raise _Bad("Its size isn't width x height x 2 bytes.")
    kept = {"v": 1, "width": width, "height": height, "kind": _one_of(info, "kind", "depth", "disparity"),
            "accuracy": _one_of(info, "accuracy", "absolute", "relative"),
            "quality": _one_of(info, "quality", "high", "low"), "filtered": _one_of(info, "filtered", True, False),
            "source": _source(info), "applied_orientation": _whole(info, "applied_orientation", 1, 8)}
    if info.get("zoom") is not None:
        kept["zoom"] = _number(info, "zoom", 0.1, 100)
    if info.get("from") is not None:
        kept["from"] = _one_of(info, "from", "photo", "stream")
    if info.get("dt_ms") is not None:
        kept["dt_ms"] = _number(info, "dt_ms", 0, 60_000)
    if info.get("calibration") is not None:
        calibration = info["calibration"]
        if not isinstance(calibration, dict):
            raise _Bad("calibration must be an object.")
        kept["calibration"] = {k: _number(calibration, k, -1e6, 1e6) for k in ("fx", "fy", "cx", "cy", "width", "height")}
    values = np.frombuffer(data, "<f2")
    seen = np.isfinite(values)
    if kept["kind"] == "depth":  # zero and below are holes; in disparity they can be very far away
        seen &= values > 0
    if not seen.any():
        raise _Bad("It has no usable point.")
    kept["valid"] = round(float(seen.mean()), 4)
    return Extra("depth", data, kept)


def load(path: Path, info: dict) -> np.ndarray:
    """For the cutout step: depth as float32 with the values as sent (info["kind"] says which).
    Upright, and the same part of the scene as the photo."""
    return np.frombuffer(path.read_bytes(), "<f2").reshape(info["height"], info["width"]).astype(np.float32)
