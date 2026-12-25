#!/bin/bash
# Is the place really gone from the photo file? On a Mac, without a phone: native/studio-camera/checks/privacy.sh
set -eu
cd "$(dirname "$0")"
src=../ios/Sources/StudioCameraPlugin
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
xcrun swiftc -parse-as-library -o "$out/check" privacy.swift "$src/PhotoPrivacy.swift" "$src/PlantedPlace.swift"
"$out/check" "$out"
"${PYTHON:-python3}" privacy.py "$out"
