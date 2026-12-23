# Edge brush API

The seller paints bands along an unclear edge (Fix cutout → Edge, in UX's edge-brush spec of 2026-12-22). The outline
is found again **inside the bands only**, by `backend/services/band_refine.py` (Accuracy): the app's cutout model on
one crop around all the bands. That takes about 6 s on moeserver, so it runs as a job the app polls. There's no
preview: the refined result is the only one shown.

| Call | Answer |
|---|---|
| `POST /api/images/{id}/edge` | 202 `job` |
| `GET /api/images/{id}/edge/{job_id}` | `job`. 404 `edge_job_expired` after a server restart: send the strokes again |
| `POST /api/batches/{b}/photos/{p}/edge`, `GET …/edge/{job_id}` | The same, for a photo in a batch |

```jsonc
// POST body
{"revision": 3,                       // the nobg revision the strokes were painted on
 "strokes": [{"points": [[x, y], ...], // in the cutout's own pixels, as edge_check.stretches[].points
              "width": 48}]}           // at the 1600 px output: S 32, M 48, L 64. Under 24 → 32; at most 128
// up to 64 strokes, all of one pause in one request

job = {
  "job_id": "...",
  "state": "queued" | "running" | "done" | "undecided" | "failed",
  "ahead": 0,               // edge jobs ahead of this one (queued only)
  "revision": 4,            // done: the new nobg revision, saved like a tap's
  "base_revision": 3,       // the revision it applied on top of (an earlier job's result when strokes queued)
  "changed": 0.08,          // share of the band whose side (item / background) flipped; < 0.02: "a small change"
  "box": {"x", "y", "width", "height"},  // the bands, in the cutout's pixels (for Compare)
  "method": "refine" | "quick",  // quick: the model couldn't get memory, so the model-free method ran
  "seconds": 6.1,
  "error": null | "processing_failed" | "not_a_cutout"
}
```

- **Undecided:** more than 40% of the band would flip, so nothing is saved. The app says "This edge is hard to
  tell apart. Use Bring back or Erase here."
- **Done:** a new nobg revision. Nothing outside the bands changes. Pixels that come back take the photo's own
  colour, and changed edges are cleaned as for taps. **Undo** sets the edit back to `base_revision`, as for taps.
  Strokes sent with that revision after the refine ended start from it, without the undone result.
- **Queued strokes:** a request sent while an earlier one for the same cutout is pending applies on top of its
  result (`base_revision` says which). Jobs run one at a time, in order. Batch photos wait while a seller waits for
  one, as for taps.
- **Errors:** 422 `invalid_strokes` (no band inside the photo), 422 `not_a_cutout` (the revision isn't a cutout).
- **Pre-filling from "Check the edges":** `edge_check.stretches[].points` (images-api.md) are already polylines in
  the same pixels. Send them with width 48.
