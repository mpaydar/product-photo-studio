import hashlib
import json
from typing import Annotated, List, Literal, Optional

from fastapi import APIRouter, File, Form, Query, Request, Response, UploadFile
from pydantic import BaseModel

from backend.errors import ApiError
from backend.limits import MAX_FILE_BYTES
from backend.routers.background import BgModel
from backend.routers.common import (Lib, Owner, RenderEdit, SaveEdit, SetBox, Size, edit_response, render_edit,
                                    send_image)
from backend.routers.items import items_on
from backend.services import boxes, guess, photo_extras, worker
from backend.services.batch_work import prepare_upload
from backend.services.bg_removal import DEFAULT_MODEL
from backend.services.library import CLIENT_ID, AlreadyUploaded, Library, _iso
from backend.services.taps import get_taps

router = APIRouter(prefix="/api", tags=["images"])


class Cutout(BaseModel):
    model: BgModel = DEFAULT_MODEL


async def _store(library: Library, owner: str, file: UploadFile, kind: str = "single", item_id: Optional[str] = None,
                 shot: Optional[tuple[str, Optional[int]]] = None, client_id: Optional[str] = None,
                 box: Optional[boxes.Box] = None,
                 sent: Optional[dict[str, photo_extras.Sent]] = None) -> tuple[str, int, int, dict]:
    """Check and save one upload. Returns its id, width, height and what was wrong with the depth sent with it.
    With client_id, a photo already sent with it raises AlreadyUploaded instead."""
    data = await file.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise ApiError(413, "file_too_large", f"The file is larger than {MAX_FILE_BYTES >> 20} MB.")
    if client_id and (existing := library.uploaded(owner, client_id, len(data))):
        raise AlreadyUploaded(existing)  # a retry of what arrived: not even read again

    def work() -> tuple[str, int, int, dict]:
        prepared = prepare_upload(data)
        extras, wrong = photo_extras.check(sent or {}, data, prepared.width, prepared.height)
        name = (file.filename or "image")[:255]
        image_id = library.add_image(owner, name, len(data), prepared, kind, item_id, shot, client_id,
                                     held=kind == "single", box=box, extras=extras)
        if kind == "single":  # the listing cards' first question, in about a second
            guess.queue(library, image_id, prepared.data)
        return image_id, prepared.width, prepared.height, wrong

    return await worker.images.run(work)


def _entry(library: Library, owner: str, image_id: str, filename: Optional[str], used: bool = True) -> dict:
    return {
        "image_id": image_id,
        "filename": filename,
        "url": f"/api/images/{image_id}",
        **library.image_info(owner, image_id, used),
        "client_id": library.client_id(image_id),  # the app's own id for the upload, if it sent one
    }


@router.post("/upload")
async def upload_images(request: Request, owner: Owner, library: Lib, files: Annotated[List[UploadFile], File()],
                        remove_bg: Annotated[bool, Form()] = False, item_id: Annotated[Optional[str], Form()] = None,
                        one_item: Annotated[bool, Form()] = False, shot_id: Annotated[Optional[str], Form()] = None,
                        shot_index: Annotated[Optional[int], Form()] = None,
                        real_background: Annotated[bool, Form()] = False, screenshot: Annotated[bool, Form()] = False,
                        client_id: Annotated[Optional[str], Form()] = None,
                        box: Annotated[Optional[str], Form()] = None):
    """Unusable files are listed in "errors". The request fails only if no file is usable.

    remove_bg also queues each photo for background removal, as POST .../cutout does. With Items on
    (STUDIO_ITEMS=1): item_id adds the photos to that item; one_item makes one new item of them all; shot_id
    (and shot_index) say which shot of the shot list they are.

    real_background (a size shot with a coin) or screenshot (the app saw a screen grab): the photo keeps its real
    background and is never cut out, even with remove_bg. The text check still reads a screenshot.

    client_id (one file only): the app's own id for this upload. Sent again (a retry), the photo that arrived is
    answered, with "existing": true, and nothing new is made or queued; GET /api/images lists each photo's client_id.
    After the photo was deleted, the same client_id makes a new photo.

    box (one file only): JSON {"x", "y", "w", "h"}, fractions of the upright photo. Only what is inside it is the
    item: applied when the cutout is made. The photo itself is always kept whole. A bad box doesn't refuse the photo:
    it is saved without one, and its answer has "box_error".

    depth with depth_info (one file only): the iPhone app's depth map, see photo_extras.py. A bad one doesn't refuse
    the photo either: "depth_error".
    """
    item_box, box_error = boxes.read_box_text(box, len(files))
    sent = await photo_extras.read_form(request, len(files))
    if client_id is not None:
        if not CLIENT_ID.fullmatch(client_id):
            raise ApiError(422, "invalid_client_id", "client_id: 1 to 64 letters, digits or -.")
        if len(files) != 1:
            raise ApiError(422, "invalid_client_id", "client_id is for one file at a time.")
    if item_id is not None or one_item or shot_id is not None:
        items_on()
    shot = (shot_id, shot_index) if shot_id is not None else None
    results: list[dict] = []
    errors: list[dict] = []
    failure = None
    for f in files:
        try:
            image_id, _, _, wrong = await _store(library, owner, f, item_id=item_id, shot=shot, client_id=client_id,
                                                 box=item_box, sent=sent)
        except AlreadyUploaded as already:
            results.append({**_entry(library, owner, already.photo_id, f.filename), "existing": True})
            continue
        except ApiError as exc:
            if exc.code in ("not_found", "invalid_shot"):
                raise  # the item is gone or the shot is wrong: none of the files can go in
            failure = failure or exc
            errors.append({"filename": f.filename, "code": exc.code, "message": exc.detail})
            continue
        try:  # held since add_image: not moved to another item before this is done
            if one_item and item_id is None:
                item_id = library.single_batch(owner, image_id)
            if real_background or screenshot:
                library.keep_real_background(image_id)
            elif remove_bg:  # every photo; the worker does items' main photos first (Library.claim)
                library.queue_cutout(owner, image_id, DEFAULT_MODEL)
            results.append({**_entry(library, owner, image_id, f.filename),
                            **({"box_error": box_error} if box_error else {}), **wrong})
        finally:
            library.release_hold(f"upload:{image_id}")
    if failure and not results:
        raise failure
    return {"images": results, "errors": errors}


@router.post("/backgrounds", status_code=201)
async def upload_background(owner: Owner, library: Lib, file: Annotated[UploadFile, File()]):
    """A picture to place behind products. It is not part of the photo list."""
    image_id, width, height, _ = await _store(library, owner, file, "background")
    return {"image_id": image_id, "url": f"/api/images/{image_id}", "width": width, "height": height}


@router.get("/images/{image_id}")
async def get_image(image_id: str, owner: Owner, library: Lib, request: Request, version: Optional[str] = None,
                    revision: Optional[int] = None, size: Size = "full"):
    """size=preview is a WebP of at most 1600 px a side, for editing on a phone."""
    path = library.image_path(owner, image_id, version, revision)
    # A numbered revision never changes. A version keeps its URL when it is edited, and the original when the
    # photo is retaken: those are checked each time (cheap, by ETag)
    cache = "private, max-age=3600" if revision is not None else "private, no-cache"
    return await send_image(path, size, cache, request)


@router.get("/images/{image_id}/status")
async def get_status(image_id: str, owner: Owner, library: Lib):
    return _entry(library, owner, image_id, library.image_name(owner, image_id))


@router.post("/images/{image_id}/cutout")
async def queue_cutout(image_id: str, owner: Owner, library: Lib, response: Response, req: Optional[Cutout] = None):
    """Remove the background without waiting for it: 202 while queued or running, 200 if it was done before."""
    queued = library.queue_cutout(owner, image_id, (req or Cutout()).model)
    # The editor asks for the cutout of the photo it shows: tap preparation follows the cutout at once, so
    # "Is this your item?" doesn't wait for the app's own prepare call
    get_taps().prepare(owner, image_id, ahead=True)
    response.status_code = 202 if queued else 200
    return await get_status(image_id, owner, library)


@router.delete("/images/{image_id}/cutout")
async def withdraw_cutout(image_id: str, owner: Owner, library: Lib):
    library.withdraw_cutout(owner, image_id)
    return await get_status(image_id, owner, library)


@router.put("/images/{image_id}/box")
async def set_box(image_id: str, req: SetBox, owner: Owner, library: Lib):
    """Move the box, or with null use the whole photo. The new cutout version, without a model run."""
    revision = await worker.images.run(library.set_box, owner, image_id, req.read(), req.revision,
                                       req.newest_revision)
    return edit_response(library, owner, image_id, "nobg", revision)


@router.get("/images/{image_id}/edit")
async def get_edit(image_id: str, owner: Owner, library: Lib):
    return library.edit(owner, image_id)


@router.put("/images/{image_id}/edit")
async def save_edit(image_id: str, req: SaveEdit, owner: Owner, library: Lib):
    return {"revision": library.save_edit(owner, image_id, req.state, req.base_revision)}


@router.post("/images/{image_id}/render")
async def render_image(image_id: str, req: RenderEdit, owner: Owner, library: Lib):
    """The finished picture, drawn from the given edit at full size."""
    return await render_edit(library, owner, req, image_id)


@router.delete("/images/{image_id}")
async def delete_image(image_id: str, owner: Owner, library: Lib, collages: Optional[Literal["keep", "delete"]] = None):
    """A photo used in a collage needs collages=keep (the collages keep their copy) or collages=delete."""
    until = library.delete_image(owner, image_id, collages)
    return {"status": "deleted", "undo_until": _iso(until)}


@router.post("/images/{image_id}/restore")
async def restore_image(image_id: str, owner: Owner, library: Lib):
    """Undo a delete within its undo_until. 410 undo_expired once it's gone for good."""
    library.restore_image(owner, image_id)
    return _entry(library, owner, image_id, library.image_name(owner, image_id), used=True)


@router.post("/images/{image_id}/keep")
async def keep_image(image_id: str, owner: Owner, library: Lib):
    """Keep it as long as if it had just been opened."""
    return {"expires_at": library.image_info(owner, image_id, used=True)["expires_at"]}


MAX_CLIENT_IDS = 200  # a big batch asks in a few requests


@router.get("/images")
async def list_images(owner: Owner, library: Lib, request: Request,
                      client_id: Annotated[Optional[List[str]], Query()] = None):
    """Oldest first. With If-None-Match, an unchanged list is 304 Not Modified: cheap to check often.
    client_id (repeated, at most 200): only the photos sent with those ids, for "did these uploads arrive?"."""
    if client_id is not None and (len(client_id) > MAX_CLIENT_IDS
                                  or not all(CLIENT_ID.fullmatch(c) for c in client_id)):
        raise ApiError(422, "invalid_client_id",
                       f"client_id: at most {MAX_CLIENT_IDS}, each 1 to 64 letters, digits or -.")
    body = {"images": [_entry(library, owner, image_id, name, used=False)
                       for image_id, name in library.list_images(owner, client_id)]}
    text = json.dumps(body, separators=(",", ":"))
    etag = f'"{hashlib.sha256(text.encode()).hexdigest()[:32]}"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if etag in [tag.strip() for tag in (request.headers.get("if-none-match") or "").split(",")]:
        return Response(status_code=304, headers=headers)
    return Response(text, media_type="application/json", headers=headers)


class EdgeChoice(BaseModel):
    choice: Literal["check_edges", "keep_as_is"]


@router.post("/edge-check/choices")
async def count_edge_choice(req: EdgeChoice, owner: Owner, library: Lib):
    """The seller answered "Check the edges": counted, to tune when it's shown. Nothing about the photo or seller."""
    return library.count_choice(f"edges.{req.choice}")


@router.get("/edge-check/choices")
async def edge_choices(owner: Owner, library: Lib):
    from backend.services.edge_check import TRIGGER

    return {**library.choices(), "trigger": TRIGGER}
