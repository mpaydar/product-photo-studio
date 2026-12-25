// swift-tools-version: 5.9
import PackageDescription

// Capacitor's CLI (cap sync) keeps the capacitor-ios path right; the names are the ones it looks for.
let package = Package(
    name: "StudioCamera",
    platforms: [.iOS(.v17)],
    products: [.library(name: "StudioCamera", targets: ["StudioCameraPlugin"])],
    dependencies: [
        .package(name: "capacitor-ios", path: "../iphone-trial/ios/App/CapApp-SPM/symlinks/capacitor-ios")
    ],
    targets: [
        .target(
            name: "StudioCameraPlugin",
            dependencies: [.product(name: "Capacitor", package: "capacitor-ios")],
            path: "ios/Sources/StudioCameraPlugin")
    ]
)
