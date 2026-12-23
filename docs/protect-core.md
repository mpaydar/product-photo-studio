# Protected erase: the item's core

An edit's Erase stroke may say `"protect": true` (default false; ignored on Restore strokes):

```jsonc
{"mode": "erase", "size": 0.05, "points": [x0, y0, x1, y1, ...], "protect": true}
```

Such a stroke stops at the item's **core**, and Save draws it the same way the editor showed it. The core is
worked out, for each protected stroke, from the cutout's alpha as the strokes before it left it
(`render.protect_core`):

1. Long side over 1024: scale alpha to `round(w·1024/L) × round(h·1024/L)` by area (OpenCV `INTER_AREA`).
   At most 1024: no scaling.
2. core = alpha ≥ 250 **and** Euclidean distance (`cv2.distanceTransform`, `DIST_L2`, `DIST_MASK_PRECISE`) to
   the nearest pixel with alpha ≤ 127 is at least 8. Outside the picture is not background: an item cut off by
   the frame stays core up to the frame.
3. Minus what earlier Restore strokes painted: their masks at photo size, OR-ed, scaled the same way, counted
   where over 0.
4. A core under 5% of the item (alpha > 127) is no core: a small item can be erased freely.
5. Back to photo size nearest: pixel (x, y) takes small `(floor(x·sw/w), floor(y·sh/h))`.

`backend/tests/data/protect_core.json` is the fixture the editor's worker is checked against too: `alpha` and
`restored` in, `core` out, each a greyscale PNG in base64 (restored and core 0/255), 1600 × 1000. Change the numbers in both places together.
