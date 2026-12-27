// See depth.sh.
import AVFoundation
import ImageIO

@main struct Main {
    static var wrong = 0
    static func check(_ what: String, _ ok: Bool) {
        print(ok ? "  ok   " : "WRONG  ", what)
        if !ok { wrong += 1 }
    }

    /// 40 x 30: a wall, and a thing in the part given (0...1).
    static func map(wall: Float = 1, thing: Float = 0.5, at part: CGRect, wide: Int = 40, high: Int = 30) -> DepthMap {
        DepthMap(width: wide, height: high, metres: (0..<high).flatMap { y in
            (0..<wide).map { x in part.contains(CGPoint(x: (Double(x) + 0.5) / Double(wide), y: (Double(y) + 0.5) / Double(high))) ? thing : wall }
        })!
    }

    /// As iOS would hand it over: sideways, with rows longer than the picture.
    static func delivered(_ m: DepthMap, accuracy: Int = 1) throws -> AVDepthData {
        let row = (m.width * 4 + 95) / 64 * 64
        var bytes = Data(count: row * m.height)
        for y in 0..<m.height {
            for x in 0..<m.width { withUnsafeBytes(of: m.metres[y * m.width + x]) { bytes.replaceSubrange((y * row + x * 4)..<(y * row + x * 4 + 4), with: $0) } }
        }
        let meta = CGImageMetadataCreateMutable()
        let ns = "http://ns.apple.com/depthData/1.0/" as CFString
        CGImageMetadataRegisterNamespaceForPrefix(meta, ns, "depthData" as CFString, nil)
        for (k, v) in ["Accuracy": accuracy == 1 ? "absolute" : "relative", "Filtered": "false", "Quality": "high", "DepthDataVersion": "65541"] {
            CGImageMetadataSetValueWithPath(meta, nil, "depthData:\(k)" as CFString, v as CFString)
        }
        return try AVDepthData(fromDictionaryRepresentation: [
            kCGImageAuxiliaryDataInfoData: bytes as CFData, kCGImageAuxiliaryDataInfoMetadata: meta,
            kCGImageAuxiliaryDataInfoDataDescription: ["PixelFormat": kCVPixelFormatType_DepthFloat32, "Width": m.width, "Height": m.height, "BytesPerRow": row] as CFDictionary,
        ])
    }

    static func main() throws {
        print("Turning: one near thing in the top left of the upright picture")
        let corner = CGRect(x: 0, y: 0, width: 0.3, height: 0.3)
        func near(_ m: DepthMap, _ x: Double, _ y: Double) -> Bool { m.metres[Int(y * Double(m.height)) * m.width + Int(x * Double(m.width))] < 0.6 }
        // Where top left lies on the sensor, for each turn that brings it back
        for (turn, at) in [(CGImagePropertyOrientation.up, CGPoint(x: 0, y: 0)), (.right, CGPoint(x: 0, y: 0.7)), (.down, CGPoint(x: 0.7, y: 0.7)), (.left, CGPoint(x: 0.7, y: 0))] {
            let sensor = map(at: CGRect(origin: at, size: corner.size))
            let m = DepthMap(try delivered(sensor), turn: turn)!
            let sideways = turn == .right || turn == .left
            check("turn \(turn.rawValue): \(m.width)x\(m.height), near only top left", (m.width, m.height) == (sideways ? 30 : 40, sideways ? 40 : 30)
                && near(m, 0.1, 0.1) && !near(m, 0.9, 0.1) && !near(m, 0.1, 0.9) && !near(m, 0.9, 0.9))
            check("turn \(turn.rawValue): fits only the photo's shape", m.fits(sideways ? (6048, 8064) : (8064, 6048)) && !m.fits(sideways ? (8064, 6048) : (6048, 8064)))
        }
        check("two lenses' order is no distance", DepthMap(try delivered(map(at: corner), accuracy: 0), turn: .up) == nil)

        print("The bytes")
        let small = DepthMap(width: 3, height: 1, metres: [0.5, .nan, 2])!
        let half = small.data!.withUnsafeBytes { Array($0.bindMemory(to: UInt16.self)) }
        check("two bytes a point: 0.5, a hole, 2", half.count == 3 && half[0] == 0x3800 && half[2] == 0x4000 && half[1] & 0x7C00 == 0x7C00 && half[1] & 0x3FF != 0)
        check("zero, below zero and endless are holes", DepthMap(width: 3, height: 1, metres: [0, -1, .infinity])!.metres.allSatisfy(\.isNaN))
        check("a wrong count is no map", DepthMap(width: 2, height: 2, metres: [1]) == nil)
        check("a map a moment newer than its photo still has an age the server takes", PhotoDepth(map: small, withPhoto: false, ageMs: -12, turn: .up, zoom: 1).info["dt_ms"] as? Double == 12)
        let info = PhotoDepth(map: small, withPhoto: false, ageMs: 33.4, turn: .right, zoom: 1).info
        check("the info is JSON, with age and turn", JSONSerialization.isValidJSONObject(info) && info["dt_ms"] as? Double == 33 && info["from"] as? String == "stream" && info["applied_orientation"] as? Int == 6)

        print("The distance in a box")
        let box = CGRect(x: 0.11, y: 0.11, width: 0.78, height: 0.78), left = CGRect(x: 0, y: 0.3, width: 0.4, height: 0.4)
        let item = CGRect(x: 0.25, y: 0.25, width: 0.5, height: 0.5)
        check("an item in front of a wall", map(at: item).distance(in: box).map { abs($0 - 0.5) < 0.001 } == true)
        check("a box away from the middle, filled by the item and with wall around it", map(at: left).distance(in: left).map { abs($0 - 0.5) < 0.001 } == true && map(at: CGRect(x: 0.05, y: 0.35, width: 0.3, height: 0.3)).distance(in: left).map { abs($0 - 0.5) < 0.001 } == true)
        check("item and wall half and half: not sure", map(at: CGRect(x: 0, y: 0, width: 0.5, height: 1)).distance(in: box) == nil)
        check("a hole to look through: not sure", map(wall: 0.5, thing: 1, at: item).distance(in: box) == nil)
        check("a flat thing on its table", map(wall: 0.42, thing: 0.4, at: item).distance(in: box).map { abs($0 - 0.4) < 0.001 } == true)
        check("an item smaller than the box's inner half, wall all round", map(at: CGRect(x: 0.32, y: 0.35, width: 0.36, height: 0.3)).distance(in: box).map { abs($0 - 0.5) < 0.001 } == true)
        // Headphones: a ring as wide as a twelfth of the picture, the wall in its middle
        let ring = DepthMap(width: 160, height: 120, metres: (0..<120).flatMap { y in (0..<160).map { x in
            let r = hypot(Double(x) - 80, Double(y) - 60)
            return (34..<44).contains(r) ? Float(0.4) : 1
        } })!
        let nearer = ring.metres.filter { $0 < 0.6 }.count
        check("a ring in front of a wall (\(nearer * 100 / (160 * 120))% of the picture): not sure", ring.distance(in: box) == nil)
        var points: [Float] = []
        for y in 0..<120 {
            let behind: Float = y < 60 ? 0.9 : 0.62 - 0.27 * Float(y - 60) / 60
            for x in 0..<160 { points.append((40..<120).contains(x) && (30..<90).contains(y) ? 0.5 : behind) }
        }
        let table = DepthMap(width: 160, height: 120, metres: points)!
        check("an item on a table that comes closer below it", table.distance(in: box).map { abs($0 - 0.5) < 0.001 } == true)
        check("a thin thing before a wall: not sure", map(at: CGRect(x: 0.47, y: 0, width: 0.06, height: 1)).distance(in: box) == nil)
        check("mostly holes: not sure", map(thing: .nan, at: CGRect(x: 0.3, y: 0.3, width: 0.4, height: 0.4)).distance(in: box) == nil)
        check("a box outside the picture", map(at: item).distance(in: CGRect(x: 0.8, y: 0.8, width: 0.5, height: 0.5)) == nil)
        check("without a box: the middle", map(at: item).middle.map { abs($0 - 0.5) < 0.001 } == true)

        // For the server's own reader (PLAN-DEPTH.md): the bytes and the info of a sideways map
        if CommandLine.arguments.count > 1 {
            let out = URL(fileURLWithPath: CommandLine.arguments[1])
            var m = DepthMap(try delivered(map(at: CGRect(x: 0, y: 0.7, width: 0.3, height: 0.3), wide: 320, high: 240)), turn: .right)!
            m.calibration = (2800, 2800, 1512, 2016, CGSize(width: 3024, height: 4032))
            try m.data!.write(to: out.appendingPathComponent("map"))
            try JSONSerialization.data(withJSONObject: PhotoDepth(map: m, withPhoto: false, ageMs: 21.4, turn: .right, zoom: 1).info).write(to: out.appendingPathComponent("info.json"))
        }

        print("LiDAR after an end of the app")
        let name = "studio-depth-check-\(ProcessInfo.processInfo.processIdentifier)", kept = UserDefaults(suiteName: name)!
        defer { kept.removePersistentDomain(forName: name) }
        /// Runs of the app, one after another: does each leave LiDAR out? One that doesn't ends while starting it.
        func runs(_ n: Int, ends: Bool) -> String {
            (0..<n).map { _ in
                let g = LidarGuard(kept)
                if !g.skips { g.starting(); if !ends { g.works() } }
                return g.skips ? "-" : "L"
            }.joined()
        }
        check("a good phone always uses it", runs(3, ends: false) == "LLL")
        check("ended once: left out once, then used again", runs(1, ends: true) + runs(4, ends: false) == "L-LLL")
        check("a good start clears it: the next end counts as the first", runs(1, ends: true) + runs(2, ends: false) == "L-L")
        check("ends every time: 1, 2, 4, 8, 8 left out", runs(29, ends: true) == "L-L--L----L--------L--------L")
        check("and it comes back for good", { let r = runs(20, ends: false); return r.hasSuffix("LLLL") && r.filter { $0 == "-" }.count == 8 }())
        let g = LidarGuard(kept); g.starting(); g.gaveUp()
        check("stopped before a map came: no end", !LidarGuard(kept).skips)

        print("Does the photo keep its size")
        let a = DepthWithPhoto(kept, system: "27.0"), asked = 8064 * 6048
        check("not known at first", a.keepsSize(zoom: 1, asked: asked) == nil)
        a.note(true, zoom: 1, asked: asked); a.note(false, zoom: 2, asked: asked)
        check("kept per zoom, also in the next run", DepthWithPhoto(kept, system: "27.0").keepsSize(zoom: 1, asked: asked) == true && a.keepsSize(zoom: 2, asked: asked) == false)
        check("asked anew after an iOS update", DepthWithPhoto(kept, system: "27.1").keepsSize(zoom: 1, asked: asked) == nil)

        print("Zoom, with the test phone's numbers: depth at 1x only")
        let only1 = { (z: Double) in z == 1 }
        func step(_ wish: Double, _ measuring: Bool, may: Bool = true, at: @escaping (Double) -> Bool) -> ZoomStep {
            ZoomStep.toward(wish, measuring: measuring, plain: 1...10, depthAt: at, mayMeasure: may)
        }
        check("2x with depth on: the plain camera at 2x", step(2, true, at: only1) == .toPlain(2))
        check("1x with depth on: nothing changes", step(1, true, at: only1) == .stay(1))
        check("back at 1x: LiDAR's camera again", step(1, false, at: only1) == .toLidar(1))
        check("back at 1x while a photo is taken, or LiDAR left out: without", step(1, false, may: false, at: only1) == .stay(1))
        check("from 2x to 3x: stays the plain one", step(3, false, at: only1) == .stay(3))
        check("too far or too near: the camera's own ends", step(40, true, at: only1) == .toPlain(10) && step(0.2, true, at: only1) == .stay(1))
        check("a phone with depth at 2x too: keeps it", step(2, true, at: { (1...5).contains($0) }) == .stay(2))
        print(wrong == 0 ? "ALL RIGHT" : "\(wrong) WRONG")
        exit(wrong == 0 ? 0 : 1)
    }
}
