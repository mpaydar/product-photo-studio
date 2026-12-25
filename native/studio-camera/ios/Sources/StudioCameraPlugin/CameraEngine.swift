// What the plugin needs from a camera: the phone's own (DeviceCamera), or in the Simulator, which has none, a
// stand-in (SimulatedCamera). Both hand over the raw photo; cleaning, saving and sending it on is the plugin's. MIT.

import UIKit

/// The codes of StudioCameraErrorCode in definitions.ts.
enum CameraProblem: String, Error { case denied, unavailable, lens, unsupported, busy, stopped }

struct CameraStart {
    /// As the seller sees the picture, after the turn.
    let size: CGSize
    let lens: String
}

struct RawPhoto {
    /// Straight from the camera, location and all: never leaves the plugin like this.
    let jpeg: Data
    let lens: String
    var iso: Double?
    var durationMs: Double?
    var exposureBias: Double?
    var zoom: Double?
}

struct CameraFrame {
    let width: Int
    let height: Int
    let jpeg: Data
}

protocol CameraEngine: AnyObject {
    /// Shown by the plugin; in the view before start().
    var previewLayer: CALayer { get }
    /// "ended", "interrupted", "resumed", or "size" with the new size. On the main queue.
    var onEvent: ((String, CGSize?) -> Void)? { get set }
    /// start and stop: on the main queue. The newest one counts: a start overtaken by either answers .stopped.
    func start(lens: String?, done: @escaping (Result<CameraStart, CameraProblem>) -> Void)
    func stop(done: @escaping () -> Void)
    func capture(within: CGSize?, done: @escaping (Result<RawPhoto, CameraProblem>) -> Void)
    func frame(maxSide: CGFloat, done: @escaping (CameraFrame?) -> Void)
}
