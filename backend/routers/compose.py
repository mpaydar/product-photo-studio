from fastapi import APIRouter
from pydantic import BaseModel
from typing import Annotated, List, Optional

from annotated_types import Len

from backend.limits import Colour, Offset, Side
from backend.routers.common import Lib, Owner, held_lookup, save_edit
from backend.services import worker
from backend.services.composer import compose_images

router = APIRouter(prefix="/api", tags=["compose"])


class LayerConfig(BaseModel):
    image_id: str
    version: Optional[str] = None  # e.g. "nobg"; omitted means the original
    revision: Optional[int] = None  # an exact earlier edit; wins over version
    x: Offset = 0
    y: Offset = 0
    width: Side = 400
    height: Side = 400


class ComposeRequest(BaseModel):
    layers: Annotated[List[LayerConfig], Len(1, 50)]
    canvas_width: Side = 1600
    canvas_height: Side = 1600
    bgcolor: Colour = [255, 255, 255]
    # Save to a specific image_id (first layer's id by default)
    target_image_id: Optional[str] = None


@router.post("/compose")
async def compose(req: ComposeRequest, owner: Owner, library: Lib):
    target_id = req.target_image_id or req.layers[0].image_id

    def lookup() -> list[dict]:
        library.image_info(owner, target_id)  # 404 before doing the work
        return [{"path": library.image_path(owner, layer.image_id, layer.version, layer.revision),
                 "x": layer.x, "y": layer.y, "width": layer.width, "height": layer.height}
                for layer in req.layers]

    # Every layer held too: one moved mid-compose would be read from a folder it has left
    held, layers = held_lookup(library, [target_id, *(layer.image_id for layer in req.layers)], lookup)
    return await save_edit(worker.images, library, owner, target_id, "composed", compose_images, layers,
                           canvas_width=req.canvas_width, canvas_height=req.canvas_height,
                           bgcolor=tuple(req.bgcolor[:3]), held=held)
