// The trial app shows our page from a throwaway server. There is no default address on purpose: a forgotten
// setting stops here, so the app can never end up on the live one by itself.
const url = process.env.STUDIO_SERVER_URL;
if (!url) throw new Error("Set STUDIO_SERVER_URL, for example http://127.0.0.1:8041");
const { protocol, origin, port } = new URL(url);
// Capacitor compares this text with the page's origin before the page may read a photo: no path, no slash
if (url !== origin) throw new Error(`STUDIO_SERVER_URL must be the bare address: ${origin}`);
if (protocol !== "http:") throw new Error("STUDIO_SERVER_URL: the trial uses a plain http server on this Mac");
if (port === "8023") throw new Error("Port 8023 is the live app: use a throwaway server");

module.exports = {
  appId: "studio.productphoto.trial",
  appName: "Studio Trial",
  webDir: "www",
  server: { url, cleartext: true },
};
