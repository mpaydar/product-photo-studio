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
  "waiting_reason": null,          // "low_memory" while it waits for memory, at most 2 minutes
  "error": null,                   // or {"code", "message", "retryable"} from the last removal
  "edit_revision": 0,              // 0 until an edit is saved
  "needs_review": null, "doubt": null  // as in batch-api.md
}
```

If a phone loses its connection during `/remove-bg`, the work continues: poll `GET /api/images`
until `processing` is false. Sending it again meanwhile gives 409 `already_processing` and starts
nothing; keep polling. If the server restarted meanwhile, `error.code` is `interrupted`;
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

## Drawing an edit

`POST /api/images/{id}/render` and `POST /api/batches/{id}/photos/{pid}/render` with
`{"state": {...}, "format": "jpg"|"png"|"webp", "quality": 92}` return the finished file, up to
5000 px a side. The saved edit is not used or changed; send the state to draw.

The rules are those of the editor (`geometry.ts`), checked with the same cases. Missing values get
the editor's defaults. Whatever the server can't draw is refused, never left out:

- 422 `unsupported_edit`: an unknown field, or a value out of range.
- 422 `unsupported_text`: a character the Inter font lacks, such as an emoji or Chinese.
- 404 `not_found` or `revision_expired`: the background picture or cutout is gone.

A batch ZIP draws photos that have a saved edit from that edit instead of the batch's look. They
keep their shape, with the longest side at the marketplace's size. Photos whose edit can't be drawn
are left out and listed in `skipped` as `edit_not_drawn`. For Amazon the background is always
white; `warnings` lists photos where that changed something, or that contain text.

## Numbered revisions

**Revisions.** `/remove-bg`, `/inpaint`, `/crop`, `/enhance` and `/compose` return `revision`, the
number of the result. `/inpaint`, `/crop`, `/enhance`, `/export` and compose layers accept
`revision` to start from an exact earlier edit; it wins over `version`.

Background removal and touch-up can also fail with 503 `low_memory` or `overloaded` (try again
after `Retry-After` seconds), or 500 `processing_failed` or `processing_timeout`.

- The last 20 cutouts and touch-ups are kept, and the original and first cutout always are.
- Only the latest cropped, enhanced and composed result is kept.
- A dropped revision returns 404 `revision_expired`; one that never existed, 404 `not_found`.
