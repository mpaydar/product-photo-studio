# studio-camera

Our own Capacitor plugin for the iPhone camera. iOS draws the camera preview under a see-through web view, and the React camera screen (its guides, checks and tips) stays on top of it.

- The contract both sides keep is `frontend/src/camera/native/definitions.ts`, in `StudioCameraPlugin`.
- The JS side is `frontend/src/camera/native/NativeCameraSource.ts`. It implements the camera screen's `CameraSource`, and the browser uses `WebCameraSource` instead.
- `cameraSource()` in `native/pick.ts` picks the native source only when the app runs in the shell and this plugin is there. In a browser nothing changes.
- The Swift side is in `ios/Sources/StudioCameraPlugin/`. `StudioCameraPlugin` places the picture and hands photos over, `DeviceCamera` is the iPhone's camera, `PhotoPrivacy` cleans the file, and `SimulatedCamera` stands in for the camera in Simulator builds only.

## Where it stands
- Compiles for the iPhone and the Simulator. In the Simulator the whole way works: `../iphone-trial/check-sim.sh`. Not yet run on a phone.
- The trial has start, stop, the box, capture and live frames. The other calls below answer "not implemented" for now; the first draft of them is in this file's history (camera-7, b3c9fb4).
- Location: `checks/privacy.sh` proves it's gone from the file. A list says what stays; everything else is cut out, and a photo with anything unexpected left is not handed over.
- Preview, live frames and photos turn together, so the photo is what the screen showed.
- Clean room: written only from Apple's documentation and headers and this design. Don't copy or paraphrase other camera projects' code.

## What it does, or will
- start on a lens (the plain wide one by default) inside a box on the screen; stop; move the box;
- capabilities, in the same shape the web reads them (`supported` / `caps` / `photo`);
- lenses: list and select;
- a focus and exposure point;
- focus, exposure and white-balance locks;
- exposure bias; manual ISO and shutter, or auto;
- kelvin and tint, or auto;
- zoom and torch;
- full-size capture with EXIF, without anything about the place;
- small preview frames as JPEG for the live checks;
- events: ended, interrupted, resumed, size.

## Depth with the photo
The main lens runs as LiDAR's camera where there is one, and each photo comes with a map of how far everything in it is (`DepthMap.swift`),
upright like the photo, beside it and never in its file. It never costs the photo anything: with the photo only if the photo keeps its full
size (tried once per zoom, `DepthMemory.swift`), else the newest live map, else none. After a run that ended while LiDAR was starting it's
left out for 1, 2, 4, at most 8 starts. `checks/depth.sh` tries these rules with made-up maps; the Simulator has only an invented map, so
real maps, the photo's size and how the map lies on it show on a phone only.
