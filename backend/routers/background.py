import logging

from fastapi import APIRouter, HTTPException
from pydantic import AfterValidator, BaseModel
from typing import Annotated, Optional

from backend.limits import Colour, ImageIds
from backend.services import worker
from backend.services.bg_removal import remove_background, AVAILABLE_MODELS, DEFAULT_MODEL
from backend.services.image_store import store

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
async def remove_bg(req: RemoveBgRequest):
    path = store.get_path(req.image_id)
    if path is None:
        raise HTTPException(404, "Image not found")

    bgcolor_tuple = tuple(req.bgcolor) if req.bgcolor else None
    result_bytes = await worker.models.run(remove_background, path, model=req.model, bgcolor=bgcolor_tuple)
    store.save_version(req.image_id, "nobg", result_bytes, ext=".png")

    return {
        "image_id": req.image_id,
        "result_url": f"/api/images/{req.image_id}?version=nobg",
        **store.version_info(req.image_id),
    }


@router.post("/remove-bg/batch")
async def remove_bg_batch(req: RemoveBgBatchRequest):
    results = []
    bgcolor_tuple = tuple(req.bgcolor) if req.bgcolor else None
    for image_id in req.image_ids:
        path = store.get_path(image_id)
        if path is None:
            results.append({"image_id": image_id, "error": "not found"})
            continue
        try:
            result_bytes = await worker.models.run(
                remove_background, path, model=req.model, bgcolor=bgcolor_tuple, always_queue=True
            )
            store.save_version(image_id, "nobg", result_bytes, ext=".png")
        except Exception:  # one bad photo must not lose the rest
            logger.exception("Background removal failed for %s", image_id)
            results.append({"image_id": image_id, "error": "processing failed"})
            continue
        results.append({
            "image_id": image_id,
            "result_url": f"/api/images/{image_id}?version=nobg",
            **store.version_info(image_id),
        })
    return {"results": results}
