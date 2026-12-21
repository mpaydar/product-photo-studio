from typing import Annotated, List, Literal, Optional

from fastapi import APIRouter, File, UploadFile
from fastapi.responses import FileResponse

from backend.errors import ApiError
from backend.limits import MAX_FILE_BYTES
from backend.routers.common import Lib, Owner, RenderEdit, SaveEdit, render_edit
from backend.services import worker
from backend.services.batch_work import make_preview, prepare_upload
from backend.services.library import Library, not_found, preview_path

router = APIRouter(prefix="/api", tags=["images"])


async def _store(library: Library, owner: str, file: UploadFile, kind: str = "single") -> tuple[str, int, int]:
    """Check and save one upload. Returns its id, width and height."""
    data = await file.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise ApiError(413, "file_too_large", f"The file is larger than {MAX_FILE_BYTES >> 20} MB.")

    def work() -> tuple[str, int, int]:
        prepared = prepare_upload(data)
        name = (file.filename or "image")[:255]
        image_id = library.add_image(owner, name, len(data), prepared, kind)
        return image_id, prepared.width, prepared.height

    return await worker.images.run(work)


def _entry(library: Library, owner: str, image_id: str, filename: Optional[str]) -> dict:
    return {
        "image_id": image_id,
        "filename": filename,
        "url": f"/api/images/{image_id}",
        **library.image_info(owner, image_id),
    }


@router.post("/upload")
async def upload_images(owner: Owner, library: Lib, files: Annotated[List[UploadFile], File()]):
    """Unusable files are listed in "errors". The request fails only if no file is usable."""
    results: list[dict] = []
    errors: list[dict] = []
    failure = None
    for f in files:
        try:
            image_id, _, _ = await _store(library, owner, f)
        except ApiError as exc:
            failure = failure or exc
            errors.append({"filename": f.filename, "code": exc.code, "message": exc.detail})
            continue
        results.append(_entry(library, owner, image_id, f.filename))
    if failure and not results:
        raise failure
    return {"images": results, "errors": errors}


@router.post("/backgrounds", status_code=201)
async def upload_background(owner: Owner, library: Lib, file: Annotated[UploadFile, File()]):
    """A picture to place behind products. It is not part of the photo list."""
    image_id, width, height = await _store(library, owner, file, "background")
    return {"image_id": image_id, "url": f"/api/images/{image_id}", "width": width, "height": height}


@router.get("/images/{image_id}")
async def get_image(image_id: str, owner: Owner, library: Lib, version: Optional[str] = None,
                    revision: Optional[int] = None, size: Literal["full", "preview"] = "full"):
    """size=preview is a WebP of at most 1600 px a side, for editing on a phone."""
    path = library.image_path(owner, image_id, version, revision)
    if size == "preview":
        preview = preview_path(path)
        if not preview.exists():
            try:
                await worker.images.run(make_preview, path, preview)
            except FileNotFoundError:  # deleted in the meantime
                raise not_found("Image") from None
        path = preview
    # A numbered revision never changes. A version keeps its URL when it is edited.
    cache = "private, no-cache" if version and revision is None else "private, max-age=3600"
    return FileResponse(path, headers={"Cache-Control": cache, "X-Content-Type-Options": "nosniff"})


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
async def delete_image(image_id: str, owner: Owner, library: Lib):
    library.delete_image(owner, image_id)
    return {"status": "deleted"}


@router.get("/images")
async def list_images(owner: Owner, library: Lib):
    return {"images": [_entry(library, owner, image_id, name) for image_id, name in library.list_images(owner)]}
