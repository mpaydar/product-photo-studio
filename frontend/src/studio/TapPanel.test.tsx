import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const { TapMessage } = await import("./TapPanel");
const { applyArea } = await import("./select");
type Taps = Parameters<typeof TapMessage>[0]["taps"];

const shown = (note: Taps["note"]) => renderToStaticMarkup(<TapMessage taps={{ note } as Taps} onUseErase={() => {}} onBringBack={() => {}} />);

describe("a tap that added nothing", () => {
  it("says so and offers Bring back, never \"Brought back.\"", () => {
    const html = shown({ kind: "nothing-added" });
    expect(html.replace(/<[^>]+>/g, "")).toContain("Nothing to add here with a tap. Use Bring back to paint it in.");
    expect(html).toMatch(/<button[^>]*>.*Bring back.*<\/button>/);
    expect(html).not.toContain("Brought back");
    expect(html).not.toContain("Undo");
  });
  it("a tap that added something still says so", () => {
    expect(shown({ kind: "added", less: false })).toContain("Brought back.");
  });
});

describe("applyArea", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("passes on what the server says was added, and nothing for an older server", async () => {
    const answer = (body: object) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
    const apply = () => applyArea("photo", { selection_id: "s", area: 0, brush: [] });
    answer({ revision: 4, added: false });
    expect(await apply()).toMatchObject({ revision: 4, added: false });
    answer({ revision: 5 });
    expect((await apply()).added).toBeUndefined();
  });
});
