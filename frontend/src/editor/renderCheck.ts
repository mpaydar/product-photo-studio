/** Runs the shared render cases in a real browser. Open /render-check.html on the dev server. */
import { edit, newEditState, newText, readEditState } from "./editState";
import { exportFile, layOutTexts, loadFonts, Renderer, type Picture } from "./render";
import renderCases from "./renderCases.json";
import pictureCases from "../collage/pictureCases.json";
import { readPictureState } from "../collage/pictureState";
import { CollageRenderer, exportCollage, type CollagePictures } from "../collage/render";

interface TestImage {
  width: number;
  height: number;
  rects: unknown[][];
}

function paint({ width, height, rects }: TestImage): Picture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const pixels = ctx.createImageData(width, height);
  for (const [x, y, w, h, rgba] of rects as [number, number, number, number, number[]][]) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) pixels.data.set(rgba, (row * width + col) * 4);
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return { image: canvas, width, height };
}

function check(c: (typeof renderCases.cases)[number]): string[] {
  const canvas = document.createElement("canvas");
  const original = "original" in c && c.original ? paint(c.original as TestImage) : undefined;
  const background = "background" in c && c.background ? paint(c.background as TestImage) : undefined;
  new Renderer().render(canvas, readEditState(c.state), { photo: paint(c.photo), original, background });
  const problems: string[] = [];
  if (canvas.width !== c.size[0] || canvas.height !== c.size[1]) problems.push(`size ${canvas.width}x${canvas.height}`);
  const { data, width, height } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  for (const probe of c.probes) {
    const got = [...data.slice((probe.y * width + probe.x) * 4, (probe.y * width + probe.x) * 4 + 4)];
    const allowed = "tolerance" in probe && probe.tolerance ? probe.tolerance : 3;
    if (got.some((v, i) => Math.abs(v - probe.rgba[i]) > allowed)) {
      problems.push(`at ${probe.x},${probe.y} got ${got}, expected ${probe.rgba}`);
    }
  }
  if ("ink" in c && c.ink) {
    const dark = Array.from({ length: height }, (_, y) => y).filter((y) =>
      Array.from({ length: width }, (_, x) => (y * width + x) * 4).some((i) => data[i] < 128 && data[i + 1] < 128 && data[i + 2] < 128),
    );
    const top = dark[0];
    const bottom = (dark.at(-1) ?? -1) + 1;
    const { ink } = c;
    if (!(Math.abs(top - ink.top) <= ink.tolerance && Math.abs(bottom - ink.bottom) <= ink.tolerance)) {
      problems.push(`ink from ${top} to ${bottom}, expected ${ink.top} to ${ink.bottom}`);
    }
  }
  return problems;
}

/** A small preview must look like the full-size file, apart from sharpness. */
async function previewMatchesExport(): Promise<string[]> {
  const photo = paint({ width: 1200, height: 900, rects: [[300, 200, 500, 400, [180, 60, 40, 255]]] });
  let state = edit(newEditState(1), {
    background: { kind: "gradient", from: "#ffffff", to: "#88aacc", angle: 30 },
    subject: { mode: "fit", padding: 0.2 },
    adjust: { brightness: 0.3, contrast: 0.2 },
    shadow: { opacity: 0.4, blur: 0.03, offsetX: 0.01, offsetY: 0.03 },
    output: { width: 1600, height: 1600 },
    texts: [newText("Big winter sale on everything in the shop")],
  });
  state = layOutTexts(state, photo);
  const preview = document.createElement("canvas");
  new Renderer().render(preview, state, { photo }, { maxSide: 400 });
  const file = await createImageBitmap(await exportFile(state, { photo }, "png"));
  const small = document.createElement("canvas");
  small.width = small.height = 400;
  const ctx = small.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(file, 0, 0, 400, 400);
  document.body.append(preview, small);
  const a = preview.getContext("2d")!.getImageData(0, 0, 400, 400).data;
  const b = ctx.getImageData(0, 0, 400, 400).data;
  const average = a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
  const problems = state.texts[0].lines.length < 2 ? ["text didn't wrap"] : [];
  if (file.width !== 1600) problems.push(`file is ${file.width} wide`);
  if (average > 1) problems.push(`average difference ${average.toFixed(2)}`);
  return problems;
}

function probe(canvas: HTMLCanvasElement, probes: { x: number; y: number; rgba: number[]; tolerance?: number }[]): string[] {
  const { data, width } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  return probes.flatMap((p) => {
    const got = [...data.slice((p.y * width + p.x) * 4, (p.y * width + p.x) * 4 + 4)];
    return got.some((v, i) => Math.abs(v - p.rgba[i]) > (p.tolerance ?? 3)) ? [`at ${p.x},${p.y} got ${got}, expected ${p.rgba}`] : [];
  });
}

function collagePictures(c: (typeof pictureCases.cases)[number]): { picture: ReturnType<typeof readPictureState>; pictures: CollagePictures } {
  const picture = readPictureState(c.picture);
  const photos = c.photos as unknown as Record<string, TestImage>;
  const layers = Object.fromEntries(picture.layers.map((l) => [l.id, { photo: paint(photos[l.photo.imageId]) }]));
  return { picture, pictures: { layers } };
}

function checkCollage(c: (typeof pictureCases.cases)[number]): string[] {
  const { picture, pictures } = collagePictures(c);
  const canvas = document.createElement("canvas");
  new CollageRenderer().render(canvas, picture, pictures);
  const { width, height } = c.picture.output;
  const problems = canvas.width !== width || canvas.height !== height ? [`size ${canvas.width}x${canvas.height}`] : [];
  return [...problems, ...probe(canvas, c.probes)];
}

/** The file must be the drawing itself: same pixels as the screen, nothing added, covers included. */
async function collageFileMatches(): Promise<string[]> {
  const c = pictureCases.cases.find((x) => x.name.startsWith("a cover follows"))!;
  const { picture, pictures } = collagePictures(c);
  const file = await createImageBitmap(await exportCollage(picture, pictures, "png"));
  const canvas = document.createElement("canvas");
  canvas.width = file.width;
  canvas.height = file.height;
  canvas.getContext("2d")!.drawImage(file, 0, 0);
  return probe(canvas, c.probes);
}

async function run() {
  await loadFonts();
  const results: [string, string[]][] = renderCases.cases.map((c) => [c.name, check(c)]);
  for (const c of pictureCases.cases) results.push([`collage: ${c.name}`, checkCollage(c)]);
  results.push(["collage: the saved file has the covers", await collageFileMatches()]);
  results.push(["preview matches the exported file", await previewMatchesExport()]);
  const failed = results.filter(([, problems]) => problems.length > 0).length;
  document.querySelector("#results")!.textContent = [
    `${results.length - failed} of ${results.length} passed`,
    ...results.map(([name, problems]) => `${problems.length ? "FAIL" : "ok  "} ${name}${problems.map((p) => `\n       ${p}`).join("")}`),
  ].join("\n");
  document.body.dataset.done = String(failed);
}

run().catch((err) => {
  document.querySelector("#results")!.textContent = `FAIL ${err}`;
  document.body.dataset.done = "error";
});
