from fastapi import APIRouter
from pydantic import BaseModel
from typing import Literal, Optional

from backend.routers.common import Lib, Owner, held_lookup, save_edit
from backend.services import worker
from backend.services.inpainter import inpaint_image

router = APIRouter(prefix="/api", tags=["inpaint"])


class InpaintApiRequest(BaseModel):
    image_id: str
    mask: str  # base64 encoded PNG mask (white = area to inpaint)
    version: str | None = None  # which version of the image to inpaint (e.g. "nobg")
    revision: Optional[int] = None  # an exact earlier edit; wins over version
    mode: Literal["auto", "ai", "fill"] = "auto"  # "auto" (smart detect), "ai" (always LaMa), "fill" (always fill with bg color)


@router.post("/inpaint")
async def inpaint(req: InpaintApiRequest, owner: Owner, library: Lib):
    picture = library.picture(req.image_id)
    held, path = held_lookup(library, [req.image_id], lambda: library.image_path(owner, req.image_id, req.version,
                                                                                 req.revision, to_edit=True))
    return await save_edit(worker.models, library, owner, req.image_id, "inpainted",
                           inpaint_image, path, req.mask, mode=req.mode, held=held, picture=picture)
