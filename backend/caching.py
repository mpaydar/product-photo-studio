"""Cache-Control defaults, for whatever a route doesn't set itself:
- /assets/*: the built app's files, whose names carry a hash of their content, are kept for a year;
- every /api/ response is private (never kept by a shared cache such as a CDN) and checked each time;
- index.html and the other app files are checked each time, so a new version reaches every phone at once.
Plain ASGI, so the body streams through untouched."""

ASSETS = b"public, max-age=31536000, immutable"
API = b"private, no-cache"
PAGE = b"no-cache"


class CacheDefaults:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        value = API if path.startswith("/api/") else ASSETS if path.startswith("/assets/") else PAGE

        async def send_with(message):
            if message["type"] == "http.response.start" and 200 <= message["status"] < 400:
                headers = list(message.get("headers", []))
                if not any(k.lower() == b"cache-control" for k, _ in headers):
                    message = {**message, "headers": headers + [(b"cache-control", value)]}
            await send(message)

        await self.app(scope, receive, send_with)
