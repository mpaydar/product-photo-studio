"""Edge brush jobs (UX's edge-brush spec, 2026-12-22): the seller paints bands along an unclear edge; the
outline is found again inside the bands only, by band_refine (Accuracy): the app's cutout model on one crop around
all bands, about 6 s on moeserver, so it runs as a job the app polls. No preview (supervisor, 2026-12-22): the
refined result is the only one shown. When the model can't run (not enough memory), band_refine.snap, which needs
no model, runs instead, and the answer says so ("method": "quick").

The result is a new cutout revision, as a tap's, so undo works the same. When more than band_refine.GIVE_UP of the
band would flip, nothing is saved ("undecided"): the app points to Bring back and Erase.
"""
import io
import itertools
import logging
import secrets
import threading
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

from backend.errors import ApiError
from backend.services import band_refine, fake_models, model_process
from backend.services.image_utils import load_image
from backend.services.library import Library

logger = logging.getLogger(__name__)

KEPT_JOBS = 200


@dataclass
class Stroke:
    points: list[list[float]]
    width: float  # at the app's 1600 px output, as UX's S/M/L (32/48/64)


def band_of(strokes: list[Stroke], size: tuple[int, int]) -> np.ndarray:
    band = np.zeros((size[1], size[0]), bool)
    for s in strokes:
        band |= band_refine.band_from_strokes([s.points], size, s.width)
    return band


def _box_json(band: np.ndarray) -> Optional[dict]:
    ys, xs = np.nonzero(band)
    if not len(xs):
        return None
    return {"x": int(xs.min()), "y": int(ys.min()), "width": int(xs.max() - xs.min() + 1),
            "height": int(ys.max() - ys.min() + 1)}


def _predict(crop: np.ndarray) -> np.ndarray:
    """The app's cutout model on a crop, as remove_background runs it (levels stretched)."""
    from backend.services.bg_removal import DEFAULT_MODEL, _predict_mask

    img = Image.fromarray(crop)
    small = img
    if max(img.size) > 2048:
        r = 2048 / max(img.size)
        small = img.resize((max(1, round(img.width * r)), max(1, round(img.height * r))), Image.LANCZOS)
    mask = _predict_mask(small, DEFAULT_MODEL).convert("L")
    if mask.size != img.size:
        mask = mask.resize(img.size, Image.LANCZOS)
    return np.asarray(mask)


def _png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _inputs(original: Path, cutout: Path) -> tuple[Image.Image, np.ndarray, np.ndarray]:
    cut = load_image(cutout).convert("RGBA")
    source = load_image(original).convert("RGB")
    if source.size != cut.size:
        source = source.resize(cut.size, Image.Resampling.LANCZOS)
    return cut, np.asarray(source), np.array(cut)[..., 3]


def _compose(cut: Image.Image, rgb: np.ndarray, new_alpha: np.ndarray) -> Image.Image:
    """The new alpha on the cutout: pixels coming back take the photo's own colour, edges are cleaned as for taps."""
    from backend.services.taps import _clean_changed_edges

    pixels = np.array(cut)
    old = pixels[..., 3].copy()
    revealed = (old == 0) & (new_alpha > 0)
    pixels[..., :3][revealed] = rgb[revealed]
    pixels[..., 3] = new_alpha
    result = Image.fromarray(pixels, "RGBA")
    if not fake_models.enabled():
        result = _clean_changed_edges(result, rgb, old != new_alpha)
    return result


@dataclass
class Job:
    id: str
    owner: str
    photo_id: str
    batch_id: Optional[str]
    base: int
    strokes: list[Stroke]
    seq: int
    state: str = "queued"  # running, done, undecided, failed
    revision: Optional[int] = None
    after: frozenset[int] = frozenset()  # the photo's jobs still pending when this one was sent, by seq
    changed: Optional[float] = None
    box: Optional[dict] = None
    error: Optional[str] = None
    method: Optional[str] = None  # "refine" (the model), or "quick" (snap) when the model couldn't run
    seconds: Optional[float] = None
    used_base: Optional[int] = None
    hold: Optional[str] = None  # Library.hold() until the job ends
    newest: Optional[int] = None  # the photo's newest cutout when it was sent: a box moved after that counts too

    def json(self, ahead: int) -> dict:
        return {"job_id": self.id, "state": self.state, "ahead": ahead if self.state == "queued" else 0,
                "revision": self.revision, "base_revision": self.used_base, "changed": self.changed, "box": self.box, "method": self.method,
                "seconds": self.seconds, "error": self.error}


class EdgeJobs:
    """One refine at a time, in the order sent; batch photos wait while a seller waits for one (as for taps)."""

    def __init__(self, library: Library):
        self.lib = library
        self._lock = threading.Lock()
        self._jobs: OrderedDict[str, Job] = OrderedDict()
        self._seq = itertools.count()
        self._runner = ThreadPoolExecutor(max_workers=1, thread_name_prefix="edge-refine")

    def _cutout(self, owner: str, photo_id: str, revision: int, batch_id: Optional[str]) -> tuple[Path, Path]:
        photo = self.lib._editable(owner, photo_id, batch_id)
        row = self.lib._one("SELECT name FROM revisions WHERE photo_id = ? AND number = ?", photo_id, revision)
        if row is None or row["name"] != "nobg":
            raise ApiError(422, "not_a_cutout", "The edge brush changes a cutout. Remove the background first.")
        original = self.lib._path(photo["batch_id"], self.lib._file_name(photo, "original"))
        return original, self.lib._revision_file(photo, revision)

    def submit(self, owner: str, photo_id: str, revision: int, strokes: list[Stroke],
               batch_id: Optional[str] = None) -> dict:
        token = self.lib.hold(photo_id)  # not moved to another item until the job ends (Library.move_photos)
        try:
            original, cutout = self._cutout(owner, photo_id, revision, batch_id)
            size = load_image(cutout).size
            band = band_of(strokes, size)
            if not band.any():
                raise ApiError(422, "invalid_strokes", "Paint along the edge inside the photo.")
        except BaseException:
            self.lib.release_hold(token)
            raise
        job = Job(secrets.token_urlsafe(12), owner, photo_id, batch_id, revision, strokes, next(self._seq),
                  box=_box_json(band), hold=token, newest=self.lib.newest_cutout(photo_id))
        with self._lock:
            job.after = frozenset(j.seq for j in self._jobs.values() if j.state in ("queued", "running")
                                  and (j.owner, j.photo_id, j.batch_id) == (owner, photo_id, batch_id))
            self._jobs[job.id] = job
            while len(self._jobs) > KEPT_JOBS:
                old_id, old = next(iter(self._jobs.items()))
                if old.state in ("queued", "running"):
                    break
                del self._jobs[old_id]
            model_process.models.taps_waiting += 1  # batch photos let the seller go first
        self._runner.submit(self._run, job)
        return job.json(self._ahead(job))

    def _ahead(self, job: Job) -> int:
        with self._lock:
            return sum(1 for j in self._jobs.values() if j.seq < job.seq and j.state in ("queued", "running"))

    def status(self, owner: str, photo_id: str, job_id: str, batch_id: Optional[str] = None) -> dict:
        self.lib._editable(owner, photo_id, batch_id)
        job = self._jobs.get(job_id)
        if job is None or (job.owner, job.photo_id, job.batch_id) != (owner, photo_id, batch_id):
            raise ApiError(404, "edge_job_expired", "Refine again: that edge job is no longer known.")
        return job.json(self._ahead(job))

    def _base_for(self, job: Job) -> int:
        """Strokes sent while an earlier refine of the same cutout was pending apply on top of its result. One that had
        already ended doesn't count: the app knew its result, so strokes on the older cutout mean it was undone."""
        base = job.base
        with self._lock:
            for j in sorted(self._jobs.values(), key=lambda j: j.seq):
                # Sent with the same cutout, or made on the one this job starts from: either way its strokes come first
                if j.seq in job.after and j.state == "done" and (j.base == job.base or j.used_base == base):
                    base = j.revision
        return base

    def _newest_for(self, job: Job) -> Optional[int]:
        """The same strokes sent again after low_memory count from when they were first sent: a box moved since then
        isn't one the seller painted them on. Asked when the job starts, as the one before may still run when it's sent."""
        with self._lock:
            before = max((j for j in self._jobs.values() if j.seq < job.seq and j.strokes == job.strokes and
                          (j.owner, j.photo_id, j.batch_id, j.base) == (job.owner, job.photo_id, job.batch_id, job.base)),
                         key=lambda j: j.seq, default=None)
        return before.newest if before and before.error == "low_memory" else job.newest

    def _run(self, job: Job) -> None:
        try:
            job.state = "running"
            job.newest = self._newest_for(job)
            job.used_base = base = self._base_for(job)
            original, cutout = self._cutout(job.owner, job.photo_id, base, job.batch_id)
            cut, rgb, alpha = _inputs(original, cutout)
            band = band_of(job.strokes, cut.size)
            out = None
            if fake_models.enabled() or model_process.models.has_memory_after_box():
                try:
                    out = band_refine.refine(rgb, alpha, band, _predict)
                except model_process.BoxInTheWay:  # they can send it again: never a worse edge without a word
                    raise
                except model_process.LowMemory:  # another program took the memory just now
                    out = None
            if out is None:
                out = band_refine.snap(rgb, alpha, band)
                job.method = "quick"
            else:
                job.method = "refine"
            job.changed, job.seconds = out["flipped"], out["seconds"]
            if not out["applied"]:
                job.state = "undecided"
                return
            result = _compose(cut, rgb, out["alpha"])
            thumb = None
            if job.batch_id:
                from backend.services.batch_work import _thumb

                thumb = _thumb(result)
            job.revision = self.lib.save_revision(job.owner, job.photo_id, "nobg", _png(result), job.batch_id, thumb,
                                                  source="edge_brush", based_on=base, newest=job.newest)
            job.state = "done"
        except ApiError as exc:
            job.state, job.error = "failed", exc.code
        except Exception:
            logger.exception("Edge refine failed")
            job.state, job.error = "failed", "processing_failed"
        finally:
            if job.hold:
                self.lib.release_hold(job.hold)
            with self._lock:
                model_process.models.taps_waiting -= 1


_jobs: Optional[EdgeJobs] = None


def get_edge_jobs() -> EdgeJobs:
    from backend.services import library as library_module

    global _jobs
    lib = library_module.get_library()
    if _jobs is None or _jobs.lib is not lib:
        _jobs = EdgeJobs(lib)
    return _jobs
