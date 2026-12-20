# Task 9 Report: Export Page

## What Was Done

### New Files
- `frontend/src/components/CropOverlay.tsx` — Interactive crop component with:
  - Image displayed via `<img>` with `naturalWidth`/`naturalHeight` for pixel-accurate crop coordinates
  - Dark overlay rendered as four quadrant divs (top/bottom/left/right) outside the crop rect
  - Crop rectangle draggable via mouse (move only; resize via aspect ratio presets)
  - Aspect ratio preset buttons: Free, 1:1, 4:3, 3:4, 16:9 — constrain crop height automatically
  - Rule-of-thirds grid lines inside the crop rect
  - Corner handles for visual affordance
  - "Apply Crop" calls `onCrop(x, y, w, h)` with pixel coordinates from naturalWidth/naturalHeight

- `frontend/src/pages/ExportPage.tsx` — Full export workflow:
  - Left panel: BeforeAfterSlider (original vs latest version) when versions exist; or CropOverlay when user clicks "Crop" toggle; or plain image preview
  - Thumbnail strip for multi-image selection (images > 1)
  - Right panel controls:
    - Resize presets: eBay (1600×1600), FB Marketplace (1200×1200), Square (1080×1080), Original Size (0×0)
    - Format selector: PNG / JPG / WebP buttons
    - Quality slider (10–100) shown only for JPG/WebP
    - "Download" — calls `exportImage()`, programmatic blob download via hidden `<a>` tag
    - "Download All as ZIP" — calls `exportBatch()`, shown only when >1 image
  - Back button navigates to step 2 (Touch Up)
  - Crop applies via `cropImage()` API, updates `versions` in store, hides crop overlay on success

### Modified Files
- `frontend/src/App.tsx` — Replaced `ExportPlaceholder` with `ExportPage` import

## Verification
- `npx tsc --noEmit` — passes with zero errors

## Key Design Decisions
- Crop rect stored as fractions (0..1) of displayed image dimensions; converted to natural pixel coords only on Apply
- Aspect ratio constrains height from width; crop is clamped to stay within image bounds
- `getLatestVersion` returns last item in `versions[]`; original = no version param (matches API convention)
- Quality slider hidden for PNG (lossless), shown for JPG/WebP only

STATUS: DONE
COMMITS: 555be70
TESTS: TypeScript compilation passes with no errors (npx tsc --noEmit)
CONCERNS: None
