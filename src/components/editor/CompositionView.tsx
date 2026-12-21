import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as RPE,
  type ReactNode,
} from "react";
import { RotateCcw, Unplug } from "lucide-react";
import { drawCaptions } from "@/editor/captions";
import { moveAt, outputSize, pictureBox, placeLayer, settleMove } from "@/editor/composition";
import { urlFor } from "@/editor/media";
import type { Playback } from "@/editor/playback";
import {
  ASPECTS,
  type Asset,
  type CaptionSegment,
  type CaptionStyle,
  type Composition,
  type Layer,
  type Move,
} from "@/editor/types";
import { cn } from "@/lib/utils";

/** Lets the user drag a picture in the preview to move it and drag its corners to resize it. */
export type MoveEditing = {
  /** Which layer shows its frame. Leave out to let the preview keep track itself. */
  selected?: string | null;
  onSelect?: (layerId: string | null) => void;
  /** Called once when a drag really starts. */
  onBegin?: () => void;
  /** New position and size for a layer; undefined puts it back where Fill or Fit places it. */
  onChange: (layerId: string, move: Move | undefined) => void;
  onEnd?: () => void;
};

type Props = {
  comp: Composition;
  assets: Map<string, Asset>;
  playback: Playback;
  captions?: { segments: CaptionSegment[]; style: CaptionStyle } | undefined;
  className?: string;
  children?: ReactNode;
  /** Bumped when files are relinked so the view picks up new sources. */
  filesVersion?: number;
  moving?: MoveEditing;
};

/**
 * Live preview of a clip. Layers are placed with the same maths the exporter uses and captions
 * are painted by the same function, at the export's pixel grid, then scaled to fit.
 */
export function CompositionView({
  comp,
  assets,
  playback,
  captions,
  className,
  children,
  filesVersion,
  moving,
}: Props) {
  const a = ASPECTS[comp.aspect];
  const els = useRef(new Map<string, HTMLMediaElement>());
  const wraps = useRef(new Map<string, HTMLElement>());
  const canvas = useRef<HTMLCanvasElement>(null);
  const out = outputSize(comp.aspect, 720);
  const compRef = useRef(comp);
  compRef.current = comp;
  /** Files whose picture the built-in player could not show. */
  const [noPicture, setNoPicture] = useState<string[]>([]);
  const flag = (assetId: string) =>
    setNoPicture((cur) => (cur.includes(assetId) ? cur : [...cur, assetId]));
  useEffect(() => setNoPicture([]), [filesVersion]);
  const root = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState<string | null>(null);
  const [guide, setGuide] = useState({ x: false, y: false });
  /** The clock, followed only while some picture moves over time, so those pictures are redrawn as it runs. */
  const [now, setNow] = useState(0);
  const selectedId = !moving ? null : moving.selected !== undefined ? moving.selected : own;
  /** A layer's picture on the output, in the output's own units: where Fill/Fit puts it, where it is now, and the part that shows. */
  const geometry = (l: Layer) => {
    const asset = assets.get(l.assetId);
    if (!asset || l.kind === "audio") return null;
    const args = [asset.width || 16, asset.height || 9, a.w, a.h, l.fit, l.crop, l.dest] as const;
    const mv = moveAt(l, playback.time);
    return {
      base: pictureBox(...args),
      box: pictureBox(...args, mv),
      shown: placeLayer(...args, mv),
    };
  };
  const drag = (e: RPE<HTMLElement>, l: Layer, mode: "move" | "scale") => {
    const g = geometry(l);
    const r = root.current?.getBoundingClientRect();
    if (!g || !r || !moving) return;
    e.preventDefault();
    const from = moveAt(l, playback.time) ?? { x: 0, y: 0, scale: 1 };
    const cx = r.left + ((g.box.x + g.box.w / 2) / a.w) * r.width;
    const cy = r.top + ((g.box.y + g.box.h / 2) / a.h) * r.height;
    const reach = Math.hypot(e.clientX - cx, e.clientY - cy) || 1;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let began = false;
    const onMove = (ev: PointerEvent) => {
      // A plain click only selects; the picture moves once the pointer has really travelled.
      if (!began && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      if (!began) moving.onBegin?.();
      began = true;
      const next =
        mode === "move"
          ? {
              ...from,
              x: from.x + (ev.clientX - x0) / r.width,
              y: from.y + (ev.clientY - y0) / r.height,
            }
          : { ...from, scale: (from.scale * Math.hypot(ev.clientX - cx, ev.clientY - cy)) / reach };
      const settled = settleMove(
        next,
        (g.base.x + g.base.w / 2) / a.w,
        (g.base.y + g.base.h / 2) / a.h,
        mode === "move" && !ev.altKey,
      );
      setGuide({ x: settled.snapX, y: settled.snapY });
      moving.onChange(l.id, settled.move);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setGuide({ x: false, y: false });
      if (began) moving.onEnd?.();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };
  const pick = (e: RPE<HTMLElement>) => {
    const r = root.current?.getBoundingClientRect();
    if (!r || e.button !== 0) return;
    const x = ((e.clientX - r.left) / r.width) * a.w;
    const y = ((e.clientY - r.top) / r.height) * a.h;
    const t = playback.time;
    // Topmost picture under the pointer at this moment.
    const hit = [...comp.layers].reverse().find((l) => {
      const s = geometry(l)?.shown;
      return (
        !!s &&
        t >= l.start &&
        t < l.start + l.duration &&
        x >= s.dx &&
        x <= s.dx + s.dw &&
        y >= s.dy &&
        y <= s.dy + s.dh
      );
    });
    setOwn(hit?.id ?? null);
    moving?.onSelect?.(hit?.id ?? null);
    if (hit) drag(e, hit, "move");
  };
  const selected = comp.layers.find((l) => l.id === selectedId);
  const frame = selected ? geometry(selected) : null;
  const capRef = useRef(captions);
  capRef.current = captions;

  useEffect(() => {
    playback.setDuration(comp.duration);
  }, [playback, comp.duration]);

  useEffect(() => {
    const sync = () => {
      const t = playback.time;
      const c = compRef.current;
      if (c.layers.some((l) => l.keys?.length)) setNow(t);
      for (const l of c.layers) {
        const on = t >= l.start && t < l.start + l.duration;
        const wrap = wraps.current.get(l.id);
        if (wrap) wrap.style.visibility = on ? "visible" : "hidden";
        const el = els.current.get(l.id);
        if (!el) continue;
        el.volume = Math.min(1, Math.max(0, l.volume));
        el.muted = l.muted;
        if (!on) {
          if (!el.paused) el.pause();
          continue;
        }
        const want = l.in + (t - l.start);
        if (playback.playing) {
          if (el.paused) {
            if (Math.abs(el.currentTime - want) > 0.05) el.currentTime = want;
            el.play().catch(() => undefined);
          } else if (Math.abs(el.currentTime - want) > 0.3) el.currentTime = want;
        } else {
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - want) > 0.01) el.currentTime = want;
        }
      }
      const cv = canvas.current;
      const ctx = cv?.getContext("2d");
      if (cv && ctx) {
        ctx.clearRect(0, 0, cv.width, cv.height);
        const cap = capRef.current;
        if (cap) drawCaptions(ctx, cv.width, cv.height, cap.segments, cap.style, t);
      }
    };
    playback.master = () => {
      for (const l of compRef.current.layers) {
        const el = els.current.get(l.id);
        if (
          el &&
          !el.paused &&
          !el.seeking &&
          el.readyState >= 3 &&
          playback.time >= l.start &&
          playback.time < l.start + l.duration
        )
          return l.start + (el.currentTime - l.in);
      }
      return null;
    };
    playback.waiting = () => {
      const t = playback.time;
      for (const l of compRef.current.layers) {
        const el = els.current.get(l.id);
        if (
          el &&
          !el.error &&
          el.networkState !== 3 &&
          t >= l.start &&
          t < l.start + l.duration &&
          (el.seeking || el.readyState < 3)
        )
          return true;
      }
      return false;
    };
    sync();
    const off = playback.subscribe(sync);
    return () => {
      off();
      playback.master = null;
      playback.waiting = null;
    };
  }, [playback, comp, captions, filesVersion]);

  const placed = useMemo(
    () =>
      comp.layers.map((l) => {
        const asset = assets.get(l.assetId);
        const url = urlFor(l.assetId);
        if (!asset || l.kind === "audio") return { l, asset, url, box: null };
        const p = placeLayer(
          asset.width || 16,
          asset.height || 9,
          a.w,
          a.h,
          l.fit,
          l.crop,
          l.dest,
          moveAt(l, playback.time),
        );
        return { l, asset, url, box: p };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [comp, assets, a.w, a.h, filesVersion, now],
  );
  const offline = placed.filter((p) => !p.url).map((p) => p.asset?.name ?? "a source file");

  return (
    <div
      ref={root}
      className={cn(
        "relative max-h-full max-w-full bg-black shadow-lg ring-1 ring-border",
        className,
      )}
      style={{ aspectRatio: `${a.w} / ${a.h}`, height: "100%" }}
    >
      <div className="absolute inset-0 overflow-hidden">
        {placed.map(({ l, asset, url, box }) => {
          if (!url || !asset) return null;
          if (l.kind === "audio" || !box)
            return (
              <audio
                key={l.id}
                src={url}
                preload="auto"
                ref={(el) => {
                  if (el) els.current.set(l.id, el);
                  else els.current.delete(l.id);
                }}
              />
            );
          const pct = (n: number, of: number) => `${(n / of) * 100}%`;
          const inner = {
            position: "absolute" as const,
            maxWidth: "none",
            width: pct(asset.width, box.sw),
            height: pct(asset.height, box.sh),
            left: pct(-box.sx, box.sw),
            top: pct(-box.sy, box.sh),
          };
          return (
            <div
              key={l.id}
              ref={(el) => {
                if (el) wraps.current.set(l.id, el);
                else wraps.current.delete(l.id);
              }}
              className="absolute overflow-hidden"
              style={{
                left: pct(box.dx, a.w),
                top: pct(box.dy, a.h),
                width: pct(box.dw, a.w),
                height: pct(box.dh, a.h),
              }}
            >
              {l.kind === "image" ? (
                <img src={url} alt="" draggable={false} style={inner} />
              ) : (
                <video
                  src={url}
                  playsInline
                  preload="auto"
                  style={{ ...inner, objectFit: "fill" }}
                  onError={() => flag(l.assetId)}
                  onLoadedMetadata={(e) => e.currentTarget.videoWidth === 0 && flag(l.assetId)}
                  ref={(el) => {
                    if (el) els.current.set(l.id, el);
                    else els.current.delete(l.id);
                  }}
                />
              )}
            </div>
          );
        })}
        <canvas
          ref={canvas}
          width={out.width}
          height={out.height}
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
        {offline.length > 0 && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-canvas/90 p-4 text-center text-muted-foreground">
            <Unplug className="size-6" />
            <p className="text-xs">Media offline: {offline[0]}</p>
          </div>
        )}
        {offline.length === 0 && noPicture.some((id) => placed.some((p) => p.l.assetId === id)) && (
          <div
            role="status"
            className="absolute inset-0 flex items-center justify-center overflow-hidden bg-canvas/90 p-2 text-center text-[11px] leading-tight text-muted-foreground"
          >
            <p>
              No picture: this computer cannot show{" "}
              {assets
                .get(noPicture.find((id) => placed.some((p) => p.l.assetId === id)) ?? "")
                ?.videoCodec?.toUpperCase() ?? "this"}{" "}
              video. Convert the file to H.264 MP4 to preview it.
            </p>
          </div>
        )}
        {children}
      </div>
      {moving && offline.length === 0 && (
        <>
          <div
            data-testid="picture-surface"
            title="Drag the picture to move it. Drag a corner to resize it."
            className="absolute inset-0 cursor-move touch-none"
            onPointerDown={pick}
          />
          {guide.x && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-primary"
            />
          )}
          {guide.y && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-primary"
            />
          )}
          {selected && frame && (
            <>
              <div
                data-testid="picture-frame"
                aria-hidden
                className="pointer-events-none absolute border border-primary"
                style={{
                  left: `${(frame.box.x / a.w) * 100}%`,
                  top: `${(frame.box.y / a.h) * 100}%`,
                  width: `${(frame.box.w / a.w) * 100}%`,
                  height: `${(frame.box.h / a.h) * 100}%`,
                }}
              />
              {frame.shown.dw > 0 &&
                (["top left", "top right", "bottom left", "bottom right"] as const).map(
                  (corner) => (
                    <button
                      key={corner}
                      type="button"
                      aria-label={`Resize picture, ${corner} corner`}
                      className={cn(
                        "absolute size-3 -translate-x-1/2 -translate-y-1/2 touch-none rounded-[2px] border border-background bg-primary",
                        corner === "top left" || corner === "bottom right"
                          ? "cursor-nwse-resize"
                          : "cursor-nesw-resize",
                      )}
                      style={{
                        left: `${((frame.shown.dx + (corner.endsWith("right") ? frame.shown.dw : 0)) / a.w) * 100}%`,
                        top: `${((frame.shown.dy + (corner.startsWith("bottom") ? frame.shown.dh : 0)) / a.h) * 100}%`,
                      }}
                      onPointerDown={(e) => (e.stopPropagation(), drag(e, selected, "scale"))}
                    />
                  ),
                )}
              {(selected.move || !!selected.keys?.length) && (
                <button
                  type="button"
                  className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-sm border bg-background/90 px-1.5 py-0.5 text-[11px] text-foreground hover:bg-secondary"
                  onClick={() => moving.onChange(selected.id, undefined)}
                >
                  <RotateCcw className="size-3" /> Reset
                </button>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
