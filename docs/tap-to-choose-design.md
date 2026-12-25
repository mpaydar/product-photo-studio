# Tap to choose (being built)

The user taps a part the cutout lost, to bring it back, or a part it wrongly kept, to remove it.

**Model (decided):** SAM 2.1 hiera tiny, Apache-2.0 weights, exported to ONNX by the accuracy work:
the folder named by `STUDIO_TAP_MODEL_DIR` (`encoder.onnx`, `decoder.onnx`, checked by sha256; never in
git). Unset, taps answer 503 model_unavailable. Preparing a photo takes 10-16 s here, each tap 0.2-0.3 s,
1.2 GB at most. It runs in the same model process as background removal, so the two take turns by themselves.

Follows the UX design "Fix cutout: tap to choose" of 21 December 2026.

## API

All three also exist under `/api/batches/{id}/photos/{pid}/`.

| Request | Response |
|---|---|
| `POST /api/images/{id}/select/prepare` | 202 with the preparation's state. Starts the slow work once per photo, when the tool opens. Sending it again is harmless |
| `GET /api/images/{id}/select` | The preparation's state: `{"status": "waiting" \| "working" \| "ready" \| "failed", "checks": null}` |
| `POST /api/images/{id}/select` | The areas at the given points. Changes nothing |
| `POST /api/images/{id}/select/apply` | A new cutout revision |

```jsonc
// select. Points are fractions of the photo before turning, as for brush strokes
{"revision": 3, "points": [[0.41, 0.72]], "action": "remove",  // or "keep", or "only" for Start over
 "keep_points": [[0.5, 0.4]]}                                  // optional: places tapped earlier to keep
// response
{
  "selection_id": "...",
  "areas": [{                      // one to three, small to large, without near duplicates
    "mask": "data:image/png;base64,...",  // whole photo, at most 1024 px a side, for the highlight
    "share": 0.12,                 // of the item now visible; the app asks before removing over 0.5
    "box": {"x": 0.3, "y": 0.6, "width": 0.2, "height": 0.25}  // fractions of the unturned photo
  }],                              // always small to large, so the same points give the same order
  "suggested": 1,                  // index of the area to show first, or null
  "note": null                     // "tap_closer": nothing safe to remove; "covered": see below
}

// apply
{"selection_id": "...", "area": 1, "brush": [], "instead_of": null}
```

- The app chooses the action, because it knows what the user sees: visible means `remove`, faint
  means `keep`. Removing shows the area for 0.8 s and happens by itself, so `apply` can be sent at
  the start of that time. Bringing back always asks first ("Add 2 parts?"). The blue
  shows the whole area found, though only the missing part at each tap is added, so the question says that.
- **`points` is a list for every action.** The areas cover all points together, also when they are
  on separate parts, as with several parts to bring back.
- **`suggested`, the accuracy work's rule.** First drop areas covering 15% or more of the photo's border
  pixels (unless all three would go). `keep` and `only`: the largest remaining. `remove`: the largest
  among areas scoring at least half the best score; then, if it holds a place tapped to keep (`keep_points`)
  or would take more than 40% of the item now kept, the next smaller one; if none is left, no area is
  suggested and `note` is `tap_closer` ("Tap closer to the thing to remove"). Areas stay listed, so the
  person can still choose one. (Decided 21 December from the accuracy work's 18 remove cases: 25% and 50%
  both allowed all 18; the 10% guard wrongly blocked an earbud.)
- **Only tapped pieces stay:** a piece of an area is dropped unless it holds a tap or lies within 1% of the
  photo's diagonal of one. Holes under 0.1% of the photo are closed.
- **`note: "covered"`** after a `remove` whose area touches at least 1% of the item's outline (within
  3 px at 1024 px) and lies at least 5% inside the item's convex hull. The app says "Something was in front
  of or attached to the item here." (it can't tell a cable that only touches from a spoon in front).
- **Cables and thin things:** taps find only parts of them. The app offers the brush or the loop.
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

## Checks around the item (smart camera, stage 1)

**On by default (`STUDIO_CHECKS=0` turns it off).** The check runs on the item the seller chose, after their
first keep or start-over tap, or when they confirm the cutout ("Yes, that's my item"); it matches the live
camera, which also starts with "Tap your item". Guessing the item without a tap found only part of items
made of parts (an iMac's screen without its stand) and was dropped.

`POST .../select/check` with `{"revision": n, "points": [[x, y], ...]}` (the keep taps, fractions of the
unturned photo) or `{"revision": n}` (the cutout is the item) answers `{"checks": [...]}` in 1-3 s; `GET
.../select` then returns the same `checks`. It is `null` before any check and `[]` when there is nothing to
say (the app then says nothing). An unprepared photo is prepared first, as for taps (503 `still_preparing`
after 40 s). UX's smart camera spec, stage 1.

```jsonc
"checks": [{                       // at most two, most important first
  "kind": "in_front",              // in_front, touching, near (within 5% of the photo's width) or also
  "name": "spoon",                 // or null: the app says "Something here". "hand" means "Your hand"
  "box":  {"x": 0.4, "y": 0.6, "width": 0.1, "height": 0.2},   // fractions of the unturned photo
  "point": [0.45, 0.7],            // a tap there selects it: Tap to erase sends it as a remove point
  "mask": "data:image/png;base64,..."  // at the prepared size, for the ring
}]
```

- **Also in the photo:** a sure (0.4), allow-listed thing anywhere else is `also`, always named (never a
  person, a surface or an unnamed piece). eBay buyers read anything shown as included; the app says "There's
  also a phone in the photo. Buyers may think it's included."
- **Order:** in front, then touching, then near, then also; named before unnamed, then larger first.
- **Names** come from EfficientDet-Lite2 (int8) at a score of 0.4 or more, from an allow-list of 23 COCO
  classes, each with the word shown (cup, bowl, spoon, phone, papers, ...). What things stand on (table,
  bed, couch, chair, bench, toilet; `backend/rules/surfaces.json`, served as `surfaces` in `GET /api/rules` so the
  live camera uses the same list) is never mentioned: at a score of 0.3 or more, a piece shaped like
  its box (IoU 0.5) is left out, as the tap model finds only bits of wicker or legs.
- **The item is never named:** a detection lying mostly on the item is the item misnamed ("tv" for an
  iMac, "mouse" for an earbud case) and is dropped. No person is ever named: a person's box at the item
  is "hand"; elsewhere it isn't mentioned.
- **The item's own parts:** a piece lying mostly (70%) inside the detector's box around the item, widened
  by 10%, is an edge the item's area missed, not clutter.
- **Unnamed things** are pieces the background removal kept that aren't the item: cables, tissues and
  whatever the detector has no class for.
- **A named thing's area** is the tap model's area at its box centre; where that is only a patch of the
  box (under 25%, as inside a bowl), what the cutout kept in the box.
- **Measured** (real cutouts, the tap model and the detector on this computer, Accuracy's item taps):
  on 8 public photos, 1 right name ("hand"), 0 wrong names, 0 false alarms; found the console's cable, a
  loose earbud, a plugged cable and the hand. On two private iMac photos, bowl and spoon named on both.
  Missed: an earbud the tap's area took into the item, a loose USB plug, and things farther away than
  "near" (a phone behind, a second handheld 6% of the width away). Only two are ever shown, so the iMac
  photos' tissue, bag and keyboard wait for the next check.
- **Cost:** one detector run (0.2-0.3 s) and one tap-model call per thing, after the preparation.
- **The detector** needs Google's `ai-edge-litert` (Apache-2.0), STUDIO_DETECTOR_FILE pointing to
  `efficientdet_lite2_int8.tflite` (checked by sha256). Without them nothing is named, and unnamed
  things are still found.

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

- **Changed: the same model process, taking turns.** Earlier this said a process of its own. With the smaller
  background model (2.2 GB) both models fit in one process, about 3.4 GB at most, and its lock makes them take
  turns by themselves. During a cutout, `prepare` waits in line, and `select` answers 503 `busy_with_photo`
  at once; the app says "Available when the current photo is done". A cutout waits for a running tap, at
  most a few tenths of a second, or 16 s for preparing.
- **During a batch the gate is almost always taken.** The batch worker should let a waiting tap go
  first between two photos, or taps would never get a turn until the batch ends.
- **Prepare ahead (built):** `POST .../select/prepare?ahead=true` when the editor opens. Only that photo,
  and only one at a time: a newer one replaces it. It starts once the photo's cutout is done, no other
  photo waits for a cutout, and memory allows. Never for every photo in a library or batch, as each costs
  about 1.5 GB and 15 s. Until then its status is `waiting`. A cutout arriving meanwhile waits for it, up to
  about 17 s.
- **Edges (built, from the accuracy work's combine step):** near the tapped area's outline, the cutout's
  own edge is used where it has one; elsewhere the coarse outline is snapped to the photo's edges with a
  guided filter. Only in a box around the area. Where a tap changed a soft edge, alpha 64..191 is stretched
  to 0..255, which removes a faint halo. A tap to keep only adds: where its area
  reaches less than two margins past the cutout, the edge stays exactly as it was, as the area's outline is
  no more exact than that. Of the missing parts, only the one at each tapped point is added (or the nearest, up to four
  margins away): the area often covers the whole item and can be wrong far from the tap. Two separate parts need two
  taps, and a spot rubbed out elsewhere stays out. `added: false` in the answer says nothing big enough was missing, and nothing was saved. A pocket that stays between the item and an added part is closed too, only where the model's own cutout had the item: a ring's opening stays open, and a hole the model made is for Bring back. `STUDIO_TAP_EDGES=0` turns it off. The second, finer pass
  on a crop (about 13 s more per selection) is not built.
- **Speed.** `select` returns only small masks, so it should fit the 1 to 2 s the design needs if the
  model does. `apply` reads and writes the full cutout, about 2 to 3 s at 20 MP here. The app can
  show the change from the mask meanwhile. Over 4 s per tap, the UX design prefers drawing a loop.
- **A tap on empty background** should say "That's the background". Point models return an area there
  too, such as the table, so this needs a rule from the accuracy work.

## Measured so far

SAM 2.1 tiny through the server, on a public 1280x853 photo (headphones on a table), this computer:
- Preparing: 14-17 s. A tap: 0.3-0.6 s. Applying a full-size cutout, edge colours included: 1.6-2.4 s.
- The model process held 626 MB with the tap model; unloading it gave back about 520 MB.
- "Start over" with three taps (headband, both ear cups) turned a poor oval cutout into the whole headphones.
  A tap on the table in a corner chose that patch of table; a tap inside the old oval said "Tap closer".
- Found and fixed on the way: a tap to remove must still be a positive point (a negative point alone chose
  an ear cup), and the model leaves specks on textured surfaces, so islands and holes under 0.1% of the
  photo are dropped, unless tapped.
- What remains: a thin rim of background along edges the first cutout didn't have, as the tap model works
  at 256 px. See Open.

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
