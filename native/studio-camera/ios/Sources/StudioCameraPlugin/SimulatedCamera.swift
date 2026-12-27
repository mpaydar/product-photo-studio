// Simulator builds only, where there is no camera: a moving test picture, and full-size photos with a made-up place
// written into every metadata block, so the way from the camera to the server can be tried and read back.

#if targetEnvironment(simulator)
import Capacitor
import ImageIO
import notify
import UIKit
import UniformTypeIdentifiers

final class SimulatedCamera: CameraEngine {
    var onEvent: ((String, CGSize?) -> Void)?
    let previewLayer: CALayer = CALayer()
    private let picture = CALayer()
    private var running = false // main
    private var observer: NSObjectProtocol?
    private var shownUpright = true
    private static let lenses = [
        CameraLens(id: "sim-ultra", label: "Simulated Ultra Wide Camera", kind: "ultraWide", zoom: 0.5, minFocusM: 0.02),
        CameraLens(id: "sim-wide", label: "Simulated Camera", kind: "wide", zoom: 1, minFocusM: 0.2),
        CameraLens(id: "sim-tele", label: "Simulated Telephoto Camera", kind: "telephoto", zoom: 3, minFocusM: 0.6),
    ]
    // main
    private var lens = lenses[1]
    private var zoom = 1.0
    private var bias = 0.0
    private var point: CGPoint?
    /// LiDAR's distance in millimetres: nil is a phone without it, 0 a distance it can't tell.
    private var lidar: Int?
    private var measuring = false
    private var offByHand = false
    /// A phone that measures at 1x only: LiDAR goes off at any other zoom, as DeviceCamera does it.
    private var lidarAt1xOnly = false

    init() {
        previewLayer.addSublayer(picture)
        picture.contentsGravity = .resizeAspect
        observer = NotificationCenter.default.addObserver(forName: .capacitorViewWillTransition, object: nil, queue: .main) { [weak self] _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self?.turned() }
        }
        // LiDAR, from the Mac: 320 is 32 cm, 0 can't tell, 1 is a phone without it (as at the start):
        // xcrun simctl spawn DEVICE notifyutil -s studio-camera.distance 320 -p studio-camera.distance
        var distance: Int32 = 0
        notify_register_dispatch("studio-camera.distance", &distance, .main) { [weak self] token in
            var mm: UInt64 = 0
            notify_get_state(token, &mm)
            guard let self else { return }
            self.lidar = mm == 1 ? nil : Int(mm)
            self.measuring = self.lidar != nil && self.running && !self.offByHand && self.lens.kind == "wide" && (self.zoom == 1 || !self.lidarAt1xOnly)
        }
        // A phone that can't measure at 2x: notifyutil -s studio-camera.lidar-1x 1 -p studio-camera.lidar-1x (0 again: it can)
        var only1x: Int32 = 0
        notify_register_dispatch("studio-camera.lidar-1x", &only1x, .main) { [weak self] token in
            var on: UInt64 = 0
            notify_get_state(token, &on)
            self?.lidarAt1xOnly = on == 1
        }
        // To turn the phone from the Mac: xcrun simctl spawn DEVICE notifyutil -p studio-camera.turn
        var token: Int32 = 0
        notify_register_dispatch("studio-camera.turn", &token, .main) { _ in
            guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene else { return }
            let to: UIInterfaceOrientationMask = scene.effectiveGeometry.interfaceOrientation.isPortrait ? .landscapeRight : .portrait
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: to)) { print("studio-camera: no turn:", $0) }
        }
    }

    deinit { observer.map(NotificationCenter.default.removeObserver) }

    private var upright: Bool {
        (UIApplication.shared.connectedScenes.first as? UIWindowScene)?.effectiveGeometry.interfaceOrientation.isPortrait ?? true
    }

    private var size: CGSize { shownUpright ? CGSize(width: 3024, height: 4032) : CGSize(width: 4032, height: 3024) }

    func start(lens: String?, done: @escaping (Result<CameraStart, CameraProblem>) -> Void) {
        DispatchQueue.main.async {
            guard let chosen = Self.lenses.first(where: { $0.id == lens ?? "sim-wide" }) else { return done(.failure(.lens)) }
            (self.lens, self.zoom, self.bias, self.point) = (chosen, 1, 0, nil)
            self.running = true
            (self.offByHand, self.measuring) = (false, self.lidar != nil && chosen.kind == "wide")
            self.shownUpright = self.upright
            self.tick()
            done(.success(CameraStart(size: self.size, lens: chosen.label)))
        }
    }

    func select(lens: String, done: @escaping (Result<CameraStart, CameraProblem>) -> Void) {
        guard running else { return done(.failure(.stopped)) }
        guard let chosen = Self.lenses.first(where: { $0.id == lens }) else { return done(.failure(.lens)) }
        (self.lens, zoom, point) = (chosen, 1, nil)
        measuring = lidar != nil && !offByHand && chosen.kind == "wide"
        done(.success(CameraStart(size: size, lens: chosen.label)))
    }

    func measure(_ on: Bool, done: @escaping (Result<CameraStart, CameraProblem>) -> Void) {
        guard running else { return done(.failure(.stopped)) }
        guard !on || (lidar != nil && lens.kind == "wide" && (zoom == 1 || !lidarAt1xOnly)) else { return done(.failure(.unsupported)) }
        (measuring, offByHand) = (on, !on)
        done(.success(CameraStart(size: size, lens: lens.label)))
    }

    /// The drawn box at LiDAR's distance, all else three times as far; only holes where it can't tell.
    private var map: DepthMap? {
        guard measuring, let lidar else { return nil }
        let (w, h) = shownUpright ? (240, 320) : (320, 240), near = Float(lidar) / 1000
        return DepthMap(width: w, height: h, metres: (0..<h).flatMap { y in
            (0..<w).map { x in (w * 3 / 10..<w * 7 / 10).contains(x) && (h * 35 / 100..<h * 65 / 100).contains(y) ? near : near * 3 }
        })
    }

    private func metres(in box: CGRect?) -> Double? { map.flatMap { map in box.map(map.distance(in:)) ?? map.middle } }

    func distance(box: CGRect?, done: @escaping (CameraDistance) -> Void) {
        DispatchQueue.main.async {
            guard self.running else { return done(CameraDistance()) }
            done(CameraDistance(available: self.lidar != nil && self.lens.kind == "wide", on: self.measuring, metres: self.metres(in: box), zoom: self.zoom,
                                minFocusM: self.lens.minFocusM))
        }
    }

    func lenses(done: @escaping (CameraLenses) -> Void) {
        DispatchQueue.main.async {
            done(CameraLenses(all: Self.lenses, current: self.running ? self.lens.id : nil, zoom: self.running ? self.zoom : nil,
                              nativeZooms: self.lens.kind == "wide" ? [2] : [], main: "sim-wide"))
        }
    }

    func abilities(done: @escaping (CameraAbilities?) -> Void) {
        DispatchQueue.main.async {
            let modes = ["manual", "single-shot", "continuous"]
            done(self.running ? CameraAbilities(focusModes: modes, exposureModes: modes, point: true, bias: -2...2, zoom: 1...10, torch: true,
                                                maxPhoto: CGSize(width: 8064, height: 6048)) : nil)
        }
    }

    /// Zoom and bias show in the next photo's data, the point as a green dot in the picture; locks and light do nothing.
    func set(_ setting: CameraSetting, done: @escaping (CameraProblem?) -> Void) {
        guard running else { return done(.stopped) }
        switch setting {
        case let .point(p): point = p
        case let .bias(ev): bias = min(2, max(-2, ev))
        case let .zoom(factor):
            let step = ZoomStep.toward(factor, measuring: measuring, plain: 1...10, depthAt: { $0 == 1 || !self.lidarAt1xOnly },
                                       mayMeasure: lidar != nil && !offByHand && lens.kind == "wide")
            // As strict as a phone: with depth on, no zoom but those with depth
            switch step {
            case let .stay(z): zoom = measuring && lidarAt1xOnly ? 1 : z
            case let .toPlain(z): (measuring, zoom) = (false, z)
            case let .toLidar(z): (measuring, zoom) = (true, z)
            }
        case .focusLocked, .exposureLocked, .torch: break
        }
        done(nil)
    }

    func stop(done: @escaping () -> Void) {
        DispatchQueue.main.async {
            self.running = false
            self.picture.contents = nil
            done()
        }
    }

    private func turned() {
        guard running, upright != shownUpright else { return }
        shownUpright = upright
        onEvent?("size", size)
    }

    private func tick() {
        guard running else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        picture.frame = previewLayer.bounds
        picture.contents = Self.draw(CGSize(width: size.width / 8, height: size.height / 8), at: CACurrentMediaTime(), dot: point)
        CATransaction.commit()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.tick() }
    }

    func frame(maxSide: CGFloat, done: @escaping (CameraFrame?) -> Void) {
        DispatchQueue.main.async {
            guard self.running else { return done(nil) }
            let k = maxSide / 4032
            let image = Self.draw(CGSize(width: (self.size.width * k).rounded(), height: (self.size.height * k).rounded()), at: CACurrentMediaTime(), dot: self.point)
            done(UIImage(cgImage: image).jpegData(compressionQuality: 0.8).map { CameraFrame(width: image.width, height: image.height, jpeg: $0) })
        }
    }

    /// Its top edge is red and its left edge blue, so a wrong turn shows. A box with sharp stripes moves across.
    private static func draw(_ size: CGSize, at time: Double, grain: Bool = false, dot: CGPoint? = nil) -> CGImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        format.preferredRange = .standard
        return UIGraphicsImageRenderer(size: size, format: format).image { c in
            let w = size.width, h = size.height, edge = min(w, h) / 20
            UIColor(white: 0.82, alpha: 1).setFill()
            c.fill(CGRect(origin: .zero, size: size))
            if grain { // so the file is about as large as a detailed photo's
                var seed: UInt32 = 1
                for y in stride(from: 0, to: h, by: 12) {
                    for x in stride(from: 0, to: w, by: 12) {
                        seed = seed &* 1_664_525 &+ 1_013_904_223
                        UIColor(white: 0.62 + CGFloat(seed >> 24) / 1000, alpha: 1).setFill()
                        c.fill(CGRect(x: x, y: y, width: 12, height: 12))
                    }
                }
            }
            UIColor.systemRed.setFill()
            c.fill(CGRect(x: 0, y: 0, width: w, height: edge))
            UIColor.systemBlue.setFill()
            c.fill(CGRect(x: 0, y: 0, width: edge, height: h))
            let box = CGRect(x: w * (0.3 + 0.08 * sin(time)), y: h * 0.35, width: w * 0.4, height: h * 0.3)
            for i in 0..<16 {
                UIColor(white: i % 2 == 0 ? 0.1 : 0.95, alpha: 1).setFill()
                c.fill(CGRect(x: box.minX + box.width * CGFloat(i) / 16, y: box.minY, width: box.width / 16, height: box.height))
            }
            if let dot {
                UIColor.systemGreen.setFill()
                c.cgContext.fillEllipse(in: CGRect(x: w * dot.x - edge / 2, y: h * dot.y - edge / 2, width: edge, height: edge))
            }
        }.cgImage!
    }

    // MARK: - Photo

    func capture(within limit: CGSize?, box: CGRect?, done: @escaping (Result<RawPhoto, CameraProblem>) -> Void) {
        DispatchQueue.main.async {
            guard self.running else { return done(.failure(.stopped)) }
            let upright = self.shownUpright, time = CACurrentMediaTime(), lens = self.lens, bias = self.bias, zoom = self.zoom, point = self.point
            let lidar = self.measuring, metres = self.metres(in: box)
            let depth = self.map.map { PhotoDepth(map: $0, withPhoto: false, ageMs: 20, turn: upright ? .right : .up, zoom: zoom) }
            DispatchQueue.global(qos: .userInitiated).async {
                guard let jpeg = Self.photo(upright: upright, at: time) else { return done(.failure(.unavailable)) }
                done(.success(RawPhoto(jpeg: jpeg, lens: lens.label, iso: 64, durationMs: 8, exposureBias: bias, zoom: zoom,
                                       lensKind: lens.kind, focusPosition: 0.5, minFocusM: lens.minFocusM,
                                       zoomNative: zoom == 1 || (zoom == 2 && lens.kind == "wide"), lidar: lidar, distanceM: metres,
                                       depth: depth, noDepth: depth == nil ? "lens" : nil, tookMs: (CACurrentMediaTime() - time) * 1000, turned: upright ? 90 : 0,
                                       whiteGains: [2, 1, 1.5], exposureOffset: -0.25,
                                       meterPoint: point ?? CGPoint(x: 0.5, y: 0.5))))
            }
        }
    }

    /// 48 megapixels, stored sideways with a turn mark when upright, as an iPhone does.
    static func photo(upright: Bool, at time: Double) -> Data? {
        let shown = upright ? CGSize(width: 6048, height: 8064) : CGSize(width: 8064, height: 6048)
        var image = draw(shown, at: time, grain: true)
        if upright {
            guard let c = CGContext(data: nil, width: 8064, height: 6048, bitsPerComponent: 8, bytesPerRow: 0,
                                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
            // Turned a quarter to the left, which orientation 6 (a quarter to the right) undoes
            c.translateBy(x: 8064, y: 0)
            c.rotate(by: .pi / 2)
            c.draw(image, in: CGRect(origin: .zero, size: shown))
            guard let turned = c.makeImage() else { return nil }
            image = turned
        }
        return PlantedPlace.jpeg(image, orientation: upright ? 6 : 1)
    }
}
#endif
