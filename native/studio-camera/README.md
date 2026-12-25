# studio-camera (draft)

Our own Capacitor plugin for the iPhone camera, MIT licensed. iOS draws the camera preview under a see-through web view, and the React camera screen (its guides, checks and tips) stays on top of it.

- The contract both sides keep is `frontend/src/camera/native/definitions.ts`, in `StudioCameraPlugin`.
- The JS side is `frontend/src/camera/native/NativeCameraSource.ts`. It implements the camera screen's `CameraSource`, and the browser uses `WebCameraSource` instead.
- `cameraSource()` in `native/pick.ts` picks the native source only when the app runs in the shell and this plugin is there. In a browser nothing changes.
- The Swift side is `ios/Sources/StudioCameraPlugin/StudioCameraPlugin.swift`. It is a draft written on Linux and has never been compiled.

## For the Mac team
1. Add Capacitor to the app: iOS 16 minimum, `webContentsDebuggingEnabled` off in release builds. Add this plugin as a local package, plus `NSCameraUsageDescription`.
2. Build it and fix the compile errors. The TODOs in the Swift file are:
   - telephoto zoom factors per model;
   - turning preview frames to the screen's orientation;
   - rewriting the saved photo's metadata without GPS.
3. Clean room: write it only from Apple's AVFoundation documentation and this design. Don't copy or paraphrase other camera projects' code. Nothing here comes from one.
4. The web side's unit tests (`NativeCameraSource.test.ts`) run the contract against a fake plugin. A real build should pass the same calls.

## What it does
- start on a lens (the plain wide one by default) inside a box on the screen; stop; move the box;
- capabilities, in the same shape the web reads them (`supported` / `caps` / `photo`);
- lenses: list and select;
- a focus and exposure point;
- focus, exposure and white-balance locks;
- exposure bias; manual ISO and shutter, or auto;
- kelvin and tint, or auto;
- zoom and torch;
- full-size capture with EXIF (no GPS);
- small preview frames as JPEG for the live checks;
- events: ended, interrupted, resumed, size.
