"""Shared by the routers: who is asking, where data lives, and how an edit is saved."""
import mimetypes
from typing import Annotated, Any, Callable, Optional

from annotated_types import Ge
from fastapi import Depends
from pydantic import BaseModel

from backend.services import worker
from backend.services.library import Library, get_library


mimetypes.add_type("image/webp", ".webp")  # not known to Python before 3.13


def current_owner() -> str:
    """Everyone is the same local user until there are accounts."""
    return "local"


class SaveEdit(BaseModel):
    state: Optional[dict[str, Any]]  # null removes the edit
    base_revision: Annotated[int, Ge(0)]


Owner = Annotated[str, Depends(current_owner)]
Lib = Annotated[Library, Depends(get_library)]


async def save_edit(pool: worker.Pool, library: Library, owner: str, image_id: str, name: str,
                    fn: Callable[..., bytes], *args: Any, always_queue: bool = False, **kwargs: Any) -> dict:
    """Run an edit off the event loop, save the result, and return the response body."""
    def work() -> int:
        return library.save_revision(owner, image_id, name, fn(*args, **kwargs))

    revision = await pool.run(work, always_queue=always_queue)
    return edit_response(library, owner, image_id, name, revision)


def edit_response(library: Library, owner: str, image_id: str, name: str, revision: Optional[int]) -> dict:
    return {
        "image_id": image_id,
        "result_url": f"/api/images/{image_id}?version={name}",
        "revision": revision,
        **library.image_info(owner, image_id),
    }
