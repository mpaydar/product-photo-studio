# Collages API

Collages combine several photos in one picture. The saved format (PictureState version 1) is described in
`multi-photo-technical-2026-12-21.md`, "Frozen format"; the browser's types are in
`frontend/src/collage/pictureState.ts`. Shared drawing cases: `frontend/src/collage/pictureCases.json`.

## Saving

| Request | Response |
|---|---|
| `POST /api/collages` `{"state", "title"?}` | 201 `{id, revision, title, updated_at, expires_at}` |
| `GET /api/collages` | `{"collages": [...]}`, newest first |
| `GET /api/collages/{id}` | The same fields plus `state` and `layers` (below) |
| `PUT /api/collages/{id}` `{"state", "base_revision", "title"?}` | As POST. 409 `edit_conflict` if `base_revision` is not the current one |
| `DELETE /api/collages/{id}` | 204 |
| `GET /api/collages/{id}/files/{image_id}/{number}?size=preview` (or `medium`) | The collage's own copy of a photo. `number` 0 is the original; other numbers are revision numbers, as in the photo's edit |

- **Checked in full when saved.** Unknown fields or values out of range: 422 `unsupported_edit`.
- **Frames (rule v1.1):** a layout's frames stay inside the collage. A group's items may hang off its edges:
  width and height up to 4, x from -width to 1, y from -height to 1. They are cut off at the edges, never moved
  or squashed, and a turned item's outside parts turn into view. An item wholly outside is refused.
- **Owners:** every photo and background picture must be the owner's. A missing photo or someone else's
  gives 404 `not_found` for the whole request, without saying which. Single photos and photos in batches can
  be mixed.
- **Own copies:** saving copies the files the state draws from into the collage: each photo's original, the
  cutout its edit names, and background pictures. While the photo exists, a copy is a hard link and takes no
  space. Later edits, new cutouts, expiry or deletion of the photo never change a saved collage.
- A photo the collage already has a copy of can be saved again even after the photo itself is gone. A copy no
  saved state uses any more is deleted after 24 hours, so undo still works.
- **Expiry:** a collage is deleted 30 days after it was last opened or saved
  (`STUDIO_COLLAGE_RETENTION_DAYS`).

## What changed since a photo was added

`layers` in `GET /api/collages/{id}`, one entry per layer id:

- `photo_exists`: false once the photo was deleted or expired. Its copy can still be moved, erased,
  brightened and labelled, but not cut out again.
- `layers_covers_outdated` (beside `layers`): ids of layers whose photo got hidden parts (covers) after it went
  into the collage. The layer's edit is a copy, so a file drawn now would show what they hide: ask before
  Download, Share or a file, and offer to update the layer.
- `layers_covers_dropped` (beside `layers`): ids of layers whose own covers a retake of their photo removed (they
  hid the old pixels, and the photo's covers don't include them). It stays until `PUT` with
  `"ack_covers_dropped": [ids]` (the seller has seen it) or the retake is undone; a save or new covers don't end
  it. `POST …/exports` is 409 `layer_covers_dropped` (`error.layers`) meanwhile, unless `accept_dropped_covers`.
- `edit_revision`: the photo's current saved edit revision. Higher than the layer's `copiedFrom` means the
  photo was edited elsewhere: offer "Update it here".
- `cutout_ready`: the newest cutout the collage has a copy of, or null. A cutout finished after the photo was
  added is copied in by the server, also while the phone is away. The saved state doesn't change by itself:
  set the layer's `cutoutRevision` to this number and save.

## The finished file

| Request | Response |
|---|---|
| `POST /api/collages/{id}/exports` `{"format"?, "quality"?, "marketplace"?, "safe"?, "accept_outdated_covers"?, "accept_dropped_covers"?, "base_revision"?}` | 202 `{id, status, revision, current, safe, warnings, expires_at, download_url}`. 409 `layer_covers_outdated` with `error.layers` (layer ids) if a photo has hidden parts its layer lacks, unless `accept_outdated_covers` is true (the seller chose to save without them). With `base_revision` (the revision the app checked and shows), 409 `edit_conflict` if the collage was saved elsewhere since; without it, as before |
| `GET /api/collages/{id}/exports/{file_id}` | The same; `status` is `waiting`, `working`, `done` or `failed`; `current` is false once the collage was saved again (the old file still downloads) |
| `GET /api/collages/{id}/exports/{file_id}/download` | The file, named after the collage's title |

- Made in the background from the collage's saved state at that moment (`revision`), so a locked phone or
  a dropped connection loses nothing. It is kept for 24 hours.
- **It waits while a photo is in the AI model,** as memory is short then (`STUDIO_FILES_WAIT_FOR_MODEL=0`
  turns this off). ZIPs follow the same rule. Measured: nine 12 MP photos take 9 s at 2000 px and 12 s at
  5000 px, with 452 MB at the highest point.
- `marketplace` fills `warnings`: `[{"rule", "count"}]`, rule ids from `GET /api/rules`. Nothing is refused.
- `safe: true` makes an eBay-safe copy: no labels, texts or coloured panels. Covers always stay. The name
  ends in `-ebay`. Text that is part of a photo itself stays.

Batch ZIPs take the same `safe` field, and their `warnings` add `{"photo_id", "code": rule id, "count"}`.

## Deleting a photo that a collage uses

`DELETE /api/images/{id}` and `DELETE /api/batches/{b}/photos/{id}` answer 409 `used_in_collage`, with
`error.collages` listing the collage ids. Send the request again with `?collages=keep` (the collages keep their
copy) or `?collages=delete` (those collages are deleted too). Expiry never asks and never changes a collage.

**Removing a photo for good** (it shows something private): save the collage without it, with
`"purge": [image ids]` in the PUT. Those photos' copies, their previews and every finished file of the collage
are deleted at once; there is no undo for them. A photo still in the state is refused: 422 `purge_in_use`.
Without `purge`, a removed photo's copy is kept 24 hours for undo. To take a photo out of every collage: for
each id in the 409's `error.collages`, PUT the collage without it and with `purge` (or `DELETE` the collage,
which removes its folder at once), then delete the photo.

Deleting a photo also deletes the copies a retake kept in collages for its Undo.

## Covers on single photos

Saved edits may be version 2: version 1 plus `covers`. Saving a version 1 edit over a stored version 2 is
refused with 409 `covers_would_be_lost`, so an app that doesn't know covers can't remove them. Deleting the
edit (`state: null`) is still possible.

## Marketplace rules

`GET /api/rules` returns `backend/rules/marketplaces.json`: the rules the app names in its notes, with quotes,
links and the date checked. Rules only warn; nothing is ever refused over them.
