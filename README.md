<div align="center">

# Product Photo Studio

**Turn a phone snapshot into a listing-ready product photo.**

Made for people who sell on eBay, Facebook Marketplace and Mercari.<br>
The AI runs on your own computer, so your photos aren't sent to a cloud service.

[![CI](https://github.com/mpaydar/product-photo-studio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mpaydar/product-photo-studio/actions/workflows/ci.yml)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)

[Features](#features) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Development](#development) · [Docs](#documentation)

<img src="docs/images/before-after.webp" width="820" alt="Left: headphones photographed on a wooden table. Right: the same headphones on a clean white background, as made by the app.">

<sub>Left: the original photo. Right: the app's “eBay ready” look, with no manual edits.</sub>

</div>

## Features

### One photo in, a clean product shot out

Add a photo and the background is removed for you. Then pick a look, or adjust the background, light, crop, size and text yourself.

<img src="docs/images/editor.webp" alt="The editor: headphones on white, with six one-tap looks beside them">

### Several photos, one picture

Collages suggest a layout for your photos, can remove every background at once, and take labels such as “Scratch” so buyers see the wear up front.

<img src="docs/images/collage.webp" alt="The collage screen: headphones and two cameras arranged on white">

### A listing to go with it

Answer a few quick questions and get a title and description to copy, laid out for each marketplace.

<img src="docs/images/listing.webp" alt="The listing panel, with title and description fields for eBay, Facebook and Mercari">

### Works on your phone, and knows which shots buyers look for

Each kind of item has its own shot list, so you don't forget the model label or the ports.

<p align="center"><img src="docs/images/phone.webp" width="560" alt="Two phone screens: the editor, and a list of nine shots buyers look for in headphones"></p>

### And also

- **Fix the cutout**: tap a part to keep or remove it, or use the Erase, Bring back and Edge brushes.
- **Smart camera check**: points out clutter that was left in the photo.
- **Private by default**: GPS location and camera serial numbers are stripped from uploads, and serial numbers on labels can be covered.
- **The right size every time**: eBay 1600 × 1600, Facebook 1200 × 1200, square, portrait or original, as JPG or transparent PNG.
- **Save everything at once**, into a folder in browsers that support it.

> [!NOTE]
> Some features need a setting or an extra model file. Shot lists need `STUDIO_ITEMS=1`. Tap to choose, naming clutter and reading labels each need a model file. See [Configuration](docs/configuration.md).

## Quick start

You need **Python 3.12**, **Node.js 24** and about **8 GB of free memory** for the default model.

```bash
git clone https://github.com/mpaydar/product-photo-studio.git
cd product-photo-studio

python3.12 -m venv .venv
source .venv/bin/activate
pip install --require-hashes --no-deps -r backend/requirements-server.txt

STUDIO_ITEMS=1 python start.py
```

The app builds its frontend, then opens at <http://localhost:8000>. The first photo takes longer, because the background-removal model (about 220 MB) is downloaded once.

**Just want to look around?** Add `STUDIO_FAKE_MODELS=1` to skip the AI models. Cutouts are instant but crude.

## How it works

```mermaid
flowchart LR
    B["Browser<br/>React · TypeScript"] -->|"/api"| A["FastAPI server"]
    A --> L[("Photo library<br/>SQLite + files")]
    A --> Q["Work queue"]
    Q --> M["Model process"]
    M --> R["BiRefNet<br/>background removal"]
    M --> S["SAM 2.1<br/>tap to choose"]
    M --> D["EfficientDet<br/>clutter check"]
    M --> O["RapidOCR<br/>label reading"]
```

- **Models run in their own process.** They load when first needed and unload when idle, so a heavy model can't take the server down with it.
- **Model files are pinned by SHA-256.** The app refuses a file that doesn't match. The one exception is rembg's own default download, used when `STUDIO_MODEL_FILE` isn't set.
- **Edits don't touch the original.** Each edit is saved as settings and drawn again, so you can always go back.
- **Photos don't pile up.** Single photos are deleted 7 days after you last used them, and collages after 30.

## Development

Run the backend and the frontend with hot reload, in two terminals:

```bash
# Terminal 1: the API, with instant stand-ins for the AI models
STUDIO_ITEMS=1 STUDIO_FAKE_MODELS=1 uvicorn backend.app:app --port 8000 --reload

# Terminal 2: the interface, at http://localhost:5173
cd frontend && npm ci && npm run dev
```

### Checks

CI runs these on every pull request, for the parts it touches:

| Part | Commands |
|---|---|
| Frontend | `npm run lint` · `npm run typecheck` · `npm test` · `npm run build` |
| Backend | `ruff check .` · `pytest` |
| Drawing | [`frontend/render-check.html`](frontend/render-check.html) in headless Chrome: previews must match exported files |
| Detector | `pytest -m detector`, with the real model |

Set up the backend checks with Python 3.12:

```bash
cd backend
pip install --require-hashes -r requirements-dev.txt
ruff check . && pytest
```

They need no AI libraries or downloads. `pytest -m model` also runs the real background-removal model, and needs about 8 GB of free memory.

> [!TIP]
> CI runs on Linux. On macOS, four low-memory tests in `test_model_process.py` fail because they read `/proc/meminfo`, and `test_other_sizes_show_the_same_picture` can miss its limit by a small margin.

### Project layout

```
backend/     FastAPI app: routers/ (the API), services/ (images, models, library), tests/
frontend/    React app: studio/ (editor), collage/, items/, listing/, checks/ (browser checks)
docs/        API notes, configuration and deployment
start.py     Builds the frontend and starts the app
```

## Documentation

| Guide | What's in it |
|---|---|
| [Configuration](docs/configuration.md) | Every setting, and the optional model files |
| [Deployment](docs/deployment.md) | Running on a server: environment, models, memory, disk |
| [Images](docs/images-api.md) · [Batches](docs/batch-api.md) · [Items](docs/items-api.md) · [Collages](docs/collages-api.md) · [Text](docs/text-api.md) · [Edge brush](docs/edge-brush-api.md) | API notes |
| [Tap to choose](docs/tap-to-choose-design.md) · [Split into items](docs/split-api.md) (in progress) | Design notes |

## Credits and licences

Built on [rembg](https://github.com/danielgatis/rembg), [BiRefNet](https://github.com/ZhengPeng7/BiRefNet), [SAM 2](https://github.com/facebookresearch/sam2), [MediaPipe](https://github.com/google-ai-edge/mediapipe), [RapidOCR](https://github.com/RapidAI/RapidOCR) and [IOPaint](https://github.com/Sanster/IOPaint). See [third-party notices](THIRD_PARTY_NOTICES.md) for their licences, and [picture sources](docs/images/SOURCES.md) for the photos on this page.

This project has no licence of its own yet, so all rights are reserved.
