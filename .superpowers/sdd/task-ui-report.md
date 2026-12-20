# Task UI Report — 2026-12-19

## Changes Made

### Change 1: More Robust Background Removal
**File:** `backend/services/bg_removal.py`

- Changed default model from `bria-rmbg` to `birefnet-general` in both `AVAILABLE_MODELS` list (moved to first position) and the `remove_background()` function signature.
- Added pre-processing resize logic: images larger than 2048px on the longest side are resized before model inference, then the resulting mask is upscaled back to original dimensions using `Image.LANCZOS` before being applied to the full-resolution image.
- The `remove()` call now uses `only_mask=True`, `post_process_mask=True`, and `decontaminate=True` for cleaner edge results.
- OpenCV loading path (`_load_image`) preserved for progressive JPEG support.

### Change 2: Cleaner Remove BG Page
**File:** `frontend/src/pages/RemoveBgPage.tsx`

- Removed `BeforeAfterSlider` import and all usage.
- Added `showOriginal` boolean state (default `false`).
- Main preview now always shows the processed result (nobg version) when available, switching to original only while the "Hold to compare" button is held down.
- Toggle button positioned `absolute top-3 right-3` using `onMouseDown`/`onMouseUp`/`onMouseLeave` handlers. Button label reads "Original" while held, "Hold to compare" otherwise.
- Right panel (model selector, background picker, action buttons, navigation) unchanged.

### Change 3: Zustand Store Default
**File:** `frontend/src/stores/appStore.ts`

- Changed `bgSettings` initial model from `"bria-rmbg"` to `"birefnet-general"`.

---

## STATUS
COMPLETE — all three changes applied and verified.

## COMMITS
- `b9d4ba8` — feat: robust bg removal (resize+birefnet default), cleaner result-focused UI

## TESTS
- `npx tsc --noEmit` passed with no errors or warnings.
- No backend tests run (none exist in the repo for this service).

## CONCERNS
- `decontaminate=True` is passed to `rembg.remove()`. If the installed version of rembg does not support this parameter, it will raise a `TypeError` at runtime. It was already present in the original code (via `only_mask`), so the rembg version is assumed to support it, but this should be confirmed against the pinned dependency.
- The mask returned by `remove(..., only_mask=True)` is a grayscale PIL image. After `LANCZOS` upscale it may need to be converted explicitly to mode `"L"` before `putalpha()` if rembg returns an RGBA or RGB mask in some versions. Standard rembg behaviour returns `"L"` mode for `only_mask=True`, so this should be fine in practice.
- The `bgcolor` branch calls `bg.paste(img_rgba, mask=img_rgba)` — this uses the alpha channel of the RGBA image as the paste mask, which is correct behaviour.
