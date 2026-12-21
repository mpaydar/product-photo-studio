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

```jsonc
// Image. /remove-bg and the other edits return the same fields, from "versions" on
{
  "image_id": "...", "filename": "mug.jpg", "url": "/api/images/...",
  "versions": ["nobg"], "version_revisions": {"nobg": 1},
  "width": 3840, "height": 5120,   // full size, whichever size is downloaded
  "processing": false,             // true while the background is being removed
  "error": null,                   // or {"code", "message", "retryable"} from the last removal
  "edit_revision": 0               // 0 until an edit is saved
}
```

If a phone loses its connection during `/remove-bg`, the work continues: poll `GET /api/images`
until `processing` is false. If the server restarted meanwhile, `error.code` is `interrupted`;
send the request again.

## Saved edits

| Request | Response |
|---|---|
| `GET /api/images/{id}/edit` | `{"revision": 3, "state": {...}}`, or revision 0 and state null |
| `PUT /api/images/{id}/edit` `{"state": {...}, "base_revision": 3}` | `{"revision": 4}` |

Batch photos have the same two at `/api/batches/{id}/photos/{pid}/edit`, and `edit_revision` in Photo.
The state is stored and returned unchanged; state null removes it. `base_revision` is the
revision that was loaded or last saved. If someone else saved since, the answer is 409
`edit_conflict` and nothing is stored. Other errors: 413 `edit_too_large` (over 2 MB of JSON),
422 `unknown_edit_version` or `invalid_edit`. Revisions used by a saved edit are never dropped.

## Numbered revisions

**Revisions.** `/remove-bg`, `/inpaint`, `/crop`, `/enhance` and `/compose` return `revision`, the
number of the result. `/inpaint`, `/crop`, `/enhance`, `/export` and compose layers accept
`revision` to start from an exact earlier edit; it wins over `version`.

Background removal and touch-up can also fail with 503 `low_memory` or `overloaded` (try again
after `Retry-After` seconds), or 500 `processing_failed` or `processing_timeout`.

- The last 20 cutouts and touch-ups are kept, and the original and first cutout always are.
- Only the latest cropped, enhanced and composed result is kept.
- A dropped revision returns 404 `revision_expired`; one that never existed, 404 `not_found`.
