"""A collage's saved state (PictureState version 1). The browser's side is frontend/src/collage/pictureState.ts.

Each layer is an ordinary saved edit drawn into a frame. Anything this server does not know is refused.
"""
import json
from typing import Annotated, Any, Literal, Optional, Union

from annotated_types import Ge, Gt, Le, Len
from pydantic import ConfigDict, Field, Strict, ValidationError, model_validator

from backend.errors import ApiError
from backend.services.edit_state import (EditState, Gradient, Number, Picture, PlainColour, Shadow, Text, Transparent,
                                         _Part)

Fraction = Annotated[Number, Ge(0), Le(1)]
EDGE = 1.00001  # rounding in the browser


class Box(_Part):
    x: Fraction
    y: Fraction
    width: Annotated[Number, Ge(0.0001), Le(1)]
    height: Annotated[Number, Ge(0.0001), Le(1)]

    @model_validator(mode="after")
    def _inside(self) -> "Box":
        if self.x + self.width > EDGE or self.y + self.height > EDGE:
            raise ValueError("must be inside the collage")
        return self


class ItemBox(_Part):
    """A layer's frame. A layout's frames stay inside the collage; a group's items may hang off its edges, so
    they are checked by the picture (rule v1.1)."""
    x: Annotated[Number, Ge(-4), Le(1)]
    y: Annotated[Number, Ge(-4), Le(1)]
    width: Annotated[Number, Ge(0.0001), Le(4)]
    height: Annotated[Number, Ge(0.0001), Le(4)]

    def inside(self) -> bool:
        return self.x >= 0 and self.y >= 0 and self.x + self.width <= EDGE and self.y + self.height <= EDGE

    def reachable(self) -> bool:
        """At least its edge touches the collage: x in [-width, 1], y in [-height, 1]."""
        return self.x + self.width >= -(EDGE - 1) and self.y + self.height >= -(EDGE - 1)


class PhotoRef(_Part):
    imageId: Annotated[str, Len(1, 100)]
    batchId: Optional[str] = None  # ignored: image ids are unique
    # The picture this layer's edit was made for. Written by a newer version, whose collages a server rolled back to
    # this one must still open: stored as sent, otherwise ignored. Never null: left out if not known
    picture: Annotated[int, Strict(), Ge(0)] = None


class Label(_Part):
    text: Annotated[str, Len(0, 80)]
    lines: Annotated[list[Annotated[str, Len(0, 80)]], Len(1, 1)]
    corner: Literal["top-left", "top-right", "bottom-left", "bottom-right", "below", "free"]
    box: Box
    size: Annotated[Number, Ge(0.005), Le(1)]


class Layer(_Part):
    id: Annotated[str, Len(1, 64)]
    photo: PhotoRef
    kind: Literal["photo", "screenshot"] = "photo"
    frame: ItemBox
    clip: bool = True
    edit: EditState = EditState()
    copiedFrom: Annotated[int, Ge(0)] = 0
    label: Optional[Label] = None
    rotate: Annotated[Number, Gt(-180), Le(180)] = 0  # degrees clockwise about the frame's centre; groups only

    @model_validator(mode="after")
    def _checks(self) -> "Layer":
        if self.edit.texts or self.edit.output is not None:
            raise ValueError("a layer's edit has no texts and no output size")
        if self.kind == "screenshot" and (self.edit.source.removeBackground or self.edit.brush
                                          or self.edit.adjust.brightness or self.edit.adjust.contrast):
            raise ValueError("a screenshot is never cut out, brushed or brightened")
        return self

    @property
    def is_cutout(self) -> bool:
        return self.kind == "photo" and self.edit.source.removeBackground


class Labels(_Part):
    style: Literal["plain", "highlight"] = "plain"


class Output(_Part):
    width: Annotated[int, Ge(16), Le(5000)]
    height: Annotated[int, Ge(16), Le(5000)]


class PictureState(_Part):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1] = 1
    kind: Literal["layout", "group"] = "layout"
    output: Output
    background: Annotated[Union[Transparent, PlainColour, Gradient, Picture], Field(discriminator="kind")] = \
        PlainColour(kind="color")
    shadow: Optional[Shadow] = None
    labels: Labels = Labels()
    layers: Annotated[list[Layer], Len(1, 20)]
    texts: Annotated[list[Text], Len(0, 20)] = []
    design: Any = None

    @model_validator(mode="after")
    def _checks(self) -> "PictureState":
        ids = [layer.id for layer in self.layers]
        if len(set(ids)) != len(ids):
            raise ValueError("layer ids must be unique")
        if self.kind == "layout" and not all(layer.frame.inside() for layer in self.layers):
            raise ValueError("a layout's frames must be inside the collage")
        if not all(layer.frame.reachable() for layer in self.layers):
            raise ValueError("a group's item must reach the collage: x at least -width, y at least -height")
        if self.kind == "layout" and any(layer.rotate for layer in self.layers):
            raise ValueError("only a group's items can be turned")
        if self.design is not None and len(json.dumps(self.design)) > 4096:
            raise ValueError("design is at most 4 KB")
        return self

    def image_ids(self) -> set[str]:
        """Every photo and background picture the collage uses, for owner checks and copies."""
        ids = {layer.photo.imageId for layer in self.layers}
        ids |= {layer.edit.background.imageId for layer in self.layers if isinstance(layer.edit.background, Picture)}
        if isinstance(self.background, Picture):
            ids.add(self.background.imageId)
        return ids


def read_picture_state(value: Any) -> PictureState:
    try:
        return PictureState.model_validate(value)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(part) for part in first["loc"])
        raise ApiError(422, "unsupported_edit", f"The server can't draw this collage ({where}: {first['msg']}).") from None
