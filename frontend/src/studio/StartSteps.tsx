// All pictures are optional, so the app also builds without them. The steps show only when every one has been
// saved from the app (start/SOURCES.md), so they never show an invented result
const pictures = import.meta.glob<string>("./start/headphones*.webp", { eager: true, query: "?url", import: "default" });
const STEPS = [
  { name: "Your photo", note: "as you took it", src: pictures["./start/headphones.webp"], width: 960, height: 640 },
  { name: "Background gone", note: "done for you", src: pictures["./start/headphones-cutout.webp"], width: 960, height: 640 },
  { name: "eBay ready", note: "1600 × 1600", src: pictures["./start/headphones-ebay.webp"], width: 640, height: 640 },
  { name: "Facebook ready", note: "1200 × 1200", src: pictures["./start/headphones-facebook.webp"], width: 640, height: 640 },
];

/**
 * The first visit's example: one used item, from the seller's photo to what they save. Two by two on phones.
 * `waiting`: only the pictures' places show, exactly as large, while the server says if this is a first visit.
 */
export function StartSteps({ waiting = false }: { waiting?: boolean }) {
  if (!STEPS.every((s) => s.src)) return null;
  return (
    <ol aria-hidden={waiting || undefined} aria-label="What you get: used headphones, step by step" className="grid grid-cols-2 lg:grid-cols-4 gap-3 max-[379px]:gap-y-2 lg:gap-x-10">
      {STEPS.map((s, i) => {
        const result = s.width === s.height;
        return (
          <li key={s.name} className="min-w-0">
            <div className={`relative ${waiting ? "waiting-place rounded-2xl *:invisible" : ""}`}>
              {/* Into the cutout, and into the results */}
              {(i === 1 || i === 2) && <span aria-hidden="true" className="hidden lg:grid absolute inset-y-0 -left-10 w-10 place-items-center text-2xl text-accent">→</span>}
              <img src={s.src} alt="" width={s.width} height={s.height} fetchPriority={i === 0 ? "high" : undefined} draggable={false}
                className={`w-full aspect-[1.18] max-[379px]:aspect-[1.25] lg:aspect-square rounded-2xl object-cover ${result ? "outline-3 -outline-offset-3 outline-accent" : "object-[40%_50%]"} ${i === 1 ? "checkerboard" : ""}`} />
            </div>
            <p className={`${waiting ? "invisible " : ""}mt-1 lg:mt-2 text-sm lg:text-base font-semibold leading-tight`}>{s.name}{/* On the smallest phones the button comes first */}<span className="block max-[379px]:hidden text-[13px] font-normal text-muted">{s.note}</span></p>
          </li>
        );
      })}
    </ol>
  );
}
