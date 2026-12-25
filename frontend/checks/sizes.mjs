// For the checks that look at one size: run.sh gives them all the sizes at once. Each then gets a run of its own, on
// an app without the last one's photos and collages. Only what the check added is deleted, never what was there
// before. Returns only when there is a single size to do; stops when
// there is none, or one it can't read.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export async function eachSize(check) {
  const [base, ...sizes] = process.argv.slice(2);
  await (await import("./guard.mjs")).throwaway(base); // never anything but run.sh's throwaway server
  // No size, or one that can't be read, must never pass for a size that was checked
  const odd = sizes.filter((s) => !/^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(s));
  if (!sizes.length || odd.length) {
    console.log(odd.length ? `FAIL can't read the size ${odd.join(", ")}` : "FAIL no size given, such as 390x844");
    process.exit(1);
  }
  if (sizes.length === 1) return;
  const ids = async (kind) => (await (await fetch(`${base}/api/${kind}`)).json())[kind].map((i) => i.id ?? i.image_id);
  const before = { collages: new Set(await ids("collages")), images: new Set(await ids("images")) };
  const added = async (kind) => (await ids(kind)).filter((id) => !before[kind].has(id));
  let child;
  for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => { child?.kill(s); process.exit(1); });
  const bad = [];
  for (const size of sizes) {
    if (child) {
      await new Promise((r) => setTimeout(r, 1000)); // the last Chrome lets go of its port
      for (const kind of ["collages", "images"]) {
        for (const id of await added(kind)) await fetch(`${base}/api/${kind}/${id}`, { method: "DELETE" });
        const left = (await added(kind)).length;
        if (left) { console.log(`FAIL ${left} ${kind} left before ${size}`); process.exit(1); }
      }
    }
    child = spawn(process.execPath, [fileURLToPath(check), base, size], { stdio: "inherit" });
    if (await new Promise((r) => child.on("exit", (code) => r(code !== 0)))) bad.push(size);
  }
  console.log(bad.length ? `FAILED at ${bad.join(", ")}` : `all sizes ok: ${sizes.join(", ")}`);
  process.exit(bad.length ? 1 : 0);
}
