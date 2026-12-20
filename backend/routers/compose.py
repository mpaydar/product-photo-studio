from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import List, Optional

from backend.services.composer import compose_images
from backend.services.image_store import store

router = APIRouter(prefix="/api", tags=["compose"])


class LayerConfig(BaseModel):
    image_id: str
    version: Optional[str] = None  # e.g. "nobg" to use bg-removed version
    x: int = 0
    y: int = 0
    width: int = 400
    height: int = 400


class ComposeRequest(BaseModel):
    layers: List[LayerConfig]
    canvas_width: int = 1600
    canvas_height: int = 1600
    bgcolor: List[int] = [255, 255, 255]
    # Save to a specific image_id (first layer's id by default)
    target_image_id: Optional[str] = None


@router.post("/compose")
async def compose(req: ComposeRequest):
    # Resolve layer paths
    resolved_layers = []
    first_id = None
    for layer in req.layers:
        if first_id is None:
            first_id = layer.image_id
        # Auto-select best version: nobg > original
        version = layer.version
        if version is None:
            meta = store.get_meta(layer.image_id)
            if meta and "nobg" in meta["versions"]:
                version = "nobg"

        path = store.get_path(layer.image_id, version=version)
        if path is None:
            raise HTTPException(404, f"Image {layer.image_id} not found")
        resolved_layers.append({
            "path": path,
            "x": layer.x,
            "y": layer.y,
            "width": layer.width,
            "height": layer.height,
        })

    result_bytes = compose_images(
        resolved_layers,
        canvas_width=req.canvas_width,
        canvas_height=req.canvas_height,
        bgcolor=tuple(req.bgcolor[:3]),
    )

    target_id = req.target_image_id or first_id
    store.save_version(target_id, "composed", result_bytes, ext=".png")

    return {
        "image_id": target_id,
        "result_url": f"/api/images/{target_id}?version=composed",
        "versions": list(store.get_meta(target_id)["versions"].keys()),
    }
