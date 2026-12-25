// What the plugin needs from a camera: the phone's own (DeviceCamera), or in the Simulator, which has none, a
// stand-in (SimulatedCamera). Both hand over the raw photo; cleaning, saving and sending it on is the plugin's.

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
    /// "wide", "ultraWide" or "telephoto".
    var lensKind: String?
    /// 0 (the lens's closest) to 1 at the shutter. Not a distance, and not the same on other phones (Apple).
    var focusPosition: Double?
    var minFocusM: Double?
}

struct CameraFrame {
    let width: Int
    let height: Int
    let jpeg: Data
}

struct CameraLens {
    let id: String
    let label: String
    /// "wide", "ultraWide" or "telephoto".
    let kind: String
    /// Against the main lens: 0.5, 1, 3… Missing when iOS doesn't say.
    var zoom: Double?
    var minFocusM: Double?
}

struct CameraLenses {
    let all: [CameraLens]
    /// The running one, its zoom, and the zooms where its sensor gives real detail (2 on many main lenses).
    var current: String?
    var zoom: Double?
    var nativeZooms: [Double] = []
    let main: String?
}

/// What the running lens can do; the modes in the web's words ("manual" is a lock).
struct CameraAbilities {
    var focusModes: [String] = []
    var exposureModes: [String] = []
    var point = false
    var bias: ClosedRange<Double>?
    var zoom: ClosedRange<Double>?
    var torch = false
    var maxPhoto: CGSize?
}

enum CameraSetting {
    /// 0...1 of the picture as the seller sees it, from its top left: focus and exposure there, and keep following.
    case point(CGPoint)
    case focusLocked(Bool)
    case exposureLocked(Bool)
    case bias(Double)
    /// Of the running lens itself: 1 is its full view.
    case zoom(Double)
    case torch(Bool)
}

protocol CameraEngine: AnyObject {
    /// Shown by the plugin; in the view before start().
    var previewLayer: CALayer { get }
    /// "ended", "interrupted", "resumed", or "size" with the new size. On the main queue.
    var onEvent: ((String, CGSize?) -> Void)? { get set }
    /// start and stop: on the main queue. The newest one counts: a start overtaken by either answers .stopped.
    func start(lens: String?, done: @escaping (Result<CameraStart, CameraProblem>) -> Void)
    func stop(done: @escaping () -> Void)
    /// A new lens starts at zoom 1 with focus and exposure free; exposure bias and light stay as they were.
    func select(lens: String, done: @escaping (Result<CameraStart, CameraProblem>) -> Void)
    func lenses(done: @escaping (CameraLenses) -> Void)
    /// Nil while no camera runs.
    func abilities(done: @escaping (CameraAbilities?) -> Void)
    /// On the main queue. Answers nil once the camera has it.
    func set(_ setting: CameraSetting, done: @escaping (CameraProblem?) -> Void)
    func capture(within: CGSize?, done: @escaping (Result<RawPhoto, CameraProblem>) -> Void)
    func frame(maxSide: CGFloat, done: @escaping (CameraFrame?) -> Void)
}
