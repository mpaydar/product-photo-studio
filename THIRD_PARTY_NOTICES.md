# Third-party notices

Product Photo Studio includes or downloads the third-party works below. Each is used under the licence shown. The full licence texts are in [`LICENSES/`](LICENSES/).

## AI models

Model files are not stored in this repository. They are downloaded at run time.

| Model | Used for | Licence | Notice |
|---|---|---|---|
| BiRefNet general-lite, by ZhengPeng | Background removal (default model), via rembg | MIT | Copyright (c) 2024 ZhengPeng. [`LICENSES/MIT-BiRefNet.txt`](LICENSES/MIT-BiRefNet.txt) |
| SAM 2.1 hiera tiny, by Meta (Segment Anything 2) | Tap to choose | Apache-2.0 | Converted to ONNX by the Product Photo Studio team; the conversion is a modification of the original files. [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) |
| EfficientDet-Lite2 int8, by Google (MediaPipe) | Naming clutter in the smart camera check | Apache-2.0 | EfficientDet-Lite2 by Google (MediaPipe), Apache-2.0. [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) |
| LaMa (big-lama), by Samsung Research, via IOPaint | Touch-up (inpainting) | Apache-2.0 | Copyright 2021 Samsung Research. [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) |

## Code libraries

| Library | Used for | Licence | Notice |
|---|---|---|---|
| rembg, by Daniel Gatis | Running background-removal models | MIT | Copyright (c) 2020 Daniel Gatis. [`LICENSES/MIT-rembg.txt`](LICENSES/MIT-rembg.txt) |
| IOPaint, by Sanster | Running the inpainting model | Apache-2.0 | [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) |

The backend's other Python packages are installed from PyPI under their own licences and are not bundled with this repository. See `backend/requirements*.txt`.

## Fonts

These fonts are licensed under the SIL Open Font License 1.1. None has Reserved Font Names. Images exported with these fonts are not restricted by the licence.

| Font | Where | Copyright | Licence text |
|---|---|---|---|
| Inter | Backend and frontend (TTF) | Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter) | [`LICENSES/OFL-1.1-Inter.txt`](LICENSES/OFL-1.1-Inter.txt) |
| Archivo | Frontend (`@fontsource-variable/archivo`) | Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo) | [`LICENSES/OFL-1.1-Archivo.txt`](LICENSES/OFL-1.1-Archivo.txt) |
| Figtree | Frontend (`@fontsource-variable/figtree`) | Copyright 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree) | [`LICENSES/OFL-1.1-Figtree.txt`](LICENSES/OFL-1.1-Figtree.txt) |

## JavaScript libraries in the frontend build

These libraries are bundled into the files sent to the browser. Their licence texts and copyright notices are in [`LICENSES/frontend-libraries.txt`](LICENSES/frontend-libraries.txt).

| Package | Version | Licence |
|---|---|---|
| detect-node-es | 1.1.0 | MIT |
| @floating-ui/core | 1.8.1 | MIT |
| @floating-ui/dom | 1.8.1 | MIT |
| @floating-ui/react-dom | 2.1.10 | MIT |
| @floating-ui/utils | 0.2.13 | MIT |
| get-nonce | 1.0.1 | MIT |
| @radix-ui/react-arrow | 1.1.21 | MIT |
| @radix-ui/react-collection | 1.2.4 | MIT |
| @radix-ui/react-compose-refs | 1.1.7 | MIT |
| @radix-ui/react-context | 1.3.2 | MIT |
| @radix-ui/react-dialog | 1.3.6 | MIT |
| @radix-ui/react-direction | 1.2.2 | MIT |
| @radix-ui/react-dismissable-layer | 1.2.5 | MIT |
| @radix-ui/react-dropdown-menu | 2.3.1 | MIT |
| @radix-ui/react-focus-guards | 1.2.2 | MIT |
| @radix-ui/react-focus-scope | 1.3.5 | MIT |
| @radix-ui/react-id | 1.1.7 | MIT |
| @radix-ui/react-menu | 2.3.1 | MIT |
| @radix-ui/react-popover | 1.4.1 | MIT |
| @radix-ui/react-popper | 1.5.1 | MIT |
| @radix-ui/react-portal | 1.3.1 | MIT |
| @radix-ui/react-presence | 1.1.15 | MIT |
| @radix-ui/react-primitive | 2.2.4 | MIT |
| @radix-ui/react-roving-focus | 1.2.6 | MIT |
| @radix-ui/react-select | 2.5.1 | MIT |
| @radix-ui/react-slider | 1.7.1 | MIT |
| @radix-ui/react-slot | 1.5.4 | MIT |
| @radix-ui/react-use-callback-ref | 1.1.7 | MIT |
| @radix-ui/react-use-controllable-state | 1.3.4 | MIT |
| @radix-ui/react-use-effect-event | 0.0.7 | MIT |
| @radix-ui/react-use-is-hydrated | 0.1.5 | MIT |
| @radix-ui/react-use-layout-effect | 1.1.6 | MIT |
| @radix-ui/react-use-size | 1.1.8 | MIT |
| @radix-ui/react-visually-hidden | 1.2.17 | MIT |
| @radix-ui/utils | 0.0.6 | MIT |
| react | 19.3.1 | MIT |
| react-dom | 19.3.1 | MIT |
| react-remove-scroll | 2.7.2 | MIT |
| react-remove-scroll-bar | 2.3.9 | MIT |
| react-style-singleton | 2.2.3 | MIT |
| scheduler | 0.28.0 | MIT |
| tslib | 2.9.1 | 0BSD |
| use-callback-ref | 1.3.3 | MIT |
| use-sidecar | 1.1.3 | MIT |
| zustand | 5.1.0 | MIT |

This list reflects `frontend/package-lock.json` on `frontend/collage` (9ad4ae7). Update it whenever frontend runtime dependencies change.
