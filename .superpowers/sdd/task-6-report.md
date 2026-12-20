# Task 6 Report: Upload Page

## What Was Done

### Files Created
- `frontend/src/components/DropZone.tsx` — Drag-and-drop zone accepting JPG/PNG/WebP with:
  - `onDragOver`/`onDragLeave`/`onDrop` handlers with blue border+bg visual feedback on hover
  - Click-to-browse via hidden `<input type="file" multiple>`
  - Keyboard accessible (Enter/Space triggers file picker)
  - `disabled` prop locks interaction and reduces opacity
  - Filters out non-image MIME types client-side
  - Props: `onFiles(files: File[])`, `disabled?: boolean`

- `frontend/src/pages/UploadPage.tsx` — Upload page with:
  - Renders `DropZone`, passes `handleFiles` callback
  - `handleFiles` calls `uploadFiles(files)` from `api.ts`, then `addImages(uploaded)`
  - Shows spinner + "Uploading…" text while `processing` is true
  - Displays red error banner on upload failure
  - Shows image count + "Next: Remove Background →" button when `images.length > 0`
  - Button calls `setStep(1)` to advance the workflow

### Files Modified
- `frontend/src/App.tsx` — Replaced `UploadPlaceholder` with `UploadPage` import and usage in the `PAGES` array

## Verification
- `npx tsc --noEmit` — passed with zero errors

STATUS: DONE
COMMITS: 3fca275
TESTS: TypeScript compile check passed (npx tsc --noEmit, no errors)
CONCERNS: none
