from fastapi import APIRouter, UploadFile, File, HTTPException
from fastapi.responses import FileResponse
from typing import List

from backend.services.image_store import store

router = APIRouter(prefix="/api", tags=["images"])


@router.post("/upload")
async def upload_images(files: List[UploadFile] = File(...)):
    results = []
    for f in files:
        data = await f.read()
        image_id = store.save(data, f.filename or "image.png")
        results.append({
            "image_id": image_id,
            "filename": f.filename,
            "url": f"/api/images/{image_id}",
            **store.version_info(image_id),
        })
    return {"images": results}


@router.get("/images/{image_id}")
async def get_image(image_id: str, version: str | None = None):
    path = store.get_path(image_id, version)
    if path is None or not path.exists():
        raise HTTPException(404, "Image not found")
    return FileResponse(path)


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
