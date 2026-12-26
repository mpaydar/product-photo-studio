import os
from typing import Annotated, Literal, Optional

from annotated_types import Len
from fastapi import APIRouter, Depends, File, Form, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator

from backend.errors import ApiError
from backend.limits import MAX_FILE_BYTES
from backend.routers.background import BgModel
from backend.routers.common import Lib, Owner, RenderEdit, SaveEdit, SetBox, Size, render_edit, send_image
from backend.routers.items import items_on
from backend.services import guess, worker
from backend.services.batch_work import prepare_upload
from backend.services.bg_removal import DEFAULT_MODEL
from backend.services.library import MAX_PHOTOS, MAX_SKU, not_found

router = APIRouter(prefix="/api/batches", tags=["batches"])

Marketplace = Literal["ebay", "facebook", "amazon", "square"]
Marketplaces = Annotated[list[Marketplace], Len(1, 4)]


class Look(BaseModel):
    """What is left out uses the marketplace's default."""
    background: Optional[str] = Field(None, pattern="^#[0-9a-fA-F]{6}$")
    padding: Optional[float] = Field(None, ge=0, le=0.45)
    shadow: Optional[bool] = None


class CreateBatch(BaseModel):
    model: BgModel = DEFAULT_MODEL
    marketplaces: Marketplaces = ["ebay"]
    look: Optional[Look] = None


class UpdateBatch(BaseModel):
    marketplaces: Marketplaces = ["ebay"]
    look: Optional[Look] = None


class Item(BaseModel):
    id: Optional[str] = None  # null makes a new item
    sku: Annotated[Optional[str], Len(0, MAX_SKU)] = None
    photo_ids: Annotated[list[str], Len(0, MAX_PHOTOS)]

    @field_validator("sku")
    @classmethod
    def _no_blank(cls, value: Optional[str]) -> Optional[str]:
        return (value or "").strip() or None


class SetItems(BaseModel):
    grouping_revision: int
    items: Annotated[list[Item], Len(0, MAX_PHOTOS)]


class CreateExport(BaseModel):
    marketplaces: Annotated[list[Marketplace], Len(1, 1)]  # several at once come later
    format: Literal["jpg", "png", "webp"] = "jpg"
    safe: bool = False  # eBay-safe copies: no added text; covers stay. Names end in "-ebay"


@router.post("", status_code=201)
async def create_batch(req: CreateBatch, owner: Owner, library: Lib):
    look = req.look.model_dump() if req.look else None
    return library.batch(owner, library.create_batch(owner, req.model, list(req.marketplaces), look))


@router.get("")
async def list_batches(owner: Owner, library: Lib):
    if os.environ.get("STUDIO_LIST_BATCHES") == "0":
        raise not_found("Page")
    return {"batches": library.list_batches(owner)}


@router.get("/{batch_id}")
async def get_batch(batch_id: str, owner: Owner, library: Lib, since: Optional[int] = None):
    return library.batch_with_photos(owner, batch_id, since)


@router.patch("/{batch_id}")
async def update_batch(batch_id: str, req: UpdateBatch, owner: Owner, library: Lib):
    library.update_batch(owner, batch_id, req.model_dump(exclude_unset=True))
    return library.batch(owner, batch_id)


@router.put("/{batch_id}/items")
async def set_items(batch_id: str, req: SetItems, owner: Owner, library: Lib):
    library.set_items(owner, batch_id, req.grouping_revision, [item.model_dump() for item in req.items])
    return library.batch_with_photos(owner, batch_id)


class MoveToItems(BaseModel):
    item_ids: Optional[Annotated[list[str], Len(0, MAX_PHOTOS)]] = None


@router.post("/{batch_id}/move-to-items", dependencies=[Depends(items_on)])
async def move_to_items(batch_id: str, owner: Owner, library: Lib, req: Optional[MoveToItems] = None):
    """"Move to my items" (STUDIO_ITEMS=1): batch items become items, keeping their photos, order and listing."""
    ids = library.move_to_items(owner, batch_id, req.item_ids if req else None)
    return {"items": [library.item_info(owner, item_id, used=False) for item_id in ids]}


@router.delete("/{batch_id}", status_code=204)
async def delete_batch(batch_id: str, owner: Owner, library: Lib):
    library.delete_batch(owner, batch_id)


@router.post("/{batch_id}/pause")
async def pause(batch_id: str, owner: Owner, library: Lib):
    library.set_mode(owner, batch_id, "paused")
    return library.batch(owner, batch_id)


@router.post("/{batch_id}/resume")
async def resume(batch_id: str, owner: Owner, library: Lib):
    library.set_mode(owner, batch_id, "active")
    return library.batch(owner, batch_id)


@router.post("/{batch_id}/cancel")
async def cancel(batch_id: str, owner: Owner, library: Lib):
    library.set_mode(owner, batch_id, "cancelled")
    return library.batch(owner, batch_id)


@router.post("/{batch_id}/retry-failed")
async def retry_failed(batch_id: str, owner: Owner, library: Lib):
    library.retry_failed(owner, batch_id)
    return library.batch(owner, batch_id)


@router.post("/{batch_id}/photos", status_code=201)
async def add_photo(
    batch_id: str, response: Response, owner: Owner, library: Lib,
    file: Annotated[UploadFile, File()],
    client_key: Annotated[str, Form(min_length=1, max_length=1000)],
    relative_path: Annotated[Optional[str], Form(max_length=1000)] = None,
    replaces: Annotated[Optional[str], Form(max_length=100)] = None,
):
    data = await file.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise ApiError(413, "file_too_large", f"The file is larger than {MAX_FILE_BYTES >> 20} MB.")
    photo = library.existing_photo(owner, batch_id, client_key, len(data))
    is_new = False
    if photo is None:
        library.check_room(owner, batch_id, len(data), replacing=bool(replaces))
        name = (file.filename or "photo")[:255]

        def work():
            prepared = prepare_upload(data)
            photo, new = library.add_photo(owner, batch_id, client_key, len(data), name, relative_path, prepared,
                                           replaces)
            if new:
                guess.queue(library, photo["id"], prepared.data)
                photo = {**photo, "guess": None, "guess_state": "pending"} if guess.available() else photo
            return photo, new

        photo, is_new = await worker.images.run(work)
    if not is_new:
        response.status_code = 200
    return photo


@router.delete("/{batch_id}/photos/{photo_id}", status_code=204)
async def remove_photo(batch_id: str, photo_id: str, owner: Owner, library: Lib,
                       collages: Optional[Literal["keep", "delete"]] = None):
    library.remove_photo(owner, batch_id, photo_id, collages)


@router.post("/{batch_id}/photos/{photo_id}/retry")
async def retry_photo(batch_id: str, photo_id: str, owner: Owner, library: Lib):
    return library.retry_photo(owner, batch_id, photo_id)


@router.put("/{batch_id}/photos/{photo_id}/box")
async def set_box(batch_id: str, photo_id: str, req: SetBox, owner: Owner, library: Lib):
    """As PUT /api/images/{id}/box."""
    revision = await worker.images.run(library.set_box, owner, photo_id, req.read(), req.revision,
                                       req.newest_revision, batch_id)
    return {"revision": revision, **library.photo_box(owner, batch_id, photo_id, revision)}


@router.get("/{batch_id}/photos/{photo_id}/edit")
async def get_edit(batch_id: str, photo_id: str, owner: Owner, library: Lib):
    return library.edit(owner, photo_id, batch_id)


@router.put("/{batch_id}/photos/{photo_id}/edit")
async def save_edit(batch_id: str, photo_id: str, req: SaveEdit, owner: Owner, library: Lib):
    return {"revision": library.save_edit(owner, photo_id, req.state, req.base_revision, batch_id)}


@router.post("/{batch_id}/photos/{photo_id}/render")
async def render_photo(batch_id: str, photo_id: str, req: RenderEdit, owner: Owner, library: Lib):
    return await render_edit(library, owner, req, photo_id, batch_id)


@router.get("/{batch_id}/photos/{photo_id}/{kind}")
async def photo_file(
    batch_id: str, photo_id: str, kind: Literal["original", "thumb", "cutout", "cutout-thumb"],
    owner: Owner, library: Lib, request: Request, revision: Optional[int] = None,
    size: Size = "full",
):
    path = library.photo_file(owner, batch_id, photo_id, kind, revision)
    # The original and its thumbnail keep their URLs through a retake; cutout URLs carry their revision (?v=)
    cache = "private, no-cache" if kind in ("original", "thumb") else "private, max-age=3600"
    return await send_image(path, size if kind in ("original", "cutout") else "full", cache, request)


@router.post("/{batch_id}/exports", status_code=202)
async def create_export(batch_id: str, req: CreateExport, owner: Owner, library: Lib):
    return library.create_export(owner, batch_id, req.model_dump())


@router.get("/{batch_id}/exports/{export_id}")
async def get_export(batch_id: str, export_id: str, owner: Owner, library: Lib):
    return library.export(owner, batch_id, export_id)


@router.get("/{batch_id}/exports/{export_id}/download")
async def download_export(batch_id: str, export_id: str, owner: Owner, library: Lib):
    path = library.export_file(owner, batch_id, export_id)
    return FileResponse(path, media_type="application/zip", filename="product-photos.zip")
