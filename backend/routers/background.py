from fastapi import APIRouter, HTTPException
from pydantic import AfterValidator, BaseModel
from typing import Annotated, Optional, List

from backend.services.bg_removal import remove_background, AVAILABLE_MODELS, DEFAULT_MODEL
from backend.services.image_store import store

router = APIRouter(prefix="/api", tags=["background"])


def _check_model(name: str) -> str:
    if name not in AVAILABLE_MODELS:
        raise ValueError(f"model must be one of: {', '.join(AVAILABLE_MODELS)}")
    return name


BgModel = Annotated[str, AfterValidator(_check_model)]


class RemoveBgRequest(BaseModel):
    image_id: str
    model: BgModel = DEFAULT_MODEL
    bgcolor: Optional[List[int]] = None  # [R, G, B, A]


class RemoveBgBatchRequest(BaseModel):
    image_ids: List[str]
    model: BgModel = DEFAULT_MODEL
    bgcolor: Optional[List[int]] = None


@router.get("/models/bg")
async def list_bg_models():
    return {"models": AVAILABLE_MODELS, "default": DEFAULT_MODEL}


@router.post("/remove-bg")
async def remove_bg(req: RemoveBgRequest):
    path = store.get_path(req.image_id)
    if path is None:
        raise HTTPException(404, "Image not found")

    bgcolor_tuple = tuple(req.bgcolor) if req.bgcolor else None
    result_bytes = remove_background(path, model=req.model, bgcolor=bgcolor_tuple)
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
        result_bytes = remove_background(path, model=req.model, bgcolor=bgcolor_tuple)
        store.save_version(image_id, "nobg", result_bytes, ext=".png")
        results.append({
            "image_id": image_id,
            "result_url": f"/api/images/{image_id}?version=nobg",
            **store.version_info(image_id),
        })
    return {"results": results}
