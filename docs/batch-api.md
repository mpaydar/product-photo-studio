# Batch API (draft 2)

Status: slices A and B are implemented; slice C is agreed but not built.

Errors are `{"error": {"code", "message"}}`; 429 and 503 also send `Retry-After`. IDs are
unguessable strings. Times are ISO 8601 UTC. There are no accounts yet.

## Shapes

```
Batch = {
  "id", "status": "active|paused|done|cancelled", "created_at",
  "expires_at",                    // see Limits and expiry
  "items": [{"id", "sku": null | "MUG-014", "photo_ids": []}],  // in order; only with "photos"
  "grouping_revision": 3,          // rises when the items are saved
  "revision": 42,                  // rises on every change; stored, so it survives a restart
  "counts": {"waiting", "working", "done", "failed", "cancelled", "total"},
  "waiting_reason": null | "low_memory",  // photos stay waiting until memory is free
  "seconds_per_photo": null | 47.5,  // recent average; null until 5 photos are done
  "marketplaces": ["ebay"],        // ebay | facebook | amazon | square; editable at any time
  "look": {"background", "padding", "shadow"} | null   // null = marketplace defaults
}

Photo = {
  "id", "client_key", "name", "relative_path", "position", "item_id": null | "...",
  "taken_at": null | "...",        // photo metadata only, never upload time; local time,
                                   // with an offset only if the camera recorded one
  "width", "height",               // stored size, after any scaling down
  "state": "waiting|working|done|failed|cancelled",
  "error": null | {"code", "message", "retryable"},
  "review": "unreviewed",          // editable from slice C
  "progress": {...} | null, "guess": {...} | null, "guess_state": "pending",  // see images-api.md
  "thumb_url", "cutout_thumb_url": null | "...",
  "original_url", "cutout_url": null | "...",
  "version_revisions": {"nobg": 1},
  "cutout_sources": {"1": {"source": "model", "based_on": null}, "4": {"source": "tap", "based_on": 1}},
    // every kept cutout version: "model", "tap" (Tap to erase) or "edge_brush", and the version it was made on
    // (follow based_on to see whether a chain began with a model cutout); both null for versions made before
  "edit_revision": 0,              // see "Saved edits" in images-api.md
  "needs_review": null | ["..."],  // reasons to look at the cutout; null = not checked. Always null for now
  "doubt": null | 0.4,             // 0 to 1, for showing doubtful photos first
  "edge_check": null | {...},      // "Check the edges" in images-api.md
  "edge_contact": null | 0.05      // in images-api.md
}

Export = {
  "id", "status": "waiting|working|done|failed", "done": 120, "total": 392,
  "download_url": null | "...", "expires_at": null | "...",
  "skipped_counts": {"failed": 2, "not_processed": 0, "left_out": 2, "edit_not_drawn": 0},
  "skipped": [{"photo_id", "reason"}],
  "warnings": [{"photo_id", "code"}]   // Amazon only: background_made_white, text_not_allowed
}
```

A batch is `done` when no photo is waiting or working. Adding or retrying a photo makes it
active again, unless it is cancelled. Thumbnails are WebP, 320 px on the longest side, with
orientation applied and transparency kept for cutouts. Image URLs change when content changes.

Photo error codes: `processing_failed` can be retried and has already been retried once
automatically; `processing_timeout` can be retried but is not retried automatically; `source_unreadable` cannot.

## Slice A

| Request | Response |
|---|---|
| `POST /api/batches` `{"model"?, "marketplaces"?, "look"?}` | 201 Batch |
| `GET /api/batches` | `{"batches": [Batch]}`. Local use only; 404 when disabled |
| `GET /api/batches/{id}` | Batch, `"photos"`, `"removed_ids": []`, `"full": true` |
| `GET /api/batches/{id}?since=REV` | Batch, only photos changed after REV, ids removed after REV, `"full": false` |
| `PATCH /api/batches/{id}` `{"marketplaces"?, "look"?}` | Batch |
| `PUT /api/batches/{id}/items` `{"grouping_revision", "items": [{"id"?, "sku"?, "photo_ids"}]}` | Batch with all photos |
| `GET`, `PATCH /api/batches/{id}/items/{item}/listing` | An item's listing draft (images-api.md, "Using the waiting time") |
| `DELETE /api/batches/{id}` | 204, deletes all files |
| `POST /api/batches/{id}/photos` multipart `file`, `client_key`, `relative_path`?, `replaces`? | 201 Photo, or 200 with the existing Photo |
| `DELETE /api/batches/{id}/photos/{pid}` | 204 |
| `POST /api/batches/{id}/photos/{pid}/retry` | Photo, or 409 `not_retryable` |
| `POST /api/batches/{id}/retry-failed` | Batch. Retries only what can be retried |
| `POST /api/batches/{id}/pause`, `/resume` | Batch. Pausing lets the current photo finish |
| `POST /api/batches/{id}/cancel` | Batch. Waiting photos become cancelled; finished ones stay downloadable |
| `POST /api/batches/{id}/exports` `{"marketplaces", "format": "jpg\|png\|webp"}` | 202 Export |
| `GET /api/batches/{id}/exports/{eid}` | Export |
| `GET /api/batches/{id}/exports/{eid}/download` | ZIP, or 409 `not_ready` |

- **Changes only.** If `since` is too old or higher than the current revision, the full state
  comes back with `"full": true`. Replace local state instead of merging.
- **Images.** `original_url` and `cutout_url` accept `size=preview` (WebP, at most 1600 px a side) and `size=medium` (640 px).
  `.../cutout?revision=N` returns an exact earlier cutout; the last 20 and the first are kept.
  The ZIP uses the newest cutout, unless a saved edit names another.
- **Repeated uploads.** `client_key` is the SHA-256 of the file, or path + name + size +
  modified time where hashing is unavailable. For a known key, the same size returns the
  existing photo and a different size returns 409 `key_conflict`.
- **Upload errors.** 400 `invalid_image`, 413 `file_too_large` or `image_too_large`,
  415 `unsupported_type`, 409 `batch_full`, 409 `batch_cancelled`, 507 `storage_full`.
  The type is read from the content, never from the file name.
- **Exports** are a snapshot of the batch at that moment. Slice A accepts one marketplace.
  409 `nothing_to_export` means no photo is ready. A photo removed while the ZIP is built is
  skipped as `left_out`. Removing a photo deletes ZIPs already built or being built (404), so
  build a new one.
- **Items** are saved as a whole: the list replaces the previous one, and its order is the order
  of the ZIP. Leave out `id` for a new item. Items without photos are dropped, and photos not
  listed become ungrouped, at the end. SKUs have at most 50 characters and may repeat. Uploads
  never cause a conflict; 409 `grouping_conflict` means the items were saved elsewhere.
  422 `invalid_items`: a photo listed twice or from another batch, or an unknown item.
- **Replacing a photo.** An upload with `replaces=<photo id>` takes that photo's place and item,
  and removes it: a new photo, nothing kept. To retake a photo and keep its look, with Undo, use
  `POST /api/batches/{id}/photos/{photo_id}/replace` (see images-api.md, "Retake").
- **Unknown IDs**, and IDs that belong to another owner, return 404 `not_found`.
- **File names** in the ZIP are flat: `SKU_01.jpg`, or `20261221-001_01.jpg` (date and item
  number) without a SKU. The first photo is the main one. Numbers follow the order in the item, so
  a photo that is left out leaves a gap. Items with the same SKU share one count. Ungrouped photos
  are named after the uploaded file, with duplicates numbered. With several marketplaces (slice C),
  each has its own folder.

## Limits and expiry (proposed, configurable)

- 25 MiB and 50 megapixels per photo. Photos above 25 megapixels are scaled down on arrival.
- 300 photos and 5 GB per batch, counting originals, all kept cutouts, thumbnails, saved edits and
  ZIPs. At the limit, uploads are refused with `batch_full`. A new cutout first drops old ones that
  nothing needs, of the same photo and then of others, and is refused only if that is not enough.
  Never dropped: the first and newest cutout, and those used by a saved edit or a waiting ZIP.
- JPEG, PNG and WebP. HEIC is not accepted until its licensing is clear.
- Finished and cancelled batches are kept for 7 days after the last activity, unfinished ones
  for 30 days. ZIPs expire after 24 hours and can be rebuilt.

## Later slices

- **C:** `PATCH /api/batches/{id}/photos` with `{"photo_ids", "review"}` for bulk review, and
  several marketplaces per export.
