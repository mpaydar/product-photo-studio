// How far everything in a photo is: a coarse map beside the photo, upright like it. Never in the photo's file, never in
// a log. No camera in here, so native/studio-camera/checks/depth.sh can try it on a Mac.

import Accelerate
import AVFoundation

struct DepthMap {
    let width: Int
    let height: Int
    /// Metres, row by row from the top left. A hole is NaN.
    let metres: [Float]
    var highQuality = false
    var filtered = false
    /// Focal lengths and middle in pixels of a picture of `size`, turned like the map.
    var calibration: (fx: Double, fy: Double, cx: Double, cy: Double, size: CGSize)?

    init?(width: Int, height: Int, metres: [Float]) {
        guard width > 0, height > 0, metres.count == width * height else { return nil }
        (self.width, self.height) = (width, height)
        self.metres = metres.map { $0.isFinite && $0 > 0 ? $0 : .nan }
    }

    /// Only real distances (LiDAR's): two lenses give an order, not metres. `turn` is the photo's own.
    init?(_ depth: AVDepthData, turn: CGImagePropertyOrientation) {
        guard depth.depthDataAccuracy == .absolute else { return nil }
        let upright = depth.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32).applyingExifOrientation(turn)
        let map = upright.depthDataMap
        CVPixelBufferLockBaseAddress(map, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(map, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(map) else { return nil }
        let w = CVPixelBufferGetWidth(map), h = CVPixelBufferGetHeight(map), row = CVPixelBufferGetBytesPerRow(map)
        var all: [Float] = []
        all.reserveCapacity(w * h)
        // Rows can be longer than the picture is wide
        for y in 0..<h { all.append(contentsOf: UnsafeBufferPointer(start: (base + y * row).assumingMemoryBound(to: Float.self), count: w)) }
        self.init(width: w, height: h, metres: all)
        highQuality = upright.depthDataQuality == .high
        filtered = upright.isDepthDataFiltered
        calibration = upright.cameraCalibrationData.map { c in
            let k = c.intrinsicMatrix
            return (Double(k[0][0]), Double(k[1][1]), Double(k[2][0]), Double(k[2][1]), c.intrinsicMatrixReferenceDimensions)
        }
    }

    /// Lies on a photo of this size, as seen: the same shape. It doesn't notice a map upside down.
    func fits(_ photo: (width: Int, height: Int)) -> Bool {
        let mine = Double(width) / Double(height), its = Double(photo.width) / Double(photo.height)
        return abs(mine / its - 1) <= 0.02
    }

    /// 16-bit floats, little-endian, no gaps between rows.
    var data: Data? {
        var half = [UInt16](repeating: 0, count: metres.count)
        let done = metres.withUnsafeBufferPointer { from in
            half.withUnsafeMutableBufferPointer { to in
                var a = vImage_Buffer(data: UnsafeMutableRawPointer(mutating: from.baseAddress!), height: 1, width: vImagePixelCount(from.count), rowBytes: from.count * 4)
                var b = vImage_Buffer(data: to.baseAddress!, height: 1, width: vImagePixelCount(to.count), rowBytes: to.count * 2)
                return vImageConvert_PlanarFtoPlanar16F(&a, &b, 0)
            }
        }
        guard done == kvImageNoError else { return nil }
        return half.map(\.littleEndian).withUnsafeBytes { Data($0) }
    }

    // MARK: - The distance of what's in a box

    /// Metres to the thing in the middle of the box (0...1 of the upright picture), or nil when that isn't sure: the
    /// box's middle is mostly measured and at one distance, enough of its inner half is at that distance too, and what's
    /// nearer can only be the table coming closer: little of it, and next to none in the upper half. Else the middle may be
    /// the wall seen through the item (headphones, a frame). First numbers, to be set on real maps.
    func distance(in box: CGRect) -> Double? {
        let part = { (share: Double) in values(in: box.insetBy(dx: box.width * (1 - share) / 2, dy: box.height * (1 - share) / 2)) }
        let core = part(0.2), inner = part(0.5), whole = part(1)
        let upper = values(in: CGRect(x: box.minX, y: box.minY, width: box.width, height: box.height / 2))
        guard let m = Self.median(core), Self.share(core.found, in: 0.9 * m...1.1 * m) >= 0.8,
              Self.share(inner.found, in: 0.9 * m...1.1 * m) >= 0.4, Self.share(whole.found, in: 0...0.9 * m) <= 0.3,
              Self.share(upper.found, in: 0...0.9 * m) <= 0.05 else { return nil }
        return Double(m)
    }

    /// Without a box: the median of the middle tenth, each way.
    var middle: Double? { Self.median(values(in: CGRect(x: 0.45, y: 0.45, width: 0.1, height: 0.1))).map(Double.init) }

    private func values(in part: CGRect) -> (found: [Float], all: Int) {
        guard part.minX >= -0.001, part.minY >= -0.001, part.maxX <= 1.001, part.maxY <= 1.001, part.width > 0, part.height > 0 else { return ([], 0) }
        let points = { (from: Double, to: Double, side: Int) in
            let first = min(side - 1, max(0, Int((from * Double(side)).rounded())))
            return first..<max(first + 1, min(side, Int((to * Double(side)).rounded())))
        }
        var found: [Float] = [], all = 0
        for y in points(part.minY, part.maxY, height) {
            for x in points(part.minX, part.maxX, width) {
                all += 1
                let m = metres[y * width + x]
                if !m.isNaN { found.append(m) }
            }
        }
        return (found, all)
    }

    /// Of what was really measured, if that's at least half.
    private static func median(_ v: (found: [Float], all: Int)) -> Float? {
        guard !v.found.isEmpty, v.found.count * 2 >= v.all else { return nil }
        return v.found.sorted()[v.found.count / 2]
    }

    private static func share(_ found: [Float], in range: ClosedRange<Float>) -> Double {
        found.isEmpty ? 0 : Double(found.lazy.filter(range.contains).count) / Double(found.count)
    }
}

/// A map on its way to the server with its photo.
struct PhotoDepth {
    let map: DepthMap
    /// Came with the photo; else it's the newest live one from the shutter, this many milliseconds before the photo (a
    /// photo can also be a moment older than what was live; the server only wants to know how far apart they are).
    let withPhoto: Bool
    let ageMs: Double
    let turn: CGImagePropertyOrientation
    let zoom: Double

    /// depth_info of the upload (~/photo-studio-be2/PLAN-DEPTH.md, section 1).
    var info: [String: Any] {
        var all: [String: Any] = [
            "v": 1, "width": map.width, "height": map.height, "kind": "depth", "accuracy": "absolute", "quality": map.highQuality ? "high" : "low",
            "filtered": map.filtered, "source": "builtInLiDARDepthCamera", "zoom": zoom, "applied_orientation": Int(turn.rawValue),
            "from": withPhoto ? "photo" : "stream", "dt_ms": withPhoto ? 0 : abs(ageMs).rounded(),
        ]
        if let c = map.calibration, [c.fx, c.fy, c.cx, c.cy].allSatisfy(\.isFinite) {
            all["calibration"] = ["fx": c.fx, "fy": c.fy, "cx": c.cx, "cy": c.cy, "width": Double(c.size.width), "height": Double(c.size.height)]
        }
        return all
    }
}
