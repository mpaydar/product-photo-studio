import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runHook } from "../../studio/hookRunner.testutil";
import type { CameraSource, Distance } from "../source";
import { DistanceStrip } from "./DistanceStrip";

vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...(await import("../../studio/hookRunner.testutil")).hooks }));
const hand = vi.hoisted(() => ({ cm: undefined as number | undefined }));
vi.mock("./shots", async (actual) => ({ ...(await actual<object>()), useByHand: (pick: (s: typeof hand) => unknown) => pick(hand) }));

const side = { x: 0, y: 0.1, w: 0.4, h: 0.5 };
const line = async (phone: Partial<Distance>, Strip: typeof DistanceStrip = DistanceStrip) => {
  const source = { distance: async () => ({ available: true, on: true, failed: false, zoom: 1, ...phone }), measureDistance: async () => true } as unknown as CameraSource;
  const hook = runHook(() => Strip({ source, running: 1, box: side, taking: false, onChanging: () => {}, onFree: () => {}, onNear: () => {}, className: "c" }) as ReactElement);
  await vi.advanceTimersByTimeAsync(300);
  const html = renderToStaticMarkup(hook.now);
  hook.leave();
  return { html, says: html.match(/aria-label="([^"]*)\. Pick the distance by hand"/)?.[1], buttons: [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].slice(1).map((m) => m[1]) };
};

beforeEach(() => {
  hand.cm = undefined;
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the distance line", () => {
  it("a sure reading, with the box at the side too", async () => {
    expect((await line({ metres: 0.32 })).says).toBe("32 cm measured · 1x");
  });
  it("not sure: not measured, and nothing is asked of the seller", async () => {
    const { html, says } = await line({});
    expect(says).toBe("distance not measured · 1x");
    expect(html).not.toMatch(/Move the box/);
  });
  it("picked by hand never looks measured, and a sure reading comes before it", async () => {
    hand.cm = 30;
    expect((await line({})).says).toBe("30 cm by hand · 1x");
    expect((await line({ metres: 0.5 })).says).toBe("50 cm measured · 1x");
  });
  it("no LiDAR button, with or without LiDAR", async () => {
    expect((await line({ metres: 0.32 })).buttons).toEqual(["1x", "2x"]);
    expect((await line({ available: false, on: false })).buttons).toEqual(["1x", "2x"]);
  });
  it("a zoom that didn't work is said in the line's place, with both still to press", async () => {
    const source = { distance: async () => ({ available: true, on: true, failed: false, zoom: 1 }), setZoom: async () => false } as unknown as CameraSource;
    const hook = runHook(() => DistanceStrip({ source, running: 1, box: side, taking: false, onChanging: () => {}, onFree: () => {}, onNear: () => {}, className: "c" }) as ReactElement);
    await vi.advanceTimersByTimeAsync(300);
    const press = (el: ReactElement<{ label?: string; children?: unknown; onClick?: () => void }>): boolean => {
      if (el?.props?.label === "Zoom 2x") return el.props.onClick!(), true;
      return [el?.props?.children].flat(3).some((c) => !!c && typeof c === "object" && press(c as ReactElement<object>));
    };
    expect(press(hook.now as ReactElement<object>)).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    const html = renderToStaticMarkup(hook.now);
    hook.leave();
    expect(html).toMatch(/role="status"[^>]*>Couldn(&#x27;|')t switch to 2x\. Try again</);
    expect(html).toMatch(/aria-label="Zoom 1x" aria-pressed="true"/);
    expect(html).toMatch(/aria-label="Zoom 2x" aria-pressed="false"/);
  });
  it("a phone without LiDAR and one whose LiDAR isn't sure show the same", async () => {
    expect((await line({ available: false, on: false })).html).toBe((await line({})).html);
  });
});
