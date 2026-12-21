from fastapi import APIRouter, UploadFile, File, HTTPException
from fastapi.responses import FileResponse
from typing import List

from backend.errors import ApiError
from backend.limits import MAX_FILE_BYTES
from backend.services import worker
from backend.services.image_io import check_upload
from backend.services.image_store import store

router = APIRouter(prefix="/api", tags=["images"])


@router.post("/upload")
async def upload_images(files: List[UploadFile] = File(...)):
    """Unusable files are listed in "errors". The request fails only if no file is usable."""
    results: list[dict] = []
    errors: list[dict] = []
    failure = None
    for f in files:
        try:
            data = await f.read(MAX_FILE_BYTES + 1)
            if len(data) > MAX_FILE_BYTES:
                raise ApiError(413, "file_too_large", f"The file is larger than {MAX_FILE_BYTES >> 20} MB.")
            ext = await worker.images.run(check_upload, data)
        except ApiError as exc:
            failure = failure or exc
            errors.append({"filename": f.filename, "code": exc.code, "message": exc.detail})
            continue
        image_id = store.save(data, f.filename or "image", ext)
        results.append({
            "image_id": image_id,
            "filename": f.filename,
            "url": f"/api/images/{image_id}",
            **store.version_info(image_id),
        })
    if failure and not results:
        raise failure
    return {"images": results, "errors": errors}


@router.get("/images/{image_id}")
async def get_image(image_id: str, version: str | None = None):
    path = store.get_path(image_id, version)
    if path is None or not path.exists():
        raise HTTPException(404, "Image not found")
    # A version keeps its URL when it is edited, so browsers must check for a newer one
    headers = {"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff"}
    return FileResponse(path, headers=headers)


@router.delete("/images/{image_id}")
async def delete_image(image_id: str):
    if not store.delete(image_id):
        raise HTTPException(404, "Image not found")
    return {"status": "deleted"}


@router.get("/images")
async def list_images():
    images = []
    for image_id in store.get_ids():
        meta = store.get_meta(image_id)
        images.append({
            "image_id": image_id,
            "filename": meta["original_name"],
            "url": f"/api/images/{image_id}",
            **store.version_info(image_id),
        })
    return {"images": images}
