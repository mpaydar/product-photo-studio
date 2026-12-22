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

        return run_model(arrays[0], params["model"])
    if op == "inpaint":
        from backend.services.inpainter import run_lama

        return run_lama(arrays[0], arrays[1])
    raise ValueError(f"Unknown operation: {op}")


def send(stream: BinaryIO, header: dict, arrays: list[np.ndarray]) -> None:
    head = json.dumps({**header, "shapes": [a.shape for a in arrays]}).encode()
    stream.write(struct.pack(">I", len(head)) + head)
    for array in arrays:
        stream.write(np.ascontiguousarray(array, dtype=np.uint8).tobytes())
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
    for shape in header["shapes"]:
        data = stream.read(int(np.prod(shape)))
        if len(data) < np.prod(shape):
            return None
        arrays.append(np.frombuffer(data, np.uint8).reshape(shape))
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
            output = [run(header["op"], header["params"], arrays)]
        except ApiError as exc:
            reply = {"ok": False, "status": exc.status_code, "code": exc.code, "message": exc.detail}
        except Exception:
            logger.exception("The model failed")
            reply = {"ok": False}
        send(results, reply, output)


if __name__ == "__main__":
    serve(execute)
