"""Edge brush: refine the outline inside bands the seller paints, for single photos and photos in a batch.
See docs/edge-brush-api.md."""
from typing import Annotated

from annotated_types import Ge, Le, Len
from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict

from backend.routers.common import Owner
from backend.services import worker
from backend.services.edge_jobs import EdgeJobs, Stroke, get_edge_jobs

router = APIRouter(prefix="/api", tags=["edge brush"])

Jobs = Annotated[EdgeJobs, Depends(get_edge_jobs)]
Coordinate = Annotated[float, Ge(-100_000), Le(100_000)]


class BandStroke(BaseModel):
    model_config = ConfigDict(extra="forbid")
    points: Annotated[list[Annotated[list[Coordinate], Len(2, 2)]], Len(1, 2000)]  # the cutout's own pixels
    width: Annotated[float, Ge(1), Le(1000)]  # at the 1600 px output: S 32, M 48, L 64; held to 24..128


class Refine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: Annotated[int, Ge(1)]  # the cutout the strokes were painted on
    strokes: Annotated[list[BandStroke], Len(1, 64)]


def _strokes(req: Refine) -> list[Stroke]:
    return [Stroke(s.points, s.width) for s in req.strokes]


@router.post("/images/{image_id}/edge", status_code=202)
async def refine(image_id: str, req: Refine, owner: Owner, jobs: Jobs):
    return await worker.images.run(jobs.submit, owner, image_id, req.revision, _strokes(req))


@router.get("/images/{image_id}/edge/{job_id}")
async def job(image_id: str, job_id: str, owner: Owner, jobs: Jobs):
    return jobs.status(owner, image_id, job_id)


@router.post("/batches/{batch_id}/photos/{photo_id}/edge", status_code=202)
async def refine_in_batch(batch_id: str, photo_id: str, req: Refine, owner: Owner, jobs: Jobs):
    return await worker.images.run(jobs.submit, owner, photo_id, req.revision, _strokes(req), batch_id)


@router.get("/batches/{batch_id}/photos/{photo_id}/edge/{job_id}")
async def job_in_batch(batch_id: str, photo_id: str, job_id: str, owner: Owner, jobs: Jobs):
    return jobs.status(owner, photo_id, job_id, batch_id)
