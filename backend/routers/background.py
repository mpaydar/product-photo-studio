import logging

from fastapi import APIRouter
from pydantic import AfterValidator, BaseModel
from typing import Annotated, Optional

from backend.errors import ApiError
from backend.limits import Colour, ImageIds
from backend.routers.common import Lib, Owner, save_edit
from backend.services import worker
from backend.services.bg_removal import remove_background, AVAILABLE_MODELS, DEFAULT_MODEL

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["background"])


def _check_model(name: str) -> str:
    if name not in AVAILABLE_MODELS:
        raise ValueError(f"model must be one of: {', '.join(AVAILABLE_MODELS)}")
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
    return {"models": AVAILABLE_MODELS, "default": DEFAULT_MODEL}


@router.post("/remove-bg")
async def remove_bg(req: RemoveBgRequest, owner: Owner, library: Lib):
    path = library.image_path(owner, req.image_id)
    bgcolor = tuple(req.bgcolor) if req.bgcolor else None
    return await save_edit(worker.models, library, owner, req.image_id, "nobg",
                           remove_background, path, model=req.model, bgcolor=bgcolor)


@router.post("/remove-bg/batch")
async def remove_bg_batch(req: RemoveBgBatchRequest, owner: Owner, library: Lib):
    results = []
    bgcolor = tuple(req.bgcolor) if req.bgcolor else None
    for image_id in req.image_ids:
        try:
            path = library.image_path(owner, image_id)
            results.append(await save_edit(worker.models, library, owner, image_id, "nobg", remove_background, path,
                                           model=req.model, bgcolor=bgcolor, always_queue=True))
        except ApiError as exc:
            results.append({"image_id": image_id, "error": "not found" if exc.status_code == 404 else exc.detail})
        except Exception:  # one bad photo must not lose the rest
            logger.exception("Background removal failed for %s", image_id)
            results.append({"image_id": image_id, "error": "processing failed"})
    return {"results": results}
