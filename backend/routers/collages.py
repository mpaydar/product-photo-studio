"""Saved collages. See docs/collages-api.md."""
from typing import Annotated, Any, Literal, Optional

from annotated_types import Ge, Le, Len
from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.routers.common import Owner, Size, send_image
from backend.services.collages import Collages, get_collages
from backend.services.library import _iso

router = APIRouter(prefix="/api", tags=["collages"])
Store = Annotated[Collages, Depends(get_collages)]


class NewCollage(BaseModel):
    state: dict[str, Any]
    title: Optional[Annotated[str, Len(0, 120)]] = None


class SaveCollage(NewCollage):
    base_revision: Annotated[int, Ge(0)]
    # Photos taken out of the collage for good: their copies go now, not after the 24 hours kept for undo
    purge: Annotated[list[Annotated[str, Len(1, 100)]], Len(0, 20)] = []
    # Layers the seller has seen are without the covers a retake removed (layers_covers_dropped)
    ack_covers_dropped: Annotated[list[Annotated[str, Len(1, 64)]], Len(0, 100)] = []


@router.post("/collages", status_code=201)
async def create_collage(req: NewCollage, owner: Owner, store: Store):
    return store.create(owner, req.state, req.title)


@router.get("/collages")
async def list_collages(owner: Owner, store: Store):
    return {"collages": store.list_for(owner)}


@router.get("/collages/{collage_id}")
async def get_collage(collage_id: str, owner: Owner, store: Store):
    return store.get(owner, collage_id)


@router.put("/collages/{collage_id}")
async def save_collage(collage_id: str, req: SaveCollage, owner: Owner, store: Store):
    return store.save(owner, collage_id, req.state, req.base_revision, req.title, req.purge,
                      req.ack_covers_dropped)


@router.delete("/collages/{collage_id}")
async def delete_collage(collage_id: str, owner: Owner, store: Store):
    """Hidden at once; POST .../restore brings it back until undo_until."""
    return {"status": "deleted", "undo_until": _iso(store.delete(owner, collage_id))}


@router.post("/collages/{collage_id}/restore")
async def restore_collage(collage_id: str, owner: Owner, store: Store):
    return store.restore(owner, collage_id)


@router.post("/collages/{collage_id}/keep")
async def keep_collage(collage_id: str, owner: Owner, store: Store):
    """Keep it, and the photos it uses, as long as if it had just been opened."""
    return {"expires_at": store.get(owner, collage_id)["expires_at"]}


@router.get("/collages/{collage_id}/files/{image_id}/{number}")
async def get_copy(collage_id: str, image_id: str, number: Annotated[int, Ge(0)], owner: Owner, store: Store,
                   request: Request, size: Size = "full"):
    """The collage's own copy of a photo: number 0 is the original, others are revision numbers."""
    # Copy 0, the original, is replaced when its photo is retaken; numbered copies never change
    cache = "private, no-cache" if number == 0 else "private, max-age=3600"
    return await send_image(store.copy_path(owner, collage_id, image_id, number), size, cache, request)


class MakeFile(BaseModel):
    format: Literal["jpg", "png", "webp"] = "jpg"
    quality: Annotated[int, Ge(1), Le(100)] = 92
    marketplace: Optional[Literal["ebay", "facebook", "poshmark", "amazon"]] = None  # for its rule notes
    safe: bool = False  # an eBay-safe copy: no text, labels or coloured panels; covers stay
    accept_outdated_covers: bool = False  # the seller chose to save without a photo's newer hidden parts
    accept_dropped_covers: bool = False  # ... or without the collage's own covers a retake removed
    # The revision the app checked and shows; another device's save since is 409 edit_conflict. Missing: as before
    base_revision: Optional[Annotated[int, Ge(0)]] = None


@router.post("/collages/{collage_id}/exports", status_code=202)
async def make_file(collage_id: str, req: MakeFile, owner: Owner, store: Store):
    """The full-quality file, made in the background. Follow its status, then download it."""
    return store.create_file(owner, collage_id, req.format, req.quality, req.marketplace, req.safe,
                             req.accept_outdated_covers, req.accept_dropped_covers, req.base_revision)


@router.get("/collages/{collage_id}/exports/{export_id}")
async def file_status(collage_id: str, export_id: str, owner: Owner, store: Store):
    return store.file_status(owner, collage_id, export_id)


@router.get("/collages/{collage_id}/exports/{export_id}/download")
async def download_file(collage_id: str, export_id: str, owner: Owner, store: Store):
    path, name = store.file_path(owner, collage_id, export_id)
    return FileResponse(path, filename=name, headers={"Cache-Control": "private, no-store"})
