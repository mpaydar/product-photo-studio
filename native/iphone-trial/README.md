# iPhone trial app

A small Capacitor 9.2.1 app: our page in a web view, the phone's own camera underneath (`../studio-camera`). A trial for our own iPhone, not for the App Store.

- `npm ci --ignore-scripts`, then `STUDIO_SERVER_URL=http://127.0.0.1:8041 npx cap sync ios`, then Xcode or xcodebuild on `ios/App/App.xcodeproj`.
- There is no default server address. Port 8023 (the live app) and https are refused, so it only ever talks to a throwaway server.
- `check-sim.sh` tries the whole way in the Simulator. `checks.py` is its throwaway server, on this Mac only.
- iOS 17 or later: turning the picture uses Apple's rotation coordinator, which starts there.
- Info.plist has the camera text and, for the test server on the same Wi-Fi, the local-network text and NSAllowsLocalNetworking. Never NSAllowsArbitraryLoads.
- `checks.py wifi` is the server for the phone: this Mac's Wi-Fi address, an empty folder, an hour at most, one phone only (`STUDIO_APP_KEY`, the same for `cap sync` and the server).

Not proven by the Simulator, only on a phone: the real camera and its focus, the true photo and file size (the server takes 25 MB), speed, heat, the permission questions, calls and other apps taking the camera.
