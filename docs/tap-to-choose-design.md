# Tap to choose (design, not built)

The user taps a part the cutout lost, to bring it back, or a part it wrongly kept, to remove it.
Waiting for proof that a small point-based model works on our hardware, and for its licence.

Follows the UX design "Fix cutout: tap to choose" of 21 December 2026.

## API

All three also exist under `/api/batches/{id}/photos/{pid}/`.

| Request | Response |
|---|---|
| `POST /api/images/{id}/select/prepare` | 202. Starts the slow work once per photo, when the tool opens |
| `POST /api/images/{id}/select` | The areas at a point. Changes nothing |
| `POST /api/images/{id}/select/apply` | A new cutout revision |

```jsonc
// select. x and y are fractions of the photo before turning, as for brush strokes
{"revision": 3, "x": 0.41, "y": 0.72, "action": "remove"}   // or "keep", or "only" for Start over
// response
{
  "selection_id": "...",
  "areas": [{                      // one to three, small to large
    "mask": "data:image/png;base64,...",  // whole photo, at most 1024 px a side, for the highlight
    "share": 0.12                  // of the item now visible; the app asks before removing over 0.5
  }],
  "suggested": 1                   // the middle one of three
}

// apply
{"selection_id": "...", "area": 1, "brush": [], "instead_of": null}
```

- The app chooses the action, because it knows what the user sees: visible means `remove`, faint
  means `keep`. It shows the area for 0.8 s, and can send `apply` at the start of that time.
- **Less and More** apply another area of the same selection, so they start from the cutout before
  the tap. `instead_of` names the revision this replaces, which is then dropped, so that stepping
  through sizes doesn't use up the 20 kept revisions.
- **Several quick taps:** the app sends the next `select` after the previous `apply` has answered,
  using the new revision.
- **Undo and Reset** need no request: go back to an earlier revision, or to the first cutout,
  which is never dropped.
- `apply` answers like `/remove-bg`, with the new `revision`.
- Errors: 422 `nothing_found`; 404 `selection_expired` (tap again) or `revision_expired`;
  503 `low_memory` or `overloaded`.

**Brush strokes must go into the new cutout.** Strokes are drawn on top of the cutout, so an old
erase stroke would hide a part that a tap has just brought back. The app therefore sends its current
strokes as `brush`, the server draws them into the cutout before the tap, and the app clears them in
the same undo step. The picture stays the same, and undo restores both.

## How it works

1. The model gives up to three masks at the point. `keep` takes the larger alpha of cutout and mask;
   `remove` lowers the cutout's alpha by the mask, slightly widened so that no rim remains; `only`
   keeps just the mask.
2. Colours come from the original photo where the alpha changed, and edges are cleaned only in
   the tiles that changed. Everything else is copied from the earlier cutout.
3. The model process caches the features of the last few photos, by original file, which never
   changes. Selections are kept in memory for a few minutes. Both can be lost without harm.

## Decisions needed

- **A process of its own.** The background model handles one photo at a time and took 78 s on a
  20 MP photo. In the same process, a tap during a batch would wait for that. The existing
  `ModelProcess` class can run a second, small process with its own queue and memory limit. It
  must be small enough to run beside the background model, or taps have to wait or be refused
  during a batch.
- **Speed.** `select` returns only small masks, so it should fit the 1 to 2 s the design needs if the
  model does. `apply` reads and writes the full cutout, about 2 to 3 s at 20 MP here. The app can
  show the change from the mask meanwhile. Over 4 s per tap, the UX design prefers drawing a loop.
- **A tap on empty background** should say "That's the background". Point models return an area there
  too, such as the table, so this needs a rule from the accuracy work.
- **Batch photos** keep one cutout today. They need the numbered revisions that single photos have.

## To measure before building

Time to prepare and time per tap, peak memory alone and beside the background model, the quality
of the mask's edge at full size, and whether one tap finds thin parts such as a monitor stand, and whether the
three areas really go from part to whole.

## Related: needs_review

Codes for a doubtful cutout, stored per photo and returned as `"needs_review": []`, with a score
from 0 to 1 if there is a meaningful one. A hint for sorting only: it never blocks an export. A new
cutout or a tap computes it again. The codes come from the accuracy work.
