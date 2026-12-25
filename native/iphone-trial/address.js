// The test server's address and the app's key, for the config and for pack.js. There is no default address on purpose:
// a forgotten setting stops here, so the app can never end up on the live server by itself.
const url = process.env.STUDIO_SERVER_URL;
if (!url) throw new Error("Set STUDIO_SERVER_URL, for example http://127.0.0.1:8041");
const { protocol, origin, port, hostname } = new URL(url);
if (url !== origin) throw new Error(`STUDIO_SERVER_URL must be the bare address: ${origin}`);
if (protocol !== "http:") throw new Error("STUDIO_SERVER_URL: the trial uses a plain http server on this Mac");
if (["8023", "8024", "8090"].includes(port)) throw new Error(`Port ${port} is not for the trial: use a throwaway server`);
const here = ["127.0.0.1", "localhost"].includes(hostname);
if (!here && !/^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(hostname)) {
  throw new Error("STUDIO_SERVER_URL: only this Mac or a private address on the same Wi-Fi");
}

// The server answers only an app that sends this key (checks.py). Made anew for each install and never committed.
const key = process.env.STUDIO_APP_KEY;
if (!/^[0-9a-f]{32}$/.test(key ?? "")) throw new Error("Set STUDIO_APP_KEY (openssl rand -hex 16)");

module.exports = { url, key, here };
