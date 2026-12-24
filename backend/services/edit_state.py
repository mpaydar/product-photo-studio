"""The editor's saved state, versions 1 to 4 (2: plus covers; 3: plus mosaic covers; 4: plus straight edges). The browser's side is frontend/src/editor/editState.ts.

Anything this server does not know is refused, never ignored: a picture must not silently lose an edit.
"""
from typing import Annotated, Any, Literal, Optional, Union

from annotated_types import Ge, Le, Len
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from backend.errors import ApiError
from backend.limits import MAX_SIDE

Colour = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
Number = Annotated[float, Field(allow_inf_nan=False)]
Fraction = Annotated[Number, Ge(0), Le(1)]
Position = Annotated[Number, Ge(-1), Le(2)]
EdgeEnd = Annotated[Number, Ge(-10), Le(11)]  # a ruler may be laid well past the photo's edge
Adjustment = Annotated[Number, Ge(-1), Le(1)]
Offset = Annotated[Number, Ge(-0.5), Le(0.5)]
Side = Annotated[int, Ge(1), Le(MAX_SIDE)]
Revision = Annotated[int, Ge(0)]


class _Part(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Source(_Part):
    removeBackground: bool = True
    originalRevision: Optional[Revision] = None
    cutoutRevision: Optional[Revision] = None

    @model_validator(mode="after")
    def _needs_a_cutout(self) -> "Source":
        if self.cutoutRevision is None:
            self.removeBackground = False
        return self


class Orient(_Part):
    rotate: Literal[0, 90, 180, 270] = 0
    flip: bool = False


class Crop(_Part):
    x: Fraction = 0
    y: Fraction = 0
    width: Annotated[Fraction, Ge(0.01)] = 1
    height: Annotated[Fraction, Ge(0.01)] = 1

    @model_validator(mode="after")
    def _inside(self) -> "Crop":
        if self.x + self.width > 1.00001 or self.y + self.height > 1.00001:
            raise ValueError("the crop must be inside the photo")
        return self


class Stroke(_Part):
    mode: Literal["erase", "restore"]
    size: Annotated[Number, Ge(0.001), Le(1)] = 0.05
    points: Annotated[list[Position], Len(2, 4000)]
    # Version 4, the straight edge: [x1, y1, x2, y2] in the points' coordinates. The stroke paints only on the side
    # of that infinite line where its first point lies (points on the line count as that side; a first point on
    # the line: no clip). The line itself is never drawn
    edge: Optional[tuple[EdgeEnd, EdgeEnd, EdgeEnd, EdgeEnd]] = None

    @model_validator(mode="after")
    def _pairs(self) -> "Stroke":
        if len(self.points) % 2:
            raise ValueError("points must be pairs")
        if self.edge is not None and [round(v, 4) for v in self.edge[:2]] == [round(v, 4) for v in self.edge[2:]]:
            raise ValueError("a straight edge needs two different ends")
        return self


class Transparent(_Part):
    kind: Literal["transparent"] = "transparent"


class PlainColour(_Part):
    kind: Literal["color"]
    color: Colour = "#ffffff"


class Gradient(_Part):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    kind: Literal["gradient"]
    start: Colour = Field("#ffffff", alias="from")
    end: Colour = Field("#dddddd", alias="to")
    angle: Number = 0


class Picture(_Part):
    kind: Literal["image"]
    imageId: Annotated[str, Len(1, 100)]


class Manual(_Part):
    mode: Literal["manual"] = "manual"
    x: Position = 0.5
    y: Position = 0.5
    scale: Annotated[Number, Ge(0.05), Le(10)] = 1


class Fit(_Part):
    mode: Literal["fit"]
    padding: Annotated[Number, Ge(0), Le(0.45)] = 0.1


class Adjust(_Part):
    brightness: Adjustment = 0
    contrast: Adjustment = 0
    richerDarks: bool = False  # "Richer darks": deeper blacks on a cutout's item (render._richer_darks)


class Shadow(_Part):
    opacity: Fraction = 0.3
    blur: Annotated[Number, Ge(0), Le(0.5)] = 0.04
    offsetX: Offset = 0
    offsetY: Offset = 0.02


class Text(_Part):
    id: str
    text: Annotated[str, Len(0, 500)]
    lines: Annotated[list[Annotated[str, Len(0, 500)]], Len(0, 500)]
    x: Position = 0.5
    y: Position = 0.12
    size: Annotated[Number, Ge(0.005), Le(1)] = 0.08
    maxWidth: Annotated[Number, Ge(0.05), Le(1)] = 0.9
    color: Colour = "#111111"
    align: Literal["left", "center", "right"] = "center"
    bold: bool = True


class Cover(_Part):
    """A box over private details, in fractions of the photo before turning: solid, or (version 3) a mosaic of
    blocks at least one text line tall, blurred, so the text under it can't be read back (OCR spike §9)."""
    x: Position
    y: Position
    width: Annotated[Number, Ge(0.0001), Le(3)]
    height: Annotated[Number, Ge(0.0001), Le(3)]
    color: Literal["#14161a", "#ffffff"] = "#14161a"
    style: Literal["solid", "mosaic"] = "solid"
    line: Optional[Annotated[Number, Ge(0.0001), Le(1)]] = None  # mosaic: the text's height, a fraction of the photo's


class Output(_Part):
    width: Side
    height: Side


class EditState(_Part):
    version: Literal[1, 2, 3, 4] = 1
    source: Source = Source()
    orient: Orient = Orient()
    crop: Crop = Crop()
    brush: Annotated[list[Stroke], Len(0, 500)] = []
    background: Annotated[Union[Transparent, PlainColour, Gradient, Picture], Field(discriminator="kind")] = Transparent()
    subject: Annotated[Union[Manual, Fit], Field(discriminator="mode")] = Manual()
    adjust: Adjust = Adjust()
    shadow: Optional[Shadow] = None
    texts: Annotated[list[Text], Len(0, 20)] = []
    output: Optional[Output] = None
    covers: Annotated[list[Cover], Len(0, 20)] = []

    @model_validator(mode="before")
    @classmethod
    def _covers_need_version_2(cls, value: Any) -> Any:
        """Version 2 always has covers, so an app that doesn't know them can't open it and save over them."""
        if isinstance(value, dict):
            if value.get("version", 1) == 1 and "covers" in value:
                raise ValueError("covers need version 2")
            if value.get("version") in (2, 3, 4) and "covers" not in value:
                raise ValueError("version 2 needs covers")
            # Version 3 is 2 plus mosaic covers, so an app that only knows solid ones can't open it and save over them
            styled = any(isinstance(c, dict) and ("style" in c or "line" in c) for c in value.get("covers") or [])
            if styled and value.get("version") not in (3, 4):
                raise ValueError("cover styles need version 3")
            # Version 4 is 3 plus straight edges on strokes: an older app would drop them and paint across the line
            edged = any(isinstance(s, dict) and "edge" in s for s in value.get("brush") or [])
            if edged and value.get("version") != 4:
                raise ValueError("a straight edge needs version 4")
        return value

    @property
    def strokes(self) -> list[Stroke]:
        """Strokes belong to the cutout and are ignored on the photo with its background."""
        return self.brush if self.source.removeBackground else []


def read_edit_state(value: Any) -> EditState:
    try:
        return EditState.model_validate(value)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(part) for part in first["loc"])
        raise ApiError(422, "unsupported_edit", f"The server can't draw this edit ({where}: {first['msg']}).") from None
