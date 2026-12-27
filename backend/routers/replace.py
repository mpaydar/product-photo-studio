"""Retake: a new photo in place of one, keeping its look, with Undo for 24 hours. See docs/images-api.md."""
from typing import Annotated, Optional

from annotated_types import Ge
from fastapi import APIRouter, File, Form, Request, UploadFile
from pydantic import BaseModel, ConfigDict

from backend.errors import ApiError
from backend.limits import MAX_FILE_BYTES
from backend.routers.common import Lib, Owner
from backend.services import boxes, guess, photo_extras, worker
from backend.services.batch_work import prepare_upload
from backend.services.library import Library
from backend.services.taps import get_taps

router = APIRouter(prefix="/api", tags=["retake"])


class Undo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_revision: Annotated[int, Ge(0)]


async def _replace(library: Library, owner: str, photo_id: str, file: UploadFile, base_revision: int,
                   batch_id: Optional[str], box: Optional[str], request: Request) -> dict:
    item_box, box_error = boxes.read_box_text(box)
    sent = await photo_extras.read_form(request)
    data = await file.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise ApiError(413, "file_too_large", f"The file is larger than {MAX_FILE_BYTES >> 20} MB.")

    def work() -> dict:
        prepared = prepare_upload(data)
        extras, wrong = photo_extras.check(sent, data, prepared.width, prepared.height)
        result = library.replace_photo(owner, photo_id, len(data), prepared, base_revision, batch_id, item_box, extras)
        get_taps().forget(photo_id)
        guess.queue(library, photo_id, prepared.data)  # the listing keeps what the seller saw
        if result["cutout"] == "queued":  # the retaken photo is the one open: prepare it after its cutout
            get_taps().prepare(owner, photo_id, batch_id, ahead=True)
        return {**result, **({"box_error": box_error} if box_error else {}), **wrong}

    return await worker.images.run(work)


async def _undo(library: Library, owner: str, photo_id: str, base_revision: int, batch_id: Optional[str]) -> dict:
    def work() -> dict:
        result = library.undo_replace(owner, photo_id, base_revision, batch_id)
        get_taps().forget(photo_id)
        return result

    return await worker.images.run(work)


@router.post("/images/{image_id}/replace")
async def replace_image(request: Request, image_id: str, owner: Owner, library: Lib, file: Annotated[UploadFile, File()],
                        base_revision: Annotated[int, Form(ge=0)], box: Annotated[Optional[str], Form()] = None):
    """box: as in POST /api/upload. Without it the new photo has none: the old one fitted the old photo.
    depth likewise."""
    return await _replace(library, owner, image_id, file, base_revision, None, box, request)


@router.post("/images/{image_id}/replace/undo")
async def undo_image(image_id: str, req: Undo, owner: Owner, library: Lib):
    return await _undo(library, owner, image_id, req.base_revision, None)


@router.post("/batches/{batch_id}/photos/{photo_id}/replace")
async def replace_in_batch(request: Request, batch_id: str, photo_id: str, owner: Owner, library: Lib,
                           file: Annotated[UploadFile, File()], base_revision: Annotated[int, Form(ge=0)],
                           box: Annotated[Optional[str], Form()] = None):
    return await _replace(library, owner, photo_id, file, base_revision, batch_id, box, request)


@router.post("/batches/{batch_id}/photos/{photo_id}/replace/undo")
async def undo_in_batch(batch_id: str, photo_id: str, req: Undo, owner: Owner, library: Lib):
    return await _undo(library, owner, photo_id, req.base_revision, batch_id)
