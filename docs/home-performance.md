# Home performance (profile, 2026-12-24)

A report said Home froze with many photos. A CPU profile of Home found no freeze at phone or desktop size.

## How it was measured

`frontend/checks/homeprof.mjs`, run with `frontend/checks/run.sh homeprof WxH build`, one size per run. It uses generated stand-in photos (`genphotos.py`, never real photos) on a clean test server. For each step it reports long tasks (over 50 ms), frame gaps (over 100 ms), page nodes and heap, plus the functions with the most CPU time. It never fails on numbers; it only checks that the whole grid was drawn.

- `PHOTOS=300`: the full grid, 300 tiles, about 4,200 page nodes, scrolled to the end.
- `PHOTOS=40 CUT=1 EDITOR=1`: real cutouts, so the automatic Richer darks check runs; also opens a photo in the editor and comes back.

The test machine has a laptop CPU, with no CPU slowdown applied.

## Results

| Run | Step | Long tasks | Worst | Worst frame gap |
|---|---|---|---|---|
| 300 photos, 390×844 | First load | 1 | 53 ms | none |
| | Scroll to the end | 0 | – | none |
| | Select all | 2 | 113 ms | 183 ms |
| 300 photos, 1440×900 | Scroll to the end | 0 | – | none |
| | Select all | 2 | 75 ms | 117 ms |
| 40 cutouts, 390×844 | First load | 1 | 70 ms | none |
| | Scroll, Select all, back from the editor | 0 | – | none |
| 40 cutouts, 1440×900 | Every step | 0 | – | none |

The 1440 first load with 300 photos was measured wrong in the first run: a reload resets the page's clock. The probe now handles that, and the 390 run uses the fixed version.

## What costs the most

- **The Richer darks check** (`studio/richerAuto.ts`: `check`, then `firesOn`, then `liftedBlacks` in `editor/richerDarks.ts`): about 10 ms per photo. It reads the cutout at up to 512 px and sorts its luma values, one photo at a time, so it never makes a long task on its own: 415–460 ms in total over a 40-photo first load.
- **Select all with 300 photos**: one React render of every tile with the selection and the Save bar. At 390, its worst was 113 ms, a single short hitch, not a freeze.

## If slow phones show it

Only if a slow phone shows the check as a long task: `liftedBlacks` could count into a 256-bucket luma histogram instead of sorting every pixel. That is linear and makes no array per photo. The rule's percentiles would then come from the histogram, at 1/255 resolution, so its tests must still pass. Nothing needs changing now.
