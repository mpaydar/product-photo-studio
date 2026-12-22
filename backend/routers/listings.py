"""Listing drafts: the seller's answers to the cards shown while a cutout runs. See docs/images-api.md."""
from typing import Any

from fastapi import APIRouter, Body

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
