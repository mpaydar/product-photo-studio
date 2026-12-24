# Split into items: API contract (assumed, frontend first)

The seller takes one photo of several things. The server finds each item and returns boxes; the seller checks them; each confirmed box becomes its own photo. The server side is not built yet. The frontend uses a mock (`frontend/src/split/api.ts`) in tests and in demo mode.

All sizes are in **image pixels** of the original photo (origin top-left).

## Start
`POST /api/images/{id}/split` → `202 Accepted`, no body needed. Safe to call again; it restarts the search.

## Read the result
`GET /api/images/{id}/split` → `200`

```json
{ "status": "pending | done | failed",
  "boxes": [ { "id": "b1", "x": 90, "y": 110, "width": 300, "height": 260, "score": 0.93, "label": "optional word" } ] }
```

- `score` is 0 to 1. The screen shows boxes under 0.5 dashed with "Not sure — keep?". Never blocks.
- `label` is optional and only a hint; the screen does not show device names.
- `boxes` is empty until `status` is `done`. The client asks again about once a second.

## Confirm
`POST /api/images/{id}/split/confirm`

```json
{ "boxes": [ { "x": 90, "y": 110, "width": 300, "height": 260 } ] }
```

Boxes are whole pixels, inside the image, in reading order (top to bottom, then left to right). Answer `200`:

```json
{ "photo_ids": ["…", "…"] }
```

One new photo id per box, in the same order. The original photo is kept.

**Hidden parts (required).** If the photo's saved edit has covers (hidden serials, names, labels), every new
photo must keep each cover that overlaps its box, moved into the piece's own coordinates and in the same
style, in its first saved edit. A piece is never made without them. If a cover can't be carried over (the
edit can't be read, or a cover's style is unknown), confirm makes no photo at all and answers `409
covers_not_applied` with `error.boxes` (their indexes), so the app can ask the seller. Like collages
(`layers_covers_outdated`), never silently.

## Errors
Same shape as the other APIs (`{error: {code, message}}`); `404` when the photo is gone.

## Frontend flag and demo
Off by default. Turn on with `VITE_SPLIT_REVIEW=1` at build time, or `localStorage.setItem("flag:split", "1")` in the browser. Then open `#/split/demo` (generated picture, mocked API). `#/split/<photo key>` uses the real API.
