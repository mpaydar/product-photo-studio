// What a wished zoom takes, the same for the phone's camera and the Simulator's.

/// LiDAR's camera gives depth only at some zooms (on the test phone at 1x). Elsewhere the plain main camera takes over:
/// the seller's zoom comes first, depth goes.
enum ZoomStep: Equatable {
    case stay(Double), toPlain(Double), toLidar(Double)

    /// `plain`: what the main camera can do without depth. Not the running camera's own range: with depth on, iOS
    /// shrinks that to the zooms with depth, so a wish for 2x would become 1x and look granted.
    static func toward(_ wish: Double, measuring: Bool, plain: ClosedRange<Double>, depthAt: (Double) -> Bool, mayMeasure: Bool) -> ZoomStep {
        let zoom = min(plain.upperBound, max(plain.lowerBound, wish))
        if measuring { return depthAt(zoom) ? .stay(zoom) : .toPlain(zoom) }
        return mayMeasure && depthAt(zoom) ? .toLidar(zoom) : .stay(zoom)
    }
}
