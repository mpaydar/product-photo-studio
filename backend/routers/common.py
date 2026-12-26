"""Shared by the routers: who is asking, where data lives, and how an edit is saved."""
import mimetypes
from pathlib import Path
from typing import Annotated, Any, Callable, Literal, Optional

from annotated_types import Ge, Le
from fastapi import Depends, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, model_validator

from backend.services import boxes, worker
from backend.services.batch_work import MEDIUM_SIDE, PREVIEW_SIDE, THUMB_SIDE, make_preview
from backend.services.edit_state import MAX_REVISION, read_edit_state
from backend.services.library import Library, get_library, medium_path, not_found, preview_path, thumb_path
from backend.services.render import encode, render


mimetypes.add_type("image/webp", ".webp")  # not known to Python before 3.13


def current_owner() -> str:
    """Everyone is the same local user until there are accounts."""
    return "local"


Size = Literal["full", "preview", "medium", "thumb"]


async def send_image(path: Path, size: Size = "full", cache: str = "private, max-age=3600",
                     request: Optional[Request] = None) -> Response:
    """`preview` sends a WebP of at most 1600 px a side, for editing on a phone; `medium` one of 640 px, for
    tiles on a sharp phone; `thumb` one of 320 px, for grids. With the request, a browser that already has the file gets 304 Not Modified, so "no-cache" URLs
    cost a round trip, not the photo."""
    if size != "full":
        small, side = {"preview": (preview_path(path), PREVIEW_SIDE), "medium": (medium_path(path), MEDIUM_SIDE),
                       "thumb": (thumb_path(path), THUMB_SIDE)}[size]
        if not small.exists():
            try:
                await worker.images.run(make_preview, path, small, side)
            except FileNotFoundError:  # deleted in the meantime
                raise not_found("Image") from None
        path = small
    try:
        stat = path.stat()
    except FileNotFoundError:
        raise not_found("Image") from None
    headers = {"Cache-Control": cache, "X-Content-Type-Options": "nosniff"}
    response = FileResponse(path, headers=headers, stat_result=stat)
    sent = request.headers.get("if-none-match") if request else None
    if sent and response.headers["etag"] in [tag.strip() for tag in sent.split(",")]:
        return Response(status_code=304, headers={**headers, "ETag": response.headers["etag"]})
    return response


class SaveEdit(BaseModel):
    state: Optional[dict[str, Any]]  # null removes the edit
    base_revision: Annotated[int, Ge(0)]


class SetBox(BaseModel):
    model_config = ConfigDict(extra="forbid")
    box: Any  # {"x", "y", "w", "h"}, or null for the whole photo; checked by read(), for its own error
    revision: Optional[Annotated[int, Ge(1), Le(MAX_REVISION)]] = None  # the cutout on the screen; none before there is one
    newest_revision: Optional[Annotated[int, Ge(1), Le(MAX_REVISION)]]  # the newest cutout the page knows: never left out

    @model_validator(mode="after")
    def _knows_the_newest(self) -> "SetBox":
        if self.revision is not None and self.newest_revision is None:
            raise ValueError("newest_revision is required with revision")
        return self

    def read(self) -> Optional[boxes.Box]:
        return None if self.box is None else boxes.read_box(self.box)


class RenderEdit(BaseModel):
    state: dict[str, Any]
    format: Literal["png", "jpg", "webp"] = "jpg"
    quality: Annotated[int, Ge(1), Le(100)] = 92


async def render_edit(library: Library, owner: str, req: RenderEdit, photo_id: str,
                      batch_id: Optional[str] = None) -> Response:
    state = read_edit_state(req.state)
    sources = library.edit_sources(owner, photo_id, state, batch_id)

    def work() -> tuple[bytes, str]:
        try:
            return encode(render(state, sources), req.format, req.quality)
        except FileNotFoundError:  # deleted in the meantime
            raise not_found("Image") from None

    data, media_type = await worker.images.run(work)
    return Response(data, media_type=media_type, headers={"Cache-Control": "no-store"})


Owner = Annotated[str, Depends(current_owner)]
Lib = Annotated[Library, Depends(get_library)]


def held_lookup(library: Library, photo_ids: list[str], lookup: Callable[[], Any]) -> tuple[list[str], Any]:
    """Holds the photos, then looks up their paths: a move waits for, or is refused by, the hold, so the paths stay
    right until save_edit releases them. Looking up first would leave a gap where a move sends the work to a folder
    the files have left."""
    tokens = [library.hold(photo_id) for photo_id in dict.fromkeys(photo_ids)]
    try:
        return tokens, lookup()
    except BaseException:
        for token in tokens:
            library.release_hold(token)
        raise


async def save_edit(pool: worker.Pool, library: Library, owner: str, image_id: str, name: str,
                    fn: Callable[..., bytes], *args: Any, held: list[str], always_queue: bool = False,
                    **kwargs: Any) -> dict:
    """Run an edit off the event loop, save the result, and return the response body. held: the holds taken by
    held_lookup() before the paths in args were looked up; released here, whatever happens."""
    started: list[bool] = []

    def release() -> None:
        for token in held:
            library.release_hold(token)

    def work() -> int:
        started.append(True)
        try:
            return library.save_revision(owner, image_id, name, fn(*args, **kwargs))
        finally:
            release()

    try:
        revision = await pool.run(work, always_queue=always_queue)
    except BaseException:
        if not started:  # refused (overloaded) or cancelled before it ran: work() never releases it
            release()
        raise
    return edit_response(library, owner, image_id, name, revision)


def edit_response(library: Library, owner: str, image_id: str, name: str, revision: Optional[int]) -> dict:
    return {
        "image_id": image_id,
        "result_url": f"/api/images/{image_id}?version={name}",
        "revision": revision,
        **library.image_info(owner, image_id, at=revision if name == "nobg" else None),
    }
