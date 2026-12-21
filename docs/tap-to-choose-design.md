# Tap to choose (design, not built)

The user taps a part the cutout lost, to bring it back, or a part it wrongly kept, to remove it.
Waiting for proof that a small point-based model works on our hardware, and for its licence.

## API

`POST /api/images/{id}/select`, and the same under `/api/batches/{id}/photos/{pid}/select`:

```jsonc
{"revision": 3, "x": 0.41, "y": 0.72, "action": "keep"}   // or "remove"
```

- `revision` is the cutout the user is looking at. The result starts from it, so undo followed by
  another tap works. `x` and `y` are fractions of the photo before turning, as for brush strokes
  (the editor already has `outputToPhoto`).
- The response is that of `/remove-bg`, with the number of the new cutout revision. Undo means
  going back to the earlier number. The editor puts the new one in `source.cutoutRevision`;
  brush strokes still apply on top.
- Errors: 422 `nothing_found` (nothing recognisable there, or no change; no revision is made),
  404 `revision_expired`, 503 `low_memory` or `overloaded`.

`POST .../select/prepare` returns 202 and computes the photo's features, so that the first tap is
quick too. The editor calls it when the tool is opened. It is optional: a tap prepares if needed.

## How it works

1. The model gives a mask of the object at the point. `keep` takes the larger alpha of cutout and
   mask; `remove` lowers the cutout's alpha by the mask, slightly widened so that no rim remains.
2. Colours come from the original photo where the alpha changed, and edges are cleaned only in
   the tiles that changed. Everything else is copied from the earlier cutout.
3. Features are cached in the model process per original file, which never changes, for the last
   few photos. If the process stops, they are computed again.

## Decisions needed

- **A process of its own.** The background model handles one photo at a time and took 78 s on a
  20 MP photo. In the same process, a tap during a batch would wait for that. The existing
  `ModelProcess` class can run a second, small process with its own queue and memory limit. It
  must be small enough to run beside the background model, or taps have to wait or be refused
  during a batch.
- **Saving takes longer than choosing.** Reading and writing a 20 MP cutout alone takes about 2 to
  3 s here. If a tap must feel instant, return a small mask at once for display, and save the full
  cutout after it.
- **Batch photos** keep one cutout today. They need the numbered revisions that single photos have.

## To measure before building

Time to prepare and time per tap, peak memory alone and beside the background model, the quality
of the mask's edge at full size, and whether one tap finds thin parts such as a monitor stand.

## Related: needs_review

Codes for a doubtful cutout, stored per photo and returned as `"needs_review": []`, with a score
from 0 to 1 if there is a meaningful one. A hint for sorting only: it never blocks an export. A new
cutout or a tap computes it again. The codes come from the accuracy work.
