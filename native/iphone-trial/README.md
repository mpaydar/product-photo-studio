# iPhone trial app

A small Capacitor 9.2.1 app: our page, packed into the app, with the phone's own camera underneath (`../studio-camera`). A trial for our own iPhone, not for the App Store.

- `npm ci --ignore-scripts` here and in `frontend`. Then, with `STUDIO_SERVER_URL` and `STUDIO_APP_KEY` set (`openssl rand -hex 16`): `node pack.js`, `npx cap sync ios`, and Xcode or xcodebuild on `ios/App/App.xcodeproj`.
- `pack.js` builds the page and puts `server.js` in front of it, which sends `/api/...` requests and pictures to the test server. Packed, the page counts as secure, which iOS wants before it gives the level the phone's motion.
- There is no default server address. Ports 8023 (the live app), 8024 and 8090, https and public addresses are refused, so it only ever talks to a throwaway server.
- `checks.py` is that server: `serve` on 127.0.0.1 for the checks, `wifi` for the phone. It answers only the app's key and the app's origin. `STUDIO_MODEL_FILE` gives real cutouts.
- For the distance test it keeps how each photo was taken in `trial-shots/PHOTO_ID.json` in the data folder: distance (by LiDAR or picked by hand, always kept apart), zoom, lens, focus, size, how the phone leaned (the level and the angle), what the camera chose (ISO, time, exposure, where it metered, white balance, light on or off), how sharp the photo is, whether a depth map came with it (its size, age and share measured, or why none), how much of one side the item touches, and the name of the colour profile it arrived with. Nothing of it is in the photo or its name, and nothing about the place.
- `check-sim.sh` tries the whole way in the Simulator.
- Files leave the app through the share sheet only; web downloads do nothing there, so none are offered.
- iOS 17 or later: turning the picture uses Apple's rotation coordinator, which starts there.
- Info.plist has the texts for the camera, adding to Photos (never reading them) and the local network, and NSAllowsLocalNetworking. Never NSAllowsArbitraryLoads.

Not proven by the Simulator, only on a phone: the real camera and its focus, LiDAR (what photo size it leaves when the depth map comes with the photo, and how a real map lies on it; a Debug build logs what the cameras offer), the motion for the level, "Save Image" in the share sheet, speed, heat, calls and other apps taking the camera.
