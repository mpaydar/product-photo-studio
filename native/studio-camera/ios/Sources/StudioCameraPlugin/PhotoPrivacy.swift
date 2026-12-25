// Takes everything that could say where a photo was made out of the file itself, before it leaves the plugin. MIT.
//
// A list of what stays, not of what goes: Apple's "exclude GPS" option says it can't reach location inside a
// MakerNote or custom XMP. So every metadata block is cut out, the few harmless fields below are written back, and
// the result is read again: anything unexpected in it and there is no photo. The picture itself is never recompressed.

import Foundation
import ImageIO

enum PhotoPrivacy {
    enum Problem: Error, Equatable { case notJPEG, leftOver(String) }

    private enum Kind { case text, short, long, rational, signedRational }

    /// What stays, by EXIF number (a block lists them in this order). No time zone (it hints at the place), serial
    /// numbers, owner's name, comments or descriptions.
    private static let keptTIFF: [(UInt16, CFString, Kind)] = [
        (0x010F, kCGImagePropertyTIFFMake, .text), (0x0110, kCGImagePropertyTIFFModel, .text),
        (0x0112, kCGImagePropertyTIFFOrientation, .short), (0x0132, kCGImagePropertyTIFFDateTime, .text),
    ]
    private static let keptExif: [(UInt16, CFString, Kind)] = [
        (0x829A, kCGImagePropertyExifExposureTime, .rational), (0x829D, kCGImagePropertyExifFNumber, .rational),
        (0x8822, kCGImagePropertyExifExposureProgram, .short), (0x8827, kCGImagePropertyExifISOSpeedRatings, .short),
        (0x9003, kCGImagePropertyExifDateTimeOriginal, .text), (0x9004, kCGImagePropertyExifDateTimeDigitized, .text),
        (0x9201, kCGImagePropertyExifShutterSpeedValue, .signedRational), (0x9202, kCGImagePropertyExifApertureValue, .rational),
        (0x9203, kCGImagePropertyExifBrightnessValue, .signedRational), (0x9204, kCGImagePropertyExifExposureBiasValue, .signedRational),
        (0x9207, kCGImagePropertyExifMeteringMode, .short), (0x9209, kCGImagePropertyExifFlash, .short),
        (0x920A, kCGImagePropertyExifFocalLength, .rational), (0xA001, kCGImagePropertyExifColorSpace, .short),
        (0xA002, kCGImagePropertyExifPixelXDimension, .long), (0xA003, kCGImagePropertyExifPixelYDimension, .long),
        (0xA217, kCGImagePropertyExifSensingMethod, .short), (0xA402, kCGImagePropertyExifExposureMode, .short),
        (0xA403, kCGImagePropertyExifWhiteBalance, .short), (0xA404, kCGImagePropertyExifDigitalZoomRatio, .rational),
        (0xA405, kCGImagePropertyExifFocalLenIn35mmFilm, .short), (0xA406, kCGImagePropertyExifSceneCaptureType, .short),
        (0xA433, kCGImagePropertyExifLensMake, .text), (0xA434, kCGImagePropertyExifLensModel, .text),
    ]

    /// The same picture with only the kept fields. The EXIF block is written here: ImageIO's lossless copy rounds
    /// fractions (an exposure of 0.008 s became 0) and drops the ISO.
    static func clean(_ jpeg: Data) throws -> Data {
        let was = properties(of: jpeg)
        guard !was.isEmpty else { throw Problem.notJPEG }
        var tiff = was[kCGImagePropertyTIFFDictionary] as? [CFString: Any] ?? [:]
        tiff[kCGImagePropertyTIFFOrientation] = was[kCGImagePropertyOrientation] ?? tiff[kCGImagePropertyTIFFOrientation]
        let block = exifBlock(tiff, was[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:])
        var out = try stripped(jpeg)
        out.insert(contentsOf: block, at: 2)
        try check(out)
        return out
    }

    /// An APP1 block: a TIFF header, then the two lists of fields (big-endian).
    private static func exifBlock(_ tiff: [CFString: Any], _ exif: [CFString: Any]) -> Data {
        var main = fields(keptTIFF, tiff)
        let inner = fields(keptExif, exif)
        let innerAt = 8 + size(of: main) + 12 // the main list also gets the entry that points at the inner one
        main.append((0x8769, 4, 1, bytes(UInt32(innerAt))))
        let body = Data("Exif\0\0MM\0*".utf8) + bytes(UInt32(8)) + list(main, at: 8) + list(inner, at: innerAt)
        return Data([0xFF, 0xE1]) + bytes(UInt16(body.count + 2)) + body
    }

    private typealias Field = (tag: UInt16, type: UInt16, count: UInt32, value: Data)

    private static func fields(_ kept: [(UInt16, CFString, Kind)], _ values: [CFString: Any]) -> [Field] {
        kept.compactMap { tag, key, kind in
            guard let any = values[key] else { return nil }
            if kind == .text {
                guard let text = any as? String, !text.isEmpty else { return nil }
                let ascii = Data(text.unicodeScalars.filter { (32..<127).contains($0.value) }.prefix(64).map { UInt8($0.value) }) + [0]
                return (tag, 2, UInt32(ascii.count), ascii)
            }
            guard let n = ((any as? [NSNumber])?.first ?? any as? NSNumber)?.doubleValue, n.isFinite else { return nil }
            let millionth = 1_000_000.0
            switch kind {
            case .short: return (tag, 3, 1, bytes(UInt16(clamping: Int(max(-1e9, min(1e9, n))))))
            case .long: return (tag, 4, 1, bytes(UInt32(clamping: Int(max(-1e9, min(1e9, n))))))
            case .rational: return (tag, 5, 1, bytes(UInt32(max(0, min(4e9, (n * millionth).rounded())))) + bytes(UInt32(millionth)))
            case .signedRational: return (tag, 10, 1, bytes(UInt32(bitPattern: Int32(max(-2e9, min(2e9, (n * millionth).rounded()))))) + bytes(UInt32(millionth)))
            case .text: return nil
            }
        }
    }

    /// Values over 4 bytes stand after the list, each on an even place.
    private static func padded(_ value: Data) -> Int { value.count <= 4 ? 0 : value.count + value.count % 2 }
    private static func size(of fields: [Field]) -> Int { 2 + fields.count * 12 + 4 + fields.reduce(0) { $0 + padded($1.value) } }

    private static func list(_ fields: [Field], at start: Int) -> Data {
        var entries = bytes(UInt16(fields.count)), after = Data()
        for f in fields {
            entries += bytes(f.tag) + bytes(f.type) + bytes(f.count)
            if f.value.count <= 4 {
                entries += f.value + Data(count: 4 - f.value.count)
            } else {
                entries += bytes(UInt32(start + 2 + fields.count * 12 + 4 + after.count))
                after += f.value + Data(count: f.value.count % 2)
            }
        }
        return entries + Data(count: 4) + after
    }

    private static func bytes<T: FixedWidthInteger>(_ n: T) -> Data { withUnsafeBytes(of: n.bigEndian) { Data($0) } }

    /// The kept EXIF fields, for the page.
    static func exif(of jpeg: Data) -> [String: Any] {
        let all = properties(of: jpeg)[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
        return Dictionary(uniqueKeysWithValues: keptExif.compactMap { _, key, _ in all[key].map { (key as String, $0) } })
    }

    /// Width and height as the photo is seen, after its turn.
    static func shownSize(of jpeg: Data) -> (width: Int, height: Int)? {
        let p = properties(of: jpeg)
        guard let w = p[kCGImagePropertyPixelWidth] as? Int, let h = p[kCGImagePropertyPixelHeight] as? Int else { return nil }
        return (p[kCGImagePropertyOrientation] as? Int ?? 1) >= 5 ? (h, w) : (w, h)
    }

    static func properties(of jpeg: Data) -> [CFString: Any] {
        guard let source = CGImageSourceCreateWithData(jpeg as CFData, nil) else { return [:] }
        return CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
    }

    /// Reads the finished file again. Throws if it has any block or field that isn't on the list.
    static func check(_ jpeg: Data) throws {
        var exifBlocks = 0
        let end = try walk(jpeg) { marker, body, _ in
            switch marker {
            case 0xE0 where starts(body, "JFIF\0"): break
            case 0xE1 where starts(body, "Exif\0\0"): exifBlocks += 1
            case 0xE2 where starts(body, "ICC_PROFILE\0"): break
            case 0xEE where starts(body, "Adobe"): break
            case 0xE0...0xEF, 0xFE: throw Problem.leftOver(String(format: "block %02X", marker))
            default: break
            }
        }
        guard end == jpeg.count else { throw Problem.leftOver("bytes after the picture") }
        guard exifBlocks <= 1 else { throw Problem.leftOver("second EXIF block") }
        let p = properties(of: jpeg)
        for key in [kCGImagePropertyGPSDictionary, kCGImagePropertyIPTCDictionary, kCGImagePropertyMakerAppleDictionary] where p[key] != nil {
            throw Problem.leftOver(key as String)
        }
        for (dictionary, kept) in [(kCGImagePropertyExifDictionary, keptExif), (kCGImagePropertyTIFFDictionary, keptTIFF)] {
            for key in (p[dictionary] as? [CFString: Any] ?? [:]).keys where !kept.contains(where: { $0.1 == key }) {
                throw Problem.leftOver(key as String)
            }
        }
    }

    /// The first picture alone, with its colour profile and no other metadata; anything after its end is cut off.
    static func stripped(_ jpeg: Data) throws -> Data {
        var out = Data([0xFF, 0xD8])
        out.reserveCapacity(jpeg.count)
        _ = try walk(jpeg) { marker, body, whole in
            switch marker {
            case 0xE2 where starts(body, "ICC_PROFILE\0"), 0xEE where starts(body, "Adobe"): break
            case 0xE0...0xEF, 0xFE: return
            default: break
            }
            out.append(contentsOf: whole)
        }
        out.append(contentsOf: [0xFF, 0xD9])
        return out
    }

    private static func starts(_ body: UnsafeRawBufferPointer, _ text: String) -> Bool { body.starts(with: text.utf8) }

    /// Calls `each` for every block up to the picture's end: its marker, its content, and all its bytes (after SOS,
    /// the picture data too). Returns where the picture ends.
    private static func walk(_ jpeg: Data, _ each: (UInt8, UnsafeRawBufferPointer, UnsafeRawBufferPointer) throws -> Void) throws -> Int {
        try jpeg.withUnsafeBytes { b in
            guard b.count > 4, b[0] == 0xFF, b[1] == 0xD8 else { throw Problem.notJPEG }
            var i = 2
            while true {
                let from = i
                while i < b.count, b[i] == 0xFF { i += 1 } // fill bytes may repeat FF
                guard i > from, i < b.count else { throw Problem.notJPEG }
                let marker = b[i]
                if marker == 0xD9 { return i + 1 }
                guard marker != 0, marker != 1, !(0xD0...0xD8).contains(marker), i + 2 < b.count else { throw Problem.notJPEG }
                let length = Int(b[i + 1]) << 8 | Int(b[i + 2])
                let body = i + 3
                var end = i + 1 + length
                guard length >= 2, end <= b.count else { throw Problem.notJPEG }
                let bodyEnd = end
                if marker == 0xDA {
                    // The picture data runs to the next marker that isn't an escaped FF or a restart
                    while true {
                        guard end < b.count, let hit = memchr(b.baseAddress! + end, 0xFF, b.count - end) else { throw Problem.notJPEG }
                        end = b.baseAddress!.distance(to: UnsafeRawPointer(hit))
                        guard end + 1 < b.count else { throw Problem.notJPEG }
                        let next = b[end + 1]
                        if next == 0 || (0xD0...0xD7).contains(next) { end += 2 } else if next == 0xFF { end += 1 } else { break }
                    }
                }
                try each(marker, .init(rebasing: b[body..<bodyEnd]), .init(rebasing: b[from..<end]))
                i = end
            }
        }
    }
}
