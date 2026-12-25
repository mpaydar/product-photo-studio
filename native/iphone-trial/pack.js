// Builds our page into packed/, with server.js in front of it. Before every "cap sync".
//   STUDIO_SERVER_URL=... STUDIO_APP_KEY=... node pack.js [--driver]
// --driver adds the checks' "js" command (checks.py serve): only for a server on this Mac.
const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { url, here } = require("./address.js");

const driver = process.argv.includes("--driver");
if (driver && !here) throw new Error("--driver is only for a server on this Mac");
const packed = join(__dirname, "packed");
execFileSync("npx", ["--no-install", "vite", "build", "--outDir", packed, "--emptyOutDir"], { cwd: join(__dirname, "../../frontend"), stdio: ["ignore", "ignore", "inherit"] });

const scripts = [readFileSync(join(__dirname, "server.js"), "utf8").replace("SERVER_ADDRESS", url)];
if (driver) scripts.push(readFileSync(join(__dirname, "driver.js"), "utf8"));
const file = join(packed, "index.html");
const html = readFileSync(file, "utf8");
if (!html.includes("<head>")) throw new Error("No <head> in the built page");
writeFileSync(file, html.replace("<head>", () => `<head>${scripts.map((s) => `<script>${s}</script>`).join("")}`));
console.log(`packed for ${here ? "this Mac" : "the Wi-Fi"}${driver ? ", with the checks' driver" : ""}`);
