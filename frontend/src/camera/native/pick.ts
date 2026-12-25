import { WebCameraSource, type CameraSource } from "../source";
import { studioCamera } from "./definitions";
import { NativeCameraSource } from "./NativeCameraSource";
import "./register";

/** The iPhone's own camera inside the app shell, where the studio-camera plugin is; the browser's everywhere else. */
export function cameraSource(video: () => HTMLVideoElement | null): CameraSource {
  const plugin = studioCamera();
  return plugin ? new NativeCameraSource(plugin) : new WebCameraSource(video);
}
