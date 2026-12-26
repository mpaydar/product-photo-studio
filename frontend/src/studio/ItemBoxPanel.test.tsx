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
  const note = (kind: Parameters<typeof ItemBoxNote>[0]["kind"]) => renderToStaticMarkup(<ItemBoxNote kind={kind} onChange={none} onWhole={none} onAgain={none} onClose={none} />);
  it.each([
    ["cut", "We cut off something thin at the box, like a cable."],
    ["left-out", "We left out something beside your item."],
    ["nothing", "We found no item in the box, so the box isn&#x27;t used."],
  ] as const)("%s: says so, and the box or the whole photo is one tap away", (kind, words) => {
    expect(note(kind)).toContain(words);
    expect(buttons(note(kind)).map((b) => b.says).slice(0, 2)).toEqual(["Change the box", "Use the whole photo"]);
  });
  it("a box that couldn't be used: calm, and it can be tried again; the whole photo is what's used already", () => {
    expect(note("failed")).toContain("We couldn&#x27;t use the box this time. Your photo is fine.");
    expect(buttons(note("failed")).map((b) => b.says).slice(0, 2)).toEqual(["Try again", "Change the box"]);
    expect(note("failed")).not.toContain("Use the whole photo");
  });
  it("a box the seller didn't send, such as the camera's: no chore, just told", () => {
    expect(note("not-used")).toContain("We couldn&#x27;t use the box this time. Your photo is fine.");
    expect(buttons(note("not-used")).map((b) => b.says)).toEqual(["Try again", ""]);
  });
  it("a box that should have gone, from before: told, no chore", () => {
    expect(note("still-there")).toContain("We couldn&#x27;t take the box away this time. Your photo is fine.");
    expect(buttons(note("still-there")).map((b) => b.says)).toEqual(["Try again", ""]);
  });
  it("a known reason in its own words", () => {
    const html = renderToStaticMarkup(<ItemBoxNote kind="failed" says="The app is busy right now." onChange={none} onWhole={none} onAgain={none} onClose={none} />);
    expect(html).toContain("The app is busy right now.");
    expect(html).not.toContain("couldn&#x27;t use the box");
  });
  it("taking the box away failed: the same calm words and ways on", () => {
    expect(note("not-removed")).toContain("We couldn&#x27;t take the box away this time. Your photo is fine.");
    expect(buttons(note("not-removed")).map((b) => b.says).slice(0, 2)).toEqual(["Try again", "Change the box"]);
  });
});
