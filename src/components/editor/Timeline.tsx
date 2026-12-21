import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { Copy, Magnet, Minus, Plus, Scissors, Trash2, Volume2, VolumeX, ZoomIn } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { useAssets, useLoudness, useThumbnails } from "@/editor/hooks";
import { usePlaybackTime, type Playback } from "@/editor/playback";
import { useEditor } from "@/editor/store";
import { formatTime, ms } from "@/editor/time";
import { addAssetToTimeline, duplicateItems, freeStart, neighbours, snapTime, splitItems, trackKindFor } from "@/editor/timeline";
import { shiftKeys } from "@/editor/composition";
import { uid, type Asset, type TimelineItem, type Track } from "@/editor/types";
import { cn } from "@/lib/utils";
import { IconButton } from "./Transport";

const HEAD = 92;
const RULER = 22;
const rowH = (t: Track) => (t.kind === "video" ? 52 : 40);
const TICKS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

function Waveform({ asset, item, width, height }: { asset: Asset; item: TimelineItem; width: number; height: number }) {
  const { data, progress } = useLoudness(asset);
  const ref = useRef<HTMLCanvasElement>(null);
  const w = Math.min(Math.max(1, Math.round(width)), 4000);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (!data) return;
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    for (let x = 0; x < w; x++) {
      const t0 = item.in + (x / w) * item.duration;
      const t1 = item.in + ((x + 1) / w) * item.duration;
      let peak = 0;
      for (let i = Math.floor(t0 / data.step); i <= Math.floor(t1 / data.step); i++) peak = Math.max(peak, data.values[i] ?? 0);
      const h = Math.max(1, Math.min(1, Math.sqrt(peak) * 1.6) * height);
      ctx.fillRect(x, (height - h) / 2, 1, h);
    }
  }, [data, w, height, item.in, item.duration]);
  return (
    <>
      <canvas ref={ref} width={w} height={height} className="pointer-events-none absolute bottom-0 left-0 w-full" style={{ height }} />
      {progress !== null && <span className="pointer-events-none absolute bottom-0.5 right-1.5 text-[10px] text-foreground/70">Reading audio {Math.round(progress * 100)}%</span>}
    </>
  );
}

function Thumbs({ asset, item, width, height }: { asset: Asset; item: TimelineItem; width: number; height: number }) {
  const thumbs = useThumbnails(asset);
  const tileW = Math.max(24, (height * asset.width) / Math.max(1, asset.height));
  const n = Math.min(60, Math.ceil(width / tileW));
  if (!thumbs.length) return null;
  return (
    <div className="pointer-events-none absolute inset-0 flex overflow-hidden opacity-70">
      {Array.from({ length: n }, (_, i) => {
        const t = item.in + ((i + 0.5) / n) * item.duration;
        const best = thumbs.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
        return <img key={i} src={best.url} alt="" draggable={false} className="h-full shrink-0 object-cover" style={{ width: width / n }} />;
      })}
    </div>
  );
}

const ItemBlock = memo(function ItemBlock({ item, asset, zoom, height, selected, offline, onDrag }: { item: TimelineItem; asset: Asset | undefined; zoom: number; height: number; selected: boolean; offline: boolean; onDrag: (e: RPE<HTMLElement>, item: TimelineItem, mode: "move" | "left" | "right") => void }) {
  const width = Math.max(4, item.duration * zoom);
  const color = item.kind === "video" ? "bg-clip-video" : item.kind === "audio" ? "bg-clip-audio" : "bg-clip-image";
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${asset?.name ?? "Missing file"}, starts ${formatTime(item.start, true)}, ${item.duration.toFixed(2)} seconds`}
      aria-pressed={selected}
      data-item={item.id}
      onPointerDown={(e) => onDrag(e, item, "move")}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          useEditor.getState().set({ selection: [item.id], target: "timeline" });
        }
      }}
      className={cn("absolute top-1 cursor-grab touch-none select-none overflow-hidden rounded-sm ring-1 ring-black/40", color, selected && "ring-2 ring-primary", offline && "opacity-50")}
      style={{ left: item.start * zoom, width, height: height - 8 }}
    >
      {asset && item.kind === "video" && <Thumbs asset={asset} item={item} width={width} height={height - 8} />}
      {asset && item.kind === "image" && <div className="absolute inset-0 opacity-60" />}
      {asset && item.kind !== "image" && asset.hasAudio && !offline && <Waveform asset={asset} item={item} width={width} height={item.kind === "audio" ? height - 8 : 14} />}
      <span className="pointer-events-none absolute left-1.5 top-0.5 max-w-full truncate rounded-sm bg-black/50 px-1 text-[10px] leading-4 text-white">
        {item.muted && "🔇 "}
        {offline ? "Offline · " : ""}
        {asset?.name ?? "Missing file"}
      </span>
      {item.keys
        ?.filter((k) => k.at >= item.in - 0.001 && k.at <= item.in + item.duration + 0.001)
        .map((k) => <span key={k.at} data-testid="keyframe-mark" aria-hidden className="pointer-events-none absolute bottom-0.5 size-2 -translate-x-1/2 rotate-45 border border-black/60 bg-warning" style={{ left: (k.at - item.in) * zoom }} />)}
      <span onPointerDown={(e) => onDrag(e, item, "left")} className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-white/0 hover:bg-white/60" />
      <span onPointerDown={(e) => onDrag(e, item, "right")} className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-white/0 hover:bg-white/60" />
    </div>
  );
});

function Playhead({ playback, zoom, height }: { playback: Playback; zoom: number; height: number }) {
  const t = usePlaybackTime(playback);
  return (
    <div className="pointer-events-none absolute top-0 z-20 w-px bg-primary" style={{ left: t * zoom, height }}>
      <div className="absolute -left-1.5 top-0 size-3 rotate-45 rounded-[2px] bg-primary" />
    </div>
  );
}

export function Timeline({ playback, duration }: { playback: Playback; duration: number }) {
  const project = useEditor((s) => s.project);
  const selection = useEditor((s) => s.selection);
  const zoom = useEditor((s) => s.zoom);
  const snapping = useEditor((s) => s.snapping);
  const range = useEditor((s) => s.ranges["timeline"]);
  const missing = useEditor((s) => s.missing);
  const assets = useAssets();
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ left: 0, width: 1200 });
  const { mutate, checkpoint, set, setRange } = useEditor.getState();

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setView({ left: el.scrollLeft, width: el.clientWidth });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    // Ctrl/Cmd + wheel zooms around the pointer; plain wheel scrolls as usual.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const z = useEditor.getState().zoom;
      const next = Math.min(400, Math.max(0.5, z * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.004)));
      const x = e.clientX - el.getBoundingClientRect().left - HEAD;
      const t = (el.scrollLeft + x) / z;
      useEditor.getState().set({ zoom: next });
      requestAnimationFrame(() => (el.scrollLeft = t * next - x));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", update);
      el.removeEventListener("wheel", wheel);
    };
  }, []);

  // Keep the playhead in view while playing.
  useEffect(
    () =>
      playback.subscribe(() => {
        const el = scroller.current;
        if (!el || !playback.playing) return;
        const x = playback.time * useEditor.getState().zoom;
        if (x > el.scrollLeft + el.clientWidth - HEAD - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 80);
      }),
    [playback],
  );

  const tracks = project?.tracks ?? [];
  const items = project?.items ?? [];
  const total = Math.max(duration + 30, (view.width - HEAD) / zoom);
  const width = total * zoom;
  const tracksHeight = tracks.reduce((h, t) => h + rowH(t), 0);
  const step = TICKS.find((s) => s * zoom >= 72) ?? 3600;
  const ticks = useMemo(() => {
    const out: number[] = [];
    const from = Math.floor(view.left / zoom / step) * step;
    for (let t = from; t <= (view.left + view.width) / zoom + step; t += step) out.push(ms(t));
    return out;
  }, [view, zoom, step]);

  const timeAt = (clientX: number) => {
    const el = scroller.current;
    if (!el) return 0;
    return Math.max(0, (clientX - el.getBoundingClientRect().left - HEAD + el.scrollLeft) / zoom);
  };
  const trackAt = (clientY: number): Track | undefined => {
    for (const row of scroller.current?.querySelectorAll<HTMLElement>("[data-track]") ?? []) {
      const r = row.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return tracks.find((t) => t.id === row.dataset["track"]);
    }
    return undefined;
  };
  const snapPoints = (ignore: string[]) => {
    const pts = [0, playback.time];
    if (range) pts.push(range.start, range.end);
    for (const i of items) if (!ignore.includes(i.id)) pts.push(i.start, i.start + i.duration);
    return pts;
  };

  const dragItem = (e: RPE<HTMLElement>, item: TimelineItem, mode: "move" | "left" | "right") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const multi = e.shiftKey || e.ctrlKey || e.metaKey;
    const sel = multi ? (selection.includes(item.id) ? selection : [...selection, item.id]) : selection.includes(item.id) ? selection : [item.id];
    set({ selection: sel, target: "timeline" });
    const x0 = e.clientX;
    const asset = assets.get(item.assetId);
    const moving = mode === "move" ? items.filter((i) => sel.includes(i.id)) : [item];
    const origin = new Map(moving.map((i) => [i.id, { ...i }]));
    const { prev, next } = neighbours(items, item);
    let started = false;
    const reach = snapping ? 8 / zoom : 0;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / zoom;
      if (!started && Math.abs(ev.clientX - x0) < 3) return;
      if (!started) {
        started = true;
        checkpoint();
      }
      mutate((p) => {
        const cur = p.items.find((i) => i.id === item.id);
        const o = origin.get(item.id);
        if (!cur || !o) return;
        if (mode === "move") {
          let delta = dx;
          const s = snapTime(o.start + dx, snapPoints(sel), reach);
          const eSnap = snapTime(o.start + o.duration + dx, snapPoints(sel), reach);
          if (s !== o.start + dx) delta = s - o.start;
          else if (eSnap !== o.start + o.duration + dx) delta = eSnap - o.start - o.duration;
          const minStart = Math.min(...moving.map((m) => m.start));
          delta = Math.max(delta, -minStart);
          for (const m of moving) {
            const it = p.items.find((i) => i.id === m.id);
            const om = origin.get(m.id);
            if (it && om) it.start = ms(om.start + delta);
          }
          const tr = trackAt(ev.clientY);
          if (tr && moving.length === 1 && tr.kind === trackKindFor(cur.kind)) cur.trackId = tr.id;
        } else if (mode === "left") {
          const lowest = Math.max(prev, cur.kind === "image" ? 0 : o.start - o.in);
          const t = Math.min(o.start + o.duration - 0.1, Math.max(lowest, snapTime(o.start + dx, snapPoints([item.id]), reach)));
          cur.start = ms(t);
          cur.duration = ms(o.duration - (t - o.start));
          if (cur.kind !== "image") cur.in = ms(o.in + (t - o.start));
          else if (o.keys) cur.keys = shiftKeys(o.keys, o.start - t);
        } else {
          const highest = Math.min(next, cur.kind === "image" || !asset ? Infinity : o.start + (asset.duration - o.in));
          const t = Math.max(o.start + 0.1, Math.min(highest, snapTime(o.start + o.duration + dx, snapPoints([item.id]), reach)));
          cur.duration = ms(t - o.start);
        }
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (started && mode === "move")
        mutate((p) => {
          // Dropped on top of something: slide to the first free spot after it.
          for (const m of moving) {
            const it = p.items.find((i) => i.id === m.id);
            if (it) it.start = freeStart(p.items, it.trackId, it.start, it.duration, [it.id]);
          }
        });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const scrub = (kind: "seek" | "start" | "end") => (e: RPE<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const move = (ev: { clientX: number }) => {
      const t = ms(Math.min(Math.max(duration, 0.1), snapTime(timeAt(ev.clientX), kind === "seek" ? [] : snapPoints([]), snapping ? 8 / zoom : 0)));
      if (kind === "seek") return playback.seek(t);
      const r = useEditor.getState().ranges["timeline"];
      if (!r) return;
      setRange("timeline", kind === "start" ? { start: Math.min(t, r.end - 0.05), end: r.end } : { start: r.start, end: Math.max(t, r.start + 0.05) });
    };
    move(e);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const splitSel = () => {
    const ids = selection.length ? selection : items.filter((i) => playback.time > i.start && playback.time < i.start + i.duration).map((i) => i.id);
    mutate((p) => void splitItems(p, ids, playback.time), { history: true });
  };
  const addTrack = (kind: "video" | "audio") =>
    mutate((p) => {
      const n = p.tracks.filter((t) => t.kind === kind).length + 1;
      const track: Track = { id: uid(), kind, name: `${kind === "video" ? "V" : "A"}${n}`, muted: false };
      if (kind === "video") p.tracks.unshift(track);
      else p.tracks.push(track);
    }, { history: true });

  if (!project) return null;
  return (
    <section aria-label="Timeline" className="flex h-full flex-col bg-track">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b bg-panel px-2">
        <IconButton label="Split at playhead (S)" disabled={!items.length} onClick={splitSel}>
          <Scissors />
        </IconButton>
        <IconButton label="Duplicate (Ctrl+D)" disabled={!selection.length} onClick={() => mutate((p) => void duplicateItems(p, selection), { history: true })}>
          <Copy />
        </IconButton>
        <IconButton label="Remove from timeline (Delete)" disabled={!selection.length} onClick={() => (mutate((p) => void (p.items = p.items.filter((i) => !selection.includes(i.id))), { history: true }), set({ selection: [] }))}>
          <Trash2 />
        </IconButton>
        <IconButton label={snapping ? "Snapping on" : "Snapping off"} aria-pressed={snapping} className={cn("size-7", snapping && "text-primary")} onClick={() => set({ snapping: !snapping })}>
          <Magnet />
        </IconButton>
        <span className="mx-1 h-4 w-px bg-border" />
        <button className="rounded-sm px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => setRange("timeline", { start: ms(Math.min(playback.time, (range?.end ?? duration) - 0.05)), end: range?.end ?? duration })} disabled={!duration}>
          Mark in (I)
        </button>
        <button className="rounded-sm px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => setRange("timeline", { start: range?.start ?? 0, end: ms(Math.max(playback.time, (range?.start ?? 0) + 0.05)) })} disabled={!duration}>
          Mark out (O)
        </button>
        {range && (
          <>
            <span className="timecode text-xs text-primary">
              {formatTime(range.start, true)} – {formatTime(range.end, true)}
            </span>
            <button className="rounded-sm px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => setRange("timeline", null)}>
              Clear
            </button>
          </>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button className="rounded-sm px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => addTrack("video")}>
            + Video track
          </button>
          <button className="rounded-sm px-2 py-1 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => addTrack("audio")}>
            + Audio track
          </button>
          <IconButton label="Zoom out (-)" onClick={() => set({ zoom: Math.max(0.5, zoom / 1.4) })}>
            <Minus />
          </IconButton>
          <Slider aria-label="Timeline zoom" className="w-24" min={0} max={100} step={1} value={[(Math.log(zoom / 0.5) / Math.log(800)) * 100]} onValueChange={([v]) => set({ zoom: 0.5 * Math.pow(800, (v ?? 50) / 100) })} />
          <IconButton label="Zoom in (+)" onClick={() => set({ zoom: Math.min(400, zoom * 1.4) })}>
            <Plus />
          </IconButton>
          <IconButton label="Fit timeline in view" disabled={!duration} onClick={() => set({ zoom: Math.min(400, Math.max(0.5, (view.width - HEAD - 24) / Math.max(1, duration))) })}>
            <ZoomIn />
          </IconButton>
        </div>
      </div>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-auto"
        onDragOver={(e) => e.dataTransfer.types.includes("application/x-trimline-asset") && e.preventDefault()}
        onDrop={(e) => {
          const id = e.dataTransfer.getData("application/x-trimline-asset");
          const asset = assets.get(id);
          if (!asset) return;
          e.preventDefault();
          const t = timeAt(e.clientX);
          const tr = trackAt(e.clientY);
          mutate((p) => {
            const it = addAssetToTimeline(p, asset, t, tr?.id);
            if (it) set({ selection: [it.id], target: "timeline" });
          }, { history: true });
        }}
      >
        <div className="relative" style={{ width: width + HEAD, minHeight: "100%" }}>
          <div className="sticky top-0 z-30 flex" style={{ height: RULER }}>
            <div className="sticky left-0 z-40 shrink-0 border-b border-r bg-panel" style={{ width: HEAD }} />
            <div className="relative flex-1 cursor-pointer touch-none select-none border-b bg-panel" onPointerDown={scrub("seek")} role="slider" tabIndex={0} aria-label="Timeline playhead" aria-valuemin={0} aria-valuemax={duration} aria-valuenow={playback.time} onKeyDown={(e) => (e.key === "ArrowLeft" ? playback.seek(playback.time - 1) : e.key === "ArrowRight" ? playback.seek(playback.time + 1) : undefined)}>
              {ticks.map((t) => (
                <span key={t} className="timecode pointer-events-none absolute top-0 h-full border-l border-border pl-1 text-[10px] leading-[22px] text-muted-foreground" style={{ left: t * zoom }}>
                  {step < 1 ? formatTime(t, true) : formatTime(t)}
                </span>
              ))}
              {range && (
                <>
                  <div className="pointer-events-none absolute inset-y-0 bg-primary/25" style={{ left: range.start * zoom, width: (range.end - range.start) * zoom }} />
                  <div role="slider" tabIndex={0} aria-label="Range start" aria-valuenow={range.start} onPointerDown={scrub("start")} className="absolute inset-y-0 w-1.5 -translate-x-full cursor-ew-resize rounded-l-sm bg-primary" style={{ left: range.start * zoom }} />
                  <div role="slider" tabIndex={0} aria-label="Range end" aria-valuenow={range.end} onPointerDown={scrub("end")} className="absolute inset-y-0 w-1.5 cursor-ew-resize rounded-r-sm bg-primary" style={{ left: range.end * zoom }} />
                </>
              )}
            </div>
          </div>
          {tracks.map((t) => (
            <div key={t.id} className="flex" style={{ height: rowH(t) }}>
              <div className="sticky left-0 z-30 flex shrink-0 items-center gap-1 border-b border-r bg-panel px-2" style={{ width: HEAD }}>
                <span className="timecode text-xs font-medium">{t.name}</span>
                <span className="text-[10px] uppercase text-muted-foreground">{t.kind}</span>
                <IconButton
                  label={t.muted ? `Unmute track ${t.name}` : `Mute track ${t.name}`}
                  aria-pressed={t.muted}
                  className={cn("ml-auto size-6", t.muted && "text-warning")}
                  onClick={() =>
                    mutate((p) => {
                      const tr = p.tracks.find((x) => x.id === t.id);
                      if (tr) tr.muted = !tr.muted;
                    }, { history: true })
                  }
                >
                  {t.muted ? <VolumeX /> : <Volume2 />}
                </IconButton>
              </div>
              <div data-track={t.id} className="relative flex-1 border-b border-border/60" onPointerDown={(e) => e.target === e.currentTarget && set({ selection: [], target: "timeline" })}>
                {range && <div className="pointer-events-none absolute inset-y-0 bg-primary/10" style={{ left: range.start * zoom, width: (range.end - range.start) * zoom }} />}
                {items
                  .filter((i) => i.trackId === t.id && (i.start + i.duration) * zoom >= view.left - 200 && i.start * zoom <= view.left + view.width + 200)
                  .map((i) => (
                    <ItemBlock key={i.id} item={i} asset={assets.get(i.assetId)} zoom={zoom} height={rowH(t)} selected={selection.includes(i.id)} offline={missing.includes(i.assetId)} onDrag={dragItem} />
                  ))}
              </div>
            </div>
          ))}
          <div className="pointer-events-none absolute top-0" style={{ left: HEAD }}>
            <Playhead playback={playback} zoom={zoom} height={RULER + tracksHeight} />
          </div>
          {items.length === 0 && (
            <p className="pointer-events-none absolute text-xs text-muted-foreground" style={{ left: HEAD + 16, top: RULER + 16 }}>
              Drag a file from the media list onto a track, or press + on it. Video and images go on V tracks, sound on A tracks.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
