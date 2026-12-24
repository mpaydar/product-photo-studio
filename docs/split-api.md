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

## Errors
Same shape as the other APIs (`{error: {code, message}}`); `404` when the photo is gone.

## Frontend flag and demo
Off by default. Turn on with `VITE_SPLIT_REVIEW=1` at build time, or `localStorage.setItem("flag:split", "1")` in the browser. Then open `#/split/demo` (generated picture, mocked API). `#/split/<photo key>` uses the real API.
