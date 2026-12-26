# Configuration

Settings are environment variables. All are optional for trying the app on your own computer.
For a server, read [Deployment](deployment.md) too.

## General

| Variable | Default | Purpose |
|---|---|---|
| `STUDIO_ITEMS` | `0` | `1` turns on items: several photos of one thing, with shot lists |
| `STUDIO_FAKE_MODELS` | off | `1` replaces the AI models with instant, crude stand-ins |
| `STUDIO_UPLOAD_DIR` | `backend/uploads` | Where images are stored |
| `STUDIO_RETENTION_HOURS` | `168` (7 days) | Single images, their edits and listing drafts are deleted this long after they were last used |
| `STUDIO_COLLAGE_RETENTION_DAYS` | `30` | The same for collages |
| `STUDIO_LIST_BATCHES` | on | `0` turns off the list of batches |
| `STUDIO_TAP_EDGES` | on | `0` turns off the edge clean-up after tap to choose |
| `STUDIO_CHECKS` | on | `0` turns off the smart camera check (`POST .../select/check` then answers no checks) |

## Model files

Model files are never in git. Each file you point to is checked by its SHA-256, and a different file is refused
(503 `model_unavailable`). Sources and hashes are in the [third-party notices](../THIRD_PARTY_NOTICES.md).

| Variable | Used for | If unset |
|---|---|---|
| `STUDIO_MODEL_FILE` | Background removal: the default model exported at ONNX opset 22 (`lite_opset22_1024.onnx`). Same cutouts, about 2.1 GB per photo instead of 6.4 GB. Needs onnxruntime 1.20 or later. **Required in production** | rembg downloads a different, larger file, which is used unchecked. The start-up log says so |
| `STUDIO_TAP_MODEL_DIR` | Tap to choose: the folder with SAM 2.1 tiny (`encoder.onnx`, `decoder.onnx`) | Tap to choose answers 503 `model_unavailable` |
| `STUDIO_DETECTOR_FILE` | Naming clutter in the smart camera check: `efficientdet_lite2_int8.tflite` (7.5 MB, Apache-2.0), [from Google](https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/int8/latest/efficientdet_lite2.tflite). Needs `ai-edge-litert`, which `requirements-server.txt` includes | The check still finds the same things, but the app shows "Something here" instead of a name |
| `STUDIO_OCR_DIR` | Reading text on labels and screens: the folder with RapidOCR's three model files ([Text](text-api.md)) | Text answers "unavailable" |
| `STUDIO_LAMA_FILE` | AI touch-up, in the older view at `#/classic`: `big-lama.pt` (205,669,692 bytes), [from IOPaint's author](https://github.com/Sanster/models/releases/download/add_big_lama/big-lama.pt). Needs IOPaint, installed separately. The weights state no licence | IOPaint downloads it to torch's cache, where it is checked too |

## Memory and time

A model waits until this much memory is free. The check reads `/proc/meminfo`, so it only works on Linux.

| Variable | Default | Purpose |
|---|---|---|
| `STUDIO_MODEL_MEMORY_MB` | `2800` with `STUDIO_MODEL_FILE`, otherwise `7500` | Free memory needed for background removal |
| `STUDIO_TAP_MEMORY_MB` | `1500` | The same for tap to choose |
| `STUDIO_DETECTOR_MEMORY_MB` | `600` | The same for the detector |
| `STUDIO_OCR_MEMORY_MB` | `1000` | The same for reading text |
| `STUDIO_BOX_MEMORY_MB` | `500` | The same for putting the seller's box on a finished cutout, for a 25 MP photo; a smaller one needs less. A photo never waits for it before its model run |
| `STUDIO_BOX_WORK_MEMORY_MB` | `600` | The same when the seller's own changes are worked out as well: a tap or edge stroke on a photo with a box, or the first box after one |
| `STUDIO_MODEL_TIMEOUT` | `600` | Seconds before a model run is stopped |
| `STUDIO_FILES_WAIT_FOR_MODEL` | on | ZIPs and collage files wait while a model is working on a photo, to save memory. `0` turns this off |
| `STUDIO_OCR_TURNS` | on | `0` reads text upright only: about three times faster, but it may miss sideways labels |
