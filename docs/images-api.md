# Single photos API

Used by the editor. Errors and ownership work as in [batch-api.md](batch-api.md). Photos and
their edits are stored in the same database, so they survive a restart, and are deleted 7 days
after they were last used (`STUDIO_RETENTION_HOURS`, default 168). Opening, following or editing a photo is use;
being listed is not. A photo that is queued or running is never deleted.

| Request | Response |
|---|---|
| `POST /api/upload` multipart `files` | `{"images": [Image], "errors": [{"filename", "code", "message"}]}` |
| `GET /api/images` | `{"images": [Image]}` |
| `GET /api/images/{id}` | The original |
| `GET /api/images/{id}?revision=N` | One exact edit. It never changes |
| `GET /api/images/{id}?version=nobg` | The latest edit of that kind |
| `...&size=preview` | Any of these as WebP, at most 1600 px a side, transparency kept |
| `...&size=medium` | The same at most 640 px a side: tiles on a sharp phone (`srcset` 320w thumb, 640w medium, 1600w preview) |
| `DELETE /api/images/{id}` (`?collages=keep\|delete`) | `{"status": "deleted", "undo_until": ISO time}`. See "Delete and undo" |
| `POST /api/images/{id}/restore` | Image, as `GET /api/images` lists it. 409 `not_deleted`, 410 `undo_expired` |
| `POST /api/backgrounds` multipart `file` | 201 `{"image_id", "url", "width", "height"}`, kept out of the photo list |

```jsonc
// Image. /remove-bg and the other edits return the same fields, from "versions" on
{
  "image_id": "...", "filename": "mug.jpg", "url": "/api/images/...",
  "versions": ["nobg"], "version_revisions": {"nobg": 1},
  "cutout_sources": {"1": {"source": "model", "based_on": null}, "4": {"source": "tap", "based_on": 1}},
    // every kept cutout version: "model", "tap" (Tap to erase), "edge_brush" or "box" (see "The box"), and the version it was made on
    // (follow based_on to see whether a chain began with a model cutout); both null for versions made before
  "width": 3840, "height": 5120,   // full size, whichever size is downloaded
  "processing": false,             // true while the background is being removed
  "waiting_reason": null, "ahead": 0, "started_at": null,  // see "Removing the background"
  "error": null,                   // or {"code", "message", "retryable"} from the last removal
  "edit_revision": 0,              // 0 until an edit is saved
  "needs_review": null, "doubt": null, // as in batch-api.md
  "edge_check": null,              // see "Check the edges"
  "edge_contact": null             // 0-1: how much of one side of the photo the item touches (the side with the
                                   // most), so high when it runs out of the picture. Always the first cutout's:
                                   // taps and brush keep it, a retake is measured anew. Always sent: null without
                                   // a cutout of the photo as it is now, or for one from before this field
}
```

## Depth

TRIAL ONLY, and only recorded: no cutout uses it yet. The iPhone app can send a depth map with a photo.
`POST /api/upload` (one file) and `.../replace` take, both optional:

- `depth` (file) with `depth_info` (JSON text). The map: 16-bit floats, little-endian, row by row from the top left, no
  padding, so width x height x 2 bytes; a hole is NaN. Sides 32 to 2048, at most 1,048,576 points.
  ```jsonc
  {"v": 1, "width": 768, "height": 576, "kind": "depth" | "disparity", // metres or 1/metres
   "accuracy": "absolute" | "relative", "quality": "high" | "low", "filtered": false,
   "source": "builtInLiDARDepthCamera", "applied_orientation": 6, // the turn it was given: the photo's EXIF tag (1 to 8)
   // optional:
   "zoom": 1.0, "from": "photo" | "stream", "dt_ms": 0, "calibration": {"fx", "fy", "cx", "cy", "width", "height"}}
  ```
The map is upright and shows the same part of the scene as the photo, so a fraction is the same place in both. At most
2 MB, and 8 KB of info; info fields not listed here are thrown away. A bad one never refuses the photo: it is saved
without it, and its answer has `"depth_error": {"code": "invalid_depth", "message"}`.

It is private: no address gives it out, and it is in no download, ZIP, collage or listing. It is deleted with the photo.
A retake keeps the old photo's for its Undo (24 hours) and never uses it for the new photo.

Wherever a photo has `cutout_boxes`, except in the answer of `PUT .../box`:

```jsonc
"has_depth": true,
"cutout_depth": {"1": "not_used"}  // the photo's own cutout versions: "used" (depth changed the edge; none yet),
                                   // "not_used" (there is a map), "none"
```

## The box

A box says which thing in the photo is the item. It is optional: without one everything is as before. It is always
`{"x", "y", "w", "h"}`, fractions of the upright photo from its top left, before the edit's own turn, flip and crop.
Each side is at least 0.05. The photo is always kept whole. What a box does to a cutout is `services/item_box.py`.

- `POST /api/upload` and `.../replace` (Retake) take a form field `box`: the JSON, for one file. It is applied when the
  cutout is made. A bad box doesn't refuse the photo: it is saved without one and its answer has
  `"box_error": {"code": "invalid_box", "message"}`. A box round the whole photo is no box.
- `PUT /api/images/{id}/box` (`/api/batches/{b}/photos/{p}/box`) `{"box": {...} | null, "revision": 2,
  "newest_revision": 3}` moves it, or with null uses the whole photo. No model run. `revision` is the cutout on the screen
  (after an Undo an older one), `newest_revision` the highest key of `cutout_boxes` the page knows, required with it;
  both are null before there is a cutout. The answer's `revision` is the new cutout version, for `source.cutoutRevision`, as after a tap. 422 `invalid_box`,
  `not_a_cutout`; 409 `cutout_changed` (there is a newer version the page doesn't know, also one saved while this
  ran), `cutout_ready` (there is a cutout: load the photo and send its revision), `picture_changed` (a version from
  before a Retake); 404 `revision_expired`.

```jsonc
"box": {"x", "y", "w", "h"} | null,   // of the saved edit's cutout (else the newest); before there is one, the box waiting
"box_result": null | {"revision": 2, "touches": ["left"], "cut": ["bottom"], "left_out": true, "empty": false,
               "error": null},
  // touches: sides the item reaches or crosses; it was kept whole. cut: sides where something thin, such as a
  // cable, was cut off. left_out: a separate thing beside the item was left out. empty: nothing was found in the box, so the whole cutout stays.
  // error: {"code": "box_failed", "message"}: the box (still in `box`) could not be put on this cutout, which is whole
"cutout_boxes": {"1": null, "2": {"box", "touches", "cut", "left_out", "empty", "error"}}  // every kept version; null: the whole photo
```

A box belongs to its cutout version, so Undo brings the old one back. The whole cutout is kept as the version before
(`cutout_sources`: `model`, then `box`). The seller's own changes are kept beside each version and drawn again when the
box moves: what a tap removed stays removed, and what it brought back stays, also outside the box. A tap or edge stroke still being worked out when the box moves gets the new box. A new model run
uses the box of the cutout the seller has now. An area chosen before the box moved elsewhere gets the new box when it is
applied, or 409 `cutout_changed` if an Undo came between: choose again. `cutout_boxes` has only versions of the original
in use: not those from before a Retake, nor of one that was undone. `newest_revision` may be higher than all of them.

## Check the edges

Every saved cutout (the first one, taps, brush, Fix) is checked against the photo for outline stretches where
the item and the surface next to it look alike, such as a space-grey laptop on a dark desk. There the cutout is a
guess, and the app can suggest "Check the edges". The check takes well under a second, uses no model, and never
stops a save (on any error the field is null).

```jsonc
"edge_check": null | {
  "revision": 3,          // the cutout it belongs to: the same number as version_revisions.nobg
  "share": 0.31,          // of the outline, photo borders left out
  "check": true,          // share >= 0.12 (UX): suggest "Check the edges"
  "stretches": [          // at most 5, longest first
    {"points": [[x, y], ...],                         // in the photo's own pixels, simplified to about 2 px
     "box": {"x", "y", "width", "height", "fraction": {"x", "y", "width", "height"}},
     "luminance": 0.12,   // 0 black to 1 white, both sides of the outline: below 0.25 use the "dark" wording
     "bright_inside": true}  // dark, and the item just inside is much brighter: a rim round a lit screen
  ],
  "box": {...} | null,    // around all stretches, same shape as a stretch's box
  "rim_dropped_share": 0.14  // 0-1; on a screen_on shot of a laptop, monitor, tablet or phone, 0.10 or more:
                             // "Is the dark rim around the screen still there?" (UX §9.3, once per item)
}
```

Single photos have it in GET /api/images/{id}/status and GET /api/images; batch photos in the batch's photos.

| Call | Answer |
|---|---|
| `POST /api/edge-check/choices` `{"choice": "check_edges" \| "keep_as_is"}` | The counts below. Only a count goes up: nothing about the photo or the seller is kept |
| `GET /api/edge-check/choices` | `{"check_edges": 12, "keep_as_is": 30, "trigger": 0.12}`, for tuning when the suggestion shows |

## Removing the background

| Request | Response |
|---|---|
| `POST /api/images/{id}/cutout` `{"model"?}` | 202 Image at once, or 200 Image if it already has a cutout |
| `GET /api/images/{id}/status` | Image |
| `DELETE /api/images/{id}/cutout` | Image. Takes a waiting photo out of the queue; a running one is finished |

Once accepted, the photo is finished or fails without the client, also after a restart. Sending
it again while it is queued or running starts nothing; after a failure it starts a new try. Follow
`status` until `processing` is false; then either `error` is set, or there is a new `nobg` revision.

- `processing` is true from acceptance until the result.
- `waiting_reason`: null while running, `queue` behind other photos, `low_memory` while short of memory.
- `ahead` counts the photos before this one: single photos sent earlier, and every photo running now,
  which may be a batch photo. It shows that the queue moves; don't present it as an exact place.
- After `DELETE`, or if a photo was never sent, `processing` is false and `error` null: show it as
  stopped or not started, with a way to send it again.
  Single photos go before waiting batch photos.
- `started_at` is when the running work began, else null.
- While memory is short the photo stays queued, as long as it is kept. It is not an error.
- A photo that fails, or is running when the server or the model process stops, is tried once more;
  then the error is `processing_failed`. The two tries count across restarts.
- `POST /api/upload` with the form field `remove_bg=true` queues each photo in the same request, so
  that nothing is lost if the phone is locked right after the upload.
- `POST /api/upload` with `client_id` (one file; 1-64 of `A-Z a-z 0-9 -`, the app sends 128 random bits as hex):
  sent again by the same owner, even while the first is still arriving, it answers the photo that arrived with
  `"existing": true` and makes or queues nothing. A different file with the same id is 409 `key_conflict`; a bad
  id or several files 422 `invalid_client_id`. Each entry of `GET /api/images` (and of the upload answer) has
  `client_id` (null if none was sent). `GET /api/images?client_id=a&client_id=b` (at most 200) lists only the
  photos sent with those ids: "did these arrive?" without the whole list. After a delete the same id makes a new photo; an Undo of the old one keeps
  both, the id staying with the new one.

The older `/remove-bg` answers only when the work is done, and stops if the server does.
If a phone loses its connection during `/remove-bg`, the work continues: poll `GET /api/images`
until `processing` is false. Sending it again meanwhile gives 409 `already_processing` and starts
nothing; keep polling. If the server restarted meanwhile, `error.code` is `interrupted`;
send the request again.

## Using the waiting time

For the listing cards shown while a cutout runs (design: ux-wait-time-2026-12-22.md). Image and batch photos
both carry these fields; batch photos in `GET /api/batches/{id}`.

**Progress:** `progress` is null if no cutout was asked for, else
`{"stage", "queue_ahead", "started_at", "stage_started_at", "finished_at"}`.

- `stage`, real steps only: `queued`, `finding` (the cutout model; on a cold start it includes loading it),
  `edges` (the edge-colour clean-up: 2-4 s at 12 MP, under 1 s for phone-size photos), `done`, `failed`.
  No percentages. Measured here: finding about 30 s, edges 1-2 s.
- `queue_ahead`: the photos the worker takes before this one, counted now: those running, single photos
  (they go first), then batches in turns, one photo each. 0 unless queued. While memory is short the stage
  stays `queued` and `waiting_reason` (image) or the batch's `waiting_reason` is `low_memory`.
- `started_at` and `stage_started_at`: ISO times; `finished_at` once done, for "in 34 s".

**The first guess:** `guess` is `{"label", "category", "score"}` or null, and `guess_state` is `pending`,
`done` or `none`.

- Made once per upload (and per Retake), in the server, beside the cutout rather than after it: about
  0.6 s after the upload began, measured with the real models.
- `label` is the detector's class, `category` the listing word, from `guess_categories` in `GET /api/rules`
  (laptop, cell phone → phone, tv → monitor). Only detections scoring 0.4 or more and covering at least 3%
  of the photo count; the surest wins. Anything else is `none`, as is every guess without the detector
  (`STUDIO_DETECTOR_FILE`) or after a restart.

**Listing drafts:** one per single photo, or per item of a batch.

| Request | Response |
|---|---|
| `GET /api/images/{id}/listing` | Listing; before any answer, revision 0 and every field empty |
| `PATCH /api/images/{id}/listing` any subset of the fields | `{"revision", "listing"}` |
| `GET` and `PATCH /api/batches/{b}/items/{item}/listing` | The same, for an item |
| `POST /api/images/{id}/listing/check` `{"text"}` (and `.../items/{item}/listing/check`) | `{"warnings"}` for text the app built or is copying (Copy listing). Nothing is stored |

```
{ "revision", "updated_at",
  "category": "laptop"|"phone"|"tablet"|"console"|"camera"|"headphones"|"watch"|"monitor"|"ram"|"ssd"|
              "graphics_card"|"desktop"|"charger"|"other"|null,
  "category_other": ≤40, "guess_label": ≤40, "guess_confirmed": true|false|null,
  "brand": ≤40, "model": ≤80,
  "condition": "new_sealed"|"open_box"|"used_like_new"|"used_good"|"used_fair"|"for_parts"|null,
  "tested": "yes"|"issue"|"untested"|"no"|null, "issue_note": ≤200,
  "included": [≤40] (at most 12),
  "title": {"ebay", "facebook", "mercari", "swappa", "poshmark": ≤200 | null}, "description": {the same: ≤4000 | null},
  "cards_done": [ids ≤20] (at most 20), "cards_dismissed": false,
  "warnings": [{"field": "description.ebay", "kind": "from_photo"|"imei"|"serial", "start": 12, "end": 26}] }
```

- A PATCH replaces the fields it sends; `title` and `description` merge per marketplace. The last write wins
  per field, so there is no `base_revision`. `null` clears a field. Unknown fields or values out of range:
  422 `invalid_listing`, and nothing is saved.
- Titles and descriptions hold only the seller's own edits; the app builds the rest from the answers.
- Kept with the photo: through a Retake and its Undo, deleted with the photo (`DELETE /api/images/{id}`),
  and with a single photo's expiry: `expires_at` on the image, `retention_hours` in `GET /api/rules`
  after its last use (`STUDIO_RETENTION_HOURS`). Opening the photo again starts the time over. An item's
  listing stays with the item id that survives a regrouping and goes when the item does.
- Free text is the seller's content: stored only in the library, never logged.
- **Serials (warn, never change):** `warnings` marks, by position in a field (`brand`, `model`, `issue_note`,
  `included.2`, `title.ebay`, `description.facebook`...), a value covered on one of the listing's photos
  (`from_photo`, however it's typed: spaces, dashes, case; docs/text-api.md), an IMEI (15 digits with a valid
  check digit) or a value after a serial's key ("S/N:", "Serial number"). Model numbers alone never warn. The app
  says "This looks like a serial number or IMEI. Buyers don't need it, and it can be used to report a device as
  lost or to fake a warranty claim." The text itself is never in a warning.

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

## Retake

`POST /api/images/{id}/replace` (or `/api/batches/{b}/photos/{p}/replace`), multipart `file` and
`base_revision` (the saved edit's revision): the new photo becomes this photo's original, under the same id.

- **Kept, the look:** background, adjust, shadow, texts, output size, a fitted position, and whether the
  background is removed.
- **Dropped, as it fitted the old pixels:** brush strokes, covers, crop, orient, the cutout and original
  revisions, and a dragged position, which becomes `{"mode": "fit"}`. An edit of version 2 stays 2.
- **The cutout** is queued as for an upload if the background was removed; a batch photo is always cut out
  again. Taps and checks for the photo start over.
- **Collages** using the photo show the new one: their own copy is swapped, and their layers of it lose the
  cutout, brush strokes and covers; frames and labels stay.

Answer: `{"edit": {"revision", "state"}, "width", "height", "cutout": "queued" | "none", "covers_dropped": n,
"undo_until": unix seconds, "collages": [{"id", "covers_dropped"}]}`. The app says covers were removed, as
they may have hidden private details that the new photo shows elsewhere.

**Caching:** the original keeps its URL through a retake and its Undo, so URLs that can change (an image without
`revision`, a batch photo's `original` and `thumb`, a collage's copy 0) are sent `private, no-cache` with an ETag:
a browser checks each time and gets 304 Not Modified if it already has the file. Numbered revisions, and cutout
URLs with their `?v=`, never change and are cached for an hour. Phone previews (`size=preview` and `size=medium`) are
made again after a retake. Every `/api/` answer that sets no `Cache-Control` of its own is `private, no-cache`, so a
shared cache (a CDN) never keeps one. The built app's `/assets/*` files, named by their content, are cached for a year
(`immutable`); `index.html` is `no-cache`, so a new version reaches every phone at once.

**Undo:** `POST .../replace/undo` with `{"base_revision"}` brings back the photo, its edit and the collages'
layers exactly, for 24 hours after the latest retake (one level). Answer: `{"edit", "width", "height",
"collages": [ids]}`. After that: 410 `replace_expired`; the old photo is deleted by the cleanup.

Errors: 409 `edit_conflict` (stale `base_revision`), 409 `busy` (its cutout is running), and the upload's
413 and 415.

## Numbered revisions

**Revisions.** `/remove-bg`, `/inpaint`, `/crop`, `/enhance` and `/compose` return `revision`, the
number of the result. `/inpaint`, `/crop`, `/enhance`, `/export` and compose layers accept
`revision` to start from an exact earlier edit; it wins over `version`.

Background removal and touch-up can also fail with 503 `low_memory` or `overloaded` (try again
after `Retry-After` seconds), or 500 `processing_failed` or `processing_timeout`.

- The last 20 cutouts and touch-ups are kept, and the original and first cutout always are.
- Only the latest cropped, enhanced and composed result is kept.
- A dropped revision returns 404 `revision_expired`; one that never existed, 404 `not_found`.

## Covers: solid or mosaic

An edit's `covers` hide private details (serial numbers, an inbox on a screen) in every file the server draws:
render, export, collage files and batch ZIPs. Each is a box in fractions of the photo before turning:

```jsonc
{"x": 0.2, "y": 0.6, "width": 0.3, "height": 0.05,
 "color": "#14161a",            // solid covers: "#14161a" or "#ffffff"
 "style": "solid" | "mosaic",   // version 3 only
 "line": 0.012}                 // mosaic: the hidden text's height, a fraction of the photo's height
```

- **Solid** (the default) fills the box.
- **Mosaic** averages the box into square blocks at least one text line tall (`line`, at least 8 px at the output
  size), then blurs them by half a block. Averaging whole letters together is many-to-one, so nothing is left to
  undo, and the blur hides the block edges that known-font attacks need. It's opaque, like a solid cover. Without
  `line`, blocks are 2% of the photo's height.
- **Version 3** is version 2 plus `style` and `line`. An edit using either must say `"version": 3`, so an app that
  only knows solid covers can't open it and save over a mosaic.

## Delete and undo

`DELETE /api/images/{id}` hides the photo at once, on every device: `GET /api/images` and every route for it
answer as if it were gone. The photo, its cutouts, edit and listing draft stay for 30 s (`undo_until`), and
`POST /api/images/{id}/restore` brings all of them back in their place in the list. After the window, or after a
server restart, it is gone for good: restore answers 410 `undo_expired`. For several photos, restore each.

A photo used in a saved collage needs `collages=keep` (the collage keeps its own copy) or `collages=delete`;
without either the delete answers 409 `used_in_collage`. An app that deletes without asking sends
`collages=keep`.
