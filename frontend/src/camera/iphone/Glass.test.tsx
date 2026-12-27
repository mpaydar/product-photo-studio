import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { glassLevel } from "../glass";
import { Glass } from "./Glass";

const size = { width: 434, height: 578 }, box = { x: .11, y: .11, w: .78, h: .78 };
const draw = (pitch: number, roll = 0, more: Partial<Parameters<typeof Glass>[0]> = {}) => renderToStaticMarkup(<Glass level={glassLevel({ pitch, roll })} box={box} size={size} ready={false} low={false} {...more} />);

it("off: a leaning glass with one word; right: no glass, and green only once everything is Ready", () => {
  expect(draw(25)).toContain("Tilt down");
  expect(draw(25)).toContain("data-glass=\"off\"");
  expect(draw(40)).not.toContain("polygon");
  expect(draw(40)).not.toContain("stroke-accent");
  expect(draw(40, 0, { ready: true })).toContain("stroke-accent");
});

it("the word stays whole on the picture, wherever the box is", () => {
  for (const at of [box, { x: 0, y: 0, w: .25, h: .25 }, { x: .75, y: .75, w: .25, h: .25 }]) for (const [p, r] of [[0, 0], [25, 0], [55, 0], [90, 0], [40, 8], [40, -40]]) {
    const html = draw(p, r, { box: at }), [, x, y] = html.match(/data-word="" style="left:([\d.-]+)px;top:([\d.-]+)px/)!.map(Number);
    expect(x).toBeGreaterThanOrEqual(68);
    expect(x).toBeLessThanOrEqual(size.width - 68);
    expect(y).toBeGreaterThanOrEqual(24);
    expect(y).toBeLessThanOrEqual(size.height - 24);
  }
});

it("sideways with a line at the top of the picture, the word is at the lower edge", () => {
  const top = (low: boolean) => Number(draw(25, 0, { low }).match(/top:([\d.-]+)px/)![1]);
  expect(top(false)).toBeLessThan(size.height / 2);
  expect(top(true)).toBeGreaterThan(size.height / 2);
});
