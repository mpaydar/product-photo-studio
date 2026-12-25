# Camera shot checks: what hurts the cutout, and the live definitions

A test tool, not app code. The app's own checks live in `frontend/src/camera/shotChecks.ts`, and that file is the source of truth for the definitions. This note records how they were measured.

## faults.py: shot faults against the live cutout
`faults.py` takes clean public stand-in photos (CC0, PD or CC BY; never user photos), scales each to a 1280 px camera frame and cuts it out with the live path (`bg_removal.predict` + `finish`). That cutout is the reference. It then applies one fault at a time, at rising strength, cuts each version out again, and compares the result with the reference moved the same way: IoU of alpha > 127, plus the share of the item lost and the share of background kept.

The faults: Gaussian blur, motion blur, dark, low light (noise, then auto gain), over-exposure, a glare spot, low item/background contrast, a small item, an item cut off at the edge, and tilt.

```
python tools/camq/faults.py PHOTODIR OUTDIR START END    # from the repo root, model files set (remote --real-models)
```

Environment variables:
- `CAMQ_BASES`, `CAMQ_FAULTS`: which photos and faults to run.
- `SKIP_FILE`: rows already done.
- `LIMIT`: stop after this many cutouts.
- `REST_AFTER`: seconds of rest after each cutout.
- `COOL_C` / `COOL_S`: wait until the hottest sensor has stayed at or below COOL_C for COOL_S seconds.

Every cutout logs its peak temperature, and the run stops at a peak above 80 °C. The model worker runs with 1 ORT thread. On moeserver, run it under a CPU quota (`systemd-run --user --scope -p CPUQuota=40%`) on one core; without the quota, single cutouts spiked to 80–95 °C.

`live_metrics()` in faults.py holds the first (v1) metric definitions and is kept only for the logged rows. The app moved on from it; see below.

## Results (2026-12-25)
Main 7297810, BiRefNet-lite. 111 cutouts of 6 photos (q00, q04, q08, q16, q27, q33). IoU is against the clean cutout.

| Fault | Strength (at 1280 px) | Median IoU | Worst |
|---|---|---|---|
| Gaussian blur | σ 3 / 6 / 10 | 0.981 / 0.942 / 0.898 | 0.74 / 0.64 / 0.00 |
| Motion blur | 10 / 20 / 40 px | 0.984 / 0.954 / 0.882 | 0.80 / 0.63 / 0.00 |
| Low contrast | item 50–85 % toward the background colour | 0.994 | 0.89 (thin cables) |
| Small | down to 0.4 % of the frame | 0.981–0.993 | 0.69 (thin cables) |
| Dark, low-light noise, over-exposure, glare | all levels (one photo) | ≥ 0.993 | |
| Tilt | 5 / 15 / 30° | 0.999 on electronics | 0.94 on thin cables at 30° |

Blur is the fault that hurts removal, and thin items suffer most. Light, contrast, size and tilt are about how the listing looks, so they get quiet tips; blur and cut-off get loud ones.

Guided against unguided, from 110 of these cutouts (one logged row was lost to a split log line) with the camera's checks run on each frame:
- Ready (86 shots): 10 % are clearly worse than the clean cutout (IoU < 0.90), and 1.0 % of the item is lost on average.
- Flagged with a loud tip (24 shots): 33 % are clearly worse, and 12.6 % of the item is lost.

## The live definitions (camera-2 de80c30)
All on a frame scaled to 320 px on its long side. The thresholds only hold at that size.

**Regions and values**
- Luma: `Y = 0.299 R + 0.587 G + 0.114 B`.
- Centre box: 20–80 % of each side. Core box: 35–65 %. Ring: the outer 6 %.
- `bg` is the ring's median colour in Lab. `dE` is the CIE76 distance from `bg`.
- The item (the blob) is the pixels with dE > 15 that are 4-connected to the core box.

**Blur** (loud). Only judged at luma ≥ 50. It fires when any of these holds:
- `norm = var(4-neighbour Laplacian) / (var(Y) + 25)` over the centre box is below 0.025;
- `dir` is below 0.05. dir uses the second-difference variance `Y[p−o] + Y[p+o] − 2Y[p]` at 8 offsets o, in two rings: (0,1), (1,0), (1,1), (1,−1) and (1,2), (2,1), (1,−2), (2,−1). Take min/max within each ring; dir is the lower of the two;
- sharpness is below 20 % of the best in the last 2 s.

**Cut-off** (loud). Not judged when busy. It fires when, on any side, the blob covers more than 15 % of the 3 % edge strip **and** the blob pixels in that strip have mean dE ≥ 35.

**Busy.** The third-busiest ring side's 90th-percentile dE is over 20. Busy only stops the size and cut-off judgements; it gives no tip of its own.

**Quiet tips**
- Small: 0.003 ≤ blob share < 0.12, distinct (the blob's mean dE) ≥ 30, and solid (blob pixels over its bounding box) ≥ 0.3.
- Low contrast: once an item is found (size ≥ 0.003), distinct < 28. With no item found, the core median dE < 8. Not judged below luma 58.
- Dark: luma < 58.
- Bright:
  - luma > 230, unless a clear item is found (size ≥ 0.003, distinct ≥ 30, glare ≤ 0.05); or
  - clipped share > 0.25 and glare > 0.05.
- Glare: the blob's clipped share (Y ≥ 250) is above 0.04.

**Check results on 835 frames.** These are the 19 stand-ins under 33 faults, 20 busy CC0/PD rooms and the tester's 15 stills.
- False loud tips: 26 of 508.
- Blur caught: 162 of 174. Cut-off caught: 35 of 52.
- Rooms with a loud tip: 0 of 40.

**Known weak spots**
- A 30° diagonal smear of 40 px is caught 10 of 19 times.
- Thin items, such as cables, lose more to mild blur than the limits allow for.
- A dark table edge can still read as cut-off.
