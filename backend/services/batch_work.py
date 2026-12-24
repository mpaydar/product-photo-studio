"""Background work for batches: preparing uploads, removing backgrounds and building ZIPs."""
import asyncio
import io
import json
import logging
import os
import re
import secrets
import time
import zipfile
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

import numpy as np
from PIL import Image, ImageOps

from backend.errors import ApiError
from backend.services import fake_models, model_process, worker
from backend.services import bg_removal
from backend.services.edit_state import PlainColour, read_edit_state
from backend.services.private_metadata import strip_location
from backend.services.image_io import check_upload, flatten, load_image, save_plain
from backend.services.image_utils import PLATFORM_PRESETS, frame_product
from backend.services.library import (MESSAGES, Library, LibraryClosed, default_covers, get_library,
                                      merge_layer_covers, safe_name)
from backend.services.render import Sources, encode, render

logger = logging.getLogger(__name__)

WORKING_PIXELS = 25_000_000  # larger photos are scaled down on arrival
THUMB_SIDE = 320
PREVIEW_SIDE = 1600
MEDIUM_SIDE = 640  # a tile on a 3x phone: about a quarter of the preview's bytes
IDLE_SECONDS = 0.5
# A collage's own copy is read before its file is made (_copy_read) for at most this long, or twice what a read takes here
COPY_READ_SECONDS = 60.0
# ZIPs and collage files wait while a photo is in the model, as memory is short then. 0 turns it off.
FILES_WAIT_FOR_MODEL = os.environ.get("STUDIO_FILES_WAIT_FOR_MODEL", "1") != "0"


@dataclass
class PreparedPhoto:
    data: bytes
    ext: str
    thumb: bytes
    width: int
    height: int
    taken_at: Optional[str]


def prepare_upload(data: bytes) -> PreparedPhoto:
    ext = check_upload(data)
    taken_at = _taken_at(data)
    data = strip_location(data, ext)  # never stored: where the photo was taken
    img = load_image(io.BytesIO(data))
    if img.width * img.height > WORKING_PIXELS:
        ratio = (WORKING_PIXELS / (img.width * img.height)) ** 0.5
        img = img.resize((int(img.width * ratio), int(img.height * ratio)), Image.LANCZOS)
        buf = io.BytesIO()
        if img.mode == "RGBA":
            save_plain(img, buf, "PNG")
            ext = ".png"
        else:
            save_plain(img, buf, "JPEG", quality=95, subsampling=0)
            ext = ".jpg"
        data = buf.getvalue()
    return PreparedPhoto(data, ext, _thumb(img), img.width, img.height, taken_at)


def repair_colours(library: Library) -> int:
    """Once, after an update from before colours were converted (schema 7): small copies made from a photo or
    cutout with a wide-gamut profile (an iPhone's Display P3) had that profile dropped without converting, so
    they looked dull. Thumbnails are made again; previews are deleted and made again when asked for. The
    photos and cutouts themselves were right: they kept their profile. Returns how many were fixed."""
    fixed = 0
    for folder in (p for p in library.root.iterdir() if p.is_dir()):
        for small in folder.glob("*.webp"):
            if not small.name.endswith(("-thumb.webp", "-preview.webp", "-medium.webp")):  # not an upload's WebP
                continue
            stem = small.name.removesuffix("-thumb.webp").removesuffix("-preview.webp").removesuffix("-medium.webp")
            source = next((p for p in (folder / f"{stem}{ext}" for ext in (".png", ".jpg", ".webp")) if p.exists()),
                          None)
            try:
                if source is None or not _wide_gamut(source):
                    continue
                if small.name.endswith(("-preview.webp", "-medium.webp")):
                    small.unlink(missing_ok=True)
                else:
                    temp = small.with_name(f"{small.name}.{secrets.token_hex(4)}.tmp")
                    temp.write_bytes(_thumb(load_image(source)))
                    os.replace(temp, small)
                fixed += 1
            except Exception:
                logger.warning("Could not remake %s", small.name, exc_info=True)
    if fixed:
        logger.info("Remade %d thumbnails and previews of wide-gamut photos", fixed)
    return fixed


def _wide_gamut(path: Path) -> bool:
    """Reads the header only."""
    from PIL import ImageCms

    with Image.open(path) as img:
        icc = img.info.get("icc_profile")
    if not icc:
        return False
    try:
        return not ImageCms.getProfileDescription(ImageCms.ImageCmsProfile(io.BytesIO(icc))).strip().startswith("sRGB")
    except (ImageCms.PyCMSError, OSError, ValueError):
        return False


def _thumb(img: Image.Image) -> bytes:
    img = img.copy()
    img.thumbnail((THUMB_SIDE, THUMB_SIDE), Image.LANCZOS)
    buf = io.BytesIO()
    save_plain(img, buf, "WEBP", quality=80)
    return buf.getvalue()


def make_preview(source: Path, target: Path, side: int = PREVIEW_SIDE) -> None:
    """A copy small enough for phones to edit. Full size is only needed for export."""
    img = load_image(source)
    img.thumbnail((side, side), Image.LANCZOS)
    # Each call its own temporary file: two requests making the same preview at once both finish, and the
    # second rename replaces an identical file. A shared name made the slower one fail (404).
    temp = target.with_name(f"{target.name}.{secrets.token_hex(4)}.tmp")
    try:
        save_plain(img, temp, "WEBP", quality=90)
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)


def _taken_at(data: bytes) -> Optional[str]:
    """When the camera says the photo was taken. The time zone is added only if it is recorded."""
    try:
        with Image.open(io.BytesIO(data)) as img:
            exif = img.getexif().get_ifd(0x8769)
        match = re.fullmatch(r"(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)", str(exif.get(0x9003, "")).strip("\0 "))
        if not match or match[1] == "0000":
            return None
        zone = str(exif.get(0x9011, "")).strip("\0 ")
        return f"{match[1]}-{match[2]}-{match[3]}T{match[4]}" + (zone if re.fullmatch(r"[+-]\d\d:\d\d", zone) else "")
    except Exception:  # damaged metadata must not reject a good photo
        return None


# A photo's edges and PNG (0.5-6.5 s on the i3-550) are finished on their own thread while the next photo is in
# the model (cutout-speed-2026-12-22.md). One at a time, so at most two photos' buffers exist at once.
OVERLAP = True
_finisher = ThreadPoolExecutor(max_workers=1, thread_name_prefix="finish")
_finishing: Optional[Future] = None


def wait_finished() -> None:
    """The photo being finished is saved (or failed)."""
    global _finishing
    if _finishing is not None:
        _finishing.result()
        _finishing = None


def _finish(library: Library, job, predicted, started: float) -> None:
    try:
        cutout = bg_removal.finish(predicted)
        del predicted
        thumb = _thumb(load_image(io.BytesIO(cutout)))
        library.submit(job, cutout, thumb, time.monotonic() - started)
    except Exception:
        logger.exception("Processing photo %s failed", job.photo_id)
        library.fail(job, "processing_failed")


def process_next_photo(library: Library) -> bool:
    """Process one waiting photo. Returns False if there was nothing to do, not enough memory, or no pinned model."""
    problem = bg_removal.model_problem()
    if problem:  # nothing downloaded, nothing failed: the photos wait until the file is set up and the server restarts
        waiting = library.has_waiting()
        if waiting and library.waiting_reason != "model_unavailable":  # once, not at every check
            logger.error("Photos wait: %s", problem)
        library.waiting_reason = "model_unavailable" if waiting else None
        return False
    if not fake_models.enabled() and not model_process.models.has_memory():
        wait_finished()  # short of memory: the photo being finished frees its buffers first
    if not fake_models.enabled() and not model_process.models.has_memory():
        waiting = library.has_waiting()
        if waiting and library.waiting_reason is None:  # once, not at every check
            model_process.models.log_memory("Photos wait for memory")
        library.waiting_reason = "low_memory" if waiting else None
        return False
    library.waiting_reason = None
    if model_process.models.taps_waiting:  # someone is tapping: a second's wait for them, not 35 s
        return False
    job = library.claim()
    if job is None:
        wait_finished()
        from backend.services.taps import get_taps

        if process_next_text(library, idle=False):  # a seller asked for it
            return True
        if get_taps().prepare_ahead():  # the photo open in the editor, now that nothing waits
            return False
        return process_next_text(library, idle=True)
    started = time.monotonic()
    try:
        load_image(job.source).close()
    except Exception:
        logger.exception("Cannot read photo %s", job.photo_id)
        library.fail(job, "source_unreadable")
        return True
    try:
        predicted = bg_removal.predict(job.source, model=bg_removal.public_model(job.model))
        library.set_stage(job.photo_id, "edges")
        wait_finished()  # the photo before: never more than one being finished
        if OVERLAP:
            global _finishing
            _finishing = _finisher.submit(_finish, library, job, predicted, started)
        else:
            _finish(library, job, predicted, started)
    except model_process.LowMemory:  # another program took the memory just now
        library.release(job)
        return False
    except model_process.ModelFailed as exc:
        library.fail(job, exc.code)
    except ApiError as exc:  # such as a wrong model file: say so at once, don't retry
        logger.error("Photo %s failed: %s", job.photo_id, exc.code)
        library.fail(job, exc.code if exc.code in MESSAGES else "processing_failed")
    except Exception:
        logger.exception("Processing photo %s failed", job.photo_id)
        library.fail(job, "processing_failed")
    return True


def process_next_text(library: Library, idle: bool) -> bool:
    """Read the text on one photo (text_read.py): a seller's request, or with idle one never read. Only when no
    photo waits for its cutout; the idle reads also wait while a seller is active (any request in the last 60 s),
    and an idle read that has started stops as soon as one is: their cutout or tap never waits behind it. It is
    read again later from the start."""
    from backend.services import activity, text_read

    if not text_read.available():
        return False
    claimed = library.claim_text(idle and not activity.seller_active())  # a seller's own request still goes
    if claimed is None:
        return False
    photo_id, path, source, screen, asked = claimed
    started = time.monotonic()

    def stop_when() -> bool:  # the seller cancelled it, or (a read nobody asked for) is back and comes first
        return photo_id in library.text_cancelled or (
            not asked and (activity.since(started) or model_process.models.taps_waiting > 0))
    try:
        rgb = np.asarray(flatten(load_image(path)))
        # the turned reads (sideways labels) when asked: 3x the time
        lines = text_read.read_lines(rgb, turns=asked, stop_when=stop_when)
        text_read.note_seconds(asked, time.monotonic() - started)
        result, hashes = text_read.analyse(lines, rgb, library.text_secret, screen)
        library.finish_text(photo_id, source, result, hashes)
    except model_process.LowMemory:
        library.release_text(photo_id, asked)
        return False
    except model_process.Stopped:  # a seller came back, their work first, or they cancelled it
        library.release_text(photo_id, asked)  # a cancelled one is gone already: nothing to put back
        return True
    except ApiError as exc:
        library.finish_text(photo_id, source, None, [], exc.code)
    except Exception:
        logger.exception("Reading the text on photo %s failed", photo_id)
        library.finish_text(photo_id, source, None, [], "processing_failed")
    finally:
        library.text_cancelled.discard(photo_id)
    return True


# --- ZIP


class ExportDeleted(Exception):
    pass


def build_next_export(library: Library) -> bool:
    if FILES_WAIT_FOR_MODEL and model_process.models.busy:  # memory is short while a photo is in the model
        return False
    claimed = library.claim_export()
    if claimed is None:
        return False
    export_id, batch_id, plan = claimed
    if plan.get("kind") == "collage":
        _build_collage_file(library, export_id, batch_id, plan)
        return True
    folder, target = library.export_paths(batch_id, export_id)
    temp = target.with_name(target.name + ".tmp")
    try:
        used: set[str] = set()
        with zipfile.ZipFile(temp, "w", zipfile.ZIP_STORED) as zf:  # images are already compressed
            done = 0
            for entry in plan["files"]:
                try:
                    if entry["edit"]:
                        data = _render_edit(library.root, entry["edit"], plan["marketplaces"][0], plan["format"])
                    else:
                        data = render_for_marketplace(folder / entry["file"], plan["marketplaces"][0],
                                                      plan["look"], plan["format"])
                except Exception as exc:
                    if not (folder / entry["file"]).exists():  # removed after the ZIP was requested
                        library.add_skipped(export_id, entry["photo_id"], "left_out")
                    elif entry["edit"]:  # report it, and never export the photo without its edits
                        logger.warning("Could not draw the edit of photo %s", entry["photo_id"], exc_info=exc)
                        library.add_skipped(export_id, entry["photo_id"], "edit_not_drawn")
                    else:
                        raise
                    continue
                zf.writestr(unique_name(entry["name"], plan["format"], used), data)
                done += 1
                if not library.export_progress(export_id, done):
                    raise ExportDeleted
        if not done:
            raise RuntimeError("no photo could be exported")
        size = temp.stat().st_size
        os.replace(temp, target)
        if not library.finish_export(export_id, ok=True, stored_bytes=size):
            target.unlink(missing_ok=True)
    except ExportDeleted:
        temp.unlink(missing_ok=True)
    except Exception:
        logger.exception("Building export %s failed", export_id)
        temp.unlink(missing_ok=True)
        library.finish_export(export_id, ok=False)
    return True


def _copy_read(library: Library, collage_id: str, image_id: str) -> tuple[str, list[dict], bool]:
    """The read of a collage's own copy: kept from before, or made now. Its source stamp, covers, and whether the
    seller should look too. Raises if it fails or takes too long."""
    from backend.services import text_read

    path, source, kept = library.copy_read(collage_id, image_id)
    if kept is not None:
        return source, json.loads(kept["covers"]), bool(kept["look"])
    until = time.monotonic() + max(COPY_READ_SECONDS, 2 * text_read.expected_seconds(True))
    rgb = np.asarray(flatten(load_image(path)))
    lines = text_read.read_lines(rgb, turns=True, stop_when=lambda: time.monotonic() > until)
    result, _ = text_read.analyse(lines, rgb, library.text_secret)
    covers = default_covers(result, rgb.shape[1], rgb.shape[0])
    look = bool(result.get("unread") or (result.get("summary") or {}).get("check_serials"))
    library.save_copy_read(collage_id, image_id, source, covers, look)
    return source, covers, look


def _cover_from_copies(library: Library, collage_id: str, state: dict, covered: dict) -> list[str]:
    """A copy that shows another picture than its photo (made between a retake and its Undo) is read itself before its
    file is made, and what it finds is covered in state and in the saved collage. Never stops the file: the photos
    the seller should look at are returned. covered: the layers that had these covers when the file was asked for."""
    from backend.services import text_read

    look = []
    if not text_read.available():
        return look
    for image_id in dict.fromkeys((layer.get("photo") or {}).get("imageId") for layer in state.get("layers") or []):
        if not image_id:
            continue
        if library.finds_fit(collage_id, image_id):
            if library.deleted_to_check(collage_id, image_id):
                look.append(image_id)  # only said: nothing is read or covered for a photo that is gone
            continue
        try:
            source, covers, unsure = _copy_read(library, collage_id, image_id)
        except Exception as exc:  # tried again with the next file
            logger.warning("Reading the text on a collage's copy of photo %s failed", image_id, exc_info=exc)
            look.append(image_id)
            continue
        merge_layer_covers(state, image_id, covers, covered.get(image_id, ()))
        library.cover_from_copy_read(collage_id, image_id, source)
        if unsure:
            look.append(image_id)
    return look


def _build_collage_file(library: Library, export_id: str, collage_id: str, plan: dict) -> None:
    from backend.services.collages import get_collages
    from backend.services.picture_state import read_picture_state
    from backend.services.render import render_picture

    target = library.root / collage_id / f"export-{export_id}.{plan['format']}"
    temp = target.with_name(target.name + ".tmp")
    try:
        # Checked again when drawn: a retake since the plan, and its read, cover what they found
        state = get_collages().with_finds(collage_id, plan["state"])
        unchecked = _cover_from_copies(library, collage_id, state, plan.get("covered") or {})
        if unchecked:
            library.note_unchecked(export_id, unchecked)
        picture = read_picture_state(state)
        sources, background = get_collages().sources(plan["owner"], collage_id, picture)
        data, _ = encode(render_picture(picture, sources, background), plan["format"], plan["quality"])
        temp.write_bytes(data)
        os.replace(temp, target)
        if not library.finish_export(export_id, ok=True, stored_bytes=len(data)):
            target.unlink(missing_ok=True)
    except Exception:
        logger.exception("Making collage file %s failed", export_id)
        temp.unlink(missing_ok=True)
        library.finish_export(export_id, ok=False)


def _render_edit(root: Path, edit: dict, marketplace: str, fmt: str) -> bytes:
    """An edited photo keeps its shape and look, at the marketplace's size."""
    state = read_edit_state(edit["state"])
    if marketplace == "amazon" and state.source.removeBackground:  # its main image must be pure white
        state.background = PlainColour(kind="color", color="#ffffff")
    photo, original, background = (root / name if name else None for name in edit["sources"])
    assert photo is not None
    img = render(state, Sources(photo, original, background), PLATFORM_PRESETS[marketplace]["output_size"])
    return encode(img, fmt, 95)[0]


def render_for_marketplace(path: Path, marketplace: str, look: Optional[dict], fmt: str) -> bytes:
    preset, look = PLATFORM_PRESETS[marketplace], look or {}
    bgcolor = (255, 255, 255)
    if look.get("background") and marketplace != "amazon":  # Amazon's main image must be pure white
        colour = look["background"]
        bgcolor = (int(colour[1:3], 16), int(colour[3:5], 16), int(colour[5:7], 16))
    padding, shadow = look.get("padding"), look.get("shadow")
    size = preset["output_size"]
    img = load_image(path)
    framed = frame_product(
        img, output_size=size, bgcolor=bgcolor,
        padding_pct=preset["padding_pct"] if padding is None else padding,
        shadow=preset["shadow"] if shadow is None else shadow,
    )
    if framed is None:  # an empty cutout
        framed = ImageOps.pad(flatten(img, bgcolor), (size, size), Image.LANCZOS, color=bgcolor)
    buf = io.BytesIO()
    save_plain(framed, buf, {"jpg": "JPEG", "png": "PNG", "webp": "WEBP"}[fmt], quality=95)
    return buf.getvalue()


def unique_name(stem: str, fmt: str, used: set[str]) -> str:
    """A safe file name, numbered if it is taken."""
    stem = safe_name(stem) or "photo"
    name, number = f"{stem}.{fmt}", 2
    while name.lower() in used:
        name, number = f"{stem}_{number}.{fmt}", number + 1
    used.add(name.lower())
    return name


async def run_forever(pool: worker.Pool, step: Callable[[Library], bool]) -> None:
    while True:
        try:
            busy = await pool.run(step, get_library(), always_queue=True)
        except LibraryClosed:
            return
        except Exception:
            logger.exception("Batch work failed")
            busy = False
        if not busy:
            await asyncio.sleep(IDLE_SECONDS)
