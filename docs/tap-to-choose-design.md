# Tap to choose (design, not built)

The user taps a part the cutout lost, to bring it back, or a part it wrongly kept, to remove it.
Waiting for proof that a small point-based model works on our hardware, and for its licence.

Follows the UX design "Fix cutout: tap to choose" of 21 December 2026.

## API

All three also exist under `/api/batches/{id}/photos/{pid}/`.

| Request | Response |
|---|---|
| `POST /api/images/{id}/select/prepare` | 202. Starts the slow work once per photo, when the tool opens |
| `POST /api/images/{id}/select` | The areas at the given points. Changes nothing |
| `POST /api/images/{id}/select/apply` | A new cutout revision |

```jsonc
// select. Points are fractions of the photo before turning, as for brush strokes
{"revision": 3, "points": [[0.41, 0.72]], "action": "remove"}   // or "keep", or "only" for Start over
// response
{
  "selection_id": "...",
  "areas": [{                      // one to three, small to large, without near duplicates
    "mask": "data:image/png;base64,...",  // whole photo, at most 1024 px a side, for the highlight
    "share": 0.12                  // of the item now visible; the app asks before removing over 0.5
  }],
  "suggested": 1                   // index of the area to show first
}

// apply
{"selection_id": "...", "area": 1, "brush": [], "instead_of": null}
```

- The app chooses the action, because it knows what the user sees: visible means `remove`, faint
  means `keep`. Removing shows the area for 0.8 s and happens by itself, so `apply` can be sent at
  the start of that time. Bringing back always asks first ("Add 2 parts?").
- **`points` is a list for every action.** The areas cover all points together, also when they are
  on separate parts, as with several parts to bring back.
- **`suggested` never comes from the model's own score**, which proved unreliable. The accuracy work
  will supply the rule. Until then it is the middle area by size.
- **Less and More** apply another area of the same selection, so they start from the cutout before
  the tap. `instead_of` names the revision this replaces, which is then dropped, so that stepping
  through sizes doesn't use up the 20 kept revisions.
- **One object, several points.** One tap on the iMac's screen scored 0.41; screen, chin and stand
  together 0.91. To extend a selection, the app sends `select` again with the same `revision` and
  the longer list, then `apply` with `instead_of` set to the revision from the shorter one.
- **Several quick taps on different objects:** the app sends the next `select` after the previous
  `apply` has answered, using the new revision.
- **Start over** (`only`) takes all points in one request and returns areas that cover them together.
  To take a point out, send the shorter list. The result ignores earlier strokes, so `brush` stays
  empty, and the app clears its strokes in the same undo step.
- **Undo and Reset** need no request: go back to an earlier revision, or to the first cutout,
  which is never dropped.
- `apply` answers like `/remove-bg`, with the new `revision`.
- Errors: 422 `nothing_found`; 404 `selection_expired` (tap again) or `revision_expired`;
  503 `low_memory` or `overloaded`.

**Brush strokes must go into the new cutout.** Strokes are drawn on top of the cutout, so an old
erase stroke would hide a part that a tap has just brought back. The app therefore sends its current
strokes as `brush`, the server draws them into the cutout before the tap, and the app clears them in
the same undo step. The picture stays the same, and undo restores both.

With `instead_of`, the result is made again from the cutout before the tap, but the app has already
cleared its strokes by then. `brush` must therefore carry the strokes from before the tap, or
stepping to Less would lose them. The app keeps them with the undo step.

This needs tests that undo brings back the old cutout together with its strokes, and that Less and More
keep them.

## How it works

1. The model gives up to three masks for the points; they are sorted by size and near duplicates
   dropped. `keep` takes the larger alpha of cutout and mask;
   `remove` lowers the cutout's alpha by the mask, slightly widened so that no rim remains; `only`
   keeps just the mask, with the fine edges of the first cutout where they overlap.
2. Colours come from the original photo where the alpha changed, and edges are cleaned only in
   the tiles that changed. Everything else is copied from the earlier cutout.
3. The model process caches the features of the last few photos, by original file, which never
   changes. Selections are kept in memory for a few minutes. Both can be lost without harm.

## Decisions needed

- **Decided: a process of its own, taking turns.** The background model needs about 78 s for a 20 MP
  photo, so taps get a second `ModelProcess` with its own queue. On this computer both must never
  run at once: their peaks add up to about 8 GB. One shared gate makes them take turns. During a
  cutout, `prepare` and `select` answer 503 `busy_with_photo` at once, and the app says "Available
  when the current photo is done". A cutout waits for a running tap. A setting allows both at once
  on a larger server.
- **During a batch the gate is almost always taken.** The batch worker should let a waiting tap go
  first between two photos, or taps would never get a turn until the batch ends.
- **Decided: prepare single photos ahead.** Right after its cutout, a single photo is prepared for
  taps if nothing is waiting and memory allows. It stops as soon as a new photo arrives, by ending
  the small process. Never for batches. A setting, because it costs about 12 s per photo.
- **Speed.** `select` returns only small masks, so it should fit the 1 to 2 s the design needs if the
  model does. `apply` reads and writes the full cutout, about 2 to 3 s at 20 MP here. The app can
  show the change from the mask meanwhile. Over 4 s per tap, the UX design prefers drawing a loop.
- **A tap on empty background** should say "That's the background". Point models return an area there
  too, such as the table, so this needs a rule from the accuracy work.

## Measured so far

By the accuracy session, one photo, EfficientSAM ViT-T on this computer: 11.9 s to prepare, 0.21 to
0.46 s per tap, 726 MB peak for the whole test process. About 4 MB to keep per photo (calculated).
So the first tap can take 12 s unless the photo is prepared when the tool opens, and the 1 to 2 s of
the UX design only holds after that.

## Open

- **Edges.** The tap model works at 1024 px or less, so it only chooses the object, and fine edges
  come from the background model's cutout. Where that model removed the part, as with the iMac's
  stand, only the coarse edge exists. Is that good enough at 20 MP, or must the edge be refined?
- Whether taps find thin parts, and whether the three areas really go from part to whole.
- Both models measured side by side, and the licence of the weights.

## Related: needs_review

Codes for a doubtful cutout, stored per photo and returned as `"needs_review": []`, with a score
from 0 to 1 if there is a meaningful one. A hint for sorting only: it never blocks an export. A new
cutout or a tap computes it again. The codes come from the accuracy work.
