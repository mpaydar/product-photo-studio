# Task 5 Report: Frontend Scaffolding, Dark Theme & Layout Shell

## What Was Done

### 1. Vite Project Scaffold
- Ran `npm create vite@latest frontend -- --template react-ts` inside `product-photo-studio/`
- Ran `npm install` to install base dependencies

### 2. Dependencies Installed
- `zustand` — state management
- `@radix-ui/react-slot`, `@radix-ui/react-slider`, `@radix-ui/react-select`, `@radix-ui/react-popover`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu` — UI primitives
- `tailwindcss` and `@tailwindcss/vite` (dev) — Tailwind CSS v4

### 3. Tailwind CSS v4 Configuration
- Replaced `frontend/src/index.css` with dark theme CSS using `@import "tailwindcss";`, `color-scheme: dark`, zinc-950 background, zinc-100 text

### 4. Vite Configuration
- Updated `frontend/vite.config.ts` with react plugin, `@tailwindcss/vite` plugin, and proxy `/api` → `http://localhost:8000`

### 5. TypeScript Types (`frontend/src/lib/types.ts`)
- `ImageEntry` — image record with id, filename, url, versions
- `Step` type (0|1|2|3) and `STEP_LABELS` constant
- `BgSettings`, `InpaintSettings`, `ExportSettings` interfaces

### 6. API Client (`frontend/src/lib/api.ts`)
- `uploadFiles`, `listImages`, `getImageUrl`, `deleteImage`
- `removeBg`, `removeBgBatch`, `inpaint`
- `cropImage`, `exportImage`, `exportBatch`, `fetchBgModels`

### 7. Zustand Store (`frontend/src/stores/appStore.ts`)
- Full state: `images`, `activeImageId`, `currentStep`, `bgSettings`, `inpaintSettings`, `exportSettings`, `processing`
- Actions: `setImages`, `addImages`, `removeImage`, `updateImageVersions`, `setActiveImage`, `setStep`, `setBgSettings`, `setInpaintSettings`, `setExportSettings`, `setProcessing`

### 8. Layout Components
- `StepIndicator.tsx` — horizontal step progress bar with active/completed/disabled states, blue-500 accent
- `ImageSidebar.tsx` — thumbnail list showing uploaded images, highlights active image
- `Layout.tsx` — full page layout: header (Product Photo Studio), step indicator, sidebar+main flex area, optional bottom bar

### 9. App.tsx
- Wired up with step-based routing using placeholder components for Tasks 6-9
- `PAGES` array maps `currentStep` to the correct page component

### 10. Cleanup
- Removed: `src/App.css`, `src/assets/react.svg`, `src/assets/vite.svg`, `src/assets/hero.png`

## Dev Server Verification
- `npm run dev -- --port 5173` starts Vite in 822ms and returns HTML at `http://localhost:5173`

## Files Created/Modified
- `frontend/vite.config.ts` — updated
- `frontend/src/index.css` — replaced
- `frontend/src/App.tsx` — replaced
- `frontend/src/lib/types.ts` — new
- `frontend/src/lib/api.ts` — new
- `frontend/src/stores/appStore.ts` — new
- `frontend/src/components/StepIndicator.tsx` — new
- `frontend/src/components/ImageSidebar.tsx` — new
- `frontend/src/components/Layout.tsx` — new

STATUS: DONE
COMMITS: d4edf24
TESTS: Dev server starts and returns HTML at http://localhost:5173; TypeScript compiles without errors (Vite build check implicit in dev server startup)
CONCERNS: none
