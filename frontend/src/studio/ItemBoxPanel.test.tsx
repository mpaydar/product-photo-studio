import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ItemBoxPanel, ItemBoxNote } from "./ItemBoxPanel";

const none = () => {};
const panel = (props: Partial<Parameters<typeof ItemBoxPanel>[0]> = {}) =>
  renderToStaticMarkup(<ItemBoxPanel had={false} changed working={false} onUse={none} onWhole={none} onCancel={none} {...props} />);
const buttons = (html: string) => [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, tag, inner]) => ({ says: inner.replace(/<[^>]+>/g, ""), off: / disabled=/.test(tag) }));

describe("choosing the box", () => {
  it("says what the box does, and that nothing of the photo is lost", () => {
    expect(panel()).toContain("Put the box around your item. Other things outside it are left out. Your full photo is kept.");
  });
  it("a photo without a box: use it or leave; there is no box to take away", () => {
    expect(buttons(panel()).map((b) => b.says)).toEqual(["Use this box", "Cancel"]);
  });
  it("a photo with one: the whole photo can be used again", () => {
    expect(buttons(panel({ had: true })).map((b) => b.says)).toEqual(["Use this box", "Use the whole photo", "Cancel"]);
  });
  it("the same box again would change nothing", () => {
    expect(buttons(panel({ had: true, changed: false }))[0].off).toBe(true);
  });
  it("while the cutout is made, nothing can be sent twice", () => {
    const html = panel({ had: true, working: true });
    expect(html).toContain("Updating the cutout…");
    expect(buttons(html).every((b) => b.off)).toBe(true);
  });
  it("says what went wrong", () => {
    expect(panel({ problem: "You're offline." })).toMatch(/role="alert"[^>]*>You&#x27;re offline\./);
  });
});

describe("after the cutout", () => {
  const note = (kind: "reached" | "nothing") => renderToStaticMarkup(<ItemBoxNote kind={kind} onChange={none} onWhole={none} onClose={none} />);
  it("an item that crosses the box: all of it was kept", () => {
    expect(note("reached")).toContain("Your item reaches past the box. We kept all of it.");
    expect(buttons(note("reached"))[0].says).toBe("Change the box");
  });
  it("nothing in the box: it isn't used, and the whole photo is one tap away", () => {
    expect(note("nothing")).toContain("We found no item in the box, so the box isn&#x27;t used.");
    expect(buttons(note("nothing")).map((b) => b.says).slice(0, 2)).toEqual(["Change the box", "Use the whole photo"]);
  });
});
