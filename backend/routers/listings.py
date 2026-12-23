"""Listing drafts: the seller's answers to the cards shown while a cutout runs. See docs/images-api.md."""
from typing import Any

from fastapi import APIRouter, Body
from pydantic import BaseModel, ConfigDict, Field

from backend.routers.common import Lib, Owner

router = APIRouter(prefix="/api", tags=["listings"])


@router.get("/images/{image_id}/listing")
async def get_listing(image_id: str, owner: Owner, library: Lib):
    return library.listing(owner, image_id=image_id)


@router.patch("/images/{image_id}/listing")
async def patch_listing(image_id: str, owner: Owner, library: Lib, patch: dict[str, Any] = Body()):
    return library.patch_listing(owner, patch, image_id=image_id)


@router.get("/batches/{batch_id}/items/{item_id}/listing")
async def get_item_listing(batch_id: str, item_id: str, owner: Owner, library: Lib):
    return library.listing(owner, batch_id=batch_id, item_id=item_id)


@router.patch("/batches/{batch_id}/items/{item_id}/listing")
async def patch_item_listing(batch_id: str, item_id: str, owner: Owner, library: Lib,
                             patch: dict[str, Any] = Body()):
    return library.patch_listing(owner, patch, batch_id=batch_id, item_id=item_id)


class CheckText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(max_length=20000)


@router.post("/images/{image_id}/listing/check")
async def check_listing(image_id: str, req: CheckText, owner: Owner, library: Lib):
    """Serials and IMEIs in text the app built or is copying: warn, never change it."""
    return library.check_listing_text(owner, req.text, image_id=image_id)


@router.post("/batches/{batch_id}/items/{item_id}/listing/check")
async def check_item_listing(batch_id: str, item_id: str, req: CheckText, owner: Owner, library: Lib):
    return library.check_listing_text(owner, req.text, batch_id=batch_id, item_id=item_id)
