"""The process that runs AI models: python -m backend.services.model_worker

It is separate from the web server because a model needs several GB. If the system runs out of
memory, only this process is lost. See model_process.py for the other side.
"""
import json
import logging
import os
import struct
import sys
import threading
import time
from typing import Any, BinaryIO, Callable, Optional

import numpy as np

from backend.errors import ApiError

logger = logging.getLogger(__name__)

Execute = Callable[[str, dict, list[np.ndarray]], np.ndarray]


def execute(op: str, params: dict, arrays: list[np.ndarray]) -> np.ndarray:
    if op == "mask":
        from backend.services.bg_removal import run_model

        return np.asarray(run_model(arrays[0], params["model"]), np.uint8)
    if op == "inpaint":
        from backend.services.inpainter import run_lama

        return np.asarray(run_lama(arrays[0], arrays[1]), np.uint8)
    if op == "tap_encode":
        from backend.services.tap_model import encode

        return encode(arrays[0])
    if op == "tap_decode":
        from backend.services.tap_model import decode

        return decode(arrays[:3], arrays[3], arrays[4])
    if op == "detect":
        from backend.services.detector import detect

        return detect(arrays[0])
    if op == "ocr":
        import json

        from backend.services.text_read import run_lines

        return np.frombuffer(json.dumps(run_lines(arrays[0], params["turns"])).encode(), np.uint8)
    if op == "unload":
        return unload(params["models"])
    raise ValueError(f"Unknown operation: {op}")


def unload(models: list[str]) -> list[np.ndarray]:
    """Drop models and give their memory back to the system."""
    import gc
    import sys

    if "cutout" in models and "backend.services.bg_removal" in sys.modules:
        sys.modules["backend.services.bg_removal"]._sessions.clear()
    if "erase" in models and "backend.services.inpainter" in sys.modules:
        sys.modules["backend.services.inpainter"]._model_manager = None
    if "detector" in models and "backend.services.detector" in sys.modules:
        sys.modules["backend.services.detector"]._model.clear()
    if "tap" in models and "backend.services.tap_model" in sys.modules:
        sys.modules["backend.services.tap_model"]._sessions.clear()
    if "ocr" in models and "backend.services.text_read" in sys.modules:
        sys.modules["backend.services.text_read"].unload()
    gc.collect()
    try:
        import ctypes

        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except (OSError, AttributeError):
        pass
    return []


def send(stream: BinaryIO, header: dict, arrays: list[np.ndarray]) -> None:
    arrays = [np.ascontiguousarray(a) for a in arrays]
    head = json.dumps({**header, "shapes": [a.shape for a in arrays], "dtypes": [a.dtype.str for a in arrays]}).encode()
    stream.write(struct.pack(">I", len(head)) + head)
    for array in arrays:
        stream.write(array.tobytes())
    stream.flush()


def receive(stream: BinaryIO) -> Optional[tuple[dict, list[np.ndarray]]]:
    """Returns None if the other side is gone."""
    size = stream.read(4)
    if len(size) < 4:
        return None
    head = stream.read(struct.unpack(">I", size)[0])
    try:
        header = json.loads(head)
    except ValueError:
        return None
    arrays = []
    for shape, dtype in zip(header["shapes"], header.get("dtypes") or ["|u1"] * len(header["shapes"])):
        dtype = np.dtype(dtype)
        if dtype.str not in ("|u1", "<f4", "<i4", "|b1"):
            return None
        size = int(np.prod(shape)) * dtype.itemsize
        data = stream.read(size)
        if len(data) < size:
            return None
        arrays.append(np.frombuffer(data, dtype).reshape(shape))
    return header, arrays


def _exit_with_parent(parent: int) -> None:
    while os.getppid() == parent:
        time.sleep(1)
    os._exit(1)


def serve(run: Execute) -> None:
    try:  # when memory runs out, the kernel should stop this process and not the web server
        with open("/proc/self/oom_score_adj", "w") as f:
            f.write("1000")
    except OSError:
        pass
    threading.Thread(target=_exit_with_parent, args=(os.getppid(),), daemon=True).start()

    # Libraries may print, which must not end up between the results
    results = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    while (request := receive(sys.stdin.buffer)) is not None:
        header, arrays = request
        reply: dict[str, Any] = {"ok": True}
        output: list[np.ndarray] = []
        try:
            result = run(header["op"], header["params"], arrays)
            output = list(result) if isinstance(result, (list, tuple)) else [result]
        except ApiError as exc:
            reply = {"ok": False, "status": exc.status_code, "code": exc.code, "message": exc.detail}
        except Exception:
            logger.exception("The model failed")
            reply = {"ok": False}
        send(results, reply, output)


if __name__ == "__main__":
    serve(execute)
