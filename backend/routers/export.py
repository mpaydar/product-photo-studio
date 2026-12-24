from fastapi import APIRouter
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator
from typing import Literal, Optional

from backend.errors import ApiError
from backend.limits import Colour, ImageIds, Offset, Side
from backend.routers.common import Lib, Owner, held_lookup, save_edit
from backend.services import worker
from backend.services.image_utils import PLATFORM_PRESETS, crop_and_resize, export_image, export_zip, marketplace_enhance
from backend.services.library import PIXEL_EDITS, not_found

router = APIRouter(prefix="/api", tags=["export"])


class CropRequest(BaseModel):
    image_id: str
    version: Optional[str] = None
    revision: Optional[int] = None  # an exact earlier edit; wins over version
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
    revision: Optional[int] = None  # an exact earlier edit; wins over version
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
    revision: Optional[int] = None  # an exact earlier edit; wins over version
    output_size: Side = 1600
    padding_pct: float = Field(0.10, ge=0, le=0.45)
    bgcolor: Colour = [255, 255, 255]
    shadow: bool = True
    platform: Optional[str] = None  # "ebay", "facebook", "square"


@router.post("/enhance")
async def enhance(req: EnhanceRequest, owner: Owner, library: Lib):
    # Default to the latest product edit, never an already framed image
    picture = library.picture(req.image_id)
    version = req.version or library.latest_version(owner, req.image_id, among=PIXEL_EDITS)
    held, path = held_lookup(library, [req.image_id], lambda: library.image_path(owner, req.image_id, version,
                                                                                 req.revision, to_edit=True))

    # Apply platform preset if specified
    output_size, padding_pct, shadow = req.output_size, req.padding_pct, req.shadow
    if req.platform and req.platform in PLATFORM_PRESETS:
        preset = PLATFORM_PRESETS[req.platform]
        output_size, padding_pct, shadow = preset["output_size"], preset["padding_pct"], preset["shadow"]
    # Amazon's main image must be pure white
    bgcolor = (255, 255, 255) if req.platform == "amazon" else tuple(req.bgcolor[:3])

    return await save_edit(worker.images, library, owner, req.image_id, "enhanced", marketplace_enhance, path,
                           output_size=output_size, padding_pct=padding_pct,
                           bgcolor=bgcolor, shadow=shadow, held=held, picture=picture)


@router.post("/crop")
async def crop(req: CropRequest, owner: Owner, library: Lib):
    picture = library.picture(req.image_id)
    held, path = held_lookup(library, [req.image_id], lambda: library.image_path(owner, req.image_id, req.version,
                                                                                 req.revision, to_edit=True))
    return await save_edit(worker.images, library, owner, req.image_id, "cropped", crop_and_resize, path,
                           req.x, req.y, req.width, req.height, req.output_width, req.output_height, held=held,
                           picture=picture)


@router.post("/export")
async def export_single(req: ExportRequest, owner: Owner, library: Lib):
    version = req.version or library.latest_version(owner, req.image_id)
    path = library.image_path(owner, req.image_id, version, req.revision)

    data, media_type = await worker.images.run(export_image, path, req.format, req.quality, req.size)
    ext = {"jpg": ".jpg", "webp": ".webp"}.get(req.format, ".png")
    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="product_{req.image_id}{ext}"'},
    )


@router.post("/export/batch")
async def export_batch(req: ExportBatchRequest, owner: Owner, library: Lib):
    paths = []
    for image_id in req.image_ids:
        try:
            version = req.version or library.latest_version(owner, image_id)
            paths.append(library.image_path(owner, image_id, version))
        except ApiError:
            continue
    if not paths:
        raise not_found("Images")

    zip_bytes = await worker.images.run(export_zip, paths, req.format, req.quality, req.size)
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="product_photos.zip"'},
    )
