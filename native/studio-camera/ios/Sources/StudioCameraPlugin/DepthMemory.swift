// What the app remembers about LiDAR from one run to the next. A crash can't report itself, so a mark is set before
// LiDAR starts and taken away with its first map: still there at a launch, the app ended in between.

import Foundation

/// After such an end LiDAR is left out for one start of the app, then tried again by itself; ending again and again, for
/// 2, 4, at most 8. So no phone stays without depth for good, and none ends at every second start.
final class LidarGuard {
    private let kept: UserDefaults
    private static let trying = "studio-camera.lidar-trying", ends = "studio-camera.lidar-ends", left = "studio-camera.lidar-left-out"
    /// LiDAR is left out of this run, because of an earlier end.
    let skips: Bool

    /// Once per run of the app.
    init(_ kept: UserDefaults = .standard) {
        self.kept = kept
        if kept.bool(forKey: Self.trying) {
            kept.set(false, forKey: Self.trying)
            let ends = min(4, kept.integer(forKey: Self.ends) + 1)
            kept.set(ends, forKey: Self.ends)
            kept.set(1 << (ends - 1), forKey: Self.left)
        }
        let left = kept.integer(forKey: Self.left)
        skips = left > 0
        if skips { kept.set(left - 1, forKey: Self.left) }
    }

    func starting() { kept.set(true, forKey: Self.trying) }

    /// Stopped, or refused, before a map came: says nothing about LiDAR.
    func gaveUp() { if kept.bool(forKey: Self.trying) { kept.set(false, forKey: Self.trying) } }

    /// A map has come.
    func works() {
        gaveUp()
        if kept.integer(forKey: Self.ends) != 0 { kept.set(0, forKey: Self.ends) }
    }
}

/// Whether a photo keeps its size when its map is delivered with it. iOS only says it may be smaller, and a photo can be
/// smaller than asked without depth too: so one photo is taken again without, and if that is larger, depth was the reason.
/// Remembered per zoom and size asked for, until iOS changes.
final class DepthWithPhoto {
    private let kept: UserDefaults
    private static let key = "studio-camera.depth-with-photo"
    private let system: String

    init(_ kept: UserDefaults = .standard, system: String = ProcessInfo.processInfo.operatingSystemVersionString) {
        self.kept = kept
        self.system = system
    }

    private func name(_ zoom: Double, _ asked: Int) -> String { "\(system) \((zoom * 10).rounded() / 10) \(asked)" }

    /// nil: not tried yet.
    func keepsSize(zoom: Double, asked: Int) -> Bool? { (kept.dictionary(forKey: Self.key) as? [String: Bool])?[name(zoom, asked)] }

    func note(_ keeps: Bool, zoom: Double, asked: Int) {
        let old = (kept.dictionary(forKey: Self.key) as? [String: Bool] ?? [:]).filter { $0.key.hasPrefix(system + " ") }
        kept.set(old.merging([name(zoom, asked): keeps]) { $1 }, forKey: Self.key)
    }
}
