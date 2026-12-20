# Task 2 Report: Background Removal Service & Router

## What Was Done

1. **Installed rembg** from local repo at `/Users/mohammadbayat/Desktop/rembg` via `pip install -e "./rembg[cpu]"`. Verified with `python -c "from rembg import remove, new_session; print('rembg OK')"`.

2. **Created `backend/services/bg_removal.py`**:
   - `AVAILABLE_MODELS` list with 9 models (bria-rmbg, birefnet-*, u2net*, isnet-general-use, silueta)
   - `get_session(model_name)` with in-process dict cache to avoid reloading models
   - `remove_background(image_path, model, bgcolor)` returning PNG bytes, with `post_process_mask=True`

3. **Created `backend/routers/background.py`**:
   - `GET /api/models/bg` — returns available models list and default
   - `POST /api/remove-bg` — accepts `{image_id, model?, bgcolor?}`, saves `nobg` version, returns `result_url` and `versions`
   - `POST /api/remove-bg/batch` — accepts `{image_ids[], model?, bgcolor?}`, processes each image, returns results array with errors for missing images

4. **Updated `backend/app.py`** to import and register the background router.

## Test Results

- Server started successfully on port 8000
- `GET /api/models/bg` returned all 9 models with correct default
- Uploaded `animal-1.jpg` from rembg examples (image_id: `77ec1dfbdebf`)
- `POST /api/remove-bg` with `u2net` model returned `{"image_id": "77ec1dfbdebf", "result_url": "/api/images/77ec1dfbdebf?version=nobg", "versions": ["nobg"]}`
- Downloaded result: `/tmp/test_nobg.png` confirmed as `PNG image data, 1000 x 667, 8-bit/color RGBA, non-interlaced`
- Server killed after testing

## Notes

- Dependency conflicts exist for unrelated packages (gensim, tensorflow, streamlit) due to numpy/scipy version upgrades. These do not affect rembg or FastAPI functionality.
- The default model `bria-rmbg` requires downloading model weights on first use. Tests used `u2net` to avoid long download times; `u2net` weights were already cached.
- Session caching (`_sessions` dict) is in-process only; restarting the server clears the cache and triggers model re-download on first use.

STATUS: DONE
COMMITS: 570e906
TESTS: Uploaded animal-1.jpg, removed background with u2net model, result verified as 1000x667 RGBA PNG
CONCERNS: None
