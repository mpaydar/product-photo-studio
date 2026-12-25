(async () => {
  const F = Object.getPrototypeOf(async function () {}).constructor;
  await fetch("/trial/started").catch(() => undefined);
  for (;;) try {
    const job = await (await fetch("/trial/next")).json();
    if (!job.js) continue;
    let out; try { out = { ok: await new F(job.js)() } } catch (e) { out = { error: String(e && e.stack || e) } }
    await fetch("/trial/answer", { method: "POST", body: JSON.stringify(out) });
  } catch { await new Promise((r) => setTimeout(r, 1000)) }
})();
