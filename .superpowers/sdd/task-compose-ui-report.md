# Task: Compose/Overlay Page — Implementation Report

## What Was Done

### 1. `src/lib/types.ts`
- Extended `Step` union type from `0|1|2|3` to `0|1|2|3|4`
- Added `"Compose"` to `STEP_LABELS` between `"Touch Up"` and `"Export"`

### 2. `src/lib/api.ts`
- Added `composeImages()` function that POSTs to `/api/compose` with layers, canvas dimensions, bgcolor, and optional target_image_id

### 3. `src/pages/ComposePage.tsx` (new file, 320 lines)
Full canvas-based composition editor:

**Canvas area (left):**
- Scaled display canvas (white bg + subtle CSS grid pattern) that auto-fits the viewport using a `ResizeObserver`-style `useEffect`/`window resize` listener
- All layer coordinates stored in original canvas space (e.g. 1600×1600); a `displayScale` factor converts to screen pixels
- Each layer rendered as an absolutely-positioned `<img>` that is draggable
- Selected layer gets a blue-500 border and four 10×10 white corner resize handles
- Drag: `onMouseDown` on layer starts drag via `dragging` ref; `onMouseMove` on canvas updates position clamped to canvas bounds
- Resize: `onMouseDown` on a corner handle stores start state; `onMouseMove` computes new size maintaining aspect ratio; all four corners supported (tl/tr/bl/br)
- Canvas size presets: 1600×1600, 1200×1200, 1080×1080, plus a "Custom" input pair

**Layer panel (right sidebar):**
- "+ Add Image" button opens a dropdown listing all uploaded images with thumbnails
- Layer list shows layers in reverse order (front-first); each row has thumbnail, filename, up/down z-order arrows, and a delete (×) button
- Clicking a row selects the layer on canvas
- "Position & Size" section appears when a layer is selected, showing editable X/Y/W/H inputs in original canvas coordinates

**Bottom actions:**
- "Compose" button calls `composeImages()`, adds the resulting image to the store, and shows a preview thumbnail
- Back (→ step 2 Touch Up) and Next (→ step 4 Export) navigation buttons

### 4. `src/App.tsx`
- Imported `ComposePage`; inserted at index 3 in the `PAGES` array; `ExportPage` moves to index 4

### 5. `src/pages/ExportPage.tsx`
- Back button changed from `setStep(2)` to `setStep(3)` to route back to Compose

### 6. No changes needed
- `StepIndicator.tsx` already iterates `STEP_LABELS` dynamically — it auto-renders the new 5th step
- `TouchUpPage.tsx` Next/Skip already called `setStep(3)` which now correctly points to Compose

## Key Design Decisions

- **Scale factor approach**: Canvas is always authored in original pixel space; a single `displayScale` float converts to/from screen coordinates. This keeps all layer data clean and directly usable by the API.
- **Refs for drag/resize state**: Using `useRef` (not `useState`) for in-progress drag/resize avoids dozens of re-renders during mouse movement; layer positions are only updated via `setLayers` which is batched.
- **Aspect-ratio-locked resize**: All four corners resize while maintaining the original `width/height` ratio, preventing accidental distortion.

---

## STATUS
COMPLETE

## COMMITS
- `69f7bff` — feat: add Compose/Overlay page — drag-and-drop multi-image canvas editor

## TESTS
- `npx tsc --noEmit` passed with zero errors
- Manual type-check confirms Step union, STEP_LABELS, and all step references are consistent

## CONCERNS
- The `composeImages` API response shape is assumed to return `{ image_id, versions }` consistent with other endpoints; if the backend returns a different shape the `composedUrl` preview will not populate but no crash will occur
- Resize currently locks aspect ratio for all corners; if free-form resize is needed in the future the corner handler logic can be split
- The `useEffect` scale computation runs on mount and window resize but not on sidebar-open/close; in practice the sidebar width is fixed (w-72) so this is not an issue
