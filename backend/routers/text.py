"""The text on a photo: its brand and model, and what to cover (serials, IMEIs, names, what's on a screen).
See docs/text-api.md."""
from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from backend.routers.common import Lib, Owner

router = APIRouter(prefix="/api", tags=["text"])


class ReadText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    screen: bool = False  # "Hide screen": every line of text, for a mosaic over the screen


@router.get("/images/{image_id}/text")
async def text(image_id: str, owner: Owner, library: Lib):
    return library.text_info(owner, image_id)


@router.post("/images/{image_id}/text", status_code=202)
async def read_text(image_id: str, owner: Owner, library: Lib, req: Optional[ReadText] = None):
    return library.request_text(owner, image_id, screen=(req or ReadText()).screen)


@router.delete("/images/{image_id}/text")
async def cancel_text(image_id: str, owner: Owner, library: Lib):
    return library.cancel_text(owner, image_id)


@router.delete("/batches/{batch_id}/photos/{photo_id}/text")
async def cancel_text_in_batch(batch_id: str, photo_id: str, owner: Owner, library: Lib):
    return library.cancel_text(owner, photo_id, batch_id)


@router.get("/batches/{batch_id}/photos/{photo_id}/text")
async def text_in_batch(batch_id: str, photo_id: str, owner: Owner, library: Lib):
    return library.text_info(owner, photo_id, batch_id)


@router.post("/batches/{batch_id}/photos/{photo_id}/text", status_code=202)
async def read_text_in_batch(batch_id: str, photo_id: str, owner: Owner, library: Lib, req: Optional[ReadText] = None):
    return library.request_text(owner, photo_id, batch_id, (req or ReadText()).screen)
