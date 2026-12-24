import { requestZoom } from "./zoom";
import { useRef, useState, type ReactNode } from "react";
import { TEXT_PLACEHOLDER } from "../editor/render";
import { DEFAULT_SHADOW, edit, editText, isBrushFull, MAX_TEXT_LENGTH, MAX_TEXTS, newText, type EditState } from "../editor/editState";
import { cropToRatio, mirror, turnedSize, turnRight, type Size } from "../editor/geometry";
import { chooseSize, SIZES, sizeOf } from "./saving";
import { uploadBackground } from "./server";
import type { BrushSettings } from "./Stage";
import { EdgeControls, FixModes, type FixMode } from "./TapPanel";
import type { Edge } from "./useEdge";
import type { Taps } from "./useTaps";
import type { ToolName } from "./tools";
import { Button, Chip, ColorPicker, Icon, IconButton, Slider, Swatch, Switch } from "./ui";

export interface PanelProps {
  state: EditState;
  /** A marketplace note about the texts, shown at the top of the Text panel. */
  notice?: ReactNode;
  /** The background is being removed, or waiting for it. */
  pending: boolean;
  /** Starts removing the background when there is no cutout yet. */
  onRemoveBackground: () => void;
  onKeepBackground: () => void;
  photo: Size;
  brush: BrushSettings;
  onBrush: (brush: BrushSettings) => void;
  /** Width divided by height in pixels. */
  cropShape?: number;
  onCropShape: (shape: number | undefined) => void;
  selectedText?: string;
  onSelectText: (id: string | undefined) => void;
  /** Changes with the same group are undone together until onEnd. */
  onEdit: (state: EditState, group?: string) => void;
  onEnd: () => void;
  /** Fix cutout's Tap mode, when the server can tap. */
  fix?: { mode: FixMode; onMode: (mode: FixMode) => void; taps: Taps; edge?: Edge };
}

const COLORS = [
  ["White", "#ffffff"],
  ["Light gray", "#e3e6ea"],
  ["Black", "#111111"],
  ["Sand", "#eadfce"],
  ["Sky", "#cfe3f1"],
  ["Mint", "#d3ebdd"],
  ["Rose", "#f3d6d6"],
  ["Yellow", "#fbe28b"],
] as const;

const TEXT_COLORS = ["#111111", "#ffffff", "#c81e1e", "#0b6b4e", "#1f4fe0"];

const GRADIENTS = [
  ["Studio gray", "#ffffff", "#d5d7d8"],
  ["Warm", "#fff4e3", "#f2b98f"],
  ["Cool", "#eef7ff", "#8fb8de"],
  ["Dusk", "#5b5f97", "#1f2041"],
] as const;

/** Says the erased parts are back, with a way to remove the background again. In the Background tool and Save. */
export function ErasedWholeNote({ state, onEdit }: { state: EditState; onEdit: (state: EditState) => void }) {
  if (!erasedShowsAgain(state)) return null;
  return (
    <div role="status" data-erased-whole className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="text-sm font-semibold text-warn">This photo is shown whole now, so what you erased shows again.</p>
      <button type="button" className="min-h-11 text-sm font-semibold underline underline-offset-2 rounded outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onClick={() => onEdit(edit(state, { source: { ...state.source, removeBackground: true } }))}>Remove background</button>
    </div>
  );
}

/** Erase only makes the cutout transparent: with the whole photo shown, the erased parts are back. */
export const erasedShowsAgain = (state: EditState) =>
  !state.source.removeBackground && state.source.cutoutRevision !== null && state.brush.some((s) => s.mode === "erase");

export function ToolPanel({ tool, ...props }: PanelProps & { tool: ToolName }) {
  switch (tool) {
    case "looks":
      return null; // LooksPanel, which draws the photo itself
    case "background":
      return <BackgroundPanel {...props} />;
    case "touchup":
      return <TouchUpPanel {...props} />;
    case "crop":
      return <CropPanel {...props} />;
    case "light":
      return <LightPanel {...props} />;
    case "text":
      return <TextPanel {...props} />;
    case "size":
      return <SizePanel {...props} />;
  }
}

function BackgroundPanel(props: PanelProps) {
  const { state, pending, onRemoveBackground, onKeepBackground, onEdit, onEnd } = props;
  const { background, source } = state;
  const input = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<{ busy: boolean; problem?: string }>({ busy: false });
  // The upload can take a while; the edits made meanwhile must stay
  const latest = useRef({ state, onEdit });
  latest.current = { state, onEdit };

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    setUpload({ busy: true });
    try {
      const imageId = await uploadBackground(file);
      latest.current.onEdit(edit(latest.current.state, { background: { kind: "image", imageId } }));
      setUpload({ busy: false });
    } catch (err) {
      setUpload({ busy: false, problem: err instanceof Error ? err.message : "The picture couldn't be added." });
    }
  };
  const isColor = (color: string) => background.kind === "color" && background.color === color;
  const custom = background.kind === "color" && !COLORS.some(([, c]) => c === background.color);

  return (
    <div className="space-y-2.5">
      <Switch label="Background removed" checked={source.removeBackground || pending} onChange={(on) => {
        if (source.cutoutRevision !== null) onEdit(edit(state, { source: { ...source, removeBackground: on } }));
        else if (on) onRemoveBackground();
        else onKeepBackground();
      }} />
      {pending && <p className="text-sm text-muted">Choose now. It appears when the background is gone.</p>}
      <ErasedWholeNote state={state} onEdit={onEdit} />
      {(source.removeBackground || pending) && (
        <>
          {/* One row that scrolls, showing part of the next colour */}
          <div className="flex gap-1.5 py-1 overflow-x-auto [scrollbar-width:none] -mx-4 px-4 lg:mx-0 lg:px-0 lg:flex-wrap">
            <Swatch label="Transparent" active={background.kind === "transparent"} onClick={() => onEdit(edit(state, { background: { kind: "transparent" } }))} />
            {COLORS.map(([label, color]) => (
              <Swatch key={color} label={label} background={color} active={isColor(color)} onClick={() => onEdit(edit(state, { background: { kind: "color", color } }))} />
            ))}
            <ColorPicker label="Choose another color" value={background.kind === "color" ? background.color : "#ffffff"} active={custom} onChange={(color) => onEdit(edit(state, { background: { kind: "color", color } }), "background-color")} onEnd={onEnd} />
            {GRADIENTS.map(([label, from, to]) => (
              <Swatch key={label} label={label} background={`linear-gradient(180deg, ${from}, ${to})`} active={background.kind === "gradient" && background.from === from} onClick={() => onEdit(edit(state, { background: { kind: "gradient", from, to, angle: 180 } }))} />
            ))}
            {/* Last in the row, so the panel stays short */}
            <button type="button" aria-label="Use your own picture" title="Use your own picture" aria-pressed={background.kind === "image"} disabled={upload.busy}
              onClick={() => input.current?.click()}
              className={`size-11 shrink-0 grid place-items-center rounded-control border border-control bg-panel disabled:opacity-50 outline-none focus-visible:ring-2 ring-accent ${background.kind === "image" ? "ring-2 ring-accent ring-offset-2 ring-offset-panel" : ""}`}>
              <Icon name="photos" />
            </button>
          </div>
          {upload.busy && <p role="status" className="text-sm text-muted">Adding your picture…</p>}
          <ShadowControls {...props} />
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => {
            void pickImage(e.target.files?.[0]);
            e.target.value = "";
          }} />
          {upload.problem && <p role="alert" className="text-sm text-warn">{upload.problem}</p>}
        </>
      )}
    </div>
  );
}

function TouchUpPanel({ state, pending, brush, onBrush, fix }: PanelProps) {
  if (!state.source.removeBackground) {
    return <p className="text-muted">{pending ? "You can fix the cutout as soon as the background is gone." : "Turn on Background removed first, under Background."}</p>;
  }
  if (fix?.mode === "tap") return <FixModes {...fix} />;
  if (fix?.mode === "edge" && fix.edge) return <><FixModes {...fix} /><EdgeControls edge={fix.edge} /></>;
  return (
    <div className="space-y-3">
      {fix ? <FixModes {...fix} /> : (
        <div className="grid grid-cols-2 gap-2">
          <Chip active={brush.mode === "erase"} onClick={() => onBrush({ ...brush, mode: "erase" })}>Erase</Chip>
          <Chip active={brush.mode === "restore"} onClick={() => onBrush({ ...brush, mode: "restore" })}>Bring back</Chip>
        </div>
      )}
      <div className="flex items-end gap-2">
        <div className="flex-1 min-w-0">
          <Slider label="Brush size" min={8} max={108} value={brush.size} format={(v) => `${Math.round(v)}`} onChange={(size) => onBrush({ ...brush, size })} />
        </div>
        <div role="group" aria-label="Zoom" className="flex shrink-0 rounded-control border">
          <IconButton icon="minus" label="Zoom out" onClick={() => requestZoom(1 / 1.5)} />
          <IconButton icon="plus" label="Zoom in" onClick={() => requestZoom(1.5)} />
        </div>
      </div>
      {isBrushFull(state.brush) && <p role="alert" className="text-sm text-warn">You have reached the limit for brush strokes on this photo. Undo some to paint more.</p>}
      <p className="text-sm text-muted">
        {brush.mode === "erase" ? "Paint over what should go." : "Paint where part of your item is missing."} Zoom in for a finer brush.
      </p>
    </div>
  );
}

function CropPanel({ state, photo, cropShape, onCropShape, onEdit }: PanelProps) {
  const shapes: [string, number | undefined][] = [["Free", undefined], ["Square", 1], ["4:5", 4 / 5], ["4:3", 4 / 3], ["16:9", 16 / 9]];
  const choose = (shape: number | undefined) => {
    onCropShape(shape);
    if (!shape) return;
    const turned = turnedSize(photo, state.orient);
    onEdit(edit(state, { crop: cropToRatio(state.crop, (shape * turned.height) / turned.width) }));
  };
  const change = (next: EditState) => {
    onCropShape(undefined); // A turned box no longer has the chosen shape
    onEdit(next);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {shapes.map(([label, shape]) => (
          <Chip key={label} active={cropShape === shape} onClick={() => choose(shape)}>{label}</Chip>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Button icon="turn" className="px-2! text-sm!" onClick={() => change(turnRight(state))}>Turn</Button>
        <Button icon="mirror" className="px-2! text-sm!" onClick={() => change(mirror(state))}>Mirror</Button>
        <Button className="px-2! text-sm!" onClick={() => change(edit(state, { crop: { x: 0, y: 0, width: 1, height: 1 } }))}>Whole photo</Button>
      </div>
    </div>
  );
}

/** The shadow falls on the background, so it is chosen there. */
function ShadowControls({ state, pending, onEdit, onEnd }: PanelProps) {
  const { shadow } = state;
  const canShadow = state.source.removeBackground || pending;
  return (
    <div>
      <Switch label="Shadow" checked={shadow !== null && canShadow} disabled={!canShadow} onChange={(on) => onEdit(edit(state, { shadow: on ? DEFAULT_SHADOW : null }))} />
      {!canShadow && <p className="text-sm text-muted">A shadow needs the background removed.</p>}
      {shadow && pending && <p className="text-sm text-muted">It appears when the background is gone.</p>}
      {shadow && canShadow && (
        <>
          <Slider label="Shadow strength" min={0} max={1} value={shadow.opacity} onChange={(opacity) => onEdit(edit(state, { shadow: { ...shadow, opacity } }), "shadow-opacity")} onEnd={onEnd} />
          <details className="group">
            <summary className="min-h-11 -mx-2 px-2 flex items-center text-sm font-semibold text-accent cursor-pointer list-none rounded-control outline-none focus-visible:ring-2 ring-accent">More shadow settings</summary>
            <Slider label="Shadow softness" min={0} max={0.1} value={shadow.blur} format={(v) => String(Math.round(v * 1000))} onChange={(blur) => onEdit(edit(state, { shadow: { ...shadow, blur } }), "shadow-blur")} onEnd={onEnd} />
            <Slider label="Shadow distance" min={0} max={0.1} value={shadow.offsetY} format={(v) => String(Math.round(v * 1000))} onChange={(offsetY) => onEdit(edit(state, { shadow: { ...shadow, offsetY } }), "shadow-offset")} onEnd={onEnd} />
          </details>
        </>
      )}
    </div>
  );
}

/**
 * Richer darks works on the item only, so it needs the cutout. While one is still coming it shows, not ready yet,
 * so an early tap is never silently lost; with no cutout coming it isn't shown.
 */
export function richerChip(state: EditState, pending: boolean): "on" | "off" | "waiting" | "hidden" {
  if (state.source.removeBackground) return state.adjust.richerDarks === true ? "on" : "off";
  return pending ? "waiting" : "hidden";
}

function LightPanel({ state, pending, onEdit, onEnd }: PanelProps) {
  const { adjust } = state;
  const richer = adjust.richerDarks === true;
  const chip = richerChip(state, pending);
  // Item only, so it needs the cutout. Tapping it again takes it off
  const toggleRicher = () => {
    const rest = { brightness: adjust.brightness, contrast: adjust.contrast };
    onEdit(edit(state, { adjust: richer ? rest : { ...rest, richerDarks: true } }));
    onEnd();
  };
  return (
    <div className="space-y-2">
      {chip !== "hidden" && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {/* Not ready yet: still focusable, so a screen reader says why it's dimmed; a tap does nothing */}
          <Chip active={richer} aria-pressed={richer} className={`min-h-11 ${chip === "waiting" ? "opacity-40 cursor-default" : ""}`} aria-disabled={chip === "waiting" || undefined}
            aria-describedby={chip === "waiting" ? "richer-waiting" : "richer-hint"} onClick={chip === "waiting" ? undefined : toggleRicher}>Deeper blacks</Chip>
          {chip === "waiting"
            ? <span id="richer-waiting" className="text-sm text-muted">Ready once the background is removed</span>
            : <span id="richer-hint" className="text-sm text-muted">Brings back dark parts that came out grey.</span>}
        </div>
      )}
      <Slider label="Brightness" min={-1} max={1} value={adjust.brightness} onChange={(brightness) => onEdit(edit(state, { adjust: { ...adjust, brightness } }), "brightness")} onEnd={onEnd} />
      <Slider label="Contrast" min={-1} max={1} value={adjust.contrast} onChange={(contrast) => onEdit(edit(state, { adjust: { ...adjust, contrast } }), "contrast")} onEnd={onEnd} />
    </div>
  );
}

function TextPanel(props: PanelProps) {
  return (
    <div className="space-y-3">
      {props.notice}
      <TextControls {...props} />
    </div>
  );
}

function TextControls({ state, selectedText, onSelectText, onEdit, onEnd }: PanelProps) {
  const text = state.texts.find((t) => t.id === selectedText);
  const add = () => {
    const added = newText("");
    // In the typing's group, so the add and what is typed are one step to undo
    onEdit(edit(state, { texts: [...state.texts, added] }), `text-${added.id}`);
    onSelectText(added.id);
  };
  if (!text) {
    return (
      <div className="space-y-3">
        <Button kind="primary" icon="plus" className="w-full" disabled={state.texts.length >= MAX_TEXTS} onClick={add}>Add text</Button>
        {state.texts.length > 0 && (
          <ul className="space-y-2">
            {state.texts.map((t) => (
              <li key={t.id}>
                <Button className="w-full justify-start!" onClick={() => onSelectText(t.id)}><span className="truncate">{t.text || "Empty text"}</span></Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  const change = (changes: Parameters<typeof editText>[2], group?: string) => onEdit(editText(state, text.id, changes), group);
  return (
    <div className="space-y-3">
      <textarea aria-label="Text" rows={2} maxLength={MAX_TEXT_LENGTH} value={text.text} placeholder={TEXT_PLACEHOLDER} autoFocus={!text.text} onFocus={(e) => e.target.select()} onChange={(e) => change({ text: e.target.value }, `text-${text.id}`)} onBlur={onEnd} className="w-full rounded-control border border-control bg-panel px-3 py-2 text-base resize-none outline-none focus:border-accent" />
      <div className="flex flex-wrap gap-1.5 py-1">
        {TEXT_COLORS.map((color) => (
          <Swatch key={color} label={`Text color ${color}`} background={color} active={text.color === color} onClick={() => change({ color })} />
        ))}
        <ColorPicker label="Choose another text color" value={text.color} active={!TEXT_COLORS.includes(text.color)} onChange={(color) => change({ color }, "text-color")} onEnd={onEnd} />
      </div>
      <Slider label="Text size" min={0.02} max={0.3} value={text.size} format={(v) => String(Math.round(v * 1000))} onChange={(size) => change({ size }, "text-size")} onEnd={onEnd} />
      <div className="flex flex-wrap gap-2">
        {(["left", "center", "right"] as const).map((align) => (
          <Chip key={align} active={text.align === align} className="capitalize" onClick={() => change({ align })}>{align}</Chip>
        ))}
        <Chip active={text.bold} onClick={() => change({ bold: !text.bold })}>Bold</Chip>
        <Button icon="trash" className="text-sm!" onClick={() => {
          onEdit(edit(state, { texts: state.texts.filter((t) => t.id !== text.id) }));
          onSelectText(undefined);
        }}>Delete</Button>
      </div>
    </div>
  );
}

function SizePanel({ state, onEdit, onEnd }: PanelProps) {
  const cutout = state.source.removeBackground;
  return (
    <div className="space-y-3">
      {/* Two rows of three, so the panel never scrolls on a small phone */}
      <div className="grid grid-cols-3 gap-2">
        {SIZES.map((size) => (
          <Chip key={size.name} className="text-left py-1.5 px-2.5! leading-tight" active={sizeOf(state) === size} onClick={() => onEdit(edit(state, chooseSize(state, size.output)))}>
            <span className="whitespace-nowrap">{size.name}</span>
            <span className={`block text-[13px] font-normal whitespace-nowrap ${sizeOf(state) === size ? "" : "text-muted"}`}>{size.output ? size.detail.replace(" × ", "×") : "As taken"}</span>
          </Chip>
        ))}
      </div>
      {cutout && (
        <>
          {state.subject.mode !== "fit" && (
            <div className="flex justify-end -mb-3">
              <Button kind="quiet" className="text-sm!" onClick={() => onEdit(edit(state, { subject: { mode: "fit", padding: 0.05 } }))}>Center the item</Button>
            </div>
          )}
          <Slider label="Space around the item" min={0} max={0.4} value={state.subject.mode === "fit" ? state.subject.padding : 0.05} format={(v) => (state.subject.mode === "fit" ? `${Math.round(v * 100)}%` : "Moved by hand")} onChange={(padding) => onEdit(edit(state, { subject: { mode: "fit", padding } }), "padding")} onEnd={onEnd} />
        </>
      )}
    </div>
  );
}
