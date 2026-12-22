# Product Photo Studio

A local web app for preparing professional product photos for eBay and Facebook Marketplace. Combines AI background removal (rembg) with AI inpainting (IOPaint) in a clean, step-based workflow.

## Features

- **Background Removal** — Remove backgrounds with multiple AI models, replace with white/transparent/custom colors
- **Touch Up** — Paint over scratches, blemishes, or unwanted objects and let AI fill in naturally
- **Crop & Resize** — Preset sizes for eBay (1600x1600), FB Marketplace (1200x1200), and custom
- **Batch Processing** — Process multiple product photos at once
- **Before/After** — Compare original and edited photos side-by-side
- **Export** — Download as PNG, JPG, or WebP, individually or as ZIP

## Setup

### Prerequisites

- Python 3.10+
- Node.js 18+
- The `rembg` and `IOPaint` repos cloned alongside this project

### Install

```bash
# Install Python dependencies
pip install -e "../rembg[cpu]"
pip install -e ../IOPaint
pip install fastapi uvicorn python-multipart pillow numpy

# Install frontend dependencies
cd frontend && npm install && cd ..
```

### Run

```bash
python start.py
```

Opens http://localhost:8000 in your browser.

For development (hot reload):

```bash
# Terminal 1: Backend
uvicorn backend.app:app --port 8000 --reload

# Terminal 2: Frontend
cd frontend && npm run dev
```

Then open http://localhost:5173.

### Backend development

Run the backend without any AI libraries, using crude instant stand-ins for the models:

```bash
STUDIO_FAKE_MODELS=1 uvicorn backend.app:app --port 8000 --reload
```

| Variable | Purpose |
|---|---|
| `STUDIO_FAKE_MODELS` | Set to `1` to replace the AI models with fakes |
| `STUDIO_UPLOAD_DIR` | Where images are stored (default `backend/uploads`) |
| `STUDIO_MODEL_FILE` | The default model exported at ONNX opset 22 (`lite_opset22_1024.onnx`, checked by its sha256). Same cutouts, about 2.1 GB per photo instead of 6.4 GB. Needs onnxruntime 1.20 or later. **Required in production**: unset, rembg's own download of a different, larger file is used unchecked, and the start-up log says so |
| `STUDIO_LAMA_FILE` | The LaMa inpainting weights, `big-lama.pt` (205,669,692 bytes, sha256 `344c77bbcb158f17dd143070d1e789f38a66c04202311ae3a258ef66667a9ea9`) from `https://github.com/Sanster/models/releases/download/add_big_lama/big-lama.pt`. Unset, IOPaint downloads it to torch's cache; either way a different file is refused (503 `model_unavailable`) |
| `STUDIO_TAP_MODEL_DIR` | The folder with the tap-to-choose model, SAM 2.1 tiny (`encoder.onnx`, `decoder.onnx`, checked by sha256). Unset, tap to choose answers 503 `model_unavailable` |
| `STUDIO_DETECTOR_FILE` | The clutter detector for the smart camera check, `efficientdet_lite2_int8.tflite` (sha256 `b3f50554cb0ea559e90328845f7d9ba4d13c8bff372914d24e06bc8bb72fa896`, 7.5 MB, Apache-2.0) from `https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/int8/latest/efficientdet_lite2.tflite`. Needs `ai-edge-litert` (`pip install --require-hashes --no-deps -r backend/requirements-detector.txt`; see docs/deployment.md). Without either, the check still runs and finds the same things, but names none: the app shows "Something here" |
| `STUDIO_CHECKS` | `0` turns the smart camera check off (`POST .../select/check` then answers no checks). On by default |
| `STUDIO_MODEL_MEMORY_MB` | Free memory needed before an AI model runs (default 2800 with `STUDIO_MODEL_FILE`, otherwise 7500; measured peak plus a margin) |
| `STUDIO_MODEL_TIMEOUT` | Seconds before a model run is stopped (default 600) |
| `STUDIO_LIST_BATCHES` | Set to `0` to turn off the list of batches |
| `STUDIO_RETENTION_HOURS` | Single images, their edits and listing drafts are deleted this long after they were last used (default 168, 7 days) |

Install the locked development dependencies and run the checks with Python 3.12:

```bash
cd backend
pip install --require-hashes -r requirements-dev.txt
ruff check .
pytest
```

The tests need no AI libraries or downloads. `pytest -m model` runs the real default model, which downloads about 220 MB and needs about 8 GB of free memory. `pytest -m detector` tests the clutter detector: install `requirements-detector.txt` and set `STUDIO_DETECTOR_FILE`.
