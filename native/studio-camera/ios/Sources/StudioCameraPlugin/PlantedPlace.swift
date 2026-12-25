// A test photo with a made-up place in every metadata block we know of. For the Simulator and the Mac check only. MIT.

#if targetEnvironment(simulator) || os(macOS)
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum PlantedPlace {
    /// In every text field; a clean file has it nowhere.
    static let word = "PLANTEDPLACE"

    static func jpeg(_ image: CGImage, orientation: Int) -> Data? {
        let tags = CGImageMetadataCreateMutable()
        var error: Unmanaged<CFError>?
        let own = "http://example.com/planted/" as CFString
        guard CGImageMetadataRegisterNamespaceForPrefix(tags, own, "planted" as CFString, &error),
              CGImageMetadataSetValueWithPath(tags, nil, "planted:Spot" as CFString, "\(word) own" as CFString),
              CGImageMetadataSetValueWithPath(tags, nil, "photoshop:City" as CFString, "\(word) city" as CFString),
              CGImageMetadataSetValueWithPath(tags, nil, "exif:GPSLatitude" as CFString, "48,51.5N" as CFString),
              let xmp = CGImageMetadataCreateXMPData(tags, nil) as Data? else { return nil }

        let out = NSMutableData()
        guard let d = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(d, image, [
            kCGImageDestinationLossyCompressionQuality: 0.92,
            kCGImagePropertyOrientation: orientation,
            kCGImagePropertyTIFFDictionary: [
                kCGImagePropertyTIFFMake: "Apple", kCGImagePropertyTIFFModel: "Simulated iPhone",
                kCGImagePropertyTIFFImageDescription: "\(word) description", kCGImagePropertyTIFFArtist: "\(word) artist",
            ] as [CFString: Any],
            kCGImagePropertyExifDictionary: [
                kCGImagePropertyExifDateTimeOriginal: "2026:12:25 12:00:00", kCGImagePropertyExifExposureTime: 0.008,
                kCGImagePropertyExifISOSpeedRatings: [64], kCGImagePropertyExifFNumber: 1.78, kCGImagePropertyExifFocalLength: 6.86,
                kCGImagePropertyExifLensModel: "Simulated back camera", kCGImagePropertyExifOffsetTimeOriginal: "+01:00",
                kCGImagePropertyExifUserComment: "\(word) comment", kCGImagePropertyExifBodySerialNumber: "\(word) serial",
            ] as [CFString: Any],
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 48.8584, kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 2.2945, kCGImagePropertyGPSLongitudeRef: "E",
                kCGImagePropertyGPSAreaInformation: "\(word) area",
            ] as [CFString: Any],
            kCGImagePropertyIPTCDictionary: [
                kCGImagePropertyIPTCCity: "\(word) city", kCGImagePropertyIPTCCountryPrimaryLocationName: "\(word) country",
                kCGImagePropertyIPTCSubLocation: "\(word) street",
            ] as [CFString: Any],
        ] as CFDictionary)
        guard CGImageDestinationFinalize(d) else { return nil }

        // What ImageIO won't write by itself: a separate XMP block, an unknown block, a comment, and a second picture
        // with its own metadata after the end of the first
        let first = out as Data
        var whole = Data([0xFF, 0xD8])
        whole.append(block(0xE1, Data("http://ns.adobe.com/xap/1.0/\0".utf8) + xmp))
        whole.append(block(0xEB, Data("\(word) unknown".utf8)))
        whole.append(block(0xFE, Data("\(word) note".utf8)))
        whole.append(first.dropFirst(2))
        whole.append(Data("\(word) after the end".utf8))
        whole.append(first.prefix(100_000))
        return whole
    }

    private static func block(_ marker: UInt8, _ body: Data) -> Data {
        let n = body.count + 2
        return Data([0xFF, marker, UInt8(n >> 8), UInt8(n & 255)]) + body
    }
}
#endif
