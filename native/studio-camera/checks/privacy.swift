// Writes planted photos and their cleaned copies for privacy.py. See privacy.sh.
import CoreGraphics
import Foundation
import ImageIO

@main struct Main {
    static func main() throws {
        let out = URL(fileURLWithPath: CommandLine.arguments[1])
        let c = CGContext(data: nil, width: 640, height: 480, bitsPerComponent: 8, bytesPerRow: 0,
                          space: CGColorSpace(name: CGColorSpace.displayP3)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        for i in 0..<48 {
            c.setFillColor(red: CGFloat(i % 7) / 7, green: CGFloat(i % 5) / 5, blue: CGFloat(i % 3) / 3, alpha: 1)
            c.fill(CGRect(x: i % 8 * 80, y: i / 8 * 80, width: 80, height: 80))
        }
        for turn in [1, 6] {
            let planted = PlantedPlace.jpeg(c.makeImage()!, orientation: turn)!
            try planted.write(to: out.appendingPathComponent("planted-\(turn).jpg"))
            let clean = try PhotoPrivacy.clean(planted)
            try clean.write(to: out.appendingPathComponent("clean-\(turn).jpg"))
            print("turn \(turn): shown \(PhotoPrivacy.shownSize(of: clean)!), for the page: \(PhotoPrivacy.exif(of: clean).keys.sorted())")

            // The last look must refuse what isn't clean, whichever block it's in
            func refused(_ what: String, _ data: Data) {
                do { try PhotoPrivacy.check(data); print("WRONG: accepted \(what)"); exit(1) } catch { print("  refused \(what): \(error)") }
            }
            refused("the planted photo", planted)
            refused("bytes after the end", clean + Data([0]))
            refused("an unknown block", clean.prefix(2) + Data([0xFF, 0xEB, 0, 3, 65]) + clean.dropFirst(2))
            refused("a comment", clean.prefix(2) + Data([0xFF, 0xFE, 0, 3, 65]) + clean.dropFirst(2))
            let gps = NSMutableData()
            let d = CGImageDestinationCreateWithData(gps, "public.jpeg" as CFString, 1, nil)!
            CGImageDestinationAddImage(d, c.makeImage()!, [kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 1.5, kCGImagePropertyGPSLatitudeRef: "N"]] as CFDictionary)
            CGImageDestinationFinalize(d)
            refused("EXIF with GPS only", gps as Data)
        }
        for (what, data) in [("nothing", Data()), ("a cut-off photo", try Data(contentsOf: out.appendingPathComponent("planted-1.jpg")).prefix(9000)), ("no photo", Data("hello, no photo".utf8))] {
            do { _ = try PhotoPrivacy.clean(data); print("WRONG: cleaned \(what)"); exit(1) } catch { print("no photo from \(what): \(error)") }
        }
    }
}
