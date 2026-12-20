import { useAppStore } from "../stores/appStore";

interface Preset {
  label: string;
  color: number[] | null;
  bg: string; // tailwind/inline style for swatch
  checkerboard?: boolean;
}

const PRESETS: Preset[] = [
  { label: "Transparent", color: null, bg: "", checkerboard: true },
  { label: "White", color: [255, 255, 255, 255], bg: "bg-white" },
  { label: "Black", color: [0, 0, 0, 255], bg: "bg-black" },
  { label: "Light Gray", color: [220, 220, 220, 255], bg: "bg-[#dcdcdc]" },
  { label: "Soft Blue", color: [173, 216, 230, 255], bg: "bg-[#add8e6]" },
  { label: "Warm Cream", color: [255, 253, 240, 255], bg: "bg-[#fffdf0]" },
];

function colorsEqual(a: number[] | null, b: number[] | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function BackgroundPicker() {
  const { bgSettings, setBgSettings } = useAppStore();

  return (
    <div>
      <label className="block text-sm font-medium text-zinc-300 mb-2">Background Color</label>
      <div className="flex flex-wrap gap-2">
        {PRESETS.map((preset) => {
          const isActive = colorsEqual(bgSettings.bgcolor, preset.color);
          return (
            <button
              key={preset.label}
              type="button"
              title={preset.label}
              onClick={() => setBgSettings({ bgcolor: preset.color })}
              className={[
                "w-9 h-9 rounded-md border-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isActive
                  ? "border-blue-500 ring-2 ring-blue-500 ring-offset-1 ring-offset-zinc-900"
                  : "border-zinc-600 hover:border-zinc-400",
              ].join(" ")}
            >
              {preset.checkerboard ? (
                <span
                  className="block w-full h-full rounded"
                  style={{
                    backgroundImage:
                      "linear-gradient(45deg, #888 25%, transparent 25%)," +
                      "linear-gradient(-45deg, #888 25%, transparent 25%)," +
                      "linear-gradient(45deg, transparent 75%, #888 75%)," +
                      "linear-gradient(-45deg, transparent 75%, #888 75%)",
                    backgroundSize: "8px 8px",
                    backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0px",
                    backgroundColor: "#555",
                  }}
                />
              ) : (
                <span className={`block w-full h-full rounded ${preset.bg}`} />
              )}
              <span className="sr-only">{preset.label}</span>
            </button>
          );
        })}
      </div>
      <p className="text-xs text-zinc-500 mt-1">
        {bgSettings.bgcolor === null
          ? "Transparent (PNG only)"
          : `RGB(${bgSettings.bgcolor.slice(0, 3).join(", ")})`}
      </p>
    </div>
  );
}
