"""A listing draft per item, filled from the seller's answers while the cutout runs.

Only the seller's answers and their own edits of title and description are stored: the client builds the
text from templates. Free text is the seller's content: it is kept like their photos, never logged.
"""
from typing import Annotated, Literal, Optional

from annotated_types import Len
from pydantic import BaseModel, ConfigDict, ValidationError

from backend.errors import ApiError

Short = Annotated[str, Len(0, 40)]
# Older clients send only the first nine; "desktop" is soldSearch.json's name. A word not here is refused as before
Category = Literal["laptop", "phone", "tablet", "console", "camera", "headphones", "watch", "monitor", "other",
                   "ram", "ssd", "graphics_card", "desktop", "charger"]
Condition = Literal["new_sealed", "open_box", "used_like_new", "used_good", "used_fair", "for_parts"]
Tested = Literal["yes", "issue", "untested", "no"]
# Poshmark was dropped from the product (UX Spotlight §5); kept so older drafts still load and save
MARKETS = ("ebay", "facebook", "mercari", "swappa", "poshmark")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Titles(_Strict):
    ebay: Optional[Annotated[str, Len(0, 200)]] = None
    facebook: Optional[Annotated[str, Len(0, 200)]] = None
    mercari: Optional[Annotated[str, Len(0, 200)]] = None
    swappa: Optional[Annotated[str, Len(0, 200)]] = None
    poshmark: Optional[Annotated[str, Len(0, 200)]] = None


class Descriptions(_Strict):
    ebay: Optional[Annotated[str, Len(0, 4000)]] = None
    facebook: Optional[Annotated[str, Len(0, 4000)]] = None
    mercari: Optional[Annotated[str, Len(0, 4000)]] = None
    swappa: Optional[Annotated[str, Len(0, 4000)]] = None
    poshmark: Optional[Annotated[str, Len(0, 4000)]] = None


class ListingPatch(_Strict):
    """Any subset of the fields. title and description merge per marketplace."""
    category: Optional[Category] = None
    category_other: Optional[Short] = None
    guess_label: Optional[Short] = None
    guess_confirmed: Optional[bool] = None
    brand: Optional[Short] = None
    model: Optional[Annotated[str, Len(0, 80)]] = None
    condition: Optional[Condition] = None
    tested: Optional[Tested] = None
    issue_note: Optional[Annotated[str, Len(0, 200)]] = None
    included: Annotated[list[Short], Len(0, 12)] = []
    title: Titles = Titles()
    description: Descriptions = Descriptions()
    cards_done: Annotated[list[Annotated[str, Len(1, 20)]], Len(0, 20)] = []
    cards_dismissed: bool = False


def empty() -> dict:
    return {**ListingPatch().model_dump(), "title": dict.fromkeys(MARKETS), "description": dict.fromkeys(MARKETS)}


def merged(current: dict, patch: dict) -> dict:
    """The stored draft with the fields sent replaced; the last write wins per field."""
    try:
        sent = ListingPatch.model_validate(patch)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(part) for part in first["loc"])
        raise ApiError(422, "invalid_listing", f"This listing field can't be saved ({where}).") from None
    out = {**empty(), **current}
    for field in sent.model_fields_set:
        value = getattr(sent, field)
        if field in ("title", "description"):
            out[field] = {**out[field], **{k: getattr(value, k) for k in value.model_fields_set}}
        else:
            out[field] = value
    return out
