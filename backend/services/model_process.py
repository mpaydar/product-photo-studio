"""Starts the model process when needed, and survives losing it."""
import logging
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Optional

import numpy as np

from backend.errors import ApiError
from backend.services.model_worker import receive, send

logger = logging.getLogger(__name__)

# BiRefNet-lite was measured at up to 7.3 GB for one photo
# Free memory needed before a model runs: the measured peak of one photo plus a margin. With the opset 22
# file (STUDIO_MODEL_FILE) a photo peaked at 2.0-2.2 GB, model loading included; rembg's own file at 6.2-6.4 GB.
MIN_MEMORY_MB = int(os.environ.get("STUDIO_MODEL_MEMORY_MB") or (2800 if os.environ.get("STUDIO_MODEL_FILE") else 7500))
TIMEOUT_SECONDS = float(os.environ.get("STUDIO_MODEL_TIMEOUT") or 600)
MEMORY_SAMPLE_SECONDS = 0.5  # for the log at the end of each run
MEMORY_WAIT_SECONDS = 120.0  # for a photo someone is looking at; batches wait as long as needed
IDLE_SECONDS = 600.0  # then stop the process, to give back about 1 GB

ROOT = Path(__file__).parents[2]


class LowMemory(ApiError):
    def __init__(self) -> None:
        super().__init__(503, "low_memory", "There is not enough free memory to process photos right now. "
                         "Close other programs or try again later.", retry_after=60)


class ModelFailed(ApiError):
    def __init__(self, code: str = "processing_failed", message: str = "Processing this photo failed. Try again."):
        super().__init__(500, code, message)


class _MemoryWatch:
    """Lowest available memory and most the model process held during one run, for the log."""

    def __init__(self, pid: int) -> None:
        self._pid, self._start, self._done = pid, time.monotonic(), threading.Event()
        self.lowest: Optional[int] = None
        self.held = 0
        self._sample()
        threading.Thread(target=self._loop, daemon=True, name="model-memory").start()

    def _sample(self) -> None:
        available = _read_mb("/proc/meminfo", "MemAvailable")
        if available is not None:
            self.lowest = available if self.lowest is None else min(self.lowest, available)
        self.held = max(self.held, _read_mb(f"/proc/{self._pid}/status", "VmRSS") or 0)

    def _loop(self) -> None:
        while not self._done.wait(MEMORY_SAMPLE_SECONDS):
            self._sample()

    def finish(self, op: str, how: str) -> None:
        self._done.set()
        self._sample()
        logger.info("Model run %s (%s) after %.1f s: lowest %s MB available, model process held at most %d MB",
                    how, op, time.monotonic() - self._start, self.lowest if self.lowest is not None else "?", self.held)


def _read_mb(path: str, field: str) -> Optional[int]:
    try:
        with open(path) as f:
            for line in f:
                if line.startswith(field + ":"):
                    return int(line.split()[1]) // 1024
    except (OSError, ValueError):
        pass
    return None


class ModelProcess:
    def __init__(self, command: Optional[list[str]] = None):
        self._command = command or [sys.executable, "-m", "backend.services.model_worker"]
        self._lock = threading.Lock()
        self._process: Optional[subprocess.Popen] = None
        self._idle: Optional[threading.Timer] = None
        self._closing = threading.Event()

    @property
    def pid(self) -> Optional[int]:
        process = self._process
        return process.pid if process and process.poll() is None else None

    def _memory(self) -> Optional[tuple[int, int]]:
        """MB available, and MB the model process already holds. None if unknown (not Linux)."""
        available = _read_mb("/proc/meminfo", "MemAvailable")
        if available is None:
            return None
        return available, (_read_mb(f"/proc/{self.pid}/status", "VmRSS") if self.pid else None) or 0

    @property
    def busy(self) -> bool:
        """True while a photo is in the model."""
        return self._lock.locked()

    def has_memory(self) -> bool:
        memory = self._memory()
        return memory is None or sum(memory) >= MIN_MEMORY_MB

    def log_memory(self, event: str) -> None:
        available, held = self._memory() or (-1, -1)
        logger.info("%s: %d MB available, %d MB held by the model process, %d MB needed",
                    event, available, held, MIN_MEMORY_MB)

    def wait_for_memory(self) -> None:
        """Give other programs a moment to finish. Ends early at shutdown."""
        deadline = time.monotonic() + MEMORY_WAIT_SECONDS
        while not self.has_memory() and time.monotonic() < deadline:
            if self._closing.wait(1):
                return

    def run(self, op: str, params: dict, *arrays: np.ndarray) -> np.ndarray:
        with self._lock:
            if self._idle:
                self._idle.cancel()
            if not self.has_memory():
                self.log_memory("Model run refused")
                self._schedule_stop()
                raise LowMemory
            if self.pid is None:
                self._discard()
                self._process = subprocess.Popen(self._command, cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            self.log_memory("Model run started")
            process = self._process
            assert process and process.stdin and process.stdout
            timed_out = threading.Event()

            def give_up() -> None:
                timed_out.set()
                process.kill()

            timer = threading.Timer(TIMEOUT_SECONDS, give_up)
            timer.start()
            watch = _MemoryWatch(process.pid)
            try:
                send(process.stdin, {"op": op, "params": params}, list(arrays))
                reply = receive(process.stdout)
            except OSError:  # it died while we were writing
                reply = None
            finally:
                timer.cancel()
                watch.finish(op, "ended" if reply else "stopped")
            if reply is None:
                self._discard()
                if timed_out.is_set():
                    raise ModelFailed("processing_timeout", "Processing this photo took too long.")
                logger.error("The model process stopped with code %s. -9 usually means out of memory.",
                             process.returncode)
                raise ModelFailed
            self._schedule_stop()
        header, output = reply
        if header["ok"]:
            return output[0]
        if "code" in header:
            raise ApiError(header["status"], header["code"], header["message"])
        raise ModelFailed

    def _schedule_stop(self) -> None:
        self._idle = threading.Timer(IDLE_SECONDS, self._stop_if_idle)
        self._idle.daemon = True
        self._idle.start()

    def _stop_if_idle(self) -> None:
        if self._lock.acquire(blocking=False):  # otherwise it is in use again
            try:
                self._discard()
            finally:
                self._lock.release()

    def _discard(self) -> None:
        process, self._process = self._process, None
        if process:
            process.kill()
            process.wait()
            for pipe in (process.stdin, process.stdout):
                try:
                    pipe.close()  # type: ignore[union-attr]
                except OSError:
                    pass

    def open(self) -> None:
        self._closing.clear()

    def stop(self) -> None:
        """Stop at once, even during a run or while waiting. The interrupted run fails."""
        self._closing.set()
        process = self._process
        if self._idle:
            self._idle.cancel()
        if process:
            process.kill()


models = ModelProcess()
