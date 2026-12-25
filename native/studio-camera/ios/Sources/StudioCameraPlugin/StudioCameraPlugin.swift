// studio-camera: the iPhone's camera under the app's see-through web view (Capacitor, iOS 16+). MIT.
//
// DRAFT, never compiled: written on Linux to the contract in frontend/src/camera/native/definitions.ts, from Apple's
// AVFoundation documentation and our own design only (clean room: no code from other camera projects). The Mac
// team builds and finishes it.
//
// Privacy: photos stay on the phone until the web side uploads them as it does today; capture drops GPS.

import AVFoundation
import Capacitor
import UIKit

@objc(StudioCameraPlugin)
public class StudioCameraPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "StudioCameraPlugin"
    public let jsName = "StudioCamera"
    public let pluginMethods: [CAPPluginMethod] = [
        "start", "stop", "setPreviewRect", "capabilities", "listLenses", "selectLens", "setFocusExposurePoint",
        "lockFocus", "unlockFocus", "lockExposure", "unlockExposure", "lockWhiteBalance", "unlockWhiteBalance",
        "setExposureBias", "setManualExposure", "setAutoExposure", "setWhiteBalance", "setAutoWhiteBalance",
        "setZoom", "setTorch", "capture", "previewFrame",
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "studio-camera.session")
    private let photoOutput = AVCapturePhotoOutput()
    private let videoOutput = AVCaptureVideoDataOutput()
    private let frameQueue = DispatchQueue(label: "studio-camera.frames")
    private var input: AVCaptureDeviceInput?
    private var previewView: UIView?
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var latestFrame: CMSampleBuffer?
    private let frameLock = NSLock()
    private var captureDelegates: [Int64: PhotoDelegate] = [:]
    private var observers: [NSObjectProtocol] = []

    private var device: AVCaptureDevice? { input?.device }

    // MARK: - Lenses

    private static let backTypes: [AVCaptureDevice.DeviceType] = [
        .builtInWideAngleCamera, .builtInUltraWideCamera, .builtInTelephotoCamera,
        .builtInDualCamera, .builtInDualWideCamera, .builtInTripleCamera,
    ]

    private func backLenses() -> [AVCaptureDevice] {
        AVCaptureDevice.DiscoverySession(deviceTypes: Self.backTypes, mediaType: .video, position: .back).devices
    }

    /// The plain wide lens: steady focus for close-ups (the virtual ones switch lenses by themselves).
    private func mainLens() -> AVCaptureDevice? {
        AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
    }

    private func kind(_ d: AVCaptureDevice) -> String {
        switch d.deviceType {
        case .builtInWideAngleCamera: return "wide"
        case .builtInUltraWideCamera: return "ultraWide"
        case .builtInTelephotoCamera: return "telephoto"
        case .builtInDualCamera: return "dual"
        case .builtInDualWideCamera: return "dualWide"
        case .builtInTripleCamera: return "triple"
        default: return "other"
        }
    }

    // MARK: - Start, stop, preview

    @objc func start(_ call: CAPPluginCall) {
        AVCaptureDevice.requestAccess(for: .video) { ok in
            guard ok else { return call.reject("Camera not allowed", "denied") }
            self.queue.async {
                let wanted = call.getString("lens").flatMap { id in self.backLenses().first { $0.uniqueID == id } }
                guard let d = wanted ?? self.mainLens() else { return call.reject("No back camera", "unavailable") }
                do {
                    try self.configure(with: d)
                } catch {
                    return call.reject("Lens wouldn't open", call.getString("lens") == nil ? "unavailable" : "lens")
                }
                self.session.startRunning()
                let dims = d.activeFormat.formatDescription.dimensions
                DispatchQueue.main.async {
                    self.attachPreview(rect: self.rect(from: call.getObject("rect")))
                    self.watchInterruptions()
                    call.resolve(["width": Int(dims.width), "height": Int(dims.height), "lens": d.localizedName])
                }
            }
        }
    }

    private func configure(with d: AVCaptureDevice) throws {
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        session.sessionPreset = .photo
        if let old = input { session.removeInput(old) }
        let i = try AVCaptureDeviceInput(device: d)
        guard session.canAddInput(i) else { throw NSError(domain: "studio-camera", code: 1) }
        session.addInput(i)
        input = i
        if !session.outputs.contains(photoOutput), session.canAddOutput(photoOutput) {
            session.addOutput(photoOutput)
        }
        // Full size: the largest the format offers (48 MP where the phone has it)
        if let biggest = d.activeFormat.supportedMaxPhotoDimensions.max(by: { $0.width * $0.height < $1.width * $1.height }) {
            photoOutput.maxPhotoDimensions = biggest
        }
        photoOutput.maxPhotoQualityPrioritization = .quality
        if !session.outputs.contains(videoOutput), session.canAddOutput(videoOutput) {
            videoOutput.alwaysDiscardsLateVideoFrames = true
            videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
            videoOutput.setSampleBufferDelegate(self, queue: frameQueue)
            session.addOutput(videoOutput)
        }
        try d.lockForConfiguration()
        if d.isFocusModeSupported(.continuousAutoFocus) { d.focusMode = .continuousAutoFocus }
        if d.isExposureModeSupported(.continuousAutoExposure) { d.exposureMode = .continuousAutoExposure }
        if d.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) { d.whiteBalanceMode = .continuousAutoWhiteBalance }
        d.isSubjectAreaChangeMonitoringEnabled = true
        d.unlockForConfiguration()
    }

    /// The preview goes under the web view, which is made see-through (the page's camera screen is too).
    private func attachPreview(rect: CGRect) {
        guard let web = bridge?.webView else { return }
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        let view = previewView ?? UIView()
        view.backgroundColor = .black
        let layer = previewLayer ?? AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspect
        if layer.superlayer == nil { view.layer.addSublayer(layer) }
        view.frame = rect
        layer.frame = view.bounds
        if view.superview == nil { web.superview?.insertSubview(view, belowSubview: web) }
        previewView = view
        previewLayer = layer
    }

    private func rect(from o: JSObject?) -> CGRect {
        guard let o else { return bridge?.webView?.bounds ?? .zero }
        let n = { (k: String) in CGFloat((o[k] as? NSNumber)?.doubleValue ?? 0) }
        return CGRect(x: n("x"), y: n("y"), width: n("width"), height: n("height"))
    }

    @objc func setPreviewRect(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let r = self.rect(from: call.jsObjectRepresentation)
            self.previewView?.frame = r
            self.previewLayer?.frame = CGRect(origin: .zero, size: r.size)
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        queue.async {
            self.session.stopRunning()
            DispatchQueue.main.async {
                self.previewView?.removeFromSuperview()
                self.observers.forEach(NotificationCenter.default.removeObserver)
                self.observers = []
                call.resolve()
            }
        }
    }

    private func watchInterruptions() {
        let nc = NotificationCenter.default
        observers.forEach(nc.removeObserver)
        observers = [
            nc.addObserver(forName: .AVCaptureSessionWasInterrupted, object: session, queue: .main) { [weak self] _ in self?.notifyListeners("interrupted", data: [:]) },
            nc.addObserver(forName: .AVCaptureSessionInterruptionEnded, object: session, queue: .main) { [weak self] _ in self?.notifyListeners("resumed", data: [:]) },
            nc.addObserver(forName: .AVCaptureSessionRuntimeError, object: session, queue: .main) { [weak self] _ in self?.notifyListeners("ended", data: [:]) },
        ]
    }

    // MARK: - What the camera can do, in the web's shape (capabilities.ts)

    @objc func capabilities(_ call: CAPPluginCall) {
        guard let d = device else { return call.reject("Not started", "stopped") }
        let f = d.activeFormat
        var focus = ["continuous"], exposure = ["continuous"], wb = ["continuous"]
        if d.isFocusModeSupported(.autoFocus) { focus.append("single-shot") }
        if d.isLockingFocusWithCustomLensPositionSupported || d.isFocusModeSupported(.locked) { focus.append("manual") }
        if d.isExposureModeSupported(.locked) || d.isExposureModeSupported(.custom) { exposure.append("manual") }
        if d.isWhiteBalanceModeSupported(.locked) { wb.append("manual") }
        let range = { (lo: Double, hi: Double, step: Double) -> [String: Double] in ["min": lo, "max": hi, "step": step] }
        // Exposure time in 100 µs units, as the web spec has it
        let tMin = CMTimeGetSeconds(f.minExposureDuration) * 10_000, tMax = CMTimeGetSeconds(f.maxExposureDuration) * 10_000
        let maxPhoto = f.supportedMaxPhotoDimensions.max(by: { $0.width * $0.height < $1.width * $1.height })
        call.resolve([
            "supported": ["focusMode": true, "exposureMode": true, "whiteBalanceMode": true, "pointsOfInterest": d.isFocusPointOfInterestSupported,
                          "exposureCompensation": true, "exposureTime": true, "iso": true, "colorTemperature": true, "zoom": true, "torch": d.hasTorch],
            "caps": [
                "focusMode": focus, "exposureMode": exposure, "whiteBalanceMode": wb,
                "exposureCompensation": range(Double(d.minExposureTargetBias), Double(d.maxExposureTargetBias), 0.1),
                "exposureTime": range(tMin, tMax, 1),
                "iso": range(Double(f.minISO), Double(f.maxISO), 1),
                "colorTemperature": range(2500, 8000, 50),
                "zoom": range(Double(d.minAvailableVideoZoomFactor), Double(min(d.maxAvailableVideoZoomFactor, 15)), 0.1),
                "torch": d.hasTorch && d.isTorchAvailable,
            ],
            "photo": maxPhoto.map { ["imageWidth": range(640, Double($0.width), 1), "imageHeight": range(480, Double($0.height), 1)] } ?? [:],
            "tint": range(-150, 150, 1),
            "maxPhoto": maxPhoto.map { ["width": Int($0.width), "height": Int($0.height)] } ?? [:],
        ])
    }

    @objc func listLenses(_ call: CAPPluginCall) {
        let main = mainLens()
        let lenses = backLenses().map { d -> [String: Any] in
            var l: [String: Any] = ["id": d.uniqueID, "label": d.localizedName, "kind": kind(d)]
            l["minFocusM"] = Double(d.minimumFocusDistance) / 1000 // millimetres from iOS
            switch d.deviceType {
            case .builtInUltraWideCamera: l["zoom"] = 0.5
            case .builtInWideAngleCamera: l["zoom"] = 1
            case .builtInTelephotoCamera: l["zoom"] = 2 // TODO(Mac team): the real factor per model (2, 3, 5)
            default: break
            }
            return l
        }
        call.resolve(["lenses": lenses, "current": device?.uniqueID ?? "", "main": main?.uniqueID ?? ""])
    }

    @objc func selectLens(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let d = backLenses().first(where: { $0.uniqueID == id }) else {
            return call.reject("No such lens", "lens")
        }
        queue.async {
            do { try self.configure(with: d) } catch { return call.reject("Lens wouldn't open", "lens") }
            let dims = d.activeFormat.formatDescription.dimensions
            call.resolve(["width": Int(dims.width), "height": Int(dims.height)])
            DispatchQueue.main.async { self.notifyListeners("size", data: [:]) }
        }
    }

    // MARK: - Focus, exposure, white balance

    /// Runs `change` with the device locked for configuration, on the session queue; rejects when it can't.
    private func configureDevice(_ call: CAPPluginCall, _ change: @escaping (AVCaptureDevice) throws -> Void) {
        queue.async {
            guard let d = self.device else { return call.reject("Not started", "stopped") }
            do {
                try d.lockForConfiguration()
                defer { d.unlockForConfiguration() }
                try change(d)
                call.resolve()
            } catch {
                call.reject("Not supported", "unsupported")
            }
        }
    }

    private struct Unsupported: Error {}

    @objc func setFocusExposurePoint(_ call: CAPPluginCall) {
        let x = call.getDouble("x") ?? 0.5, y = call.getDouble("y") ?? 0.5
        // From 0..1 of the preview box to the device's own coordinates (landscape, home button right)
        let point: CGPoint = DispatchQueue.main.sync {
            guard let layer = self.previewLayer else { return CGPoint(x: y, y: 1 - x) }
            return layer.captureDevicePointConverted(fromLayerPoint: CGPoint(x: x * layer.bounds.width, y: y * layer.bounds.height))
        }
        configureDevice(call) { d in
            if d.isFocusPointOfInterestSupported {
                d.focusPointOfInterest = point
                d.focusMode = d.isFocusModeSupported(.autoFocus) ? .autoFocus : .continuousAutoFocus
            }
            if d.isExposurePointOfInterestSupported {
                d.exposurePointOfInterest = point
                d.exposureMode = .continuousAutoExposure
            }
            d.setExposureTargetBias(0)
        }
    }

    @objc func lockFocus(_ call: CAPPluginCall) {
        configureDevice(call) { d in
            guard d.isFocusModeSupported(.locked) else { throw Unsupported() }
            d.focusMode = .locked
        }
    }

    @objc func unlockFocus(_ call: CAPPluginCall) {
        configureDevice(call) { d in d.focusMode = .continuousAutoFocus }
    }

    @objc func lockExposure(_ call: CAPPluginCall) {
        configureDevice(call) { d in
            guard d.isExposureModeSupported(.locked) else { throw Unsupported() }
            d.exposureMode = .locked
        }
    }

    @objc func unlockExposure(_ call: CAPPluginCall) {
        configureDevice(call) { d in d.exposureMode = .continuousAutoExposure }
    }

    @objc func lockWhiteBalance(_ call: CAPPluginCall) {
        configureDevice(call) { d in
            guard d.isWhiteBalanceModeSupported(.locked) else { throw Unsupported() }
            d.whiteBalanceMode = .locked
        }
    }

    @objc func unlockWhiteBalance(_ call: CAPPluginCall) {
        configureDevice(call) { d in d.whiteBalanceMode = .continuousAutoWhiteBalance }
    }

    @objc func setExposureBias(_ call: CAPPluginCall) {
        let ev = Float(call.getDouble("ev") ?? 0)
        configureDevice(call) { d in d.setExposureTargetBias(min(d.maxExposureTargetBias, max(d.minExposureTargetBias, ev))) }
    }

    @objc func setManualExposure(_ call: CAPPluginCall) {
        let iso = Float(call.getDouble("iso") ?? 100), ms = call.getDouble("durationMs") ?? 10
        configureDevice(call) { d in
            guard d.isExposureModeSupported(.custom) else { throw Unsupported() }
            let f = d.activeFormat
            let t = CMTime(seconds: ms / 1000, preferredTimescale: 1_000_000)
            let duration = CMTimeClampToRange(t, range: CMTimeRange(start: f.minExposureDuration, end: f.maxExposureDuration))
            d.setExposureModeCustom(duration: duration, iso: min(f.maxISO, max(f.minISO, iso)))
        }
    }

    @objc func setAutoExposure(_ call: CAPPluginCall) {
        configureDevice(call) { d in d.exposureMode = .continuousAutoExposure }
    }

    @objc func setWhiteBalance(_ call: CAPPluginCall) {
        let kelvin = Float(call.getDouble("kelvin") ?? 5000), tint = Float(call.getDouble("tint") ?? 0)
        configureDevice(call) { d in
            guard d.isLockingWhiteBalanceWithCustomDeviceGainsSupported else { throw Unsupported() }
            var g = d.deviceWhiteBalanceGains(for: .init(temperature: kelvin, tint: tint))
            // Each gain within 1...max, or iOS throws
            let top = d.maxWhiteBalanceGain
            g.redGain = min(top, max(1, g.redGain))
            g.greenGain = min(top, max(1, g.greenGain))
            g.blueGain = min(top, max(1, g.blueGain))
            d.setWhiteBalanceModeLocked(with: g)
        }
    }

    @objc func setAutoWhiteBalance(_ call: CAPPluginCall) {
        configureDevice(call) { d in d.whiteBalanceMode = .continuousAutoWhiteBalance }
    }

    @objc func setZoom(_ call: CAPPluginCall) {
        let z = CGFloat(call.getDouble("zoom") ?? 1)
        configureDevice(call) { d in d.videoZoomFactor = min(d.maxAvailableVideoZoomFactor, max(d.minAvailableVideoZoomFactor, z)) }
    }

    @objc func setTorch(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        configureDevice(call) { d in
            guard d.hasTorch, d.isTorchAvailable else { throw Unsupported() }
            d.torchMode = on ? .on : .off
        }
    }

    // MARK: - Capture

    @objc func capture(_ call: CAPPluginCall) {
        queue.async {
            guard self.session.isRunning else { return call.reject("Not started", "stopped") }
            let settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
            settings.photoQualityPrioritization = .quality
            if let m = call.getObject("maxDimensions"), let w = (m["width"] as? NSNumber)?.int32Value, let h = (m["height"] as? NSNumber)?.int32Value {
                let max = self.photoOutput.maxPhotoDimensions
                settings.maxPhotoDimensions = CMVideoDimensions(width: min(w, max.width), height: min(h, max.height))
            } else {
                settings.maxPhotoDimensions = self.photoOutput.maxPhotoDimensions
            }
            let id = settings.uniqueID
            let delegate = PhotoDelegate { [weak self] result in
                self?.queue.async { self?.captureDelegates[id] = nil }
                switch result {
                case .failure: call.reject("No photo", "unavailable")
                case let .success(photo): self?.save(photo, call)
                }
            }
            self.captureDelegates[id] = delegate
            self.photoOutput.capturePhoto(with: settings, delegate: delegate)
        }
    }

    private func save(_ photo: AVCapturePhoto, _ call: CAPPluginCall) {
        guard let data = photo.fileDataRepresentation() else { return call.reject("No photo", "unavailable") }
        // No location ever leaves the phone through us. TODO(Mac team): rewrite the file's metadata without GPS too
        // (CGImageDestination with kCGImagePropertyGPSDictionary removed) — the dictionary below is only what we report.
        var meta = photo.metadata
        meta.removeValue(forKey: kCGImagePropertyGPSDictionary as String)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("studio-\(UUID().uuidString).jpg")
        do { try data.write(to: url) } catch { return call.reject("Couldn't save", "unavailable") }
        let exif = meta[kCGImagePropertyExifDictionary as String] as? [String: Any] ?? [:]
        let d = device
        call.resolve([
            "webPath": bridge?.portablePath(fromLocalURL: url)?.absoluteString ?? url.absoluteString,
            "width": Int(photo.resolvedSettings.photoDimensions.width), "height": Int(photo.resolvedSettings.photoDimensions.height),
            "mimeType": "image/jpeg", "exif": JSTypes.coerceDictionaryToJSObject(exif) ?? [:],
            "lens": d?.localizedName ?? "", "iso": Double(d?.iso ?? 0), "durationMs": CMTimeGetSeconds(d?.exposureDuration ?? .zero) * 1000,
            "exposureBias": Double(d?.exposureTargetBias ?? 0), "zoom": Double(d?.videoZoomFactor ?? 1),
        ])
    }

    // MARK: - Preview frames for the live checks

    @objc func previewFrame(_ call: CAPPluginCall) {
        let maxSide = CGFloat(call.getDouble("maxSide") ?? 320)
        frameLock.lock()
        let buffer = latestFrame
        frameLock.unlock()
        guard let buffer, let pixels = CMSampleBufferGetImageBuffer(buffer) else { return call.reject("No frame yet", "unavailable") }
        let image = CIImage(cvPixelBuffer: pixels)
        let k = maxSide / max(image.extent.width, image.extent.height)
        // An averaging downscale (Lanczos), not a plain affine one: the web halves its frames so grain doesn't read
        // as detail and hide blur, and the checks' limits assume averaged frames
        let lanczos = CIFilter(name: "CILanczosScaleTransform")
        lanczos?.setValue(image, forKey: kCIInputImageKey)
        lanczos?.setValue(k, forKey: kCIInputScaleKey)
        lanczos?.setValue(1.0, forKey: kCIInputAspectRatioKey)
        let small = lanczos?.outputImage ?? image.transformed(by: CGAffineTransform(scaleX: k, y: k))
        // TODO(Mac team): turn the frame to the preview's orientation (the buffer is landscape) to match the screen
        let ctx = CIContext()
        guard let cg = ctx.createCGImage(small, from: small.extent), let jpeg = UIImage(cgImage: cg).jpegData(compressionQuality: 0.8) else {
            return call.reject("No frame", "unavailable")
        }
        call.resolve(["width": cg.width, "height": cg.height, "jpeg": jpeg.base64EncodedString()])
    }
}

extension StudioCameraPlugin: AVCaptureVideoDataOutputSampleBufferDelegate {
    public func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        frameLock.lock()
        latestFrame = sampleBuffer
        frameLock.unlock()
    }
}

private final class PhotoDelegate: NSObject, AVCapturePhotoCaptureDelegate {
    private let done: (Result<AVCapturePhoto, Error>) -> Void
    init(done: @escaping (Result<AVCapturePhoto, Error>) -> Void) { self.done = done }
    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        if let error { done(.failure(error)) } else { done(.success(photo)) }
    }
}
