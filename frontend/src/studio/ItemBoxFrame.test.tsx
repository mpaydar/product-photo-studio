import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ItemBoxFrame } from "./ItemBoxFrame";

const frame = (width: number, height: number) => renderToStaticMarkup(<ItemBoxFrame at={{ left: 20, top: 30, width, height }} />);

describe("the box on the photo", () => {
  it("lies where it's told, dims what's outside and has four corners", () => {
    const html = frame(200, 100);
    expect(html).toContain("left:20px;top:30px;width:200px;height:100px");
    expect(html).toContain("box-shadow:0 0 0 9999px");
    expect(html.match(/data-corner/g)).toHaveLength(4);
  });
  it("lets touches through to the stage, which drags it", () => {
    expect(frame(200, 100)).toContain("pointer-events-none");
  });
  it("keeps the corners apart on a small box", () => {
    const reach = [...frame(200, 30).matchAll(/M0 (-?[\d.]+)V/g)].map((m) => Math.abs(Number(m[1])));
    expect(reach).toHaveLength(8); // the dark edge and the light line of four corners
    expect(Math.max(...reach)).toBeLessThanOrEqual(15);
  });
});
