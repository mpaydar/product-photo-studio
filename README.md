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
