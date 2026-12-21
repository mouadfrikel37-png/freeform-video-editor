import { useRef, type PointerEvent as RPE } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, SkipBack } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { usePlaybackTime, usePlaying, type Playback } from "@/editor/playback";
import { formatTime, ms } from "@/editor/time";
import { cn } from "@/lib/utils";

export function Tip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function IconButton({ label, className, ...props }: React.ComponentProps<typeof Button> & { label: string }) {
  return (
    <Tip label={label}>
      <Button variant="ghost" size="icon" aria-label={label} className={cn("size-7", className)} {...props} />
    </Tip>
  );
}

type Range = { start: number; end: number };

/** Play controls, timecode and a scrub bar. With `range`, the bar carries draggable in and out handles. */
export function Transport({ playback, duration, fps = 30, range, onRange, className }: { playback: Playback; duration: number; fps?: number; range?: Range | null; onRange?: (r: Range) => void; className?: string }) {
  const time = usePlaybackTime(playback);
  const playing = usePlaying(playback);
  const bar = useRef<HTMLDivElement>(null);
  const frame = 1 / (fps > 0 ? fps : 30);
  const at = (e: { clientX: number }) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r || !duration) return 0;
    return ms(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * duration);
  };
  const drag = (kind: "seek" | "start" | "end") => (e: RPE<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const move = (ev: { clientX: number }) => {
      const t = at(ev);
      if (kind === "seek") playback.seek(t);
      else if (range && onRange) {
        if (kind === "start") onRange({ start: Math.min(t, range.end - frame), end: range.end });
        else onRange({ start: range.start, end: Math.max(t, range.start + frame) });
        playback.seek(t);
      }
    };
    move(e);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const pct = (t: number) => `${duration ? (t / duration) * 100 : 0}%`;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div
        ref={bar}
        role="slider"
        tabIndex={0}
        aria-label="Playhead"
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={time}
        aria-valuetext={formatTime(time, true)}
        onPointerDown={drag("seek")}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") playback.seek(time - (e.shiftKey ? 1 : frame));
          if (e.key === "ArrowRight") playback.seek(time + (e.shiftKey ? 1 : frame));
        }}
        className="relative h-5 cursor-pointer touch-none select-none"
      >
        <div className="absolute inset-x-0 top-2 h-1 rounded-full bg-muted" />
        {range && <div className="absolute top-2 h-1 bg-primary/50" style={{ left: pct(range.start), width: pct(range.end - range.start) }} />}
        {range && onRange && (
          <>
            <div role="slider" tabIndex={0} aria-label="Range start" aria-valuenow={range.start} aria-valuetext={formatTime(range.start, true)} onPointerDown={drag("start")} className="absolute top-0 h-5 w-1.5 -translate-x-full cursor-ew-resize rounded-l-sm bg-primary" style={{ left: pct(range.start) }} />
            <div role="slider" tabIndex={0} aria-label="Range end" aria-valuenow={range.end} aria-valuetext={formatTime(range.end, true)} onPointerDown={drag("end")} className="absolute top-0 h-5 w-1.5 cursor-ew-resize rounded-r-sm bg-primary" style={{ left: pct(range.end) }} />
          </>
        )}
        <div className="pointer-events-none absolute top-0.5 h-4 w-0.5 -translate-x-1/2 bg-foreground" style={{ left: pct(time) }} />
      </div>
      <div className="flex items-center gap-1">
        <IconButton label="Go to start" onClick={() => playback.seek(range?.start ?? 0)}>
          <SkipBack />
        </IconButton>
        <IconButton label="Back one frame (←)" onClick={() => (playback.pause(), playback.seek(time - frame))}>
          <ChevronLeft />
        </IconButton>
        <Tip label={playing ? "Pause (Space)" : "Play (Space)"}>
          <Button size="icon" aria-label={playing ? "Pause" : "Play"} className="size-8 rounded-full" onClick={() => playback.toggle()}>
            {playing ? <Pause /> : <Play />}
          </Button>
        </Tip>
        <IconButton label="Forward one frame (→)" onClick={() => (playback.pause(), playback.seek(time + frame))}>
          <ChevronRight />
        </IconButton>
        <span className="timecode ml-2 text-xs text-foreground" aria-live="off">
          {formatTime(time, true)}
        </span>
        <span className="timecode text-xs text-muted-foreground">/ {formatTime(duration, true)}</span>
      </div>
    </div>
  );
}
