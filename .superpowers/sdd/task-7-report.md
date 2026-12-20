# Task 7: Remove Background Page — Report

## What Was Done

### New files

- `frontend/src/components/BeforeAfterSlider.tsx`
  - Two stacked images; left side clipped to `position%` width to show "After", right shows "Before"
  - Draggable divider line with circular handle via mouse/touch events on `window`
  - "Before"/"After" corner labels; position state starts at 50%

- `frontend/src/components/BackgroundPicker.tsx`
  - Six preset swatches: Transparent (checkerboard), White, Black, Light Gray, Soft Blue, Warm Cream
  - Each is a 36×36 rounded button; active preset gets a blue ring
  - Calls `setBgSettings({ bgcolor })` from Zustand store on click
  - Shows current color as RGB text below

- `frontend/src/pages/RemoveBgPage.tsx`
  - Two-column layout: large preview left, control panel right
  - Thumbnail strip shown when >1 image is loaded (clickable, sets active image)
  - Preview: `BeforeAfterSlider` if `bg_removed` version exists; plain `<img>` otherwise
  - Control panel: model selector dropdown (populated from `fetchBgModels()` on mount), `BackgroundPicker`, "Remove Background" button, "Apply to All (N)" batch button (shown only when >1 image)
  - Processing state: spinner + "Processing…" text, all action buttons disabled
  - Error display on API failure
  - Back/Next navigation buttons

### Modified files

- `frontend/src/App.tsx`
  - Removed `RemoveBgPlaceholder`
  - Imported `RemoveBgPage` and replaced placeholder in `PAGES` array at index 1

## Verification

`npx tsc --noEmit` — no errors, no warnings.

## Decisions

- `BeforeAfterSlider` uses a `window`-level mousemove/mouseup listener so dragging works even when the cursor leaves the container.
- The "After" image uses an inline `width` style equal to the container's pixel width so the full-resolution image is visible within the clipped region (not just the left `position%` fraction of a scaled image).
- `fetchBgModels()` failure is silently swallowed; the store's default model value remains in use.
- "Apply to All" iterates the batch result array and calls `updateImageVersions` per image so each thumbnail gains the `bg_removed` version key.

STATUS: DONE
COMMITS: 2be143c
TESTS: `npx tsc --noEmit` passes with zero errors
CONCERNS: none
