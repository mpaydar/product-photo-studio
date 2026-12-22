import { afterEach, expect, it, vi } from "vitest";
import { useAppStore } from "../stores/appStore";
import { removeBg } from "./api";
import { pickModel } from "./models";

const initial = useAppStore.getState();
afterEach(() => {
  vi.unstubAllGlobals();
  useAppStore.setState(initial, true);
});

it("prefers the user's choice, then the server default", () => {
  expect(pickModel(null, ["a", "b"], "b")).toBe("b");
  expect(pickModel("a", ["a", "b"], "b")).toBe("a");
  expect(pickModel("removed", ["a", "b"], "b")).toBe("b");
  expect(pickModel(null, ["a"], "missing")).toBe("a");
  expect(pickModel(null, [], "b")).toBeNull();
});

it("loads the model list and default from the server", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ models: ["lite", "full"], default: "lite" })));
  await useAppStore.getState().loadBgModels();
  expect(useAppStore.getState()).toMatchObject({ bgModels: ["lite", "full"], bgModelsStatus: "ready" });
  expect(useAppStore.getState().bgSettings.model).toBe("lite");
});

it("still works when the list fails to load, by letting the server choose", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  await useAppStore.getState().loadBgModels();
  expect(useAppStore.getState().bgModelsStatus).toBe("error");
  expect(useAppStore.getState().bgSettings.model).toBeNull();

  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
  vi.stubGlobal("fetch", fetchMock);
  await removeBg("a", null, null);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ image_id: "a", bgcolor: null });
});
