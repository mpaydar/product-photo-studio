from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator
from typing import Literal, Optional

from backend.limits import Colour, ImageIds, Offset, Side
from backend.services import worker
from backend.services.image_utils import crop_and_resize, export_image, export_zip, marketplace_enhance
from backend.services.image_store import store

router = APIRouter(prefix="/api", tags=["export"])


class CropRequest(BaseModel):
    image_id: str
    version: Optional[str] = None
    x: Offset
    y: Offset
    width: int = Field(ge=1, le=50_000)
    height: int = Field(ge=1, le=50_000)
    output_width: Optional[Side] = None
    output_height: Optional[Side] = None


class OutputSize(BaseModel):
    """Optional exact output size. The image is fitted inside and padded, never stretched."""
    output_width: Optional[Side] = None
    output_height: Optional[Side] = None

    @model_validator(mode="after")
    def _both_or_neither(self):
        if (self.output_width is None) != (self.output_height is None):
            raise ValueError("output_width and output_height must be sent together")
        return self

    @property
    def size(self) -> Optional[tuple[int, int]]:
        if self.output_width is None or self.output_height is None:
            return None
        return self.output_width, self.output_height


class ExportRequest(OutputSize):
    image_id: str
    version: Optional[str] = None
    format: Literal["png", "jpg", "webp"] = "png"
    quality: int = Field(95, ge=1, le=100)


class ExportBatchRequest(OutputSize):
    image_ids: ImageIds
    version: Optional[str] = None
    format: Literal["png", "jpg", "webp"] = "png"
    quality: int = Field(95, ge=1, le=100)


class EnhanceRequest(BaseModel):
    image_id: str
    version: Optional[str] = None
    output_size: Side = 1600
    padding_pct: float = Field(0.10, ge=0, le=0.45)
    bgcolor: Colour = [255, 255, 255]
    shadow: bool = True
    platform: Optional[str] = None  # "ebay", "facebook", "square"


PLATFORM_PRESETS = {
    "ebay": {"output_size": 1600, "padding_pct": 0.10, "shadow": True},
    "facebook": {"output_size": 1200, "padding_pct": 0.08, "shadow": True},
    "square": {"output_size": 1080, "padding_pct": 0.12, "shadow": True},
    "amazon": {"output_size": 2000, "padding_pct": 0.05, "shadow": False},
}


@router.post("/enhance")
async def enhance(req: EnhanceRequest):
    # Default to the latest product edit, never an already framed image
    version = req.version or store.latest_version(req.image_id, among=("nobg", "inpainted"))

    path = store.get_path(req.image_id, version=version)
    if path is None:
        raise HTTPException(404, "Image not found")

    # Apply platform preset if specified
    output_size = req.output_size
    padding_pct = req.padding_pct
    shadow = req.shadow
    if req.platform and req.platform in PLATFORM_PRESETS:
        preset = PLATFORM_PRESETS[req.platform]
        output_size = preset["output_size"]
        padding_pct = preset["padding_pct"]
        shadow = preset["shadow"]

    result_bytes = await worker.images.run(
        marketplace_enhance,
        path,
        output_size=output_size,
        padding_pct=padding_pct,
        bgcolor=tuple(req.bgcolor[:3]),
        shadow=shadow,
    )
    store.save_version(req.image_id, "enhanced", result_bytes, ext=".png")

    return {
        "image_id": req.image_id,
        "result_url": f"/api/images/{req.image_id}?version=enhanced",
        **store.version_info(req.image_id),
    }


@router.post("/crop")
async def crop(req: CropRequest):
    path = store.get_path(req.image_id, version=req.version)
    if path is None:
        raise HTTPException(404, "Image not found")

    result_bytes = await worker.images.run(
        crop_and_resize, path, req.x, req.y, req.width, req.height,
        req.output_width, req.output_height,
    )
    store.save_version(req.image_id, "cropped", result_bytes, ext=".png")

    return {
        "image_id": req.image_id,
        "result_url": f"/api/images/{req.image_id}?version=cropped",
        **store.version_info(req.image_id),
    }


@router.post("/export")
async def export_single(req: ExportRequest):
    version = req.version or store.latest_version(req.image_id)

    path = store.get_path(req.image_id, version=version)
    if path is None:
        raise HTTPException(404, "Image not found")

    data, media_type = await worker.images.run(export_image, path, req.format, req.quality, req.size)
    ext = {"jpg": ".jpg", "webp": ".webp"}.get(req.format, ".png")
    filename = f"product_{req.image_id}{ext}"

    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/export/batch")
async def export_batch(req: ExportBatchRequest):
    paths = []
    for image_id in req.image_ids:
        version = req.version or store.latest_version(image_id)
        path = store.get_path(image_id, version=version)
        if path:
            paths.append(path)

    if not paths:
        raise HTTPException(404, "No images found")

    zip_bytes = await worker.images.run(export_zip, paths, req.format, req.quality, req.size)

    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="product_photos.zip"'},
    )
