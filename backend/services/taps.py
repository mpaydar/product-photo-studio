"""Tap to choose: areas from a tap, and a new cutout from the chosen one.

The slow part, preparing a photo (10-16 s), runs once per photo in the background. Its features are kept
here, outside the model process, so unloading the model loses nothing. A tap then takes 0.2-0.5 s.
Rules for which area to suggest come from the accuracy work (docs/tap-to-choose-design.md).
"""
import base64
import io
import logging
import os
import secrets
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional, Sequence

import cv2
import numpy as np
from PIL import Image

from backend.errors import ApiError
from backend.services import fake_models, model_process, tap_edges
from backend.services.edit_state import Stroke
from backend.services.image_io import load_image
from backend.services.library import Library

logger = logging.getLogger(__name__)

SIDE = 1024  # the model's own space; prepared photos are at most this size
KEPT_FEATURES = 6  # photos whose preparation is kept; about 16 MB each
SELECTION_SECONDS = 600.0
MAX_SELECTIONS = 50
WAIT_FOR_PREPARING = 40.0  # a tap before the photo is prepared waits this long at most

# The accuracy work's rules
BORDER_SHARE = 0.15  # areas covering this much of the photo's border are the background
SCORE_SHARE = 0.5  # removing: only areas scoring at least half the best
MAX_TAKEN = 0.40  # removing never takes more than this share of the kept item, nor any place tapped to keep
# Removing: a larger area than one the model rates higher is chosen only if what it adds takes less than this share
# of the kept item. Else a tap on a shadow under the item also took a bite of the item (11.5% in Accuracy's test)
EXTRA_BITE = 0.02
COVER_CONTACT = 0.01  # the covered note: share of the item's outline the area touches...
COVER_INSIDE = 0.05  # ...and share of the area inside the item's outer shape
NEAR_DUPLICATE = 0.95
EDGES = os.environ.get("STUDIO_TAP_EDGES", "1") != "0"
# The check around the item the seller chose (smart camera, stage 1): STUDIO_CHECKS=0 turns it off
CHECKS = os.environ.get("STUDIO_CHECKS", "1") != "0"
SPECK = 0.001  # holes smaller than this share of the photo are the model's noise
NEAR_TAP = 0.01  # pieces within this share of the photo's diagonal of a tap count as tapped


@dataclass
class Preparation:
    status: str = "waiting"  # waiting, working, ready, failed
    size: tuple[int, int] = (0, 0)  # the photo at most 1024 px a side
    features: Optional[list[np.ndarray]] = None
    error: Optional[str] = None
    done: threading.Event = field(default_factory=threading.Event)
    photo_id: str = ""
    folder: str = ""  # the photo's batch folder, for its cutout
    checks: Optional[list[dict]] = None  # what to move out of the photo; None until checked


@dataclass
class Selection:
    owner: str
    photo_id: str
    batch_id: Optional[str]
    revision: int
    action: str
    masks: np.ndarray  # the chosen areas, small to large, at the prepared size, 0 or 1
    created: float
    points: tuple[tuple[float, float], ...] = ()  # where the seller tapped, as fractions of the photo
    newest: Optional[int] = None  # the photo's newest cutout then: a box moved after that counts too
    edit: int = 0  # the revision of the saved edit then


def _fraction_box(mask: np.ndarray) -> dict:
    ys, xs = np.nonzero(mask)
    h, w = mask.shape
    left, top, right, bottom = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    return {"x": round(left / w, 4), "y": round(top / h, 4),
            "width": round((right - left) / w, 4), "height": round((bottom - top) / h, 4)}


def _png(mask: np.ndarray) -> str:
    buf = io.BytesIO()
    Image.fromarray(mask).convert("1").save(buf, format="PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def _resize(logits: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    return cv2.resize(logits, size, interpolation=cv2.INTER_LINEAR) >= 0


def tidy(mask: np.ndarray, points: list[tuple[int, int]]) -> np.ndarray:
    """Only the pieces that were tapped, and without the model's tiny holes.

    A piece counts as tapped when it holds a tap or lies within 1% of the photo's diagonal of one. Every other
    piece goes, however big: someone who wants a separate part taps it too.
    """
    count, labels = cv2.connectedComponents(mask.astype(np.uint8), connectivity=8)
    if count > 1 and points:
        h, w = mask.shape
        taps = np.ones((h, w), np.uint8)
        for x, y in points:
            taps[y, x] = 0
        distance = cv2.distanceTransform(taps, cv2.DIST_L2, 3)
        near = distance <= NEAR_TAP * float(np.hypot(w, h))
        mask = np.isin(labels, np.unique(labels[near & (labels > 0)]))
    smallest = max(16, round(SPECK * mask.size))
    count, labels, stats, _ = cv2.connectedComponentsWithStats((~mask).astype(np.uint8), connectivity=4)
    holes = [i for i in range(1, count) if stats[i, cv2.CC_STAT_AREA] < smallest]
    return mask | np.isin(labels, holes)


def _border_share(mask: np.ndarray) -> float:
    border = np.concatenate([mask[0], mask[-1], mask[1:-1, 0], mask[1:-1, -1]])
    return float(border.mean())


def covered(area: np.ndarray, kept: np.ndarray) -> bool:
    """Did the removed area lie over the item? It touches its outline and reaches into its outer shape."""
    if not kept.any() or not area.any():
        return False
    reach = max(1, round(3 * max(kept.shape) / SIDE))
    kept8 = kept.astype(np.uint8)
    outline = kept8 - cv2.erode(kept8, np.ones((3, 3), np.uint8))
    near = cv2.dilate(area.astype(np.uint8), np.ones((2 * reach + 1, 2 * reach + 1), np.uint8))
    contact = (outline & near).sum() / max(outline.sum(), 1)
    contours, _ = cv2.findContours(kept8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    hull = np.zeros_like(kept8)
    cv2.fillPoly(hull, [cv2.convexHull(np.concatenate(contours))], 1)
    inside = (area & hull.astype(bool)).sum() / area.sum()
    return bool(contact >= COVER_CONTACT and inside >= COVER_INSIDE)


def choose(masks: list[np.ndarray], scores: list[float], kept: np.ndarray, action: str,
           keep_at: tuple[tuple[int, int], ...] = ()) -> dict:
    """Order the areas small to large without near duplicates, and pick the one to show first.

    Returns {"order": indexes into masks, "suggested": index into order or None, "note": None or a code}.
    """
    sizes = [int(m.sum()) for m in masks]
    order: list[int] = []
    for i in sorted((i for i in range(len(masks)) if sizes[i]), key=lambda i: (sizes[i], i)):
        if all((masks[i] & masks[j]).sum() / max((masks[i] | masks[j]).sum(), 1) < NEAR_DUPLICATE for j in order):
            order.append(i)
    if not order:
        return {"order": [], "suggested": None, "note": None}
    candidates = [i for i in order if _border_share(masks[i]) < BORDER_SHARE] or order
    if action != "remove":
        best = max(candidates, key=lambda i: sizes[i])
        return {"order": order, "suggested": order.index(best), "note": None}
    best_score = max(scores[i] for i in candidates)
    candidates = sorted((i for i in candidates if scores[i] >= SCORE_SHARE * best_score), key=lambda i: -sizes[i])
    item = int(kept.sum())
    for i in candidates:
        if any(masks[i][y, x] for x, y in keep_at) or (item and (masks[i] & kept).sum() > MAX_TAKEN * item):
            continue
        if item and any(scores[j] > scores[i] and sizes[j] < sizes[i]
                        and (masks[i] & kept & ~masks[j]).sum() > EXTRA_BITE * item for j in candidates):
            continue  # a smaller area the model prefers, without the bite: offered first instead
        return {"order": order, "suggested": order.index(i), "note": "covered" if covered(masks[i], kept) else None}
    return {"order": order, "suggested": None, "note": "tap_closer"}


class Taps:
    def __init__(self, library: Library):
        self.lib = library
        self._lock = threading.Lock()
        self._prepared: OrderedDict[str, Preparation] = OrderedDict()
        self._selections: OrderedDict[str, Selection] = OrderedDict()
        self._preparing = ThreadPoolExecutor(max_workers=1, thread_name_prefix="tap-prepare")
        self._ahead: Optional[tuple[str, str, Optional[str]]] = None  # the photo open in the editor

    # --- preparing

    def _original(self, owner: str, photo_id: str, batch_id: Optional[str]) -> Path:
        photo = self.lib._editable(owner, photo_id, batch_id)
        return self.lib._path(photo["batch_id"], self.lib._file_name(photo, "original"))

    def prepare(self, owner: str, photo_id: str, batch_id: Optional[str] = None, ahead: bool = False) -> dict:
        """ahead: the photo is open in the editor, so prepare it once the computer has nothing else to do."""
        token = self.lib.hold(photo_id)  # not moved to another item until it is read (Library.move_photos)
        submitted = False
        try:
            original = self._original(owner, photo_id, batch_id)
            with self._lock:
                if ahead and photo_id not in self._prepared:
                    if available():  # without the tap model nothing is prepared ahead, nor held in memory for it
                        self._ahead = (owner, photo_id, batch_id)  # only one: the photo open now
                    return {"status": "waiting", "error": None, "checks": None}
                prep = self._prepared.get(photo_id)
                if prep is None or prep.status == "failed":
                    prep = self._prepared[photo_id] = Preparation(photo_id=photo_id, folder=original.parent.name)
                    self._preparing.submit(self._prepare, prep, original, token)
                    submitted = True
                self._prepared.move_to_end(photo_id)
                while len(self._prepared) > KEPT_FEATURES:
                    self._prepared.popitem(last=False)
        finally:
            if not submitted:
                self.lib.release_hold(token)
        return self._status(prep)

    def forget(self, photo_id: str) -> None:
        """The photo's pixels changed (a retake, or its Undo): prepared features and selections are stale."""
        with self._lock:
            self._prepared.pop(photo_id, None)
            for key in [k for k, s in self._selections.items() if s.photo_id == photo_id]:
                del self._selections[key]

    def status(self, owner: str, photo_id: str, batch_id: Optional[str] = None) -> dict:
        self._original(owner, photo_id, batch_id)  # the owner check
        prep = self._prepared.get(photo_id)
        if prep:
            return self._status(prep)
        waiting = self._ahead is not None and self._ahead[1] == photo_id
        return {"status": "waiting" if waiting else "not_prepared", "error": None, "checks": None}

    def prepare_ahead(self) -> bool:
        """Called when no photo waits for a cutout. Starts the photo open in the editor once its cutout is
        done and memory allows. Never several: each costs about 1.5 GB and 15 s."""
        ahead = self._ahead
        if ahead is None or model_process.models.busy or self.lib.has_waiting():
            return False
        owner, photo_id, batch_id = ahead
        if not self.lib._one("SELECT 1 FROM revisions WHERE photo_id = ? AND name = 'nobg'", photo_id):
            return False  # its cutout isn't done yet
        if not fake_models.enabled() and not model_process.models.has_memory("tap"):
            return False
        self._ahead = None
        try:
            self.prepare(owner, photo_id, batch_id)
        except ApiError:  # deleted in the meantime
            return False
        return True

    @staticmethod
    def _status(prep: Preparation) -> dict:
        # "checks" is for the check after each photo (smart camera, stage 1), filled from this preparation later
        return {"status": prep.status, "error": prep.error, "checks": prep.checks}

    def _prepare(self, prep: Preparation, original: Path, token: Optional[str] = None) -> None:
        prep.status = "working"
        model_process.models.taps_waiting += 1
        try:
            img = load_image(original).convert("RGB")
            img.thumbnail((SIDE, SIDE), Image.Resampling.LANCZOS)
            prep.size = img.size
            if fake_models.enabled():
                prep.features = [np.zeros(1, np.float32)] * 3
            else:
                model_process.models.wait_for_memory("tap")
                prep.features = model_process.models.run_all("tap_encode", {}, np.asarray(img))
            prep.status = "ready"
        except ApiError as exc:
            prep.status, prep.error = "failed", exc.code
            return
        except Exception:
            logger.exception("Preparing %s for taps failed", original.name)
            prep.status, prep.error = "failed", "processing_failed"
        finally:
            model_process.models.taps_waiting -= 1
            if token:
                self.lib.release_hold(token)
            prep.done.set()

    # --- the check around the item (smart camera, stage 1)

    def check(self, owner: str, photo_id: str, revision: int, points: Optional[list[list[float]]],
              batch_id: Optional[str] = None) -> dict:
        """Up to two things to move out of the photo, around the item the seller chose: their keep taps
        (points), or the cutout as it is when they confirmed it (no points)."""
        original = self._original(owner, photo_id, batch_id)
        cutout = self._cutout_file(owner, photo_id, revision, batch_id)
        prep = self._ready(owner, photo_id, batch_id)
        prep.checks = self._check(prep, original, cutout, points) if CHECKS else []
        return {"checks": prep.checks}

    def _check(self, prep: Preparation, original: Path, cutout_path: Path,
               points: Optional[list[list[float]]]) -> list[dict]:
        from backend.services import checks, detector

        w, h = prep.size
        cutout = np.asarray(load_image(cutout_path).getchannel("A").resize((w, h), Image.Resampling.BILINEAR)) > 127
        if not cutout.any():
            return []
        item = self._item(prep, cutout, points)

        def areas_at(point: tuple[int, int]) -> list[np.ndarray]:
            at = np.array([[point[0] / w * SIDE, point[1] / h * SIDE]], np.float32)
            logits, _ = self._decode(prep, at, np.ones(1, np.int32), wait=True)
            return sorted((tidy(_resize(m, (w, h)), [point]) for m in logits), key=lambda m: int(m.sum()))

        if item is None:
            return []
        detections = np.zeros((0, 6), np.float32)
        if not fake_models.enabled() and detector.available():
            photo = load_image(original).convert("RGB").resize((w, h), Image.Resampling.BILINEAR)
            detections = model_process.models.run("detect", {}, np.asarray(photo))
        names = detector.labels() if detector.available() else []
        found = checks.find(item, cutout, detections, names, areas_at)
        return [{"kind": thing["kind"], "name": thing["name"], "box": _fraction_box(thing["mask"]),
                 "point": [round(thing["point"][0] / w, 4), round(thing["point"][1] / h, 4)],
                 "mask": _png(thing["mask"])} for thing in found]

    def _item(self, prep: Preparation, cutout: np.ndarray, points: Optional[Sequence]) -> Optional[np.ndarray]:
        """The item the seller chose, at the prepared size: what their keep taps (fractions) chose, as select()
        suggests it, or with none (they confirmed the cutout) the cutout's largest piece. None if the taps found
        nothing."""
        w, h = prep.size
        if points:
            at = [(min(int(x * w), w - 1), min(int(y * h), h - 1)) for x, y in points]
            logits, scores = self._decode(prep, np.array([[x * SIDE, y * SIDE] for x, y in points], np.float32),
                                          np.ones(len(points), np.int32), wait=True)
            masks = [tidy(_resize(m, (w, h)), at) for m in logits]
            picked = choose(masks, [float(s) for s in scores], cutout, "keep")
            if not picked["order"]:
                return None
            item = masks[picked["order"][picked["suggested"]]]
            if (item & cutout).sum() * 2 >= item.sum():
                return item
            # the taps chose background, not the item
        count, labels, stats, _ = cv2.connectedComponentsWithStats(cutout.astype(np.uint8), connectivity=8)
        if count < 2:
            return None
        return labels == 1 + int(stats[1:, cv2.CC_STAT_AREA].argmax())

    # --- tapping

    def select(self, owner: str, photo_id: str, revision: int, points: list[list[float]], action: str,
               batch_id: Optional[str] = None, keep_points: tuple = (), item_confirmed: bool = False) -> dict:
        """For "remove", each area also has inside_item: the share of it inside the item the seller confirmed
        (their keep taps, or the cutout after "Is this your item? Yes"), or null with neither. UX: over 0.5 the app
        doesn't offer Remove ("That's part of your item")."""
        cutout = self._cutout_file(owner, photo_id, revision, batch_id)
        newest, edit = self.lib.newest_cutout(photo_id), self.lib.edit(owner, photo_id, batch_id)["revision"]
        prep = self._ready(owner, photo_id, batch_id)
        w, h = prep.size
        model_points = np.array([[x * SIDE, y * SIDE] for x, y in points], np.float32)
        # Every tap marks the thing itself, also to remove it: a negative point alone finds something else
        labels = np.ones(len(points), np.int32)
        logits, scores = self._decode(prep, model_points, labels)
        at = [(min(int(x * w), w - 1), min(int(y * h), h - 1)) for x, y in points]
        masks = [tidy(_resize(m, (w, h)), at) for m in logits]
        kept_img = load_image(cutout)
        kept = np.asarray(kept_img.getchannel("A").resize((w, h), Image.Resampling.BILINEAR)) > 127
        keep_at = tuple((min(int(x * w), w - 1), min(int(y * h), h - 1)) for x, y in keep_points)
        picked = choose(masks, [float(s) for s in scores], kept, action, keep_at)
        if not picked["order"]:
            raise ApiError(422, "nothing_found", "Nothing was found there. Tap on the thing itself.")
        item = max(int(kept.sum()), 1)
        chosen = None
        if action == "remove" and (keep_points or item_confirmed):
            chosen = self._item(prep, kept, keep_points or None)

        def inside(mask: np.ndarray) -> Optional[float]:
            return None if chosen is None else round(float((mask & chosen).sum() / max(int(mask.sum()), 1)), 3)

        areas = [{"mask": _png(masks[i]), "share": round(float((masks[i] & kept).sum() / item), 3),
                  "box": _fraction_box(masks[i]),
                  **({"covered": covered(masks[i], kept), "inside_item": inside(masks[i])} if action == "remove" else {})}
                 for i in picked["order"]]
        selection_id = secrets.token_urlsafe(12)
        with self._lock:
            self._selections[selection_id] = Selection(owner, photo_id, batch_id, revision, action,
                                                       np.stack([masks[i] for i in picked["order"]]).astype(np.uint8),
                                                       time.time(), tuple((float(x), float(y)) for x, y in points),
                                                       newest, edit)
            self._forget_old()
        return {"selection_id": selection_id, "areas": areas, "suggested": picked["suggested"], "note": picked["note"]}

    def _ready(self, owner: str, photo_id: str, batch_id: Optional[str]) -> Preparation:
        prep = self._prepared.get(photo_id)
        if prep is None or prep.status == "failed":
            self.prepare(owner, photo_id, batch_id)
            prep = self._prepared[photo_id]
        if not prep.done.wait(WAIT_FOR_PREPARING):
            raise ApiError(503, "still_preparing", "Still getting the photo ready. Try again in a moment.", 5)
        if prep.status != "ready":
            raise ApiError(503, prep.error or "processing_failed", "Getting the photo ready failed. Try again.", 5)
        return prep

    def _decode(self, prep: Preparation, points: np.ndarray, labels: np.ndarray,
                wait: bool = False) -> tuple[np.ndarray, np.ndarray]:
        if fake_models.enabled():
            return fake_models.tap_masks(points, labels)
        models = model_process.models
        if not wait and models.busy and models.current in ("cutout", "erase"):
            raise ApiError(503, "busy_with_photo", "Available when the current photo is done.", 10)
        assert prep.features is not None
        models.taps_waiting += 1
        try:
            logits, scores = models.run_all("tap_decode", {}, *prep.features, points, labels)
        finally:
            models.taps_waiting -= 1
        return logits, scores

    def _forget_old(self) -> None:
        cutoff = time.time() - SELECTION_SECONDS
        for key in [k for k, s in self._selections.items() if s.created < cutoff]:
            del self._selections[key]
        while len(self._selections) > MAX_SELECTIONS:
            self._selections.popitem(last=False)

    def _cutout_file(self, owner: str, photo_id: str, revision: int, batch_id: Optional[str]) -> Path:
        photo = self.lib._editable(owner, photo_id, batch_id)
        row = self.lib._one("SELECT name FROM revisions WHERE photo_id = ? AND number = ?", photo_id, revision)
        if row is not None and row["name"] != "nobg":
            raise ApiError(422, "not_a_cutout", "Taps change a cutout. Remove the background first.")
        return self.lib._revision_file(photo, revision)

    def _untouched(self, owner: str, photo_id: str, revision: int, batch_id: Optional[str]) -> Optional[Path]:
        """The model's own cutout that this one was made from, step by step; None when it isn't known or stored any
        more. Not simply the photo's first cutout: after a Retake that shows the old photo."""
        seen = set()
        number: Optional[int] = revision
        while number is not None and number not in seen:
            seen.add(number)
            row = self.lib._one("SELECT source, based_on FROM revision_sources WHERE photo_id = ? AND number = ?",
                                photo_id, number)
            if row is None:
                return None
            if row["source"] == "model":
                try:
                    return self._cutout_file(owner, photo_id, number, batch_id)
                except ApiError:
                    return None
            number = row["based_on"]
        return None

    # --- applying

    def apply(self, owner: str, photo_id: str, selection_id: str, area: int, brush: list[dict],
              instead_of: Optional[int], batch_id: Optional[str] = None) -> tuple[int, Optional[bool]]:
        """The new revision, and for a tap to keep whether it added anything (None for the other actions). When it
        didn't, nothing is saved or dropped, and the revision is the one the tap was made on."""
        token = self.lib.hold(photo_id)  # its files stay where they are until the new cutout is saved
        try:
            return self._apply(owner, photo_id, selection_id, area, brush, instead_of, batch_id)
        finally:
            self.lib.release_hold(token)

    def _apply(self, owner: str, photo_id: str, selection_id: str, area: int, brush: list[dict],
               instead_of: Optional[int], batch_id: Optional[str]) -> tuple[int, Optional[bool]]:
        original = self._original(owner, photo_id, batch_id)  # the photo and its owner first
        selection = self._selections.get(selection_id)
        if selection is None or (selection.owner, selection.photo_id, selection.batch_id) != (owner, photo_id, batch_id):
            raise ApiError(404, "selection_expired", "Tap again: that choice is no longer available.")
        if not 0 <= area < len(selection.masks):
            raise ApiError(422, "invalid_area", "That area doesn't exist.")
        base = self._cutout_file(owner, photo_id, selection.revision, batch_id)
        if self.lib.box_choice_unclear(photo_id, selection.revision, selection.newest, selection.edit):
            raise ApiError(409, "cutout_changed", "This photo's cutout was changed since you tapped. Tap again.")
        untouched = self._untouched(owner, photo_id, selection.revision, batch_id) if selection.action == "keep" else None
        data, thumb, added = self._draw(original, base, selection, area, [Stroke(**s) for s in brush], untouched)
        if data is None:  # nothing saved, so no Undo that does nothing; and nothing dropped, so Redo still works
            return selection.revision, added
        removed = None
        if self.lib.has_box_row(photo_id, selection.revision):
            removed = _removed_area(selection, area, [Stroke(**s) for s in brush], original, load_image(base).size)
        number = self.lib.save_revision(owner, photo_id, "nobg", data, batch_id, thumb, source="tap",
                                        based_on=selection.revision, removed=removed, newest=selection.newest)
        if instead_of is not None:
            self.lib.drop_cutout(owner, photo_id, instead_of, batch_id)
        return number, added

    def _draw(self, original_path: Path, base_path: Path, selection: Selection, area: int,
              strokes: list[Stroke], untouched_path: Optional[Path] = None,
              ) -> tuple[Optional[bytes], Optional[bytes], Optional[bool]]:
        """The new cutout, its thumbnail in a batch, and for a tap to keep whether it added anything. No cutout when
        it didn't."""
        from backend.services.render import _brush

        cutout = load_image(base_path).convert("RGBA")
        if strokes:  # strokes drawn on the cutout before the tap become part of it
            cutout = _brush(cutout, strokes, original_path)
        source = load_image(original_path).convert("RGB")
        if source.size != cutout.size:
            source = source.resize(cutout.size, Image.Resampling.LANCZOS)
        original = np.asarray(source)
        pixels = np.array(cutout)
        alpha = pixels[..., 3].astype(np.float32)
        w, h = cutout.size
        mask = (cv2.resize(selection.masks[area].astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR) >= 0.5
                ).astype(np.uint8)
        if selection.action == "remove":  # a little wider, so no rim of it stays
            reach = max(2, round(0.002 * min(w, h)))
            mask = cv2.dilate(mask, np.ones((2 * reach + 1, 2 * reach + 1), np.uint8))
        slack = tap_edges.slack_for((w, h))
        if EDGES:  # the cutout's own edge where it has one, else the coarse outline snapped to the photo
            def gray_of(box: tuple[int, int, int, int]) -> np.ndarray:
                return np.asarray(source.crop(box).convert("L"), np.float32) / 255

            if selection.action == "keep":
                untouched = None
                if untouched_path is not None:
                    untouched = np.asarray(load_image(untouched_path).convert("RGBA").getchannel("A"))
                    if untouched.shape != mask.shape:
                        untouched = None
                at = [(min(int(x * w), w - 1), min(int(y * h), h - 1)) for x, y in selection.points]
                soft = tap_edges.add_missing(mask > 0, pixels[..., 3], gray_of, slack, untouched, at)
            else:
                cut = None if selection.action == "remove" else pixels[..., 3]
                soft = tap_edges.area_alpha(mask > 0, cut, gray_of, slack).astype(np.float32)
        else:
            soft = cv2.GaussianBlur(mask.astype(np.float32) * 255, (3, 3), 0)
        if selection.action == "keep":
            new_alpha = np.maximum(alpha, soft)
        elif selection.action == "remove":
            new_alpha = alpha * (1 - soft / 255)
        elif EDGES:
            new_alpha = soft
        else:  # only: the area alone, keeping the cutout's own fine edges where they overlap
            band = max(2, round(0.004 * min(w, h)))  # only along the area's own edge
            edge = mask - cv2.erode(mask, np.ones((2 * band + 1, 2 * band + 1), np.uint8))
            new_alpha = np.where((edge > 0) & (alpha > 0) & (alpha < 255), alpha, soft)
        if EDGES and selection.action != "keep":  # the snapped edge shows a faint halo: steepen it where it changed
            soft_edge = (new_alpha > 0) & (new_alpha < 255) & (np.abs(new_alpha - alpha) >= 1)
            new_alpha = np.where(soft_edge, tap_edges.steepen(new_alpha), new_alpha)
        new_alpha = np.clip(new_alpha + 0.5, 0, 255).astype(np.uint8)
        added = None
        if selection.action == "keep":  # less than a square of the limit for a missing part is nothing to see
            added = bool((new_alpha - alpha).sum() / 255 >= (tap_edges.MISSING * slack) ** 2)
            if not added:
                return None, None, False
        revealed = (pixels[..., 3] == 0) & (new_alpha > 0)
        pixels[..., :3][revealed] = original[revealed]
        pixels[..., 3] = new_alpha
        result = Image.fromarray(pixels, "RGBA")
        if not fake_models.enabled():
            result = _clean_changed_edges(result, original, alpha.astype(np.uint8) != new_alpha)
        buf = io.BytesIO()
        result.save(buf, format="PNG")
        thumb = None
        if selection.batch_id:
            from backend.services.batch_work import _thumb

            thumb = _thumb(result)
        return buf.getvalue(), thumb, added


def _removed_area(selection: Selection, area: int, strokes: list[Stroke], original: Path,
                  size: tuple[int, int]) -> np.ndarray:
    """All a tap and the strokes before it take away, also where the photo's box hides it now: it stays away when the
    box is moved there. As _draw() does it. "only" is about what the seller sees: it has no area of its own here."""
    from backend.services.render import _brush

    w, h = size
    removed = np.zeros((h, w), bool)
    if any(s.mode == "erase" for s in strokes):
        everything = Image.new("RGBA", size, (255, 255, 255, 255))
        removed = np.asarray(_brush(everything, strokes, original).getchannel("A")) < 128
    if selection.action == "remove":
        mask = (cv2.resize(selection.masks[area].astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR) >= 0.5
                ).astype(np.uint8)
        reach = max(2, round(0.002 * min(w, h)))
        removed = removed | (cv2.dilate(mask, np.ones((2 * reach + 1, 2 * reach + 1), np.uint8)) > 0)
    return removed


def _clean_changed_edges(cutout: Image.Image, original: np.ndarray, changed: np.ndarray) -> Image.Image:
    """The product's own colour at the new edges, worked out only around what changed."""
    from backend.services.edge_colour import clean_edges

    ys, xs = np.nonzero(changed)
    if not len(xs):
        return cutout
    pad = 16
    left, top = max(0, xs.min() - pad), max(0, ys.min() - pad)
    right, bottom = min(cutout.width, xs.max() + pad + 1), min(cutout.height, ys.max() + pad + 1)
    box = (int(left), int(top), int(right), int(bottom))
    part = cutout.crop(box)
    cleaned = clean_edges(Image.fromarray(original[top:bottom, left:right]), part.getchannel("A"))
    alpha = np.asarray(part.getchannel("A"))
    # Also where it's solid now: a pixel that was partly see-through has an estimated colour, without the photo's
    # detail. clean_edges gives solid pixels the photo's own.
    edge = Image.fromarray(((alpha > 0) & changed[top:bottom, left:right]).astype(np.uint8) * 255)
    rgb = part.convert("RGB")
    rgb.paste(cleaned.convert("RGB"), mask=edge)
    rgb.putalpha(part.getchannel("A"))
    cutout.paste(rgb, box[:2])
    return cutout


_taps: Optional[Taps] = None


def available() -> bool:
    """Whether tap to choose is set up here: its model folder, or the stand-in models."""
    from backend.services import tap_model

    return bool(tap_model.TAP_DIR) or fake_models.enabled()


def get_taps() -> Taps:
    from backend.services import library as library_module

    global _taps
    lib = library_module.get_library()
    if _taps is None or _taps.lib is not lib:
        _taps = Taps(lib)
    return _taps
