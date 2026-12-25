import { expect, it } from "vitest";
import { fitBox, turnArrow } from "./CameraScreen";
import { levelOf } from "./level";
import { viewOf } from "./views";

it("the guides cover the picture as shown, never the bars around it", () => {
  // A landscape camera on a portrait phone: as wide as the screen, bars above and below
  expect(fitBox({ width: 640, height: 480 }, { width: 390, height: 680 })).toEqual({ width: 390, height: 292 });
  // A portrait camera: as tall as the room
  expect(fitBox({ width: 1080, height: 1920 }, { width: 390, height: 680 })).toEqual({ width: 382, height: 680 });
  // A computer's window
  expect(fitBox({ width: 640, height: 480 }, { width: 1007, height: 670 })).toEqual({ width: 893, height: 670 });
  expect(fitBox(undefined, { width: 1, height: 1 })).toBeUndefined();
});

it("the underside and its label are shot from straight above", () => {
  expect(viewOf("under")).toBe("top");
  expect(viewOf("top")).toBe("top");
  expect(viewOf("together")).toBe("three-quarter");
  expect(viewOf("closeup")).toBeUndefined();
  expect(viewOf("front")).toBe("front");
  // A monitor's stand: 45°, to show its shape and height adjustment
  expect(viewOf("under", "desktop_monitor.stand")).toBe("three-quarter");
  expect(viewOf("under", "laptop.underside-label")).toBe("top");
  // Only its own entries: never an inherited key
  expect(viewOf("front", "toString")).toBe("front");
});

it("the arrow says which way: aim first, then the horizon", () => {
  expect(turnArrow(levelOf({ pitch: 20, roll: 0 }, "front"), "front")).toBe("↑");
  expect(turnArrow(levelOf({ pitch: -20, roll: 0 }, "front"), "front")).toBe("↓");
  expect(turnArrow(levelOf({ pitch: 0, roll: 8 }, "front"), "front")).toBe("↺");
  expect(turnArrow(levelOf({ pitch: 0, roll: -8 }, "front"), "front")).toBe("↻");
  expect(turnArrow(levelOf({ pitch: 0, roll: 0 }, "front"), "front")).toBeUndefined();
});
