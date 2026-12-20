# Task 1 Report: Project Scaffolding & Backend Skeleton

## What Was Created

### Directory Structure
- `backend/` — FastAPI application package
- `backend/routers/` — API route handlers
- `backend/services/` — Business logic services
- `backend/uploads/` — Temp file storage directory (gitignored)

### Files Created
- `backend/__init__.py` — Empty package marker
- `backend/requirements.txt` — Dependencies: fastapi>=0.108.0, uvicorn, python-multipart, pillow>=9.5.0, numpy
- `backend/services/__init__.py` — Empty package marker
- `backend/services/image_store.py` — ImageStore class with save, save_version, get_path, get_ids, get_meta, delete, cleanup_expired methods; module-level `store` singleton; 1-hour TTL; UUID-based filenames in uploads/
- `backend/routers/__init__.py` — Empty package marker
- `backend/routers/images.py` — POST /api/upload (multi-file), GET /api/images/{image_id}, DELETE /api/images/{image_id}, GET /api/images
- `backend/app.py` — FastAPI app with CORS middleware (localhost:5173), images router included, conditional static file serving from frontend/dist/
- `start.py` — Launcher: starts uvicorn on port 8000, waits 2s, opens browser
- `.gitignore` — Excludes __pycache__, uploads/, built assets, .DS_Store

## Test Results

Server started at http://127.0.0.1:8000 using `python -m uvicorn backend.app:app --port 8000`.

- POST /api/upload with animal-1.jpg: returned `{"images": [{"image_id": "defbc33ee860", "filename": "animal-1.jpg", "url": "/api/images/defbc33ee860"}]}` — PASS
- GET /api/images: returned the uploaded image with correct metadata — PASS
- GET /api/images/{image_id}: returned HTTP 200 with image file — PASS
- DELETE /api/images/{image_id}: returned `{"status": "deleted"}` — PASS

All 4 endpoints working correctly.

## Concerns

None. All functionality implemented as specified in the plan. The `get_url` method mentioned in the plan interfaces section is not in the plan's code spec; the router constructs URLs inline as `/api/images/{image_id}` which is consistent with the plan's example responses.
