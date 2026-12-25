// The browser checks delete images on the server they're given. They run only against run.sh's own throwaway
// server: never the live ports, on this computer only, and it must answer with this run's token (run.sh makes one a
// run; only serve.py's check server knows the route). Anything else: refuse before a single request changes anything.
export async function throwaway(U) {
  const u = new URL(U), token = process.env.CHECK_TOKEN;
  const no = (why) => { console.log("ERROR refusing " + U + ": " + why); process.exit(2); };
  if (!["127.0.0.1", "localhost"].includes(u.hostname)) no("not this computer");
  if (["8023", "8024", "8090"].includes(u.port)) no("a live port");
  if (!token) no("no CHECK_TOKEN (run it through run.sh)");
  const said = await fetch(U + "/api/check-server", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
  if (said.token !== token) no("not run.sh's check server");
}

/** The images there now: a check deletes only images it added, never these. */
export async function imagesNow(U) {
  return new Set(((await (await fetch(U + "/api/images")).json()).images ?? []).map((x) => x.image_id));
}

/** Deletes the images added since `before`, one by one by id. */
export async function deleteOwn(U, before) {
  for (const id of await imagesNow(U)) if (!before.has(id)) await fetch(U + "/api/images/" + id, { method: "DELETE" });
}
