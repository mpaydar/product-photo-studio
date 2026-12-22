"""Request and image limits."""
from typing import Annotated

from annotated_types import Ge, Le, Len

from backend.errors import ApiError

MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_IMAGE_PIXELS = 50_000_000
MAX_REQUEST_BYTES = 1024 * 1024 * 1024  # several photos in one upload
MAX_SIDE = 5000  # generated images
MAX_IMAGES_PER_REQUEST = 300

Side = Annotated[int, Ge(1), Le(MAX_SIDE)]
Offset = Annotated[int, Ge(-50_000), Le(50_000)]
Channel = Annotated[int, Ge(0), Le(255)]
Colour = Annotated[list[Channel], Len(3, 4)]
ImageIds = Annotated[list[str], Len(1, MAX_IMAGES_PER_REQUEST)]


class RequestSizeLimit:
    """Stops reading a request body once it is too large, whatever Content-Length says."""

    def __init__(self, app, max_bytes: int | None = None):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > (self.max_bytes or MAX_REQUEST_BYTES):
                raise ApiError(413, "request_too_large", "The upload is too large. Send fewer photos at once.")
            return message

        await self.app(scope, limited_receive, send)
