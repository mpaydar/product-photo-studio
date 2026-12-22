import io
import logging
import zipfile
from pathlib import Path

from annotated_types import Len
from fastapi import APIRouter
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator
from typing import Annotated, Literal, Optional

from backend.errors import ApiError
from backend.limits import Colour, ImageIds, Offset, Side
from backend.routers.common import Lib, Owner, save_edit
from backend.services import worker
from backend.services.image_utils import PLATFORM_PRESETS, crop_and_resize, export_image, export_zip, marketplace_enhance
from backend.services.edit_state import read_edit_state
from backend.services.library import PIXEL_EDITS, not_found, safe_name
from backend.services.render import encode, render

logger = logging.getLogger(__name__)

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
    # Each photo drawn from its saved edit, as POST /images/{id}/render does; one without an edit as it is
    edits: bool = False
    # A file name stem for each photo (e.g. from its listing): stem_1, stem_2, ...; empty: the photo's own name
    names: Optional[list[Annotated[str, Len(0, 120)]]] = None

    @model_validator(mode="after")
    def _one_name_each(self) -> "ExportBatchRequest":
        if self.names is not None and len(self.names) != len(self.image_ids):
            raise ValueError("names needs one entry for each image id")
        return self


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
    version = req.version or library.latest_version(owner, req.image_id, among=PIXEL_EDITS)
    path = library.image_path(owner, req.image_id, version, req.revision)

    # Apply platform preset if specified
    output_size, padding_pct, shadow = req.output_size, req.padding_pct, req.shadow
    if req.platform and req.platform in PLATFORM_PRESETS:
        preset = PLATFORM_PRESETS[req.platform]
        output_size, padding_pct, shadow = preset["output_size"], preset["padding_pct"], preset["shadow"]
    # Amazon's main image must be pure white
    bgcolor = (255, 255, 255) if req.platform == "amazon" else tuple(req.bgcolor[:3])

    return await save_edit(worker.images, library, owner, req.image_id, "enhanced", marketplace_enhance, path,
                           output_size=output_size, padding_pct=padding_pct,
                           bgcolor=bgcolor, shadow=shadow)


@router.post("/crop")
async def crop(req: CropRequest, owner: Owner, library: Lib):
    path = library.image_path(owner, req.image_id, req.version, req.revision)
    return await save_edit(worker.images, library, owner, req.image_id, "cropped", crop_and_resize, path,
                           req.x, req.y, req.width, req.height, req.output_width, req.output_height)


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
    """Photos that are missing or whose edit can't be drawn are left out, and named in X-Skipped-Images."""
    if not req.edits and req.names is None:  # as it always was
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
        return Response(content=zip_bytes, media_type="application/zip",
                        headers={"Content-Disposition": 'attachment; filename="product_photos.zip"'})

    def build() -> tuple[bytes, list[str]]:
        buf, skipped, counts = io.BytesIO(), [], {}
        ext = {"jpg": "jpg", "webp": "webp"}.get(req.format, "png")
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:  # the images are compressed already
            for i, image_id in enumerate(req.image_ids):
                try:
                    name = library.image_name(owner, image_id)
                    saved = library.edit(owner, image_id)["state"] if req.edits else None
                    if saved is not None:
                        state = read_edit_state(saved)
                        data, _ = encode(render(state, library.edit_sources(owner, image_id, state)),
                                         req.format, req.quality)
                    else:
                        version = req.version or library.latest_version(owner, image_id)
                        data, _ = export_image(library.image_path(owner, image_id, version), req.format,
                                               req.quality, req.size)
                except Exception as exc:  # missing, or an edit that can't be drawn: the others still go
                    if not isinstance(exc, ApiError):
                        logger.warning("Could not draw photo %s for a ZIP", image_id, exc_info=exc)
                    skipped.append(image_id)
                    continue
                stem = safe_name((req.names[i] if req.names else "") or Path(name or "").stem) or "photo"
                counts[stem.lower()] = counts.get(stem.lower(), 0) + 1
                zf.writestr(f"{stem}_{counts[stem.lower()]}.{ext}", data)
        return buf.getvalue(), skipped

    zip_bytes, skipped = await worker.images.run(build)
    if len(skipped) == len(req.image_ids):
        raise not_found("Images")
    return Response(content=zip_bytes, media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="product_photos.zip"',
                             "X-Skipped-Images": ",".join(skipped),
                             "Access-Control-Expose-Headers": "X-Skipped-Images"})
