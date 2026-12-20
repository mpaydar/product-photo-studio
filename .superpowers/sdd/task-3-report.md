# Task 3 Report: Inpainting Service & Router

## What Was Done

1. **IOPaint installed** from `/Users/mohammadbayat/Desktop/IOPaint` via `pip install -e ./IOPaint`. Verified import works.

2. **LaMa model downloaded** via `cli_download_model('lama')` — 196MB from GitHub releases to `~/.cache/torch/hub/checkpoints/big-lama.pt`.

3. **`backend/services/inpainter.py`** created:
   - Lazy-init `ModelManager` with auto-detect device (cuda > mps > cpu). Note: LaMa does not support MPS on Apple Silicon — IOPaint internally falls back to CPU when MPS is selected, which is handled gracefully.
   - `inpaint_image(image_path, mask_b64)` decodes base64 PNG mask, resizes to match image, calls ModelManager, converts BGR→RGB, returns PNG bytes.
   - **Bug fix vs plan**: The plan docstring states the mask should be `[H, W, 1]` but the actual LaMa model (and ModelManager) requires a 2D `[H, W]` mask. Passing `[H, W, 1]` caused a segfault (exit code 139) due to the wrong output shape `(512, 512, 512, 3)` propagating into cv2. Using `[H, W]` produces correct `(512, 512, 3)` output.

4. **`backend/routers/inpaint.py`** created:
   - `POST /api/inpaint` accepts `{image_id, mask, version?}`
   - Returns `{image_id, result_url, versions}`
   - Uses `InpaintApiRequest` (not `InpaintRequest`) to avoid Pydantic model name collision with `iopaint.schema.InpaintRequest`.

5. **`backend/app.py`** updated to import and register `inpaint.router`.

## Test Results

- Server started successfully with all three routers (`images`, `background`, `inpaint`)
- Uploaded `cat.png` (512x512), called `POST /api/inpaint` with a base64-encoded ellipse mask
- Response: `{"image_id":"66077e1b7cd4","result_url":"/api/images/66077e1b7cd4?version=inpainted","versions":["inpainted"]}`
- Downloaded result verified as valid 512x512 RGB PNG

## Files Created/Modified

- `/Users/mohammadbayat/Desktop/product-photo-studio/backend/services/inpainter.py` (new)
- `/Users/mohammadbayat/Desktop/product-photo-studio/backend/routers/inpaint.py` (new)
- `/Users/mohammadbayat/Desktop/product-photo-studio/backend/app.py` (modified)

---

STATUS: DONE
COMMITS: 720e345
TESTS: POST /api/inpaint with cat.png and ellipse mask returned valid inpainted 512x512 PNG
CONCERNS: Plan's mask shape docs say [H,W,1] but actual LaMa model requires [H,W] 2D — fixed in implementation. LaMa does not support MPS (Apple Silicon GPU) and silently falls back to CPU; inference is slow (~10-20s per image on CPU).
