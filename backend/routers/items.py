"""Items (UX Items §7, backend proposal 2026-12-22): one thing for sale, with its photos in order (the first is the
main photo) and one listing. Step 1: list, upload into, reorder and make main, title and category, shots,
listing, keep, delete and restore. Behind STUDIO_ITEMS=1 until the app's Items screens exist. See docs/items-api.md."""
import hashlib
import json
import os
from typing import Annotated, Any, Literal, Optional

from fastapi import APIRouter, Body, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from backend.errors import ApiError
from backend.routers.common import Lib, Owner
from backend.services.library import _iso


def items_enabled() -> bool:
    return os.environ.get("STUDIO_ITEMS", "0") == "1"


def items_on() -> None:
    if not items_enabled():
        raise ApiError(404, "not_found", "Not found.")


router = APIRouter(prefix="/api/items", tags=["items"], dependencies=[Depends(items_on)])
Collages = Optional[Literal["keep", "delete"]]


class ItemPatch(BaseModel):
    base_revision: int
    title: Optional[Annotated[str, Field(max_length=200)]] = None
    category: Optional[Annotated[str, Field(max_length=64)]] = None
    photo_ids: Optional[Annotated[list[str], Field(min_length=1, max_length=100)]] = None
    no_wear: Optional[bool] = None
    custom_order: Optional[bool] = None


PhotoIds = Annotated[list[str], Field(min_length=1, max_length=100)]


class MovePhotos(BaseModel):
    photo_ids: PhotoIds
    base_revision: int


class NewItem(BaseModel):
    title: Optional[Annotated[str, Field(max_length=200)]] = None
    photo_ids: PhotoIds


class MovedPhoto(BaseModel):
    id: str
    position: Annotated[int, Field(ge=0)]
    shot_id: Optional[str] = None
    shot_index: Optional[int] = None


class MovedFrom(BaseModel):
    item_id: str
    item_revision: int
    emptied: bool
    photos: Annotated[list[MovedPhoto], Field(min_length=1, max_length=100)]


class MoveBack(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    moved_from: Annotated[list[MovedFrom], Field(alias="from", min_length=1, max_length=100)]
    base_revision: int


class PhotoPatch(BaseModel):
    shot_id: Optional[str] = None
    shot_index: Optional[int] = None
    real_background: Optional[bool] = None


@router.get("")
async def list_items(owner: Owner, library: Lib, request: Request):
    """Oldest first; home sorts by last_used_at. With If-None-Match, unchanged is 304 (as GET /api/images)."""
    text = json.dumps({"items": library.single_items(owner)}, separators=(",", ":"))
    etag = f'"{hashlib.sha256(text.encode()).hexdigest()[:32]}"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if etag in [tag.strip() for tag in (request.headers.get("if-none-match") or "").split(",")]:
        return Response(status_code=304, headers=headers)
    return Response(text, media_type="application/json", headers=headers)


@router.post("", status_code=201)
async def new_item(req: NewItem, owner: Owner, library: Lib):
    """A new item of these photos, moved from their items as POST /{id}/photos does; the first is its main photo."""
    return library.move_photos(owner, None, req.photo_ids, title=req.title)


@router.get("/{item_id}")
async def get_item(item_id: str, owner: Owner, library: Lib):
    return library.item_info(owner, item_id)


@router.patch("/{item_id}")
async def patch_item(item_id: str, req: ItemPatch, owner: Owner, library: Lib):
    """photo_ids: the whole new order; the first is the main photo, which gets its cutout if it has none."""
    return library.patch_item(owner, item_id, req.base_revision, req.title, req.category, req.photo_ids,
                              req.no_wear, req.custom_order)


@router.patch("/{item_id}/photos/{photo_id}")
async def patch_photo(item_id: str, photo_id: str, req: PhotoPatch, owner: Owner, library: Lib):
    """Any of shot_id (null clears it) with shot_index, and real_background."""
    fields = req.model_dump(exclude_unset=True)
    if fields.get("real_background") is None:
        fields.pop("real_background", None)
    return library.patch_photo(owner, item_id, photo_id, fields)


@router.post("/{item_id}/photos")
async def move_photos(item_id: str, req: MovePhotos, owner: Owner, library: Lib):
    """Move photos (of any of the seller's items) to the end of this one, shots cleared. "from" is what
    POST /{id}/photos/back needs to undo it. An item left without photos is deleted, with undo."""
    return library.move_photos(owner, item_id, req.photo_ids, req.base_revision)


@router.post("/{item_id}/photos/back")
async def move_photos_back(item_id: str, req: MoveBack, owner: Owner, library: Lib):
    """Undo a move: body {"from": the move's "from", "base_revision": this item's revision after the move}.
    409 if any item changed since."""
    return library.move_photos_back(owner, item_id, [m.model_dump() for m in req.moved_from], req.base_revision)


@router.post("/{item_id}/clean")
async def clean_item(item_id: str, owner: Owner, library: Lib):
    """Queue every photo without a cutout, except those kept with their real background."""
    return library.clean_item(owner, item_id)


@router.delete("/{item_id}/photos/{photo_id}")
async def delete_photo(item_id: str, photo_id: str, owner: Owner, library: Lib, collages: Collages = None):
    """One photo, with the same undo as a whole item; 409 last_photo for its last photo."""
    until = library.delete_item_photo(owner, item_id, photo_id, collages)
    return {"status": "deleted", "undo_until": _iso(until), "item": library.item_info(owner, item_id, used=False)}


@router.post("/{item_id}/photos/{photo_id}/restore")
async def restore_photo(item_id: str, photo_id: str, owner: Owner, library: Lib):
    library.restore_image(owner, photo_id)
    return library.item_info(owner, item_id)


@router.delete("/{item_id}")
async def delete_item(item_id: str, owner: Owner, library: Lib, collages: Collages = None):
    """All its photos and its listing. A photo in a collage needs collages=keep or collages=delete (409 otherwise)."""
    return {"status": "deleted", "undo_until": _iso(library.delete_item(owner, item_id, collages))}


@router.post("/{item_id}/restore")
async def restore_item(item_id: str, owner: Owner, library: Lib):
    return library.restore_item(owner, item_id)


@router.post("/{item_id}/keep")
async def keep_item(item_id: str, owner: Owner, library: Lib):
    """Kept as long as if it had just been opened."""
    info = library.item_info(owner, item_id, used=True)
    return {"expires_at": info["expires_at"], "last_used_at": info["last_used_at"]}


@router.get("/{item_id}/listing")
async def get_listing(item_id: str, owner: Owner, library: Lib):
    return library.listing(owner, single=item_id)


@router.patch("/{item_id}/listing")
async def patch_listing(item_id: str, owner: Owner, library: Lib, patch: dict[str, Any] = Body()):
    return library.patch_listing(owner, patch, single=item_id)
