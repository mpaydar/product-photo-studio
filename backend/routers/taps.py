"""Tap to choose, for single photos and for photos in a batch. See docs/tap-to-choose-design.md."""
from typing import Annotated, Literal, Optional

from annotated_types import Ge, Le, Len
from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict

from backend.routers.common import Owner, edit_response
from backend.services import worker
from backend.services.taps import Taps, get_taps

router = APIRouter(prefix="/api", tags=["tap to choose"])

Store = Annotated[Taps, Depends(get_taps)]
Fraction = Annotated[float, Ge(0), Le(1)]


class Select(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: Annotated[int, Ge(1)]
    points: Annotated[list[Annotated[list[Fraction], Len(2, 2)]], Len(1, 32)]  # fractions of the unturned photo
    action: Literal["keep", "remove", "only"]
    # Places tapped earlier to keep the item. A remove area holding one is never suggested
    keep_points: Annotated[list[Annotated[list[Fraction], Len(2, 2)]], Len(0, 32)] = []
    # "Is this your item? Yes": the cutout is the item, so remove areas say how much of them is inside it
    item_confirmed: bool = False


class Check(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: Annotated[int, Ge(1)]
    # The seller's keep taps on the item; left out when they confirmed the cutout as their item
    points: Optional[Annotated[list[Annotated[list[Fraction], Len(2, 2)]], Len(1, 32)]] = None


class Apply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    selection_id: Annotated[str, Len(1, 64)]
    area: Annotated[int, Ge(0), Le(2)]
    brush: Annotated[list[dict], Len(0, 500)] = []  # the app's strokes from before the tap, drawn in
    instead_of: Optional[Annotated[int, Ge(1)]] = None  # the revision another size of this selection made


@router.post("/images/{image_id}/select/prepare", status_code=202)
async def prepare(image_id: str, owner: Owner, taps: Store, ahead: bool = False):
    """ahead=true when the editor opens: prepared once the cutout is done and nothing else waits."""
    return taps.prepare(owner, image_id, ahead=ahead)


@router.get("/images/{image_id}/select")
async def preparation(image_id: str, owner: Owner, taps: Store):
    return taps.status(owner, image_id)


@router.post("/images/{image_id}/select")
async def select(image_id: str, req: Select, owner: Owner, taps: Store):
    return await worker.images.run(taps.select, owner, image_id, req.revision, req.points, req.action,
                                   keep_points=req.keep_points, item_confirmed=req.item_confirmed)


@router.post("/images/{image_id}/select/check")
async def check(image_id: str, req: Check, owner: Owner, taps: Store):
    return await worker.images.run(taps.check, owner, image_id, req.revision, req.points)


@router.post("/images/{image_id}/select/apply")
async def apply(image_id: str, req: Apply, owner: Owner, taps: Store):
    revision, added = await worker.images.run(taps.apply, owner, image_id, req.selection_id, req.area, req.brush,
                                              req.instead_of)
    # added: false when a tap to keep found nothing big enough to add. Nothing was saved then, the strokes sent along
    # neither, and revision is the one the tap was made on. null for the other actions
    return {**edit_response(taps.lib, owner, image_id, "nobg", revision), "added": added}


@router.post("/batches/{batch_id}/photos/{photo_id}/select/prepare", status_code=202)
async def prepare_in_batch(batch_id: str, photo_id: str, owner: Owner, taps: Store, ahead: bool = False):
    return taps.prepare(owner, photo_id, batch_id, ahead=ahead)


@router.get("/batches/{batch_id}/photos/{photo_id}/select")
async def preparation_in_batch(batch_id: str, photo_id: str, owner: Owner, taps: Store):
    return taps.status(owner, photo_id, batch_id)


@router.post("/batches/{batch_id}/photos/{photo_id}/select")
async def select_in_batch(batch_id: str, photo_id: str, req: Select, owner: Owner, taps: Store):
    return await worker.images.run(taps.select, owner, photo_id, req.revision, req.points, req.action, batch_id,
                                   req.keep_points, req.item_confirmed)


@router.post("/batches/{batch_id}/photos/{photo_id}/select/check")
async def check_in_batch(batch_id: str, photo_id: str, req: Check, owner: Owner, taps: Store):
    return await worker.images.run(taps.check, owner, photo_id, req.revision, req.points, batch_id)


@router.post("/batches/{batch_id}/photos/{photo_id}/select/apply")
async def apply_in_batch(batch_id: str, photo_id: str, req: Apply, owner: Owner, taps: Store):
    revision, added = await worker.images.run(taps.apply, owner, photo_id, req.selection_id, req.area, req.brush,
                                              req.instead_of, batch_id)
    return {"revision": revision, "added": added}
