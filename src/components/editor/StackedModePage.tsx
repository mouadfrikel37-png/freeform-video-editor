import { useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { Gamepad2, MicVocal, RotateCcw, Save, Scissors, Sparkles, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CompositionView, type MoveEditing } from "@/components/editor/CompositionView";
import { IconButton, Transport } from "@/components/editor/Transport";
import { importPicked } from "@/editor/actions";
import { clampRect, compositionFromGaming } from "@/editor/composition";
import { useAssets, usePlayback } from "@/editor/hooks";
import { pickFiles, urlFor } from "@/editor/media";
import type { Playback } from "@/editor/playback";
import { newProject, useEditor } from "@/editor/store";
import { uid, type GamingLayout, type Rect, type StackMode } from "@/editor/types";
import { cn } from "@/lib/utils";

type Region = "face" | "game";
/** Everything that differs between the two stacked modes is wording; the layout rules are shared. */
const MODES = {
  gaming: {
    title: "Gaming Mode",
    Icon: Gamepad2,
    name: { face: "Webcam", game: "Gameplay" },
    sourceHint: "Source · drag the boxes over your webcam and the game",
    splitLabel: "Split between webcam and gameplay",
    emptyTitle: "Turn a stream recording into a vertical clip",
    emptyText: "Choose a recording that shows your webcam and the game in one picture. You mark the webcam and the gameplay; the webcam goes on top of a 9:16 frame with the game below it.",
  },
  podcast: {
    title: "Podcast Mode",
    Icon: MicVocal,
    name: { face: "Speaker 1", game: "Speaker 2" },
    sourceHint: "Source · drag one box over each speaker",
    splitLabel: "Split between speaker 1 and speaker 2",
    emptyTitle: "Turn a two-person conversation into a vertical clip",
    emptyText: "Choose a recording that shows both speakers in one wide picture. You mark each speaker; speaker 1 goes on top of a 9:16 frame with speaker 2 below.",
  },
} satisfies Record<StackMode, { title: string; Icon: typeof Gamepad2; name: Record<Region, string>; sourceHint: string; splitLabel: string; emptyTitle: string; emptyText: string }>;
const TONE: Record<Region, string> = { face: "border-primary text-primary", game: "border-warning text-warning" };
const editor = (mode: StackMode) => (fn: (g: GamingLayout) => void) => useEditor.getState().mutate((p) => fn(p[mode]));

/** The untouched recording with both crop boxes drawn on it. Drag a box to move it, a corner to resize it. */
function CropEditor({ mode, url, aspect, layout, playback, active, onActive }: { mode: StackMode; url: string; aspect: number; layout: GamingLayout; playback: Playback; active: Region; onActive: (r: Region) => void }) {
  const edit = editor(mode);
  const NAME = MODES[mode].name;
  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sync = () => {
      const el = video.current;
      if (!el) return;
      if (playback.playing) {
        if (el.paused) el.play().catch(() => undefined);
        if (Math.abs(el.currentTime - playback.time) > 0.3) el.currentTime = playback.time;
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - playback.time) > 0.01) el.currentTime = playback.time;
      }
    };
    sync();
    return playback.subscribe(sync);
  }, [playback, url]);
  const drag = (e: RPE<HTMLElement>, region: Region, corner: "move" | "nw" | "ne" | "sw" | "se") => {
    e.preventDefault();
    e.stopPropagation();
    onActive(region);
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const o = { ...layout[region].crop };
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / r.width;
      const dy = (ev.clientY - y0) / r.height;
      let n: Rect;
      if (corner === "move") n = { ...o, x: o.x + dx, y: o.y + dy };
      else {
        const left = corner.includes("w") ? Math.min(o.x + o.w - 0.05, Math.max(0, o.x + dx)) : o.x;
        const right = corner.includes("e") ? Math.max(o.x + 0.05, Math.min(1, o.x + o.w + dx)) : o.x + o.w;
        const top = corner.includes("n") ? Math.min(o.y + o.h - 0.05, Math.max(0, o.y + dy)) : o.y;
        const bottom = corner.includes("s") ? Math.max(o.y + 0.05, Math.min(1, o.y + o.h + dy)) : o.y + o.h;
        n = { x: left, y: top, w: right - left, h: bottom - top };
      }
      edit((g) => void (g[region].crop = clampRect(n)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const nudge = (region: Region) => (e: React.KeyboardEvent) => {
    const d = e.shiftKey ? 0.05 : 0.01;
    const m: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
    const v = m[e.key];
    if (!v) return;
    e.preventDefault();
    edit((g) => void (g[region].crop = clampRect({ ...g[region].crop, x: g[region].crop.x + v[0], y: g[region].crop.y + v[1] })));
  };
  return (
    <div ref={box} className="relative max-h-full max-w-full touch-none select-none bg-black ring-1 ring-border" style={{ aspectRatio: aspect, height: "100%" }}>
      <video ref={video} src={url} muted playsInline preload="auto" className="size-full" />
      {(["game", "face"] as const).map((region) => {
        const c = layout[region].crop;
        return (
          <div key={region} role="group" tabIndex={0} aria-label={`${NAME[region]} crop box. Arrow keys move it.`} onKeyDown={nudge(region)} onPointerDown={(e) => drag(e, region, "move")} className={cn("absolute cursor-move border-2", TONE[region], active === region ? "z-10 bg-white/5" : "border-dashed opacity-80")} style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` }}>
            <span className="absolute left-0 top-0 bg-black/70 px-1.5 py-0.5 text-[11px] font-medium">{NAME[region]}</span>
            {(["nw", "ne", "sw", "se"] as const).map((k) => (
              <span key={k} onPointerDown={(e) => drag(e, region, k)} className={cn("absolute size-3 rounded-[2px] border border-black bg-current", k.includes("n") ? "-top-1.5" : "-bottom-1.5", k.includes("w") ? "-left-1.5" : "-right-1.5", k === "nw" || k === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize")} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function StackedModePage({ mode }: { mode: StackMode }) {
  const cfg = MODES[mode];
  const NAME = cfg.name;
  const edit = editor(mode);
  const presetsKey = `${mode}Presets` as const;
  const project = useEditor((s) => s.project);
  const filesVersion = useEditor((s) => s.filesVersion);
  const ranges = useEditor((s) => s.ranges);
  const missing = useEditor((s) => s.missing);
  const assets = useAssets();
  const layout = project?.[mode];
  const videos = project?.assets.filter((a) => a.kind === "video") ?? [];
  const asset = layout?.assetId ? assets.get(layout.assetId) : undefined;
  const playback = usePlayback(`${mode}-${asset?.id ?? "none"}`);
  const [active, setActive] = useState<Region>("face");
  const [safe, setSafe] = useState(true);
  const [presetName, setPresetName] = useState("");
  const { openDialog, setRange, mutate } = useEditor.getState();
  const comp = useMemo(() => {
    if (!asset || !layout) return null;
    const c = compositionFromGaming(asset, layout, 0, asset.duration);
    // Fixed layer ids keep the players in place while a picture is dragged.
    return { ...c, layers: c.layers.map((l, i) => ({ ...l, id: i === 0 ? "game" : "face" })) };
  }, [asset, layout]);
  /** Dragging or resizing a picture in the output preview moves it inside its own part. */
  const moving: MoveEditing = {
    selected: active,
    onSelect: (id) => (id === "face" || id === "game") && setActive(id),
    onBegin: () => useEditor.getState().checkpoint(),
    onChange: (id, move) =>
      edit((g) => {
        if (id !== "face" && id !== "game") return;
        if (move) g[id].move = move;
        else delete g[id].move;
      }),
  };
  const url = asset ? urlFor(asset.id) : undefined;
  const preview = useRef<HTMLDivElement>(null);

  useEffect(() => {
    useEditor.setState({ getPlayhead: () => playback.time });
    return () => useEditor.setState({ getPlayhead: null });
  }, [playback]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [role=dialog], [role=slider], [role=combobox], [role=group], button")) return;
      if (e.key === " ") {
        e.preventDefault();
        playback.toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playback]);

  if (!project || !layout) return null;
  const range = asset ? (ranges[asset.id] ?? { start: 0, end: asset.duration }) : null;
  const dragSplit = (e: RPE<HTMLElement>) => {
    e.preventDefault();
    const r = preview.current?.getBoundingClientRect();
    if (!r) return;
    const move = (ev: { clientY: number }) => edit((g) => void (g.split = Math.round(Math.min(0.7, Math.max(0.15, (ev.clientY - r.top) / r.height)) * 1000) / 1000));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const region = layout[active];
  const defaults = newProject("")[mode];
  /** Zoom keeps the box's centre and shape and shrinks it, which enlarges that part of the picture. */
  const zoom = Math.round((1 / Math.max(region.crop.w, region.crop.h)) * 100) / 100;
  const setZoom = (z: number) =>
    edit((g) => {
      const c = g[active].crop;
      const k = 1 / z / Math.max(c.w, c.h);
      const w = Math.min(1, c.w * k);
      const h = Math.min(1, c.h * k);
      g[active].crop = clampRect({ x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h });
    });

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col bg-canvas">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-panel px-3">
          <cfg.Icon className="size-4 text-primary" />
          <h1 className="text-sm font-semibold">{cfg.title}</h1>
          <Select value={layout.assetId ?? ""} onValueChange={(v) => edit((g) => void (g.assetId = v))} disabled={!videos.length}>
            <SelectTrigger aria-label="Recording" className="h-7 w-64 text-xs">
              <SelectValue placeholder={videos.length ? "Choose a recording" : "No video imported yet"} />
            </SelectTrigger>
            <SelectContent>
              {videos.map((v) => (
                <SelectItem key={v.id} value={v.id}>
                  {v.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="ghost" className="h-7" onClick={async () => {
            const added = await importPicked(await pickFiles(false));
            const v = added.find((a) => a.kind === "video");
            if (v) edit((g) => void (g.assetId = v.id));
          }}>
            <Upload /> Import
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant="secondary" className="h-7" disabled={!asset} onClick={() => openDialog({ kind: "find", source: mode })}>
              <Sparkles /> Find Best Clips
            </Button>
            <Button size="sm" className="h-7" disabled={!asset} onClick={() => openDialog({ kind: "generate", source: mode })}>
              <Scissors /> Generate Clips with this layout
            </Button>
          </div>
        </div>
        {!asset || !comp ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
            <cfg.Icon className="size-8" />
            <p className="text-sm text-foreground">{cfg.emptyTitle}</p>
            <p className="max-w-md text-xs">{cfg.emptyText}</p>
          </div>
        ) : !url || missing.includes(asset.id) ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">This recording is offline. Relink it from the bar above.</div>
        ) : (
          <>
            <div className="flex min-h-0 flex-1 gap-4 p-4">
              <div className="flex min-w-0 flex-[3] flex-col gap-1.5">
                <p className="text-xs text-muted-foreground">{cfg.sourceHint}</p>
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <CropEditor mode={mode} url={url} aspect={asset.width / asset.height} layout={layout} playback={playback} active={active} onActive={setActive} />
                </div>
              </div>
              <div className="flex min-w-0 flex-[2] flex-col gap-1.5">
                <p className="text-xs text-muted-foreground">Output · 9:16 · drag a picture to move it, a corner to resize it, the line to resize the two parts</p>
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <div ref={preview} className="relative h-full max-h-full" style={{ aspectRatio: "9 / 16" }}>
                    <CompositionView comp={comp} assets={assets} playback={playback} filesVersion={filesVersion} className="!h-full" moving={moving} />
                    {safe && (
                      <div aria-hidden className="pointer-events-none absolute inset-x-[7%] bottom-[10%] top-[58%] flex items-center justify-center rounded-sm border border-dashed border-white/60 text-[10px] text-white/80">
                        Caption safe area
                      </div>
                    )}
                    <div role="slider" tabIndex={0} aria-label={cfg.splitLabel} aria-valuemin={15} aria-valuemax={70} aria-valuenow={Math.round(layout.split * 100)} aria-orientation="vertical" onPointerDown={dragSplit} onKeyDown={(e) => (e.key === "ArrowUp" ? edit((g) => void (g.split = Math.max(0.15, g.split - 0.01))) : e.key === "ArrowDown" ? edit((g) => void (g.split = Math.min(0.7, g.split + 0.01))) : undefined)} className="absolute inset-x-0 z-10 -mt-1.5 flex h-3 cursor-ns-resize touch-none items-center" style={{ top: `${layout.split * 100}%` }}>
                      <div className="h-0.5 w-full bg-primary" />
                      <span className="timecode absolute right-1 -top-4 rounded-sm bg-black/70 px-1 text-[10px] text-primary">
                        {Math.round(layout.split * 100)} / {Math.round((1 - layout.split) * 100)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <Transport className="shrink-0 border-t bg-panel px-3 py-1.5" playback={playback} duration={asset.duration} fps={asset.fps || 30} range={range} onRange={(r) => setRange(asset.id, r)} />
          </>
        )}
      </div>
      <aside className="w-72 shrink-0 space-y-4 overflow-y-auto border-l bg-panel p-3">
        <div className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Region</h2>
          <ToggleGroup type="single" variant="outline" size="sm" value={active} onValueChange={(v) => v && setActive(v as Region)} className="w-full">
            <ToggleGroupItem value="face" className="flex-1">{NAME.face}</ToggleGroupItem>
            <ToggleGroupItem value="game" className="flex-1">{NAME.game}</ToggleGroupItem>
          </ToggleGroup>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">How it fills its part</Label>
            <ToggleGroup type="single" variant="outline" size="sm" value={region.fit} onValueChange={(v) => v && edit((g) => void (g[active].fit = v as "fill" | "fit"))} className="justify-start">
              <ToggleGroupItem value="fill">Fill (trim edges)</ToggleGroupItem>
              <ToggleGroupItem value="fit">Fit (show all)</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Zoom {zoom.toFixed(2)}×</Label>
            <Slider aria-label={`${NAME[active]} zoom`} min={1} max={8} step={0.05} value={[zoom]} onValueChange={([v]) => setZoom(v ?? 1)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(["x", "y"] as const).map((k) => (
              <div key={k} className="space-y-1">
                <Label className="text-xs text-muted-foreground">{k === "x" ? "Left" : "Top"}</Label>
                <Slider aria-label={`${NAME[active]} ${k === "x" ? "horizontal" : "vertical"} position`} min={0} max={Math.max(0.001, 1 - (k === "x" ? region.crop.w : region.crop.h))} step={0.005} value={[region.crop[k]]} onValueChange={([v]) => edit((g) => void (g[active].crop = clampRect({ ...g[active].crop, [k]: v ?? 0 })))} />
              </div>
            ))}
          </div>
          <Button size="sm" variant="ghost" onClick={() => edit((g) => void (g[active] = structuredClone(defaults[active])))}>
            <RotateCcw /> Reset {NAME[active].toLowerCase()}
          </Button>
          <p className="text-xs text-muted-foreground">The picture is never stretched. Fill trims whatever does not fit the part's shape; Fit shows the whole box with black bars.</p>
        </div>
        <div className="space-y-2 border-t pt-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Layout</h2>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">{NAME.face} height {Math.round(layout.split * 100)}%</Label>
            <Slider aria-label={`${NAME.face} height`} min={0.15} max={0.7} step={0.01} value={[layout.split]} onValueChange={([v]) => edit((g) => void (g.split = v ?? defaults.split))} />
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={safe} onCheckedChange={setSafe} /> Show caption safe area
          </label>
          <Button size="sm" variant="ghost" onClick={() => edit((g) => Object.assign(g, { ...structuredClone(defaults), assetId: g.assetId }))}>
            <RotateCcw /> Reset whole layout ({Math.round(defaults.split * 100)} / {Math.round((1 - defaults.split) * 100)})
          </Button>
          <p className="text-xs text-muted-foreground">Sound is taken from the recording once, so there is no echo.</p>
        </div>
        <div className="space-y-2 border-t pt-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Presets</h2>
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const name = presetName.trim();
              if (!name) return;
              mutate((p) => void p[presetsKey].push({ id: uid(), name, face: structuredClone(p[mode].face), game: structuredClone(p[mode].game), split: p[mode].split }));
              setPresetName("");
              toast.success(`Saved preset “${name}”.`);
            }}
          >
            <Input aria-label="Preset name" className="h-7 text-xs" placeholder="Name this layout" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
            <Button type="submit" size="sm" variant="secondary" className="h-7" disabled={!presetName.trim()}>
              <Save /> Save
            </Button>
          </form>
          {project[presetsKey].length === 0 ? (
            <p className="text-xs text-muted-foreground">Save this layout to reuse it on other recordings in this project.</p>
          ) : (
            <ul className="space-y-1">
              {project[presetsKey].map((pr) => (
                <li key={pr.id} className="flex items-center gap-1 rounded-sm bg-card pl-2">
                  <button className="min-w-0 flex-1 truncate py-1 text-left text-xs hover:text-primary" onClick={() => edit((g) => Object.assign(g, { face: structuredClone(pr.face), game: structuredClone(pr.game), split: pr.split }))}>
                    {pr.name} <span className="text-muted-foreground">· apply</span>
                  </button>
                  <IconButton label={`Delete preset ${pr.name}`} className="size-6" onClick={() => mutate((p) => void (p[presetsKey] = p[presetsKey].filter((x) => x.id !== pr.id)))}>
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
