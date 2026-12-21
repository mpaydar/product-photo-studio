from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Literal

from backend.services import worker
from backend.services.inpainter import inpaint_image
from backend.services.image_store import store

router = APIRouter(prefix="/api", tags=["inpaint"])


class InpaintApiRequest(BaseModel):
    image_id: str
    mask: str  # base64 encoded PNG mask (white = area to inpaint)
    version: str | None = None  # which version of the image to inpaint (e.g. "nobg")
    mode: Literal["auto", "ai", "fill"] = "auto"  # "auto" (smart detect), "ai" (always LaMa), "fill" (always fill with bg color)


@router.post("/inpaint")
async def inpaint(req: InpaintApiRequest):
    source_version = req.version
    path = store.get_path(req.image_id, version=source_version)
    if path is None:
        raise HTTPException(404, "Image not found")

    result_bytes = await worker.models.run(inpaint_image, path, req.mask, mode=req.mode)

    version_name = "inpainted"
    store.save_version(req.image_id, version_name, result_bytes, ext=".png")

    return {
        "image_id": req.image_id,
        "result_url": f"/api/images/{req.image_id}?version={version_name}",
        **store.version_info(req.image_id),
    }
