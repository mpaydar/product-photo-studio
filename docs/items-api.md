# Items API (step 1, behind `STUDIO_ITEMS=1`)

An **item** is one thing for sale: its photos in order (the first is the main photo) and one listing. UX: Items §7
(UX's Items spec, 2026-12-22); design: the backend Items proposal of the same day.

- **Every photo already is an item.** A single photo's own batch is its item, so the item id is that batch's id, and
  an item may now hold more photos. Schema 9 moves no files and changes no ids. Every `/api/images/{id}…` URL works
  as before, for every photo of every item. `GET /api/images` lists every photo, item by item.
- **The listing is the item's.** `GET`/`PATCH /api/images/{id}/listing` reads and writes the listing of the photo's
  item (schema 9 moved each photo's draft there).
- **Every photo is cut out, main photos first.** With `remove_bg=true` every photo of the item is queued. The worker
  takes every item's main photo first, one item after another, then the other photos in turns, so one item's 20
  shots never hold up the next item's main photo. Photos uploaded without `remove_bg` wait (`idle`) until they
  become the main photo or are queued with `POST /api/items/{id}/clean` or `POST /api/images/{id}/cutout`.
  `DELETE /api/images/{id}/cutout` takes only that photo out of the queue.
- **Kept as one.** An item is kept 7 days after it was last used (opening any of its photos counts) and a saved
  collage using any of its photos keeps all of it.
- Status of a photo (`/api/images/{id}/status`) also has `item_id`, `shot_id` and `shot_index`.

| Call | Answer |
|---|---|
| `GET /api/items` | `{"items": [item]}`, oldest first (home sorts by `last_used_at`). ETag: 304 when unchanged |
| `GET /api/items/{id}` | `item` |
| `POST /api/upload` with `one_item=true` | One new item holding every file, in order. `remove_bg=true` queues them all |
| `POST /api/upload` with `item_id` | The files join that item at the end. 404 if it's gone |
| `POST /api/upload` with `shot_id` (and `shot_index`) | Which shot of the shot list the files are |
| `POST /api/upload` with `real_background` or `screenshot` | The photo keeps its real background (a size shot with a coin; a screen grab): never cut out, even with `remove_bg` |
| `PATCH /api/items/{id}` `{"base_revision", "title"?, "category"?, "photo_ids"?, "no_wear"?, "custom_order"?}` | `item`. `no_wear`: "No visible wear". `photo_ids` is the whole new order: each photo once (422 `invalid_items`). A new main photo is cut out if it has no cutout. `custom_order`: `true` when the seller arranged the photos themselves (send it with `photo_ids`): their order then stands over the shot list's; `false` goes back to the shot list's order. `photo_ids` alone (making a photo main) leaves it as it is. 409 `edit_conflict` on an old revision |
| `PATCH /api/items/{id}/photos/{photo}` `{"shot_id"?: "laptop.flaw" \| null, "shot_index"?: 2, "real_background"?: bool}` | `item`. Shot ids as in shot-lists-2026-12-22.json; repeated shots share an id, told apart by `shot_index`. 422 `invalid_shot`. `real_background: true` takes the photo out of the queue and keeps it out of "Clean them" (its cutout, if any, stays; the app shows the photo whole); `false` cuts it out if it has no cutout |
| `POST /api/items/{id}/clean` | `item`. "Clean them": queues every photo without a cutout, except those kept with their real background |
| `DELETE /api/items/{id}/photos/{photo}` (`?collages=keep\|delete` as for photos) | `{"status", "undo_until", "item"}`. Hidden at once, gone after 8 s. The next photo becomes main and is cut out. 409 `last_photo` for the last photo: delete the item |
| `POST /api/items/{id}/photos/{photo}/restore` | `item`, the photo back in its place. 410 `undo_expired` |
| `DELETE /api/items/{id}` (`?collages=`) | `{"status", "undo_until"}`. All its photos and its listing. Saved collages keep their own copies |
| `POST /api/items/{id}/restore` | `item`. 410 `undo_expired`, 409 `not_deleted` |
| `POST /api/items/{id}/keep` | `{"expires_at", "last_used_at"}` |
| `GET`, `PATCH /api/items/{id}/listing` | As `/api/images/{id}/listing` |

```jsonc
item = {
  "id": "...", "title": "", "category": null | "laptop", "no_wear": false, "custom_order": false, "guess": null | {...},  // the main photo's guess
  "photo_ids": ["main", "..."],
  "shots": {"<photo id>": {"shot_id": "laptop.underside-label", "shot_index": null}},
  "real_background": ["<photo id>"],  // kept whole by the seller
  "cutouts": {"done": 3, "queued": 5, "none": 0},  // "Cleaning 3 of 8 photos…"; none > 0: "[Clean them]"
  "created_at": "...", "last_used_at": "...", "expires_at": "...",
  "revision": 7                       // send as base_revision; rises only with a seller's change (photos added,
                                      // deleted or restored, order, fields, shots), never as cutouts run
}
```

`DELETE /api/images/{id}` on a photo of an item with more photos deletes only that photo (with the same undo);
on an item's last photo it deletes the item, as before.

## Move to my items

`POST /api/batches/{b}/move-to-items` `{"item_ids"?: [...]}` → `{"items": [item]}`. Each batch item becomes an
item: its photos in order, its listing, and its SKU as the title. Without `item_ids` the whole batch moves, and
each ungrouped photo becomes an item of its own. Photo ids, files, cutouts and edits stay as they are; the batch
lists the photos in `removed_ids` at the next poll. A running batch's photos go on being cut out; a paused one's
wait until queued. 409 `photo_working` while one of them is being cut out (try again); 422 `invalid_items`.

## Move photos between items

For "Put in folder", "Not this item", "Combine with previous item" and the Undo after photos taken back to back
joined an item.

| Call | Answer |
|---|---|
| `POST /api/items/{id}/photos` `{"photo_ids": [1–100], "base_revision"}` | `{"item", "from"}`. The photos go to the end of that item, in the order given, their shots cleared |
| `POST /api/items` `{"title"?: ≤200, "photo_ids": [...]}` | 201 `{"item", "from"}`. A new item of those photos; the first is its main photo and is cut out |
| `POST /api/items/{id}/photos/back` `{"from", "base_revision"}` | `{"item": item \| null, "items": [item]}`. Undo: positions and shots as they were, emptied items back. All or nothing. `item` is null after undoing a new item (it's left empty and deleted) |

```jsonc
from = [{"item_id": "...", "item_revision": 4,   // the source's revision after the move
         "emptied": false,                         // true: the move emptied it, and it was deleted
         "photos": [{"id": "...", "position": 2, "shot_id": null, "shot_index": null}]}]
```

- `base_revision` is the target's; for `/back`, its revision after the move. Every item whose photos changed gets
  a new revision, and a new main photo is cut out if it has no cutout.
- Errors: 404 `not_found`; 409 `edit_conflict` (an old revision; on Undo also a source changed since); 409 `busy`
  (a photo is being cut out, read, edited, exported, uploaded or deleted: try again); 409 `conflict` (a file is in
  the way); 409 `undo_unavailable` (the photos aren't all there, a source is gone or its undo time has passed, or an
  old place is taken); 422 `invalid_items` (a photo twice, over 100, or already in that item).
- A move is safe against a crash: the renames are written down first and put back on the next start if the move
  wasn't recorded. Listings stay with their item; saved collages keep their own copies. An Undo doesn't outlive a
  server restart.

Not yet: moving photos between a batch and an item.
