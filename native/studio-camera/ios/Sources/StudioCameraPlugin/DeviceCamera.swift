// The iPhone's back camera. Written from Apple's AVFoundation documentation and headers only.

import AVFoundation
import CoreImage
import UIKit

final class DeviceCamera: NSObject, CameraEngine {
    var onEvent: ((String, CGSize?) -> Void)?
    var previewLayer: CALayer { preview }

    /// The server takes photos up to 50 megapixels.
    private static let maxPixels = 50_000_000
    /// iPhones offer ±8, but the page moves through the whole range in one drag.
    private static let bias = -2.0...2.0
    /// Beyond this a photo is mostly made up.
    private static let maxZoom = 10.0
    private static let lensTypes: [AVCaptureDevice.DeviceType] = [.builtInUltraWideCamera, .builtInWideAngleCamera, .builtInTelephotoCamera]

    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "studio-camera.session") // the session and the device
    private let frameQueue = DispatchQueue(label: "studio-camera.frames") // the newest frame
    private let photoOutput = AVCapturePhotoOutput()
    private let videoOutput = AVCaptureVideoDataOutput()
    private let depthOutput = AVCaptureDepthDataOutput()
    private let depthQueue = DispatchQueue(label: "studio-camera.depth") // the newest distance
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
    private let imaging = CIContext()
    private var input: AVCaptureDeviceInput? // queue
    private var takes: [Int64: Take] = [:] // queue
    private var turned: CGFloat = 90 // queue: the newest angle, for the connections a new camera brings
    private var focusAsked = 0 // queue: counts what was asked of the focus, so a lock still waiting gives way
    private var measuring = false // queue: LiDAR's camera is the input, and its depth comes in
    private var live: (depth: AVDepthData, at: CMTime, came: CFTimeInterval)? // depthQueue: the newest map
    private var offByHand = false // queue: the seller switched LiDAR off, so it doesn't come back by itself
    private let guarding = LidarGuard()
    private let withPhoto = DepthWithPhoto()
    private var newest: CVPixelBuffer? // frameQueue
    private var asked = 0 // main: counts starts and stops, so only the newest one decides
    private var rotation: AVCaptureDevice.RotationCoordinator? // main
    private var watchingRotation: NSKeyValueObservation? // main
    private var observers: [NSObjectProtocol] = []

    override init() {
        super.init()
        preview.videoGravity = .resizeAspect
        let on = { [weak self, session] (name: Notification.Name, event: String) in
            NotificationCenter.default.addObserver(forName: name, object: session, queue: .main) { _ in self?.onEvent?(event, nil) }
        }
        observers = [
            on(AVCaptureSession.wasInterruptedNotification, "interrupted"),
            on(AVCaptureSession.interruptionEndedNotification, "resumed"),
            on(AVCaptureSession.runtimeErrorNotification, "ended"),
        ]
    }

    deinit { observers.forEach(NotificationCenter.default.removeObserver) }

    // MARK: - Start and stop

    func start(lens: String?, done: @escaping (Result<CameraStart, CameraProblem>) -> Void) {
        asked += 1
        let mine = asked
        let fail = { (problem: CameraProblem) in
            DispatchQueue.main.async { done(.failure(self.asked == mine ? problem : .stopped)) }
        }
        AVCaptureDevice.requestAccess(for: .video) { allowed in
            guard allowed else { return fail(.denied) }
            // Through main, as stop() is: whichever was asked for last also reaches the camera last
            DispatchQueue.main.async {
                guard self.asked == mine else { return fail(.stopped) }
                self.queue.async {
                    guard let plain = Self.device(lens) else { return fail(lens == nil ? .unavailable : .lens) }
                    self.offByHand = false
                    var device = plain
                    if let lidar = self.lidarInstead(of: plain, zoom: 1), (try? self.configure(lidar, depth: true)) != nil,
                       (try? self.prepare(lidar, bias: 0, torch: false)) != nil {
                        device = lidar
                    } else {
                        self.guarding.gaveUp()
                        do {
                            try self.configure(plain)
                            try self.prepare(plain, bias: 0, torch: false)
                        } catch { return fail(lens == nil ? .unavailable : .lens) }
                    }
                    self.session.startRunning()
                    guard self.session.isRunning else { return fail(.unavailable) }
                    let sensor = device.activeFormat.formatDescription.dimensions
                    DispatchQueue.main.async {
                        guard self.asked == mine else { return fail(.stopped) }
                        self.follow(device, sensor)
                        done(.success(CameraStart(size: Self.shown(sensor, self.angle), lens: device.localizedName)))
                    }
                }
            }
        }
    }

    func stop(done: @escaping () -> Void) {
        asked += 1
        watchingRotation = nil
        rotation = nil
        queue.async {
            self.focusAsked += 1
            if let device = self.input?.device, device.hasTorch, device.torchMode != .off, (try? device.lockForConfiguration()) != nil {
                device.torchMode = .off
                device.unlockForConfiguration()
            }
            self.session.stopRunning()
            self.guarding.gaveUp()
            self.depthQueue.async { self.live = nil }
            self.frameQueue.async { self.newest = nil }
            done()
        }
    }

    /// The plain wide lens unless another is asked for: the ones that switch by themselves hunt on close-ups.
    private static func device(_ id: String?) -> AVCaptureDevice? {
        guard let id else { return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) }
        return backLenses.first { $0.uniqueID == id }
    }

    private static var backLenses: [AVCaptureDevice] {
        AVCaptureDevice.DiscoverySession(deviceTypes: lensTypes, mediaType: .video, position: .back).devices
    }

    /// `depth` only with the LiDAR camera.
    private func configure(_ device: AVCaptureDevice, depth: Bool = false, zoom: CGFloat = 1) throws {
        let new = try AVCaptureDeviceInput(device: device) // before the old one goes
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        if session.outputs.contains(depthOutput) { session.removeOutput(depthOutput) }
        measuring = false
        guarding.gaveUp()
        depthQueue.async { self.live = nil } // another camera's
        session.sessionPreset = .photo
        let old = input
        if let old { session.removeInput(old) }
        guard session.canAddInput(new) else {
            if let old, session.canAddInput(old) { session.addInput(old) }
            throw CameraProblem.lens
        }
        session.addInput(new)
        input = new
        for output in [photoOutput, videoOutput] as [AVCaptureOutput] where !session.outputs.contains(output) {
            guard session.canAddOutput(output) else { throw CameraProblem.unavailable }
            session.addOutput(output)
        }
        photoOutput.maxPhotoQualityPrioritization = .quality
        videoOutput.alwaysDiscardsLateVideoFrames = true
        videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
        videoOutput.setSampleBufferDelegate(self, queue: frameQueue)
        if depth { try addDepth(device, zoom) }
        // New connections start unturned, and a photo already asked for comes before main can turn them
        for connection in [videoOutput.connection(with: .video), photoOutput.connection(with: .video)] {
            if let connection, connection.isVideoRotationAngleSupported(turned) { connection.videoRotationAngle = turned }
        }
    }

    /// After configure's commit: before it the device can still have its earlier format. iOS keeps zoom, bias and
    /// points with each lens, also from an earlier time, so all of them are set.
    private func prepare(_ device: AVCaptureDevice, bias: Float, torch: Bool, zoom: CGFloat = 1) throws {
        focusAsked += 1
        try device.lockForConfiguration()
        defer { device.unlockForConfiguration() }
        // Known only after the commit, and before the photo's size: iOS sets up its photo path for it
        let depth = measuring && photoOutput.isDepthDataDeliverySupported
            && withPhoto.keepsSize(zoom: Double(zoom), asked: Self.pixels(Self.photoSize(device.activeFormat.supportedMaxPhotoDimensions, within: nil))) != false
        if photoOutput.isDepthDataDeliveryEnabled != depth { photoOutput.isDepthDataDeliveryEnabled = depth }
        if let largest = Self.photoSize(device.activeFormat.supportedMaxPhotoDimensions, within: nil) { photoOutput.maxPhotoDimensions = largest }
        device.videoZoomFactor = min(device.maxAvailableVideoZoomFactor, max(zoom, device.minAvailableVideoZoomFactor))
        Self.follow(CGPoint(x: 0.5, y: 0.5), device)
        device.setExposureTargetBias(min(device.maxExposureTargetBias, max(device.minExposureTargetBias, bias)))
        if torch, device.hasTorch, device.isTorchAvailable, device.isTorchModeSupported(.on) { device.torchMode = .on }
        if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) { device.whiteBalanceMode = .continuousAutoWhiteBalance }
    }

    /// Focus and exposure at a point of the sensor, following what's there. The device must be locked for changes.
    private static func follow(_ point: CGPoint, _ device: AVCaptureDevice) {
        // The point first: only setting the mode after it makes the camera look there
        if device.isFocusPointOfInterestSupported { device.focusPointOfInterest = point }
        if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
        if device.isExposurePointOfInterestSupported { device.exposurePointOfInterest = point }
        if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
    }

    // MARK: - Lenses

    func select(lens: String, done: @escaping (Result<CameraStart, CameraProblem>) -> Void) {
        let mine = asked
        queue.async {
            guard let device = Self.device(lens) else { return DispatchQueue.main.async { done(.failure(.lens)) } }
            // Measuring, the main lens runs as LiDAR's camera
            if self.measuring, device.deviceType == .builtInWideAngleCamera { return self.swap(mine, to: self.input?.device ?? device, done: done) }
            let lidar = self.lidarInstead(of: device, zoom: 1)
            self.swap(mine, to: lidar ?? device, depth: lidar != nil, done: done)
        }
    }

    /// On the queue. Another camera in the running session; if that fails, the old one goes on.
    private func swap(_ mine: Int, to device: AVCaptureDevice, depth: Bool = false, zoom: CGFloat = 1,
                      done: @escaping (Result<CameraStart, CameraProblem>) -> Void) {
        let answer = { (device: AVCaptureDevice, problem: CameraProblem?) in
            let sensor = device.activeFormat.formatDescription.dimensions
            DispatchQueue.main.async {
                guard self.asked == mine else { return done(.failure(.stopped)) }
                self.follow(device, sensor)
                done(problem.map { .failure($0) } ?? .success(CameraStart(size: Self.shown(sensor, self.angle), lens: device.localizedName)))
            }
        }
        let fail = { (problem: CameraProblem) in DispatchQueue.main.async { done(.failure(problem)) } }
        guard session.isRunning, let old = input?.device else { return fail(.stopped) }
        guard takes.isEmpty else { return fail(.busy) } // a change of camera would lose the photo being taken
        guard device != old else { return answer(old, nil) }
        let bias = old.exposureTargetBias, torch = old.hasTorch && old.torchMode == .on
        let was = (depth: measuring, zoom: old.videoZoomFactor)
        do {
            try configure(device, depth: depth, zoom: zoom)
            try prepare(device, bias: bias, torch: torch, zoom: zoom)
            answer(device, nil)
        } catch {
            try? configure(old, depth: was.depth, zoom: was.zoom)
            try? prepare(old, bias: bias, torch: torch, zoom: was.zoom)
            answer(old, error as? CameraProblem ?? .lens)
        }
    }

    // MARK: - Distance (LiDAR)

    /// Older than this, a distance says nothing about now.
    private static let fresh = 0.5
    /// The oldest live map that still goes with a photo, in milliseconds.
    private static let oldest = 1000.0

    private static var lidar: AVCaptureDevice? { AVCaptureDevice.default(.builtInLiDARDepthCamera, for: .video, position: .back) }

    /// On the queue. LiDAR's camera in place of the main lens, where it gives depth at this zoom and nothing speaks against it.
    private func lidarInstead(of device: AVCaptureDevice, zoom: CGFloat) -> AVCaptureDevice? {
        guard !guarding.skips, !offByHand, Self.kind(device) == "wide", let lidar = Self.lidar, Self.depthFormat(lidar, zoom) != nil else { return nil }
        return lidar
    }

    func measure(_ on: Bool, done: @escaping (Result<CameraStart, CameraProblem>) -> Void) {
        let mine = asked
        queue.async {
            let fail = { (problem: CameraProblem) in DispatchQueue.main.async { done(.failure(problem)) } }
            guard let old = self.input?.device else { return fail(.stopped) }
            guard on != self.measuring else { return self.swap(mine, to: old, done: done) }
            guard Self.kind(old) == "wide", let device = on ? Self.lidar : Self.device(nil) else { return fail(.unsupported) }
            self.offByHand = !on
            self.swap(mine, to: device, depth: on, zoom: old.videoZoomFactor, done: done)
        }
    }

    func distance(box: CGRect?, done: @escaping (CameraDistance) -> Void) {
        queue.async {
            guard self.session.isRunning, let device = self.input?.device else { return done(CameraDistance()) }
            done(CameraDistance(available: Self.kind(device) == "wide" && Self.lidar != nil, on: self.measuring,
                                failed: self.guarding.skips, metres: self.measured(in: box), zoom: Double(device.videoZoomFactor),
                                minFocusM: Self.minFocusM(device)))
        }
    }

    /// On the queue.
    private func measured(in box: CGRect?) -> Double? {
        guard measuring, let live = depthQueue.sync(execute: { live }), CACurrentMediaTime() - live.came < Self.fresh,
              let map = DepthMap(live.depth, turn: Self.turn(turned)) else { return nil }
        return box.map(map.distance(in:)) ?? map.middle
    }

    /// The sensor lies sideways: how its picture is turned at this angle, in EXIF's words.
    private static func turn(_ angle: CGFloat) -> CGImagePropertyOrientation {
        switch (Int(angle.rounded()) % 360 + 360) % 360 {
        case 90: .right
        case 180: .down
        case 270: .left
        default: .up
        }
    }

    /// iOS stops the app for a zoom that the format doesn't allow with depth, so it's asked first. Where others are
    /// allowed, depth only pauses there.
    private static func depthAllows(_ format: AVCaptureDevice.Format, _ zoom: CGFloat) -> Bool {
        guard #available(iOS 17.2, *) else { return false }
        return format.zoomFactorsOutsideOfVideoZoomRangesForDepthDeliverySupported
            || format.supportedVideoZoomRangesForDepthDataDelivery.contains { $0.contains(zoom) }
    }

    /// The largest photos that come with depth, then the smallest live picture.
    private static func depthFormat(_ device: AVCaptureDevice, _ zoom: CGFloat) -> AVCaptureDevice.Format? {
        let score = { (f: AVCaptureDevice.Format) -> (Int, Int, Int) in
            let photo = Self.photoSize(f.supportedMaxPhotoDimensions, within: nil)
            return (photo.map { Int($0.width) * Int($0.height) } ?? 0, f.isHighestPhotoQualitySupported ? 1 : 0, -Int(f.formatDescription.dimensions.width))
        }
        return device.formats.filter { f in
            let d = f.formatDescription.dimensions
            return d.width >= 1400 && d.width * 3 == d.height * 4 && f.formatDescription.mediaSubType.rawValue == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
                && !f.supportedDepthDataFormats.isEmpty && !f.unsupportedCaptureOutputClasses.contains { $0 == AVCaptureDepthDataOutput.self }
                && zoom <= f.videoMaxZoomFactor && Self.depthAllows(f, zoom)
        }.max { score($0) < score($1) }
    }

    private func addDepth(_ device: AVCaptureDevice, _ zoom: CGFloat) throws {
        guard let format = Self.depthFormat(device, zoom), session.canAddOutput(depthOutput) else { throw CameraProblem.unsupported }
        guarding.starting()
        try device.lockForConfiguration()
        device.activeFormat = format
        device.activeDepthDataFormat = format.supportedDepthDataFormats.max { $0.formatDescription.dimensions.width < $1.formatDescription.dimensions.width }
        device.videoZoomFactor = zoom // before depth is on
        device.unlockForConfiguration()
        session.addOutput(depthOutput)
        depthOutput.isFilteringEnabled = false // it would fill holes with guesses
        depthOutput.alwaysDiscardsLateDepthData = true
        depthOutput.setDelegate(self, callbackQueue: depthQueue)
        measuring = true
    }

    private static func kind(_ d: AVCaptureDevice) -> String {
        d.deviceType == .builtInUltraWideCamera ? "ultraWide" : d.deviceType == .builtInTelephotoCamera ? "telephoto" : "wide"
    }

    /// iOS gives millimetres, -1 when it doesn't know.
    private static func minFocusM(_ d: AVCaptureDevice) -> Double? {
        d.minimumFocusDistance > 0 ? Double(d.minimumFocusDistance) / 1000 : nil
    }

    func lenses(done: @escaping (CameraLenses) -> Void) {
        queue.async {
            let zooms = Self.zooms()
            let all = Self.backLenses.map { d in
                CameraLens(id: d.uniqueID, label: d.localizedName, kind: Self.kind(d),
                           zoom: d.deviceType == .builtInWideAngleCamera ? 1 : zooms[d.uniqueID], minFocusM: Self.minFocusM(d))
            }
            let now = self.input?.device
            done(CameraLenses(all: all, current: self.measuring ? Self.device(nil)?.uniqueID : now?.uniqueID, zoom: (now?.videoZoomFactor).map(Double.init),
                              nativeZooms: now?.activeFormat.secondaryNativeResolutionZoomFactors.map(Double.init) ?? [],
                              main: Self.device(nil)?.uniqueID))
        }
    }

    /// Each lens against the main one. iOS says it only through the cameras that switch by themselves: the zoom at
    /// which each of their lenses takes over, from the widest on.
    private static func zooms() -> [String: Double] {
        var found: [String: Double] = [:]
        for type in [.builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera] as [AVCaptureDevice.DeviceType] {
            guard let camera = AVCaptureDevice.default(type, for: .video, position: .back) else { continue }
            let steps = zip(camera.constituentDevices, [1] + camera.virtualDeviceSwitchOverVideoZoomFactors.map(\.doubleValue))
            guard let main = steps.first(where: { $0.0.deviceType == .builtInWideAngleCamera })?.1 else { continue }
            for (lens, zoom) in steps where found[lens.uniqueID] == nil { found[lens.uniqueID] = zoom / main }
        }
        return found
    }

    // MARK: - Focus, exposure, zoom, light

    func abilities(done: @escaping (CameraAbilities?) -> Void) {
        queue.async {
            guard self.session.isRunning, let d = self.input?.device else { return done(nil) }
            var can = CameraAbilities()
            can.focusModes = [(.locked, "manual"), (.autoFocus, "single-shot"), (.continuousAutoFocus, "continuous")]
                .filter { (mode: AVCaptureDevice.FocusMode, _: String) in d.isFocusModeSupported(mode) }.map(\.1)
            can.exposureModes = [(.locked, "manual"), (.autoExpose, "single-shot"), (.continuousAutoExposure, "continuous")]
                .filter { (mode: AVCaptureDevice.ExposureMode, _: String) in d.isExposureModeSupported(mode) }.map(\.1)
            can.point = d.isFocusPointOfInterestSupported || d.isExposurePointOfInterestSupported
            can.bias = Self.biasRange(d)
            can.zoom = self.plainRange(d)
            can.torch = d.hasTorch && d.isTorchAvailable && d.isTorchModeSupported(.on)
            let most = self.photoOutput.maxPhotoDimensions
            can.maxPhoto = CGSize(width: Int(most.width), height: Int(most.height))
            done(can)
        }
    }

    private static func biasRange(_ d: AVCaptureDevice) -> ClosedRange<Double> {
        bias.clamped(to: Double(d.minExposureTargetBias)...Double(d.maxExposureTargetBias))
    }

    /// What the seller can have: with depth on, the plain main camera's range.
    private func plainRange(_ d: AVCaptureDevice) -> ClosedRange<Double> {
        measuring ? Self.device(nil).map(Self.zoomRange) ?? Self.zoomRange(d) : Self.zoomRange(d)
    }

    private static func zoomRange(_ d: AVCaptureDevice) -> ClosedRange<Double> {
        let least = max(1, Double(d.minAvailableVideoZoomFactor))
        return least...max(least, min(maxZoom, Double(d.maxAvailableVideoZoomFactor)))
    }

    func set(_ setting: CameraSetting, done: @escaping (CameraProblem?) -> Void) {
        // Asked of the preview here on main: it knows the turn, the box and the lens
        let mine = asked
        var point = CGPoint.zero
        if case let .point(shown) = setting {
            guard preview.connection != nil else { return done(.stopped) }
            point = preview.captureDevicePointConverted(fromLayerPoint: CGPoint(x: shown.x * preview.bounds.width, y: shown.y * preview.bounds.height))
            point = CGPoint(x: min(1, max(0, point.x)), y: min(1, max(0, point.y)))
        }
        queue.async {
            guard self.session.isRunning, let device = self.input?.device else { return done(.stopped) }
            switch setting {
            case .point, .focusLocked: self.focusAsked += 1
            default: break
            }
            if case let .zoom(asked) = setting { return self.zoom(to: asked, device, mine, done: done) }
            if case .focusLocked(true) = setting { return self.lockFocus(device, self.focusAsked, tries: 40, done: done) }
            done(self.change(device) {
                switch setting {
                case .point:
                    guard device.isFocusPointOfInterestSupported || device.isExposurePointOfInterestSupported else { return .unsupported }
                    Self.follow(point, device)
                case .focusLocked:
                    guard device.isFocusModeSupported(.continuousAutoFocus) else { return .unsupported }
                    device.focusMode = .continuousAutoFocus
                case let .exposureLocked(on):
                    let mode: AVCaptureDevice.ExposureMode = on ? .locked : .continuousAutoExposure
                    guard device.isExposureModeSupported(mode) else { return .unsupported }
                    device.exposureMode = mode
                case let .bias(ev):
                    let range = Self.biasRange(device)
                    device.setExposureTargetBias(Float(min(range.upperBound, max(range.lowerBound, ev))))
                case .zoom: return .unsupported // done above
                case let .torch(on):
                    guard device.hasTorch, device.isTorchModeSupported(on ? .on : .off) else { return .unsupported }
                    guard !on || device.isTorchAvailable else { return .unavailable } // iOS turns it off when it's too hot
                    device.torchMode = on ? .on : .off
                }
                return nil
            })
        }
    }

    /// On the queue. Changes to the plain camera where LiDAR's has no depth, and back. Says no when the zoom didn't come.
    private func zoom(to wish: Double, _ device: AVCaptureDevice, _ mine: Int, done: @escaping (CameraProblem?) -> Void) {
        // While a photo is being taken a zoom without depth goes on without it
        let step = ZoomStep.toward(wish, measuring: measuring, plain: plainRange(device), depthAt: { zoom in
            self.measuring ? Self.depthAllows(device.activeFormat, CGFloat(zoom)) : Self.lidar.map { Self.depthFormat($0, CGFloat(zoom)) != nil } ?? false
        }, mayMeasure: takes.isEmpty && !guarding.skips && !offByHand && Self.kind(device) == "wide")
        let came = { (zoom: Double) -> CameraProblem? in
            guard let now = self.input?.device else { return .stopped }
            return abs(Double(now.videoZoomFactor) - zoom) < 0.01 ? nil : .unsupported
        }
        let changed = { (zoom: Double) in
            { (result: Result<CameraStart, CameraProblem>) in
                if case let .failure(problem) = result { return done(problem) }
                self.queue.async { done(came(zoom)) }
            }
        }
        switch step {
        case let .toPlain(zoom):
            guard let plain = Self.device(nil) else { return done(.unsupported) }
            swap(mine, to: plain, zoom: CGFloat(zoom), done: changed(zoom))
        case let .toLidar(zoom):
            guard let lidar = Self.lidar else { return done(.unsupported) }
            swap(mine, to: lidar, depth: true, zoom: CGFloat(zoom), done: changed(zoom))
        case let .stay(zoom):
            done(change(device) {
                // iOS stops the app for a zoom over the format's own
                guard zoom <= Double(device.activeFormat.videoMaxZoomFactor) else { return .unsupported }
                device.videoZoomFactor = CGFloat(zoom)
                return came(zoom)
            })
        }
    }

    /// Only once the focus has found its place: locked on the way there, every photo would be blurred. Gives up after
    /// 2 seconds, and the focus goes on by itself.
    private func lockFocus(_ device: AVCaptureDevice, _ mine: Int, tries: Int, done: @escaping (CameraProblem?) -> Void) {
        guard focusAsked == mine else { return done(.stopped) }
        guard device.isFocusModeSupported(.locked) else { return done(.unsupported) }
        guard device.isAdjustingFocus else {
            return done(change(device) {
                device.focusMode = .locked
                return nil
            })
        }
        guard tries > 0 else { return done(.busy) }
        queue.asyncAfter(deadline: .now() + 0.05) { self.lockFocus(device, mine, tries: tries - 1, done: done) }
    }

    private func change(_ device: AVCaptureDevice, _ make: () -> CameraProblem?) -> CameraProblem? {
        guard (try? device.lockForConfiguration()) != nil else { return .busy }
        defer { device.unlockForConfiguration() }
        return make()
    }

    // MARK: - Turning (main queue)

    private var angle: CGFloat { rotation?.videoRotationAngleForHorizonLevelPreview ?? 90 }

    private func follow(_ device: AVCaptureDevice, _ sensor: CMVideoDimensions) {
        let rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: preview)
        self.rotation = rotation
        turn(to: angle)
        watchingRotation = rotation.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async {
                guard let self, self.rotation === rotation else { return }
                self.turn(to: self.angle)
                self.onEvent?("size", Self.shown(sensor, self.angle))
            }
        }
    }

    /// Preview, live frames and photos all turn alike, so the photo is what the seller saw on the screen, also with
    /// the phone's rotation lock on.
    private func turn(to angle: CGFloat) {
        queue.async { self.turned = angle }
        for connection in [preview.connection, videoOutput.connection(with: .video), photoOutput.connection(with: .video)] {
            if let connection, connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
        }
    }

    private static func shown(_ sensor: CMVideoDimensions, _ angle: CGFloat) -> CGSize {
        let sideways = Int(angle) % 180 != 0
        return CGSize(width: Int(sideways ? sensor.height : sensor.width), height: Int(sideways ? sensor.width : sensor.height))
    }

    // MARK: - Photo

    /// iOS takes only sizes from the format's own list and stops the app for any other: the largest that fits, or
    /// the smallest when none does.
    static func photoSize(_ offered: [CMVideoDimensions], within limit: CGSize?) -> CMVideoDimensions? {
        let pixels = { (d: CMVideoDimensions) in Int(d.width) * Int(d.height) }
        let sorted = offered.filter { pixels($0) <= maxPixels }.sorted { pixels($0) < pixels($1) }
        guard let limit else { return sorted.last }
        let long = max(limit.width, limit.height), short = min(limit.width, limit.height)
        return sorted.last { CGFloat(max($0.width, $0.height)) <= long && CGFloat(min($0.width, $0.height)) <= short } ?? sorted.first
    }

    private static func pixels(_ d: CMVideoDimensions?) -> Int { d.map { Int($0.width) * Int($0.height) } ?? 0 }

    func capture(within limit: CGSize?, box: CGRect?, done: @escaping (Result<RawPhoto, CameraProblem>) -> Void) {
        queue.async { self.shoot(within: limit, box: box, smaller: nil, done: done) }
    }

    /// On the queue. `smaller`: the same photo taken with its map, which came out smaller than asked for. This one is
    /// without: if it isn't larger, the map wasn't the reason. Only once per zoom (DepthWithPhoto).
    private func shoot(within limit: CGSize?, box: CGRect?, smaller: (photo: RawPhoto, pixels: Int)?, done: @escaping (Result<RawPhoto, CameraProblem>) -> Void) {
        do {
            // The earlier photo rather than none
            let done = { (result: Result<RawPhoto, CameraProblem>) in
                if case .failure = result, let smaller { done(.success(smaller.photo)) } else { done(result) }
            }
            // Without a live connection (a call, another app has the camera) iOS stops the app instead of refusing
            guard self.session.isRunning, !self.session.isInterrupted, let device = self.input?.device,
                  let connection = self.photoOutput.connection(with: .video), connection.isEnabled, connection.isActive
            else { return done(.failure(.stopped)) }
            guard self.photoOutput.availablePhotoCodecTypes.contains(.jpeg) else { return done(.failure(.unsupported)) }
            let settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
            settings.photoQualityPrioritization = .quality
            let most = self.photoOutput.maxPhotoDimensions
            let offered = device.activeFormat.supportedMaxPhotoDimensions.filter { $0.width <= most.width && $0.height <= most.height }
            if let size = Self.photoSize(offered, within: limit) { settings.maxPhotoDimensions = size }
            let id = settings.uniqueID
            let zoom = Double(device.videoZoomFactor), focus = Double(device.lensPosition) // at the shutter, not when it's done
            let zoomNative = zoom == 1 || device.activeFormat.secondaryNativeResolutionZoomFactors.contains { abs(Double($0) - zoom) < 0.01 }
            let focusing = device.isAdjustingFocus, lidar = self.measuring, metres = self.measured(in: box)
            // The map with the photo is finer, but the photo's size comes first; a hot phone is spared the work
            let asked = Self.pixels(settings.maxPhotoDimensions), known = self.withPhoto.keepsSize(zoom: zoom, asked: asked)
            let along = lidar && smaller == nil && self.photoOutput.isDepthDataDeliveryEnabled && known != false
                && ![.serious, .critical].contains(ProcessInfo.processInfo.thermalState)
            if along {
                settings.isDepthDataDeliveryEnabled = true
                settings.embedsDepthDataInPhoto = false
                settings.isDepthDataFiltered = false // it would fill holes with guesses
            }
            let live = lidar ? self.depthQueue.sync { self.live } : nil, began = CACurrentMediaTime()
            let without = lidar ? nil : self.guarding.skips ? "skipped" : self.offByHand ? "off" : "lens"
            let turned = Double(connection.videoRotationAngle), torch = device.isTorchActive, white = device.deviceWhiteBalanceGains
            let offset = Double(device.exposureTargetOffset)
            let metered = device.isExposurePointOfInterestSupported ? device.exposurePointOfInterest : nil
            let take = Take { result in
                let took = (CACurrentMediaTime() - began) * 1000
                defer { self.queue.async { self.takes[id] = nil } }
                guard case let .success(photo) = result, let jpeg = photo.fileDataRepresentation() else { return done(.failure(.unavailable)) }
                let exif = photo.metadata[kCGImagePropertyExifDictionary as String] as? [String: Any] ?? [:]
                let (depth, noDepth) = without.map { (nil, $0) } ?? Self.depth(of: photo, jpeg, live: live, zoom: zoom)
                let raw = RawPhoto(
                    jpeg: jpeg, lens: device.localizedName,
                    iso: (exif[kCGImagePropertyExifISOSpeedRatings as String] as? [NSNumber])?.first?.doubleValue,
                    durationMs: (exif[kCGImagePropertyExifExposureTime as String] as? NSNumber).map { $0.doubleValue * 1000 },
                    exposureBias: (exif[kCGImagePropertyExifExposureBiasValue as String] as? NSNumber)?.doubleValue,
                    zoom: zoom, lensKind: Self.kind(device), focusPosition: focus, minFocusM: Self.minFocusM(device),
                    zoomNative: zoomNative, focusing: focusing, lidar: lidar, distanceM: metres,
                    depth: depth, noDepth: noDepth, tookMs: took, turned: turned, torch: torch, whiteGains: [white.redGain, white.greenGain, white.blueGain].map(Double.init),
                    exposureOffset: offset.isFinite ? offset : nil, meterPoint: metered)
                let pixels = PhotoPrivacy.shownSize(of: jpeg).map { $0.width * $0.height } ?? 0
                if let smaller {
                    self.withPhoto.note(pixels <= smaller.pixels, zoom: zoom, asked: asked)
                    return done(.success(pixels > smaller.pixels ? raw : smaller.photo))
                }
                if along, known == nil {
                    if pixels < asked { return self.queue.async { self.shoot(within: limit, box: box, smaller: (raw, pixels), done: done) } }
                    self.withPhoto.note(true, zoom: zoom, asked: asked)
                }
                done(.success(raw))
            }
            self.takes[id] = take
            self.photoOutput.capturePhoto(with: settings, delegate: take)
        }
    }

    /// The map that came with the photo, else the live one from the shutter, turned as the photo is; or why there is none.
    private static func depth(of photo: AVCapturePhoto, _ jpeg: Data, live: (depth: AVDepthData, at: CMTime, came: CFTimeInterval)?, zoom: Double) -> (PhotoDepth?, String?) {
        // From the file itself: what the server and the page go by
        guard let shown = PhotoPrivacy.shownSize(of: jpeg) else { return (nil, "shape") }
        let turn = (PhotoPrivacy.properties(of: jpeg)[kCGImagePropertyOrientation] as? NSNumber).flatMap { CGImagePropertyOrientation(rawValue: $0.uint32Value) } ?? .up
        if let own = photo.depthData, let map = DepthMap(own, turn: turn), map.fits(shown) {
            return (PhotoDepth(map: map, withPhoto: true, ageMs: 0, turn: turn, zoom: zoom), nil)
        }
        guard let live, let map = DepthMap(live.depth, turn: turn) else { return (nil, "none") }
        guard map.fits(shown) else { return (nil, "shape") }
        let age = (photo.timestamp - live.at).seconds * 1000
        guard age.isFinite, abs(age) <= oldest else { return (nil, "old") }
        return (PhotoDepth(map: map, withPhoto: false, ageMs: age, turn: turn, zoom: zoom), nil)
    }

    // MARK: - Small frames for the live checks

    func frame(maxSide: CGFloat, done: @escaping (CameraFrame?) -> Void) {
        frameQueue.async {
            guard let pixels = self.newest else { return done(nil) }
            let image = CIImage(cvPixelBuffer: pixels)
            // An averaging downscale (Lanczos): the checks' limits assume averaged frames, not grain read as detail
            let small = image.applyingFilter("CILanczosScaleTransform", parameters: [
                kCIInputScaleKey: min(1, maxSide / max(image.extent.width, image.extent.height)), kCIInputAspectRatioKey: 1,
            ])
            guard let picture = self.imaging.createCGImage(small, from: small.extent.integral),
                  let jpeg = UIImage(cgImage: picture).jpegData(compressionQuality: 0.8) else { return done(nil) }
            done(CameraFrame(width: picture.width, height: picture.height, jpeg: jpeg))
        }
    }
}

extension DeviceCamera: AVCaptureVideoDataOutputSampleBufferDelegate {
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        newest = CMSampleBufferGetImageBuffer(sampleBuffer)
    }
}

extension DeviceCamera: AVCaptureDepthDataOutputDelegate {
    func depthDataOutput(_ output: AVCaptureDepthDataOutput, didOutput depthData: AVDepthData, timestamp: CMTime, connection: AVCaptureConnection) {
        guarding.works()
        live = (depthData, timestamp, CACurrentMediaTime())
    }
}

/// One photo being taken. Answers once: with the photo, or when iOS says the capture is over without one.
private final class Take: NSObject, AVCapturePhotoCaptureDelegate {
    private var done: ((Result<AVCapturePhoto, Error>) -> Void)?

    init(done: @escaping (Result<AVCapturePhoto, Error>) -> Void) { self.done = done }

    private func finish(_ result: Result<AVCapturePhoto, Error>) {
        done?(result)
        done = nil
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        finish(error.map { .failure($0) } ?? .success(photo))
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings, error: Error?) {
        finish(.failure(error ?? CameraProblem.unavailable))
    }
}
