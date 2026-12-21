from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Annotated, List, Optional

from annotated_types import Len

from backend.limits import Colour, Offset, Side
from backend.services import worker
from backend.services.composer import compose_images
from backend.services.image_store import store

router = APIRouter(prefix="/api", tags=["compose"])


class LayerConfig(BaseModel):
    image_id: str
    version: Optional[str] = None  # e.g. "nobg"; omitted means the original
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
async def compose(req: ComposeRequest):
    # Resolve layer paths
    resolved_layers = []
    for layer in req.layers:
        path = store.get_path(layer.image_id, version=layer.version)
        if path is None:
            raise HTTPException(404, f"Image {layer.image_id} not found")
        resolved_layers.append({
            "path": path,
            "x": layer.x,
            "y": layer.y,
            "width": layer.width,
            "height": layer.height,
        })

    target_id = req.target_image_id or req.layers[0].image_id
    if store.get_meta(target_id) is None:
        raise HTTPException(404, "Target image not found")

    result_bytes = await worker.images.run(
        compose_images,
        resolved_layers,
        canvas_width=req.canvas_width,
        canvas_height=req.canvas_height,
        bgcolor=tuple(req.bgcolor[:3]),
    )

    store.save_version(target_id, "composed", result_bytes, ext=".png")

    return {
        "image_id": target_id,
        "result_url": f"/api/images/{target_id}?version=composed",
        **store.version_info(target_id),
    }
