import { request } from "../lib/http";
import type { Box } from "./geometry";

/** The Split API (docs/split-api.md). The server side is built later; tests and demo mode use the mock below. */
export interface SplitResult {
  status: "pending" | "done" | "failed";
  boxes: Box[];
}
export interface SplitApi {
  start(imageId: string): Promise<void>;
  get(imageId: string): Promise<SplitResult>;
  confirm(imageId: string, payload: { boxes: { x: number; y: number; width: number; height: number }[] }): Promise<{ photo_ids: string[] }>;
}

const post = (body?: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

export const realApi: SplitApi = {
  async start(id) {
    await request(`/api/images/${id}/split`, post());
  },
  async get(id) {
    return (await request(`/api/images/${id}/split`)).json();
  },
  async confirm(id, payload) {
    return (await request(`/api/images/${id}/split/confirm`, post(payload))).json();
  },
};

/** Waits for the server's answer, asking again until it is done or failed. */
export async function findBoxes(api: SplitApi, imageId: string, opts: { everyMs?: number; tries?: number } = {}): Promise<Box[]> {
  const { everyMs = 1000, tries = 60 } = opts;
  await api.start(imageId);
  for (let i = 0; i < tries; i++) {
    const r = await api.get(imageId);
    if (r.status === "done") return r.boxes;
    if (r.status === "failed") throw new Error("We couldn't find the items in this photo.");
    await new Promise((res) => setTimeout(res, everyMs));
  }
  throw new Error("This is taking too long. Please try again.");
}

/** Made-up boxes for a generated test picture of 1200 x 900. Includes one the mock is unsure of. */
export const DEMO_SIZE = { width: 1200, height: 900 };
export const DEMO_BOXES: Box[] = [
  { id: "b1", x: 90, y: 110, width: 300, height: 260, score: 0.93, label: "Item" },
  { id: "b2", x: 470, y: 90, width: 280, height: 300, score: 0.88 },
  { id: "b3", x: 820, y: 140, width: 260, height: 230, score: 0.81 },
  { id: "b4", x: 160, y: 520, width: 330, height: 250, score: 0.9 },
  { id: "b5", x: 640, y: 560, width: 200, height: 180, score: 0.34 },
];

export function mockApi(opts: { boxes?: Box[]; pendingPolls?: number } = {}): SplitApi & { confirmed: unknown[] } {
  let polls = 0;
  const confirmed: unknown[] = [];
  return {
    confirmed,
    async start() {
      polls = 0;
    },
    async get() {
      return polls++ < (opts.pendingPolls ?? 0) ? { status: "pending", boxes: [] } : { status: "done", boxes: (opts.boxes ?? DEMO_BOXES).map((b) => ({ ...b })) };
    },
    async confirm(_id, payload) {
      confirmed.push(payload);
      return { photo_ids: payload.boxes.map((_, i) => `demo-photo-${i + 1}`) };
    },
  };
}

/** A generated picture (no real photo): coloured shapes on a table colour. */
export function demoImageUrl(boxes: Box[] = DEMO_BOXES): string {
  const shapes = boxes.map((b, i) => `<rect x="${b.x + 10}" y="${b.y + 10}" width="${b.width - 20}" height="${b.height - 20}" rx="24" fill="hsl(${(i * 67 + 20) % 360} 55% 62%)"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${DEMO_SIZE.width}" height="${DEMO_SIZE.height}"><rect width="100%" height="100%" fill="#c9b79c"/>${shapes}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
