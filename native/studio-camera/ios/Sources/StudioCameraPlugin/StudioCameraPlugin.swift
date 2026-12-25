// studio-camera: the iPhone's camera under the app's see-through web view (Capacitor 9, iOS 17+).
//
// The contract is frontend/src/camera/native/definitions.ts. The trial has the camera's start, stop, box, photo and
// live frames; lenses, focus, exposure, white balance, zoom and torch come later, and until then those calls answer
// "not implemented", which the page takes as "this camera can't".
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
    public let pluginMethods: [CAPPluginMethod] = ["start", "stop", "setPreviewRect", "capture", "releasePhoto", "previewFrame"]
        .map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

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

    // MARK: - Photo

    @objc func capture(_ call: CAPPluginCall) {
        var limit: CGSize?
        if let m = call.getObject("maxDimensions"), let w = m["width"] as? NSNumber, let h = m["height"] as? NSNumber {
            limit = CGSize(width: w.doubleValue, height: h.doubleValue)
        }
        camera.capture(within: limit) { result in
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
            call.resolve(answer)
        } catch {
            CAPLog.print("studio-camera: photo not handed over:", error)
            call.reject("No photo", CameraProblem.unavailable.rawValue)
        }
    }

    /// The page has read the photo: its file goes. Only the name counts, so nothing outside our folder can be reached.
    @objc func releasePhoto(_ call: CAPPluginCall) {
        let name = call.getString("webPath").flatMap(URL.init(string:))?.lastPathComponent ?? ""
        guard name.hasSuffix(".jpg"), UUID(uuidString: String(name.dropLast(4))) != nil else {
            return call.reject("Not a photo of ours", CameraProblem.unavailable.rawValue)
        }
        try? FileManager.default.removeItem(at: Self.folder.appendingPathComponent(name))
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
