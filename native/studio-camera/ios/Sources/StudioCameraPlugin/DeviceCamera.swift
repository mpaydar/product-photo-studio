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
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
    private let imaging = CIContext()
    private var input: AVCaptureDeviceInput? // queue
    private var takes: [Int64: Take] = [:] // queue
    private var focusAsked = 0 // queue: counts what was asked of the focus, so a lock still waiting gives way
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
                    guard let device = Self.device(lens) else { return fail(lens == nil ? .unavailable : .lens) }
                    do {
                        try self.configure(device)
                        try self.prepare(device, bias: 0, torch: false)
                    } catch { return fail(lens == nil ? .unavailable : .lens) }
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

    private func configure(_ device: AVCaptureDevice) throws {
        let new = try AVCaptureDeviceInput(device: device) // before the old one goes
        session.beginConfiguration()
        defer { session.commitConfiguration() }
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
    }

    /// After configure's commit: before it the device can still have its earlier format. iOS keeps zoom, bias and
    /// points with each lens, also from an earlier time, so all of them are set.
    private func prepare(_ device: AVCaptureDevice, bias: Float, torch: Bool) throws {
        focusAsked += 1
        try device.lockForConfiguration()
        defer { device.unlockForConfiguration() }
        if let largest = Self.photoSize(device.activeFormat.supportedMaxPhotoDimensions, within: nil) { photoOutput.maxPhotoDimensions = largest }
        device.videoZoomFactor = max(1, device.minAvailableVideoZoomFactor)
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
            let answer = { (device: AVCaptureDevice, problem: CameraProblem?) in
                let sensor = device.activeFormat.formatDescription.dimensions
                DispatchQueue.main.async {
                    guard self.asked == mine else { return done(.failure(.stopped)) }
                    self.follow(device, sensor)
                    done(problem.map { .failure($0) } ?? .success(CameraStart(size: Self.shown(sensor, self.angle), lens: device.localizedName)))
                }
            }
            let fail = { (problem: CameraProblem) in DispatchQueue.main.async { done(.failure(problem)) } }
            guard self.session.isRunning, let old = self.input?.device else { return fail(.stopped) }
            guard self.takes.isEmpty else { return fail(.busy) } // a change of lens would lose the photo being taken
            guard let device = Self.device(lens) else { return fail(.lens) }
            guard device != old else { return answer(old, nil) }
            let bias = old.exposureTargetBias, torch = old.hasTorch && old.torchMode == .on
            do {
                try self.configure(device)
                try self.prepare(device, bias: bias, torch: torch)
                answer(device, nil)
            } catch {
                try? self.configure(old)
                try? self.prepare(old, bias: bias, torch: torch)
                answer(old, .lens)
            }
        }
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
            done(CameraLenses(all: all, current: now?.uniqueID, zoom: (now?.videoZoomFactor).map(Double.init),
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
            can.zoom = Self.zoomRange(d)
            can.torch = d.hasTorch && d.isTorchAvailable && d.isTorchModeSupported(.on)
            let most = self.photoOutput.maxPhotoDimensions
            can.maxPhoto = CGSize(width: Int(most.width), height: Int(most.height))
            done(can)
        }
    }

    private static func biasRange(_ d: AVCaptureDevice) -> ClosedRange<Double> {
        bias.clamped(to: Double(d.minExposureTargetBias)...Double(d.maxExposureTargetBias))
    }

    private static func zoomRange(_ d: AVCaptureDevice) -> ClosedRange<Double> {
        let least = max(1, Double(d.minAvailableVideoZoomFactor))
        return least...max(least, min(maxZoom, Double(d.maxAvailableVideoZoomFactor)))
    }

    func set(_ setting: CameraSetting, done: @escaping (CameraProblem?) -> Void) {
        // Asked of the preview here on main: it knows the turn, the box and the lens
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
                case let .zoom(factor):
                    let range = Self.zoomRange(device)
                    device.videoZoomFactor = CGFloat(min(range.upperBound, max(range.lowerBound, factor)))
                case let .torch(on):
                    guard device.hasTorch, device.isTorchModeSupported(on ? .on : .off) else { return .unsupported }
                    guard !on || device.isTorchAvailable else { return .unavailable } // iOS turns it off when it's too hot
                    device.torchMode = on ? .on : .off
                }
                return nil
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

    func capture(within limit: CGSize?, done: @escaping (Result<RawPhoto, CameraProblem>) -> Void) {
        queue.async {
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
            let take = Take { result in
                self.queue.async { self.takes[id] = nil }
                guard case let .success(photo) = result, let jpeg = photo.fileDataRepresentation() else { return done(.failure(.unavailable)) }
                let exif = photo.metadata[kCGImagePropertyExifDictionary as String] as? [String: Any] ?? [:]
                done(.success(RawPhoto(
                    jpeg: jpeg, lens: device.localizedName,
                    iso: (exif[kCGImagePropertyExifISOSpeedRatings as String] as? [NSNumber])?.first?.doubleValue,
                    durationMs: (exif[kCGImagePropertyExifExposureTime as String] as? NSNumber).map { $0.doubleValue * 1000 },
                    exposureBias: (exif[kCGImagePropertyExifExposureBiasValue as String] as? NSNumber)?.doubleValue,
                    zoom: zoom, lensKind: Self.kind(device), focusPosition: focus, minFocusM: Self.minFocusM(device))))
            }
            self.takes[id] = take
            self.photoOutput.capturePhoto(with: settings, delegate: take)
        }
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
