// Runs frontend/render-check.html (the shared render and collage cases) in headless Chrome and fails if any case fails.
// Usage: node .github/scripts/render-check.mjs <page URL>. CHROME picks the browser (default google-chrome).
// Uses only Node's built-ins (fetch, WebSocket) and the Chrome DevTools protocol; nothing is installed.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2];
if (!url) throw new Error("usage: render-check.mjs <page URL>");
const TIMEOUT_MS = 120_000;
const profile = mkdtempSync(join(tmpdir(), "render-check-"));
const chrome = spawn(process.env.CHROME || "google-chrome", [
  "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars",
  "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });

let code = 1;
const timer = setTimeout(() => finish("FAIL: timed out after 120 s", 1), TIMEOUT_MS);
function finish(message, exitCode) {
  console.log(message);
  code = exitCode;
  clearTimeout(timer);
  chrome.kill();
}
chrome.on("exit", () => {
  // Chrome's helper processes can still be writing into the profile for a moment after it exits.
  // A temporary folder left behind must never turn a passing check red.
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    console.log(`note: could not remove ${profile}: ${error.code}`);
  }
  process.exit(code);
});

// Chrome prints "DevTools listening on ws://127.0.0.1:PORT/devtools/browser/ID" once it is ready.
let stderr = "";
chrome.stderr.on("data", (chunk) => {
  stderr += chunk;
  const match = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
  if (match && !run.started) {
    run.started = true;
    run(match[1]).catch((err) => finish(`FAIL: ${err.stack || err}`, 1));
  }
});

async function run(port) {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method === "Runtime.exceptionThrown") {
      console.log("page error:", msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    pending.set(++id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.result?.value;

  await send("Runtime.enable");
  await send("Page.navigate", { url });
  // The page sets body.dataset.done to the number of failed cases, or "error".
  let done;
  while ((done = await evaluate("document.body && document.body.dataset.done")) === undefined || done === null) {
    await new Promise((r) => setTimeout(r, 250));
  }
  const text = await evaluate("document.querySelector('#results').textContent");
  finish(text, done === "0" ? 0 : 1);
}
