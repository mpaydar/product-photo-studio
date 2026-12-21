# Single photos API

Used by the editor. Errors and ownership work as in [batch-api.md](batch-api.md). Photos and
their edits are stored in the same database, so they survive a restart, and are deleted 24 hours
after they were last used (`STUDIO_RETENTION_HOURS`).

| Request | Response |
|---|---|
| `POST /api/upload` multipart `files` | `{"images": [Image], "errors": [{"filename", "code", "message"}]}` |
| `GET /api/images` | `{"images": [Image]}` |
| `GET /api/images/{id}` | The original |
| `GET /api/images/{id}?revision=N` | One exact edit. It never changes |
| `GET /api/images/{id}?version=nobg` | The latest edit of that kind |
| `...&size=preview` | Any of these as WebP, at most 1600 px a side, transparency kept |
| `DELETE /api/images/{id}` | `{"status": "deleted"}` |
| `POST /api/backgrounds` multipart `file` | 201 `{"image_id", "url", "width", "height"}`, kept out of the photo list |

`Image` is `{"image_id", "filename", "url", "versions", "version_revisions"}`; uploads also
return `width` and `height`.

**Revisions.** `/remove-bg`, `/inpaint`, `/crop`, `/enhance` and `/compose` return `revision`, the
number of the result. `/inpaint`, `/crop`, `/enhance`, `/export` and compose layers accept
`revision` to start from an exact earlier edit; it wins over `version`.

Background removal and touch-up can also fail with 503 `low_memory` or `overloaded` (try again
after `Retry-After` seconds), or 500 `processing_failed` or `processing_timeout`.

- The last 20 cutouts and touch-ups are kept, and the original and first cutout always are.
- Only the latest cropped, enhanced and composed result is kept.
- A dropped revision returns 404 `revision_expired`; one that never existed, 404 `not_found`.
