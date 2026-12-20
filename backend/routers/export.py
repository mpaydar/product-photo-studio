from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel
from typing import Optional, List

from backend.services.image_utils import crop_and_resize, export_image, export_zip, marketplace_enhance
from backend.services.image_store import store

router = APIRouter(prefix="/api", tags=["export"])


class CropRequest(BaseModel):
    image_id: str
    version: Optional[str] = None
    x: int
    y: int
    width: int
    height: int
    output_width: Optional[int] = None
    output_height: Optional[int] = None


class ExportRequest(BaseModel):
    image_id: str
    version: Optional[str] = None
    format: str = "png"
    quality: int = 95


class ExportBatchRequest(BaseModel):
    image_ids: List[str]
    version: Optional[str] = None
    format: str = "png"
    quality: int = 95


class EnhanceRequest(BaseModel):
    image_id: str
    version: Optional[str] = None
    output_size: int = 1600
    padding_pct: float = 0.10
    bgcolor: List[int] = [255, 255, 255]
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
    # Pick version: prefer nobg > inpainted > original
    version = req.version
    if version is None:
        meta = store.get_meta(req.image_id)
        if meta is None:
            raise HTTPException(404, "Image not found")
        for v in ["nobg", "inpainted"]:
            if v in meta["versions"]:
                version = v
                break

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

    result_bytes = marketplace_enhance(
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
        "versions": list(store.get_meta(req.image_id)["versions"].keys()),
    }


@router.post("/crop")
async def crop(req: CropRequest):
    path = store.get_path(req.image_id, version=req.version)
    if path is None:
        raise HTTPException(404, "Image not found")

    result_bytes = crop_and_resize(
        path, req.x, req.y, req.width, req.height,
        req.output_width, req.output_height,
    )
    store.save_version(req.image_id, "cropped", result_bytes, ext=".png")

    return {
        "image_id": req.image_id,
        "result_url": f"/api/images/{req.image_id}?version=cropped",
    }


@router.post("/export")
async def export_single(req: ExportRequest):
    # Use the latest version available: cropped > inpainted > nobg > original
    version = req.version
    if version is None:
        meta = store.get_meta(req.image_id)
        if meta is None:
            raise HTTPException(404, "Image not found")
        for v in ["cropped", "inpainted", "nobg"]:
            if v in meta["versions"]:
                version = v
                break

    path = store.get_path(req.image_id, version=version)
    if path is None:
        raise HTTPException(404, "Image not found")

    data, media_type = export_image(path, req.format, req.quality)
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
        version = req.version
        if version is None:
            meta = store.get_meta(image_id)
            if meta:
                for v in ["cropped", "inpainted", "nobg"]:
                    if v in meta["versions"]:
                        version = v
                        break
        path = store.get_path(image_id, version=version)
        if path:
            paths.append(path)

    if not paths:
        raise HTTPException(404, "No images found")

    zip_bytes = export_zip(paths, req.format, req.quality)

    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="product_photos.zip"'},
    )
