#!/bin/bash
# The depth map's rules, with made-up maps, and the zoom's. On a Mac, without a phone: native/studio-camera/checks/depth.sh
set -eu
cd "$(dirname "$0")"
src=../ios/Sources/StudioCameraPlugin
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
xcrun swiftc -parse-as-library -o "$out/check" depth.swift "$src/DepthMap.swift" "$src/DepthMemory.swift" "$src/ZoomStep.swift"
"$out/check"
