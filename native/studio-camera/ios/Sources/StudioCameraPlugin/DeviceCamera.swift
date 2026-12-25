// The iPhone's back camera. Written from Apple's AVFoundation documentation and headers only. MIT.

import AVFoundation
import CoreImage
import UIKit

final class DeviceCamera: NSObject, CameraEngine {
    var onEvent: ((String, CGSize?) -> Void)?
    var previewLayer: CALayer { preview }

    /// The server takes photos up to 50 megapixels.
    private static let maxPixels = 50_000_000

    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "studio-camera.session") // the session and the device
    private let frameQueue = DispatchQueue(label: "studio-camera.frames") // the newest frame
    private let photoOutput = AVCapturePhotoOutput()
    private let videoOutput = AVCaptureVideoDataOutput()
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
    private let imaging = CIContext()
    private var input: AVCaptureDeviceInput? // queue
    private var takes: [Int64: Take] = [:] // queue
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
                    do { try self.configure(device) } catch { return fail(lens == nil ? .unavailable : .lens) }
                    // Only now, after the commit: before it the device can still have its earlier format
                    if let largest = Self.photoSize(device.activeFormat.supportedMaxPhotoDimensions, within: nil) { self.photoOutput.maxPhotoDimensions = largest }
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
            self.session.stopRunning()
            self.frameQueue.async { self.newest = nil }
            done()
        }
    }

    /// The plain wide lens unless another is asked for: the ones that switch by themselves hunt on close-ups.
    private static func device(_ id: String?) -> AVCaptureDevice? {
        guard let id else { return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) }
        return AVCaptureDevice.DiscoverySession(
            deviceTypes: [.builtInWideAngleCamera, .builtInUltraWideCamera, .builtInTelephotoCamera],
            mediaType: .video, position: .back).devices.first { $0.uniqueID == id }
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

        try device.lockForConfiguration()
        defer { device.unlockForConfiguration() }
        if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
        if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
        if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) { device.whiteBalanceMode = .continuousAutoWhiteBalance }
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
            let take = Take { result in
                self.queue.async { self.takes[id] = nil }
                guard case let .success(photo) = result, let jpeg = photo.fileDataRepresentation() else { return done(.failure(.unavailable)) }
                let exif = photo.metadata[kCGImagePropertyExifDictionary as String] as? [String: Any] ?? [:]
                done(.success(RawPhoto(
                    jpeg: jpeg, lens: device.localizedName,
                    iso: (exif[kCGImagePropertyExifISOSpeedRatings as String] as? [NSNumber])?.first?.doubleValue,
                    durationMs: (exif[kCGImagePropertyExifExposureTime as String] as? NSNumber).map { $0.doubleValue * 1000 },
                    exposureBias: (exif[kCGImagePropertyExifExposureBiasValue as String] as? NSNumber)?.doubleValue,
                    zoom: Double(device.videoZoomFactor))))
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
