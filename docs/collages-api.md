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
| `PUT /api/collages/{id}` `{"state", "base_revision", "title"?}` | As POST. 409 `edit_conflict` if `base_revision` is not the current one. 409 `picture_changed` (also for POST): see "Retaken photos" |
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
- `edit_revision`: the photo's current saved edit revision. Higher than the layer's `copiedFrom` means the
  photo was edited elsewhere: offer "Update it here".
- `cutout_ready`: the newest cutout the collage has a copy of, or null. A cutout finished after the photo was
  added is copied in by the server, also while the phone is away. The saved state doesn't change by itself:
  set the layer's `cutoutRevision` to this number and save.

- `picture`: which picture the collage's own copy of the photo shows, or null if that isn't known. See below.

## Retaken photos

Covers, strokes and cutouts fit one picture of a photo. After a retake they would hide the wrong place, so each side
says which picture it means, with the photo's `picture` number (images API, "Retake"):

- **`state.layers[i].photo.picture`**, written by the app: the picture this layer's edit was made for. A whole number
  from 0; left out if not known. Take it from where the edit comes from, never the photo's newest number while saving.
- **`layers[id].picture`** in GET, from the server: the picture the collage's own copy shows. Null for an older collage
  made between a retake and its Undo, or whose photo was gone at the update.

Compare the two for each layer. If they differ, treat the layer as retaken: drop its cutout, strokes and covers, and
set its number to the copy's. If one is missing, a layer without `cutoutRevision` after a retake is the only sign.
Compare with the copy, not with the photo: a collage made between a retake and its Undo goes on showing the retaken
picture. `cutout_ready` is null there, and the photo's text read adds no covers there, as both are of another picture.

409 `picture_changed`, and nothing is saved, if
- a layer's `photo.picture` isn't the copy's number (for a photo new to the collage, and in POST: the photo's), or
- a layer names a cutout or original of a picture its photo no longer shows, unless the saved collage already draws it.

After a retake `base_revision` is old too. An app that sends a number in any layer gets `picture_changed` then, others
`edit_conflict`. After either: load the collage, compare each of your own layers, and only then combine.

A retake sets both numbers of every collage using the photo; Undo puts both back as they were. Both answers name the
collages' revisions (images API).

## The finished file

| Request | Response |
|---|---|
| `POST /api/collages/{id}/exports` `{"format"?, "quality"?, "marketplace"?, "safe"?}` | 202 `{id, status, revision, safe, warnings, unchecked, expires_at, download_url}` |
| `GET /api/collages/{id}/exports/{file_id}` | The same; `status` is `waiting`, `working`, `done` or `failed` |
| `GET /api/collages/{id}/exports/{file_id}/download` | The file, named after the collage's title |

- **Serials first:** 409 `text_pending` while a layer's photo's text read is still to come for its current
  picture (a retake, say): the read goes first in line; try again in a moment. The error carries `photo_ids` (the
  photos still being read) and `estimate_seconds`; `Retry-After` is set (at most 30 s). What it covers is merged into the
  layers (text-api.md "Collages").
- **`unchecked`:** photo ids the seller should look at before posting ("please check for serial numbers"), normally
  `[]`. Read it when `status` is `done`. A collage made between a retake and its Undo shows a picture that its photo's
  text read isn't of. If that picture was never read, the server reads the collage's own copy before it makes this
  file, for at most twice the time a read usually takes there (`status` stays `working`), and puts what it finds into the file and the saved
  collage (`revision` goes up). A photo is in `unchecked` if that read failed or took too long (tried again with the
  next file), or found print it couldn't read well. So is a photo deleted
  before its text was ever read: its copy isn't read, only named, with every file made from it. If it was read,
  what was found joins the collage's layers when the photo is deleted (`revision` goes up), less what the seller showed
  (`text/shown`); a cover missing from a collage saved after the read may have been taken off without that report, so
  it isn't put back, and the photo is named. Photos deleted before this version are never named. The file is made either way. Each copy is read once; a cover the
  seller takes off afterwards stays off. Only files made by the server are checked like this.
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

Saved edits may be version 2: version 1 plus `covers`; version 3 adds mosaics. Saving an edit with a lower
version than the stored one is refused with 409 `covers_would_be_lost`, so an app that doesn't know covers or
mosaics can't remove them. An edit therefore keeps its version once reached: to take covers away, also with
Undo, send the stored version or a higher one with `covers: []`. Deleting the edit (`state: null`) is still
possible.

## Marketplace rules

`GET /api/rules` returns `backend/rules/marketplaces.json`: the rules the app names in its notes, with quotes,
links and the date checked. Rules only warn; nothing is ever refused over them.
