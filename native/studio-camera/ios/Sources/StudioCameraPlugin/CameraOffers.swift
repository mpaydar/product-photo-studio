// Debug builds only: what this phone's back cameras offer, in the log. To decide whether LiDAR's distance works together
// with 2x and full-size photos. It opens no camera, and names no device.

#if DEBUG
import AVFoundation
import Capacitor

enum CameraOffers {
    static func log() {
        let types: [AVCaptureDevice.DeviceType] = [.builtInWideAngleCamera, .builtInUltraWideCamera, .builtInTelephotoCamera, .builtInLiDARDepthCamera, .builtInTripleCamera]
        for d in AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .back).devices {
            say("\(d.deviceType.rawValue): closest focus \(d.minimumFocusDistance) mm, zoom takes over at \(d.virtualDeviceSwitchOverVideoZoomFactors)")
            for f in d.formats {
                let photos = f.supportedMaxPhotoDimensions.map { "\($0.width)x\($0.height)" }
                let largest = f.supportedMaxPhotoDimensions.map(\.width).max() ?? 0
                guard largest >= 4000, f.formatDescription.dimensions.width >= 1900 else { continue }
                let depth = f.supportedDepthDataFormats.map { "\($0.formatDescription.dimensions.width)x\($0.formatDescription.dimensions.height)" }
                var line = "  \(f.formatDescription.dimensions.width)x\(f.formatDescription.dimensions.height)\(f.isHighestPhotoQualitySupported ? " best photos" : "")"
                line += ", photos \(photos), native zooms \(f.secondaryNativeResolutionZoomFactors), depth \(Set(depth).sorted())"
                if #available(iOS 17.2, *), !depth.isEmpty {
                    line += " at zooms \(f.supportedVideoZoomRangesForDepthDataDelivery), others allowed \(f.zoomFactorsOutsideOfVideoZoomRangesForDepthDeliverySupported)"
                }
                say(line)
            }
        }
    }

    private static func say(_ line: String) { CAPLog.print("studio-camera offers:", line) }
}
#endif
