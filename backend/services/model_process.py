"""Starts the model process when needed, and survives losing it."""
import logging
import os
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, Iterator, Optional

import numpy as np

from backend.errors import ApiError
from backend.services.model_worker import receive, send

logger = logging.getLogger(__name__)

# BiRefNet-lite was measured at up to 7.3 GB for one photo
# Free memory needed before a model runs: the measured peak of one photo plus a margin. With the opset 22
# file (STUDIO_MODEL_FILE) a photo peaked at 2.0-2.2 GB, model loading included; rembg's own file at 6.2-6.4 GB.
MIN_MEMORY_MB = int(os.environ.get("STUDIO_MODEL_MEMORY_MB") or (2800 if os.environ.get("STUDIO_MODEL_FILE") else 7500))
TIMEOUT_SECONDS = float(os.environ.get("STUDIO_MODEL_TIMEOUT") or 600)
STOP_CHECK_SECONDS = 0.2
MEMORY_SAMPLE_SECONDS = 0.5  # for the log at the end of each run
MEMORY_WAIT_SECONDS = 120.0  # for a photo someone is looking at; batches wait as long as needed
IDLE_SECONDS = 600.0  # then a model is unloaded; with none left the process stops
# Tap to choose (SAM 2.1 tiny): measured at 1.2 GB at most, preparing included
TAP_MEMORY_MB = int(os.environ.get("STUDIO_TAP_MEMORY_MB") or 1500)
TAP_IDLE_SECONDS = 300.0  # taps come in short sessions; the prepared features are kept outside the process

# Which model each operation loads. Each is loaded, counted and unloaded on its own.
OP_MODEL = {"mask": "cutout", "inpaint": "erase", "tap_encode": "tap", "tap_decode": "tap", "detect": "detector",
            "ocr": "ocr"}
# The clutter detector (EfficientDet-Lite2 int8): measured well under 1.2 GB
DETECTOR_MEMORY_MB = int(os.environ.get("STUDIO_DETECTOR_MEMORY_MB") or 600)


# Reading text (RapidOCR, PP-OCRv6 small): its three model files are 31 MB; to be measured, so a margin for now
# Measured 2026-12-22, a dense 1418x1920 label, peak of the whole process: 836 MB on the i3-550 with the turned reads
# (784 upright), 696 on moeserver (591). 1000 leaves room for the photo being decoded.
OCR_MEMORY_MB = int(os.environ.get("STUDIO_OCR_MEMORY_MB") or 1000)

# The seller's box, in the server itself, beside the loaded models. For a 25 MP photo; a smaller one needs less.
# Measured 2026-12-25 on a Mac with a made-up cutout, on top of what the server holds: drawing it (boxes.draw) 333 MB,
# 461 with the seller's work; working out what they changed (first_work with the drawing, after_change) up to 517
BOX_MEMORY_MB = int(os.environ.get("STUDIO_BOX_MEMORY_MB") or 600)
BOX_WORK_MEMORY_MB = int(os.environ.get("STUDIO_BOX_WORK_MEMORY_MB") or 700)
BOX_WAIT_SECONDS = 20.0  # for a new cutout: the next photo is in the model meanwhile, so the queue hardly waits
BOX_IN_THE_WAY_SECONDS = 10.0  # for a model that has room once the box being drawn is done: up to 7.6 s on the i3-550
BOX_MOVE_WAIT_SECONDS = 10.0  # for a box a seller moves, or their tap on a photo with one: they are watching


def box_need(pixels: int, work: bool = False) -> int:
    """MB for a box on a photo of this many pixels. work: what the seller changed is worked out as well."""
    return round(100 + max(0, (BOX_WORK_MEMORY_MB if work else BOX_MEMORY_MB) - 100) * pixels / 25e6)


def memory_needed(model: str) -> int:
    return {"tap": TAP_MEMORY_MB, "detector": DETECTOR_MEMORY_MB, "ocr": OCR_MEMORY_MB}.get(model, MIN_MEMORY_MB)


def idle_seconds(model: str) -> float:
    return TAP_IDLE_SECONDS if model in ("tap", "detector") else IDLE_SECONDS

ROOT = Path(__file__).parents[2]


class LowMemory(ApiError):
    def __init__(self) -> None:
        super().__init__(503, "low_memory", "There is not enough free memory to process photos right now. "
                         "Close other programs or try again later.", retry_after=60)


class BoxInTheWay(LowMemory):
    """There is room for the model, but a box being drawn still takes it."""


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


class Stopped(Exception):
    """The run was stopped by its caller (stop_when), not by a fault: the process is restarted for the next run."""


class ModelProcess:
    def __init__(self, command: Optional[list[str]] = None):
        self._command = command or [sys.executable, "-m", "backend.services.model_worker"]
        self._lock = threading.Lock()
        self._box = threading.Lock()  # one box is drawn at a time
        self._process: Optional[subprocess.Popen] = None
        self._idle: Optional[threading.Timer] = None
        self._closing = threading.Event()
        self._loaded: dict[str, float] = {}  # model: when it was last used (time.monotonic)
        self.current: Optional[str] = None  # the model running now, or checking whether it can
        self._box_takes = 0  # MB for the box being drawn now
        self.taps_waiting = 0  # batch photos let taps go first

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

    def _needed(self, model: str) -> int:
        """The model's own need, plus that of every other model that stays loaded beside it."""
        return memory_needed(model) + sum(memory_needed(other) for other in self._loaded if other != model)

    def has_memory(self, model: str = "cutout") -> bool:
        memory = self._memory()
        return memory is None or sum(memory) >= self._needed(model) + self._box_takes

    def has_memory_after_box(self, model: str = "cutout") -> bool:
        """has_memory(), but if only the box being drawn is in the way, wait for that: it takes a few seconds.
        BoxInTheWay if it takes longer."""
        deadline = time.monotonic() + BOX_IN_THE_WAY_SECONDS
        while not self.has_memory(model):
            memory, box = self._memory(), self._box_takes
            if not box or memory is None or sum(memory) < self._needed(model):
                return self.has_memory(model)
            if time.monotonic() >= deadline or self._closing.wait(0.1):
                raise BoxInTheWay
        return True

    def has_box_memory(self, needed: int) -> bool:
        """Room for a box. While a model runs, it and the others loaded may still grow to their own need; before the
        next run they check for themselves."""
        memory = self._memory()
        if memory is None or self.current is None:
            return memory is None or memory[0] >= needed
        return sum(memory) >= sum(memory_needed(m) for m in {*tuple(self._loaded), self.current} if m) + needed

    @contextmanager
    def box_memory(self, seconds: float, needed: int) -> Iterator[None]:
        """One box at a time, with `needed` MB for it. LowMemory if there is none within `seconds`. The box and a
        model each say that they start before they check: whichever comes second counts the first. A box that only
        waits says nothing, so that it holds up no model."""
        deadline = time.monotonic() + seconds
        if not self._box.acquire(timeout=seconds):
            raise LowMemory
        try:
            while True:
                self._box_takes = needed
                if self.has_box_memory(needed):
                    break
                self._box_takes = 0
                if time.monotonic() >= deadline or self._closing.wait(0.5):
                    self.log_memory(f"No memory for a box ({needed} MB)")
                    raise LowMemory
            yield
        finally:
            self._box_takes = 0
            self._box.release()

    @contextmanager
    def _starting(self, model: str) -> Iterator[None]:
        self.current = model
        try:
            yield
        finally:
            self.current = None

    def log_memory(self, event: str, model: str = "cutout") -> None:
        available, held = self._memory() or (-1, -1)
        logger.info("%s: %d MB available, %d MB held by the model process, %d MB needed for %s (loaded: %s)",
                    event, available, held, self._needed(model), model, ", ".join(sorted(self._loaded)) or "none")

    def wait_for_memory(self, model: str = "cutout") -> None:
        """Give other programs a moment to finish. Ends early at shutdown."""
        deadline = time.monotonic() + MEMORY_WAIT_SECONDS
        while not self.has_memory(model) and time.monotonic() < deadline:
            if self._closing.wait(1):
                return

    def run(self, op: str, params: dict, *arrays: np.ndarray,
            stop_when: Optional[Callable[[], bool]] = None) -> np.ndarray:
        return self.run_all(op, params, *arrays, stop_when=stop_when)[0]

    def run_all(self, op: str, params: dict, *arrays: np.ndarray,
                stop_when: Optional[Callable[[], bool]] = None) -> list[np.ndarray]:
        """Every array the operation returns. stop_when, checked a few times a second while it runs: true stops the
        run (the process is ended, Stopped raised), for work that should give way."""
        model = OP_MODEL.get(op, op)
        with self._lock, self._starting(model):  # before the check: see box_memory
            if self._idle:
                self._idle.cancel()
            if not self.has_memory_after_box(model):
                self.log_memory("Model run refused", model)
                self._schedule_stop()
                raise LowMemory
            if self.pid is None:
                self._discard()
                self._process = subprocess.Popen(self._command, cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            self.log_memory("Model run started", model)
            self._loaded[model] = time.monotonic()
            process = self._process
            assert process and process.stdin and process.stdout
            timed_out = threading.Event()

            def give_up() -> None:
                timed_out.set()
                process.kill()

            timer = threading.Timer(TIMEOUT_SECONDS, give_up)
            timer.start()
            finished, stopped = threading.Event(), threading.Event()

            def watch_stop() -> None:
                while not finished.wait(STOP_CHECK_SECONDS):
                    if stop_when():
                        stopped.set()
                        process.kill()
                        return

            if stop_when is not None:
                threading.Thread(target=watch_stop, daemon=True).start()
            watch = _MemoryWatch(process.pid)
            try:
                send(process.stdin, {"op": op, "params": params}, list(arrays))
                reply = receive(process.stdout)
            except OSError:  # it died while we were writing
                reply = None
            finally:
                finished.set()
                timer.cancel()
                watch.finish(op, "ended" if reply else "stopped")
            if reply is None:
                self._discard()
                if stopped.is_set():
                    logger.info("%s stopped to give way", op)
                    raise Stopped
                if timed_out.is_set():
                    raise ModelFailed("processing_timeout", "Processing this photo took too long.")
                logger.error("The model process stopped with code %s. -9 usually means out of memory.",
                             process.returncode)
                raise ModelFailed
            self._loaded[model] = time.monotonic()
            self._schedule_stop()
        header, output = reply
        if header["ok"]:
            return output
        if "code" in header:
            raise ApiError(header["status"], header["code"], header["message"])
        raise ModelFailed

    def _schedule_stop(self) -> None:
        """Wake up when the next loaded model has been idle long enough."""
        if self._loaded:
            due = min(used + idle_seconds(model) for model, used in self._loaded.items())
            delay = max(0.0, due - time.monotonic())
        else:
            delay = IDLE_SECONDS  # nothing loaded: only a stray process to stop
        self._idle = threading.Timer(delay, self._stop_if_idle)
        self._idle.daemon = True
        self._idle.start()

    def _stop_if_idle(self) -> None:
        if not self._lock.acquire(blocking=False):  # in use again; the run schedules the next check
            return
        try:
            now = time.monotonic()
            idle = [m for m, used in self._loaded.items() if now - used >= idle_seconds(m) - 0.01]
            if idle and len(idle) < len(self._loaded) and self.pid is not None:
                self._unload(idle)
            elif idle or not self._loaded:
                self._discard()
            if self._loaded:
                self._schedule_stop()
        finally:
            self._lock.release()

    def _unload(self, idle: list[str]) -> None:
        """Unload some models and keep the others. Stopping the process is the fallback."""
        process = self._process
        assert process and process.stdin and process.stdout
        try:
            send(process.stdin, {"op": "unload", "params": {"models": idle}}, [])
            reply = receive(process.stdout)
        except OSError:
            reply = None
        if reply is None or not reply[0]["ok"]:
            self._discard()
            return
        for model in idle:
            self._loaded.pop(model, None)
        self.log_memory("Unloaded " + ", ".join(idle))

    def _discard(self) -> None:
        self._loaded.clear()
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
