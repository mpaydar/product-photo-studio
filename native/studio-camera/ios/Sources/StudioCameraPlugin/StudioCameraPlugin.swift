// studio-camera: the iPhone's camera under the app's see-through web view (Capacitor 9, iOS 17+).
//
// The contract is frontend/src/camera/native/definitions.ts. White balance and manual exposure come later: until then
// those calls answer "not implemented" and capabilities() leaves them out, so the page doesn't offer them.
//
// Privacy: a photo is cleaned of everything that could say where it was made (PhotoPrivacy) before it's saved for the
// page, and deleted once the page has it.

import Capacitor
import UIKit
import WebKit
#if targetEnvironment(simulator)
import notify
#endif

@objc(StudioCameraPlugin)
public class StudioCameraPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "StudioCameraPlugin"
    public let jsName = "StudioCamera"
    public let pluginMethods: [CAPPluginMethod] = [
        "start", "stop", "setPreviewRect", "capture", "releasePhoto", "previewFrame", "capabilities", "listLenses", "selectLens",
        "setFocusExposurePoint", "lockFocus", "unlockFocus", "lockExposure", "unlockExposure", "setExposureBias", "setZoom", "setTorch",
        "measureDistance", "distance",
    ].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    #if targetEnvironment(simulator)
    private let camera: CameraEngine = SimulatedCamera()
    #else
    private let camera: CameraEngine = DeviceCamera()
    #endif
    private let previewView = UIView()
    /// Black, behind the picture and wherever else the page is see-through. Not the web view's own background colour:
    /// it passes that on to its scroll view, over the picture.
    private let backdrop = UIView()
    /// The page's own look, put back when the camera stops.
    private var solid: (opaque: Bool, view: UIColor?, scroll: UIColor?)?
    private var watchingLoads: NSKeyValueObservation?
    private static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("studio-camera", isDirectory: true)

    override public func load() {
        Self.deletePhotos() // left by a run that was cut off
        #if DEBUG
        DispatchQueue.global(qos: .utility).async { CameraOffers.log() }
        #endif
        // A page that loads anew, or whose process iOS ended, can't say stop any more. A changed #part is no load.
        watchingLoads = bridge?.webView?.observe(\.isLoading, options: [.new]) { [weak self] _, change in
            guard change.newValue == true else { return }
            DispatchQueue.main.async {
                self?.hidePreview()
                self?.camera.stop {}
                Self.deletePhotos()
            }
        }
        #if targetEnvironment(simulator)
        // iOS opens the share sheet only after a real tap; code run from here counts as one. The checks set trialTap and
        // call: xcrun simctl spawn DEVICE notifyutil -p studio-camera.tap
        var token: Int32 = 0
        notify_register_dispatch("studio-camera.tap", &token, .main) { [weak self] _ in
            self?.bridge?.webView?.evaluateJavaScript("window.trialTap && window.trialTap(); 0")
        }
        #endif
        backdrop.backgroundColor = .black
        backdrop.isUserInteractionEnabled = false
        backdrop.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        backdrop.addSubview(previewView)
        previewView.layer.addSublayer(camera.previewLayer)
        camera.onEvent = { [weak self] event, size in
            self?.notifyListeners(event, data: size.map { ["width": Int($0.width), "height": Int($0.height)] } ?? [:])
        }
    }

    private static func deletePhotos() { try? FileManager.default.removeItem(at: folder) }

    // MARK: - Start, stop, box

    @objc func start(_ call: CAPPluginCall) {
        let rect = Self.rect(call.getObject("rect"))
        DispatchQueue.main.async {
            self.showPreview(in: rect)
            self.camera.start(lens: call.getString("lens")) { result in
                switch result {
                case let .success(s): call.resolve(["width": Int(s.size.width), "height": Int(s.size.height), "lens": s.lens])
                case let .failure(problem):
                    // .stopped: the picture is already gone, or belongs to a newer start
                    if problem != .stopped { DispatchQueue.main.async { self.hidePreview() } }
                    call.reject("Camera didn't start", problem.rawValue)
                }
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.hidePreview()
            self.camera.stop { call.resolve() }
        }
    }

    @objc func setPreviewRect(_ call: CAPPluginCall) {
        let rect = Self.rect(call.jsObjectRepresentation)
        DispatchQueue.main.async {
            self.place(rect)
            call.resolve()
        }
    }

    /// Inside the web view, under the page (its scroll view): the page's own coordinates count as they are.
    private func showPreview(in rect: CGRect) {
        guard let web = bridge?.webView else { return }
        if solid == nil { solid = (web.isOpaque, web.backgroundColor, web.scrollView.backgroundColor) }
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        backdrop.frame = web.bounds
        web.insertSubview(backdrop, belowSubview: web.scrollView)
        place(rect)
    }

    private func hidePreview() {
        backdrop.removeFromSuperview()
        guard let web = bridge?.webView, let was = solid else { return }
        web.isOpaque = was.opaque
        web.backgroundColor = was.view
        web.scrollView.backgroundColor = was.scroll
        solid = nil
    }

    private func place(_ rect: CGRect) {
        CATransaction.begin()
        CATransaction.setDisableActions(true) // at once, not gliding after the page
        previewView.frame = rect
        camera.previewLayer.frame = previewView.bounds
        CATransaction.commit()
    }

    private static func rect(_ o: JSObject?) -> CGRect {
        let n = { (key: String) -> CGFloat in
            let value = (o?[key] as? NSNumber)?.doubleValue ?? 0
            return value.isFinite ? CGFloat(value) : 0
        }
        return CGRect(x: n("x"), y: n("y"), width: max(0, n("width")), height: max(0, n("height")))
    }

    // MARK: - Lenses, focus, exposure, zoom, light

    @objc func listLenses(_ call: CAPPluginCall) {
        camera.lenses { found in
            var answer: [String: Any] = ["nativeZooms": found.nativeZooms, "lenses": found.all.map { lens in
                var l: [String: Any] = ["id": lens.id, "label": lens.label, "kind": lens.kind]
                l["zoom"] = lens.zoom
                l["minFocusM"] = lens.minFocusM
                return l
            }]
            answer["current"] = found.current
            answer["zoom"] = found.zoom
            answer["main"] = found.main
            call.resolve(answer)
        }
    }

    @objc func selectLens(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("No lens given", CameraProblem.lens.rawValue) }
        DispatchQueue.main.async {
            self.camera.select(lens: id) { result in
                switch result {
                case let .success(s): call.resolve(["width": Int(s.size.width), "height": Int(s.size.height)])
                case let .failure(problem): call.reject("Lens not changed", problem.rawValue)
                }
            }
        }
    }

    @objc func capabilities(_ call: CAPPluginCall) {
        camera.abilities { can in
            guard let can else { return call.reject("No camera is running", CameraProblem.stopped.rawValue) }
            let range = { (r: ClosedRange<Double>) in ["min": r.lowerBound, "max": r.upperBound, "step": 0.1] }
            var caps: [String: Any] = ["focusMode": can.focusModes, "exposureMode": can.exposureModes, "torch": can.torch]
            caps["exposureCompensation"] = can.bias.map(range)
            caps["zoom"] = can.zoom.map(range)
            var answer: [String: Any] = [
                "supported": ["focusMode": true, "exposureMode": true, "exposureCompensation": can.bias != nil, "zoom": can.zoom != nil,
                              "torch": can.torch, "pointsOfInterest": can.point],
                "caps": caps, "photo": [String: Any](),
            ]
            answer["maxPhoto"] = can.maxPhoto.map { ["width": Int($0.width), "height": Int($0.height)] }
            call.resolve(answer)
        }
    }

    private func set(_ setting: CameraSetting?, _ call: CAPPluginCall) {
        guard let setting else { return call.reject("Not a value for this", CameraProblem.unsupported.rawValue) }
        DispatchQueue.main.async {
            self.camera.set(setting) { problem in
                if let problem { call.reject("Not set", problem.rawValue) } else { call.resolve() }
            }
        }
    }

    private static func number(_ call: CAPPluginCall, _ key: String) -> Double? {
        call.getDouble(key).flatMap { $0.isFinite ? $0 : nil }
    }

    @objc func setFocusExposurePoint(_ call: CAPPluginCall) {
        guard let x = Self.number(call, "x"), let y = Self.number(call, "y") else { return set(nil, call) }
        set(.point(CGPoint(x: min(1, max(0, x)), y: min(1, max(0, y)))), call)
    }

    @objc func lockFocus(_ call: CAPPluginCall) { set(.focusLocked(true), call) }
    @objc func unlockFocus(_ call: CAPPluginCall) { set(.focusLocked(false), call) }
    @objc func lockExposure(_ call: CAPPluginCall) { set(.exposureLocked(true), call) }
    @objc func unlockExposure(_ call: CAPPluginCall) { set(.exposureLocked(false), call) }
    @objc func setExposureBias(_ call: CAPPluginCall) { set(Self.number(call, "ev").map(CameraSetting.bias), call) }
    @objc func setZoom(_ call: CAPPluginCall) { set(Self.number(call, "zoom").map(CameraSetting.zoom), call) }
    @objc func setTorch(_ call: CAPPluginCall) { set(call.getBool("on").map(CameraSetting.torch), call) }

    // MARK: - Distance

    @objc func measureDistance(_ call: CAPPluginCall) {
        guard let on = call.getBool("on") else { return call.reject("Not a value for this", CameraProblem.unsupported.rawValue) }
        DispatchQueue.main.async {
            self.camera.measure(on) { result in
                switch result {
                case let .success(s): call.resolve(["width": Int(s.size.width), "height": Int(s.size.height)])
                case let .failure(problem): call.reject("Not changed", problem.rawValue)
                }
            }
        }
    }

    @objc func distance(_ call: CAPPluginCall) {
        camera.distance(box: Self.box(call)) { d in
            var answer: [String: Any] = ["available": d.available, "on": d.on, "failed": d.failed]
            answer["metres"] = d.metres
            answer["zoom"] = d.zoom
            answer["minFocusM"] = d.minFocusM
            call.resolve(answer)
        }
    }

    /// The page's box, 0...1 of the upright picture, as the server takes it.
    private static func box(_ call: CAPPluginCall) -> CGRect? {
        guard let b = call.getObject("box") else { return nil }
        let n = ["x", "y", "w", "h"].compactMap { (b[$0] as? NSNumber)?.doubleValue }
        guard n.count == 4, n.allSatisfy(\.isFinite) else { return nil }
        return CGRect(x: n[0], y: n[1], width: n[2], height: n[3])
    }

    // MARK: - Photo

    @objc func capture(_ call: CAPPluginCall) {
        var limit: CGSize?
        if let m = call.getObject("maxDimensions"), let w = m["width"] as? NSNumber, let h = m["height"] as? NSNumber {
            limit = CGSize(width: w.doubleValue, height: h.doubleValue)
        }
        camera.capture(within: limit, box: Self.box(call)) { result in
            // Off the camera's own queue: a full-size photo takes a moment
            DispatchQueue.global(qos: .userInitiated).async {
                switch result {
                case let .failure(problem): call.reject("No photo", problem.rawValue)
                case let .success(raw): self.handOver(raw, call)
                }
            }
        }
    }

    private func handOver(_ raw: RawPhoto, _ call: CAPPluginCall) {
        do {
            let jpeg = try PhotoPrivacy.clean(raw.jpeg)
            guard let size = PhotoPrivacy.shownSize(of: jpeg) else { throw PhotoPrivacy.Problem.notJPEG }
            try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
            let file = Self.folder.appendingPathComponent("\(UUID().uuidString).jpg")
            try jpeg.write(to: file, options: .atomic)
            guard let path = bridge?.portablePath(fromLocalURL: file)?.absoluteString else {
                try? FileManager.default.removeItem(at: file)
                return call.reject("No photo", CameraProblem.unavailable.rawValue)
            }
            var answer: [String: Any] = [
                "webPath": path, "width": size.width, "height": size.height, "mimeType": "image/jpeg", "lens": raw.lens,
                "exif": JSTypes.coerceDictionaryToJSObject(PhotoPrivacy.exif(of: jpeg)) ?? [:],
            ]
            answer["iso"] = raw.iso
            answer["durationMs"] = raw.durationMs
            answer["exposureBias"] = raw.exposureBias
            answer["zoom"] = raw.zoom
            answer["lensKind"] = raw.lensKind
            answer["focusPosition"] = raw.focusPosition
            answer["minFocusM"] = raw.minFocusM
            answer["zoomNative"] = raw.zoomNative
            answer["focusing"] = raw.focusing
            answer["lidar"] = raw.lidar
            answer["distanceM"] = raw.distanceM
            answer["noDepth"] = raw.noDepth
            answer["tookMs"] = raw.tookMs
            answer["turned"] = raw.turned
            // Beside the photo, under its name. Never a reason to lose the photo
            if let depth = raw.depth {
                let beside = file.deletingPathExtension().appendingPathExtension(Self.depthEnding)
                let measured = Double(depth.map.metres.lazy.filter { !$0.isNaN }.count) / Double(depth.map.metres.count)
                if measured > 0, let data = depth.map.data, (try? data.write(to: beside, options: .atomic)) != nil, let path = bridge?.portablePath(fromLocalURL: beside)?.absoluteString {
                    answer["depth"] = ["webPath": path, "info": depth.info, "measured": measured]
                } else {
                    answer["noDepth"] = "none"
                }
            }
            answer["torch"] = raw.torch
            answer["whiteGains"] = raw.whiteGains
            answer["exposureOffset"] = raw.exposureOffset
            answer["meterPoint"] = raw.meterPoint.map { ["x": Double($0.x), "y": Double($0.y)] }
            call.resolve(answer)
        } catch {
            CAPLog.print("studio-camera: photo not handed over:", error)
            call.reject("No photo", CameraProblem.unavailable.rawValue)
        }
    }

    private static let depthEnding = "depth"

    /// The page has read the photo: its file goes, and its depth map's. Only the name counts, so nothing outside our folder can be reached.
    @objc func releasePhoto(_ call: CAPPluginCall) {
        let name = call.getString("webPath").flatMap(URL.init(string:))?.lastPathComponent ?? ""
        guard name.hasSuffix(".jpg"), UUID(uuidString: String(name.dropLast(4))) != nil else {
            return call.reject("Not a photo of ours", CameraProblem.unavailable.rawValue)
        }
        let file = Self.folder.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: file)
        try? FileManager.default.removeItem(at: file.deletingPathExtension().appendingPathExtension(Self.depthEnding))
        call.resolve()
    }

    @objc func previewFrame(_ call: CAPPluginCall) {
        let side = min(1280, max(16, call.getDouble("maxSide") ?? 320))
        camera.frame(maxSide: side) { frame in
            guard let frame else { return call.reject("No frame yet", CameraProblem.unavailable.rawValue) }
            call.resolve(["width": frame.width, "height": frame.height, "jpeg": frame.jpeg.base64EncodedString()])
        }
    }
}
