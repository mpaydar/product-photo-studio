import { WebCameraSource, type CameraSource } from "../source";
import { studioCamera } from "./definitions";
import { NativeCameraSource } from "./NativeCameraSource";
import "./register";

/** The iPhone's own camera inside the app shell, where the studio-camera plugin is; the browser's everywhere else. */
export function cameraSource(video: () => HTMLVideoElement | null): CameraSource {
  const plugin = studioCamera();
  // Said in the log: falling back to the browser's camera would otherwise look as if the app's own did nothing
  console.info("[camera] using", plugin ? "the iPhone's own (studio-camera)" : "the browser's");
  return plugin ? new NativeCameraSource(plugin) : new WebCameraSource(video);
}
