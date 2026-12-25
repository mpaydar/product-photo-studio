// The trial app shows our page from a throwaway server. There is no default address on purpose: a forgotten
// setting stops here, so the app can never end up on the live one by itself.
const url = process.env.STUDIO_SERVER_URL;
if (!url) throw new Error("Set STUDIO_SERVER_URL, for example http://127.0.0.1:8041");
const { protocol, origin, port } = new URL(url);
// Capacitor compares this text with the page's origin before the page may read a photo: no path, no slash
if (url !== origin) throw new Error(`STUDIO_SERVER_URL must be the bare address: ${origin}`);
if (protocol !== "http:") throw new Error("STUDIO_SERVER_URL: the trial uses a plain http server on this Mac");
if (port === "8023") throw new Error("Port 8023 is the live app: use a throwaway server");

const { hostname } = new URL(url);
const here = ["127.0.0.1", "localhost"].includes(hostname);
if (!here && !/^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(hostname)) {
  throw new Error("STUDIO_SERVER_URL: only this Mac or a private address on the same Wi-Fi");
}

// On the Wi-Fi the server answers only an app that sends this key (checks.py wifi). Made anew for each install and
// never committed: it's only in the built app.
const key = process.env.STUDIO_APP_KEY;
if (!here && !/^[0-9a-f]{32}$/.test(key ?? "")) {
  throw new Error("Set STUDIO_APP_KEY (openssl rand -hex 16) for a server on the Wi-Fi");
}

module.exports = {
  appId: "studio.productphoto.trial",
  appName: "Studio Trial",
  webDir: "www",
  server: { url, cleartext: true, errorPath: "index.html" },
  ...(key && { ios: { appendUserAgent: `StudioTrial/${key}` } }),
};
