import logging

from fastapi import APIRouter
from pydantic import AfterValidator, BaseModel
from typing import Annotated, Optional

from backend.errors import ApiError
from backend.limits import Colour, ImageIds
from backend.routers.common import Lib, Owner, edit_response, held_lookup, save_edit
from backend.services import fake_models, model_process, worker
from backend.services.bg_removal import remove_background, PUBLIC_MODELS, DEFAULT_MODEL
from backend.services.library import MESSAGES, Library

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["background"])


def _check_model(name: str) -> str:
    if name not in PUBLIC_MODELS:  # never another: they would download an unchecked file (bg_removal.PUBLIC_MODELS)
        raise ValueError(f"model must be one of: {', '.join(PUBLIC_MODELS)}")
    return name


BgModel = Annotated[str, AfterValidator(_check_model)]


class RemoveBgRequest(BaseModel):
    image_id: str
    model: BgModel = DEFAULT_MODEL
    bgcolor: Optional[Colour] = None  # [R, G, B, A]


class RemoveBgBatchRequest(BaseModel):
    image_ids: ImageIds
    model: BgModel = DEFAULT_MODEL
    bgcolor: Optional[Colour] = None


@router.get("/models/bg")
async def list_bg_models():
    return {"models": PUBLIC_MODELS, "default": DEFAULT_MODEL}


async def _cut_out(library: Library, owner: str, image_id: str, req: RemoveBgRequest | RemoveBgBatchRequest,
                   always_queue: bool = False) -> dict:
    held, path = held_lookup(library, [image_id], lambda: library.image_path(owner, image_id))
    bgcolor = tuple(req.bgcolor) if req.bgcolor else None
    try:
        library.set_processing(owner, image_id, True)
    except BaseException:
        for token in held:
            library.release_hold(token)
        raise
    about: dict = {}

    def cut_out(*args, **kwargs) -> bytes:
        models = model_process.models
        if not fake_models.enabled() and not models.has_memory():
            library.short_of_memory.add(image_id)
            try:
                models.wait_for_memory()
            finally:
                library.short_of_memory.discard(image_id)
        return remove_background(*args, on_raw=lambda raw: about.update(raw=raw), **kwargs)

    try:
        result = await save_edit(worker.models, library, owner, image_id, "nobg", cut_out, path,
                                 model=req.model, bgcolor=bgcolor, always_queue=always_queue, held=held,
                                 about=about)
    except Exception as exc:
        code = exc.code if isinstance(exc, ApiError) and exc.code in MESSAGES else "processing_failed"
        try:
            library.set_processing(owner, image_id, False, code)
        except ApiError:  # the photo was deleted in the meantime
            pass
        raise
    library.set_processing(owner, image_id, False)
    return edit_response(library, owner, image_id, "nobg", result["revision"])


@router.post("/remove-bg")
async def remove_bg(req: RemoveBgRequest, owner: Owner, library: Lib):
    return await _cut_out(library, owner, req.image_id, req)


@router.post("/remove-bg/batch")
async def remove_bg_batch(req: RemoveBgBatchRequest, owner: Owner, library: Lib):
    results = []
    for image_id in req.image_ids:
        try:
            results.append(await _cut_out(library, owner, image_id, req, always_queue=True))
        except ApiError as exc:
            results.append({"image_id": image_id, "error": "not found" if exc.status_code == 404 else exc.detail})
        except Exception:  # one bad photo must not lose the rest
            logger.exception("Background removal failed for %s", image_id)
            results.append({"image_id": image_id, "error": "processing failed"})
    return {"results": results}
