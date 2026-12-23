# Cutout quality test: how to score

Each sheet shows the original photo, then the cutout on white and on mid-grey. The intended item is listed per
photo in `manifest.json` (`intended_item`). Score only that item. Score without looking at any other scorer's
marks, the model name or the "Check the edges" result.

## Grade (one per photo)

| Grade | Meaning |
|---|---|
| `untouched` | Usable for a listing as it is. |
| `quick_fix` | Usable after a fix a seller can do in under 30 s (one or two taps or strokes with Fix's "Remove" / "Bring back"). |
| `not_usable` | Needs more than that, or the wrong thing was cut out. |

## Problems (any that apply; required for quick_fix and not_usable)

| Code | Meaning |
|---|---|
| `leftover_bg` | Background left attached (floor, table, wall, a printed pattern, a branch in a gap). |
| `missing_part` | Part of the item removed (a strap, a cable, a rim, a leg, a glass stem). |
| `halo` | A visible fringe of the old background round the edge, seen on white or grey. |
| `wrong_item` | A different object was kept as the item, or extra objects were kept with it. |
| `gap_filled` | A hole in the item (a headphone band, a handle, a chair back) still shows the old background. |
| `other` | Anything else; say what. |

## Template (one row per photo)

```
id,grade,problems,where,note
q00,untouched,,,
q01,quick_fix,halo,left edge,faint grey fringe on white
```
