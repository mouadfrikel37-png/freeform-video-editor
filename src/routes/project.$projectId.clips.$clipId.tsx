import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type PointerEvent as RPE } from "react";
import { ArrowLeft, Captions, Download, Merge, Plus, Scissors, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CompositionView } from "@/components/editor/CompositionView";
import { ProgressBar } from "@/components/editor/ProgressBar";
import { TimeField } from "@/components/editor/TimeField";
import { IconButton, Transport } from "@/components/editor/Transport";
import { cancelCaptions, generateCaptions, useCaptionJobs } from "@/editor/captionJobs";
import { activeSegment, editSegmentText, mergeSegments, sortSegments, splitSegment } from "@/editor/captions";
import { canGrow, retime, setMoveAt } from "@/editor/composition";
import { useAssets, usePlayback } from "@/editor/hooks";
import { usePlaybackTime, type Playback } from "@/editor/playback";
import { updateClip, useEditor } from "@/editor/store";
import { formatDuration, formatTime, ms } from "@/editor/time";
import { MODELS } from "@/editor/transcribe";
import { DEFAULT_CAPTION_STYLE, uid, type CaptionSegment, type CaptionStyle, type Clip } from "@/editor/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/project/$projectId/clips/$clipId")({ component: ClipEditorPage });

const FONTS: [string, string][] = [["Segoe UI, Arial, sans-serif", "Segoe UI"], ["Arial, Helvetica, sans-serif", "Arial"], ["Impact, 'Arial Black', sans-serif", "Impact"], ["'Arial Black', Arial, sans-serif", "Arial Black"], ["Georgia, 'Times New Roman', serif", "Georgia"], ["'Courier New', monospace", "Courier New"], ["'Comic Sans MS', cursive", "Comic Sans"], ["Verdana, sans-serif", "Verdana"]];

/** Every caption change goes through here: it touches this clip only and marks its captions as hand-edited. */
const editCaptions = (clipId: string, fn: (segs: CaptionSegment[]) => CaptionSegment[]) =>
  updateClip(clipId, (c) => {
    c.captions = sortSegments(fn(c.captions));
    c.captionState = c.captions.length ? "edited" : "none";
  });
const editStyle = (clipId: string, patch: Partial<CaptionStyle>) => updateClip(clipId, (c) => void Object.assign(c.captionStyle, patch));

function Transcript({ clip, playback }: { clip: Clip; playback: Playback }) {
  const t = usePlaybackTime(playback);
  const active = activeSegment(clip.captions, t);
  const list = useRef<HTMLOListElement>(null);
  const dur = clip.composition.duration;
  useEffect(() => {
    if (playback.playing && active) list.current?.querySelector(`[data-seg="${active.id}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active?.id, playback]); // eslint-disable-line react-hooks/exhaustive-deps
  const insert = () => {
    const start = ms(Math.min(t, Math.max(0, dur - 0.3)));
    const next = clip.captions.find((s) => s.start > start);
    const end = ms(Math.min(dur, next ? next.start : start + 2, start + 2));
    const inside = clip.captions.find((s) => start >= s.start && start < s.end);
    editCaptions(clip.id, (segs) => [...segs.map((s) => (s.id === inside?.id ? { ...s, end: start } : s)).filter((s) => s.end - s.start > 0.04), { id: uid(), start, end: Math.max(end, start + 0.3), text: "" }]);
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b p-2">
        <Button size="sm" variant="secondary" className="h-7" onClick={insert}>
          <Plus /> Add at playhead
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7"
          disabled={!active}
          onClick={() =>
            active &&
            editCaptions(clip.id, (segs) => {
              const parts = splitSegment(active, t);
              return parts ? [...segs.filter((s) => s.id !== active.id), ...parts] : segs;
            })
          }
        >
          <Scissors /> Split at playhead
        </Button>
      </div>
      {clip.captions.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
          <Captions className="size-6" />
          <p className="text-foreground">This clip has no captions</p>
          <p className="text-xs">Generate them from this clip's speech with the button above, or press “Add at playhead” and type your own.</p>
        </div>
      ) : (
        <ol ref={list} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
          {clip.captions.map((s, i) => {
            const next = clip.captions[i + 1];
            const prev = clip.captions[i - 1];
            const upd = (patch: Partial<CaptionSegment>) => editCaptions(clip.id, (segs) => segs.map((x) => (x.id === s.id ? { ...x, ...patch } : x)));
            return (
              <li key={s.id} data-seg={s.id} className={cn("rounded-sm border bg-card p-1.5", active?.id === s.id && "border-primary bg-accent/40")} onClick={() => playback.seek(s.start + 0.001)}>
                <div className="flex items-center gap-1">
                  <TimeField label="Caption start" className="h-7 w-[6.75rem] px-2 text-xs" value={s.start} onChange={(v) => v !== null && v >= (prev?.end ?? 0) && v < s.end - 0.04 && upd({ start: v })} />
                  <span className="text-muted-foreground">→</span>
                  <TimeField label="Caption end" className="h-7 w-[6.75rem] px-2 text-xs" value={s.end} onChange={(v) => v !== null && v > s.start + 0.04 && v <= (next?.start ?? dur) + 0.0005 && upd({ end: Math.min(v, dur) })} />
                  <IconButton label="Merge with next caption" className="ml-auto size-6" disabled={!next} onClick={(e) => (e.stopPropagation(), next && editCaptions(clip.id, (segs) => [...segs.filter((x) => x.id !== s.id && x.id !== next.id), mergeSegments(s, next)]))}>
                    <Merge />
                  </IconButton>
                  <IconButton label="Delete caption" className="size-6" onClick={(e) => (e.stopPropagation(), editCaptions(clip.id, (segs) => segs.filter((x) => x.id !== s.id)))}>
                    <Trash2 />
                  </IconButton>
                </div>
                <Textarea aria-label={`Caption text at ${formatTime(s.start, true)}`} rows={1} value={s.text} placeholder="Type the caption" onChange={(e) => editCaptions(clip.id, (segs) => segs.map((x) => (x.id === s.id ? editSegmentText(x, e.target.value) : x)))} className="mt-1 min-h-0 resize-none px-2 py-1 text-sm [field-sizing:content]" />
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </div>
  );
}
const Color = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => <input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-7 w-10 cursor-pointer rounded-sm border bg-transparent p-0.5" />;

function StylePanel({ clip }: { clip: Clip }) {
  const s = clip.captionStyle;
  const set = (patch: Partial<CaptionStyle>) => editStyle(clip.id, patch);
  const timed = clip.captions.some((c) => c.words?.length);
  return (
    <div className="h-full space-y-3 overflow-y-auto p-3">
      <Row label="Show captions">
        <Select value={clip.captionMode} onValueChange={(v) => updateClip(clip.id, (c) => void (c.captionMode = v as Clip["captionMode"]))}>
          <SelectTrigger aria-label="Show captions" className="h-7 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="burn">Burned into the video</SelectItem>
            <SelectItem value="sidecar">Separate subtitle file</SelectItem>
            <SelectItem value="none">Not shown (clean video)</SelectItem>
          </SelectContent>
        </Select>
      </Row>
      <Row label="Font">
        <Select value={s.font} onValueChange={(v) => set({ font: v })}>
          <SelectTrigger aria-label="Font" className="h-7 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FONTS.map(([v, l]) => (
              <SelectItem key={v} value={v} style={{ fontFamily: v }}>
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
      <Row label={`Size ${s.size.toFixed(1)}%`}>
        <Slider aria-label="Font size" min={1.5} max={12} step={0.1} value={[s.size]} onValueChange={([v]) => set({ size: v ?? s.size })} />
      </Row>
      <Row label="Weight">
        <ToggleGroup type="single" size="sm" variant="outline" value={String(s.weight)} onValueChange={(v) => v && set({ weight: Number(v) as CaptionStyle["weight"] })}>
          <ToggleGroupItem value="400" className="h-7 px-2 text-xs">Regular</ToggleGroupItem>
          <ToggleGroupItem value="600" className="h-7 px-2 text-xs">Semi</ToggleGroupItem>
          <ToggleGroupItem value="700" className="h-7 px-2 text-xs">Bold</ToggleGroupItem>
          <ToggleGroupItem value="800" className="h-7 px-2 text-xs">Heavy</ToggleGroupItem>
        </ToggleGroup>
      </Row>
      <Row label="Text colour">
        <Color label="Text colour" value={s.color} onChange={(v) => set({ color: v })} />
        <label className="flex items-center gap-1.5 text-xs">
          <Switch checked={s.uppercase} onCheckedChange={(c) => set({ uppercase: c })} /> ALL CAPS
        </label>
      </Row>
      <Row label="Outline">
        <Color label="Outline colour" value={s.outlineColor} onChange={(v) => set({ outlineColor: v })} />
        <Slider aria-label="Outline width" min={0} max={16} step={0.5} value={[s.outlineWidth]} onValueChange={([v]) => set({ outlineWidth: v ?? 0 })} />
      </Row>
      <Row label="Background">
        <Color label="Background colour" value={s.background} onChange={(v) => set({ background: v })} />
        <Slider aria-label="Background opacity" min={0} max={1} step={0.05} value={[s.backgroundOpacity]} onValueChange={([v]) => set({ backgroundOpacity: v ?? 0 })} />
      </Row>
      <Row label="Alignment">
        <ToggleGroup type="single" size="sm" variant="outline" value={s.align} onValueChange={(v) => v && set({ align: v as CaptionStyle["align"] })}>
          <ToggleGroupItem value="left" className="h-7 px-2 text-xs">Left</ToggleGroupItem>
          <ToggleGroupItem value="center" className="h-7 px-2 text-xs">Centre</ToggleGroupItem>
          <ToggleGroupItem value="right" className="h-7 px-2 text-xs">Right</ToggleGroupItem>
        </ToggleGroup>
      </Row>
      <Row label="Height on screen">
        <Slider aria-label="Vertical position" min={0.05} max={0.95} step={0.01} value={[s.position]} onValueChange={([v]) => set({ position: v ?? s.position })} />
      </Row>
      <Row label={`Side margin ${Math.round(s.margin * 100)}%`}>
        <Slider aria-label="Safe margin" min={0.02} max={0.25} step={0.01} value={[s.margin]} onValueChange={([v]) => set({ margin: v ?? s.margin })} />
      </Row>
      <p className="text-xs text-muted-foreground">Lines wrap automatically inside the side margins.</p>
      <Row label="Spoken word">
        <Switch aria-label="Highlight the word being spoken" checked={s.highlightWord} disabled={!timed} onCheckedChange={(c) => set({ highlightWord: c })} />
        <Color label="Highlight colour" value={s.highlightColor} onChange={(v) => set({ highlightColor: v })} />
      </Row>
      <p className="text-xs text-muted-foreground">{timed ? "The word being spoken changes colour. A caption whose word count you change falls back to plain text, because its word timings no longer match." : "Word highlighting needs generated captions with word timings; hand-typed captions have none."}</p>
      <Button size="sm" variant="ghost" onClick={() => set({ ...DEFAULT_CAPTION_STYLE })}>
        Reset style
      </Button>
    </div>
  );
}

function TrimPanel({ clip }: { clip: Clip }) {
  const assets = useAssets();
  const [start, setStart] = useState<number | null>(clip.sourceStart);
  const [end, setEnd] = useState<number | null>(clip.sourceEnd);
  useEffect(() => (setStart(clip.sourceStart), setEnd(clip.sourceEnd)), [clip.sourceStart, clip.sourceEnd]);
  const grow = canGrow(clip.composition);
  const limit = grow ? Math.min(...clip.composition.layers.map((l) => assets.get(l.assetId)?.duration ?? 0)) : clip.sourceEnd;
  const lower = grow ? 0 : clip.sourceStart;
  const error = start === null || end === null ? "Enter both times as MM:SS or HH:MM:SS.mmm." : end <= start ? "End must be after start." : start < lower - 0.0005 ? `Start cannot be before ${formatTime(lower, true)}.` : end > limit + 0.0005 ? `End cannot be after ${formatTime(limit, true)}.` : null;
  const changed = start !== clip.sourceStart || end !== clip.sourceEnd;
  const apply = () => {
    if (error || start === null || end === null) return;
    const from = start - clip.sourceStart;
    const to = end - clip.sourceStart;
    updateClip(clip.id, (c) => {
      c.composition = retime(c.composition, from, to);
      c.sourceStart = start;
      c.sourceEnd = end;
      // Captions keep their place against the picture; ones now outside the clip are dropped.
      c.captions = c.captions
        .map((s) => {
          const seg: CaptionSegment = { ...s, start: ms(Math.max(0, s.start - from)), end: ms(Math.min(to - from, s.end - from)) };
          if (s.words) seg.words = s.words.map((w) => ({ ...w, start: ms(w.start - from), end: ms(w.end - from) })).filter((w) => w.end > 0 && w.start < to - from);
          return seg;
        })
        .filter((s) => s.end - s.start > 0.05);
      if (!c.captions.length) c.captionState = "none";
    });
  };
  return (
    <div className="h-full space-y-3 overflow-y-auto p-3">
      <p className="text-xs text-muted-foreground">
        Cut from <span className="text-foreground">{clip.sourceLabel}</span>. {grow ? "You can move either end anywhere in the source." : "This clip is a frozen copy of the timeline, so its ends can only move inward."}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="trim-start">Start in source</Label>
          <TimeField id="trim-start" value={start} onChange={setStart} allowInvalid />
        </div>
        <div className="space-y-1">
          <Label htmlFor="trim-end">End (not included)</Label>
          <TimeField id="trim-end" value={end} onChange={setEnd} allowInvalid />
        </div>
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : <p className="timecode text-xs">New length: {formatDuration((end ?? 0) - (start ?? 0))}</p>}
      <Button size="sm" disabled={!!error || !changed} onClick={apply}>
        Apply new range
      </Button>
      <p className="text-xs text-muted-foreground">Only this clip changes. Captions stay lined up with the picture, and any that fall outside the new range are removed.</p>
    </div>
  );
}

function ClipTimeline({ clip, playback }: { clip: Clip; playback: Playback }) {
  const t = usePlaybackTime(playback);
  const ref = useRef<HTMLDivElement>(null);
  const dur = clip.composition.duration;
  const pct = (x: number) => `${(x / dur) * 100}%`;
  const at = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    return r ? ms(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * dur) : 0;
  };
  const drag = (e: RPE<HTMLElement>, seg: CaptionSegment | null, edge: "start" | "end" | "seek") => {
    e.preventDefault();
    e.stopPropagation();
    const i = seg ? clip.captions.findIndex((s) => s.id === seg.id) : -1;
    const lo = clip.captions[i - 1]?.end ?? 0;
    const hi = clip.captions[i + 1]?.start ?? dur;
    const move = (ev: { clientX: number }) => {
      const x = at(ev.clientX);
      if (!seg || edge === "seek") return playback.seek(x);
      editCaptions(clip.id, (segs) => segs.map((s) => (s.id !== seg.id ? s : edge === "start" ? { ...s, start: Math.max(lo, Math.min(x, s.end - 0.1)) } : { ...s, end: Math.min(hi, Math.max(x, s.start + 0.1)) })));
    };
    move(e);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const marks = Array.from({ length: 11 }, (_, i) => (dur * i) / 10);
  return (
    <section aria-label="Clip timeline" className="shrink-0 border-t bg-track px-3 pb-3 pt-1">
      <div ref={ref} className="relative h-20 touch-none select-none" onPointerDown={(e) => drag(e, null, "seek")}>
        <div className="relative h-5 border-b">
          {marks.map((m) => (
            <span key={m} className="timecode absolute top-0 border-l border-border pl-1 text-[10px] leading-5 text-muted-foreground" style={{ left: pct(m) }}>
              {formatTime(m, dur < 30)}
            </span>
          ))}
        </div>
        <div className="relative mt-1 h-6 rounded-sm bg-clip-video/60">
          <span className="absolute left-1.5 top-0.5 truncate text-[10px] leading-5 text-white/90">{clip.sourceLabel}</span>
        </div>
        <div className="relative mt-1 h-7">
          {clip.captions.map((s) => (
            <div key={s.id} title={s.text} className={cn("absolute inset-y-0 overflow-hidden rounded-sm bg-primary/30 ring-1 ring-primary/60", t >= s.start && t < s.end && "bg-primary/60")} style={{ left: pct(s.start), width: pct(s.end - s.start) }}>
              <span className="pointer-events-none block truncate px-1.5 text-[10px] leading-7">{s.text}</span>
              <span role="slider" tabIndex={0} aria-label={`Start of caption “${s.text.slice(0, 30)}”`} aria-valuenow={s.start} onPointerDown={(e) => drag(e, s, "start")} className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize hover:bg-primary" />
              <span role="slider" tabIndex={0} aria-label={`End of caption “${s.text.slice(0, 30)}”`} aria-valuenow={s.end} onPointerDown={(e) => drag(e, s, "end")} className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize hover:bg-primary" />
            </div>
          ))}
          {clip.captions.length === 0 && <span className="text-[10px] leading-7 text-muted-foreground">Captions appear here. Drag their ends to retime them.</span>}
        </div>
        <div className="pointer-events-none absolute inset-y-0 w-px bg-foreground" style={{ left: pct(t) }} />
      </div>
    </section>
  );
}

function ClipEditorPage() {
  const { projectId, clipId } = Route.useParams();
  const clip = useEditor((s) => s.project?.clips.find((c) => c.id === clipId));
  const filesVersion = useEditor((s) => s.filesVersion);
  const job = useCaptionJobs((s) => s.job);
  const notice = useCaptionJobs((s) => s.notices[clipId]);
  const assets = useAssets();
  const playback = usePlayback(clipId);
  const [guides, setGuides] = useState(true);
  const [modelId, setModelId] = useState("base");
  const [confirm, setConfirm] = useState(false);
  const fps = clip ? (clip.composition.layers.map((l) => assets.get(l.assetId)?.fps ?? 0).find((f) => f > 0) ?? 30) : 30;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [role=dialog], [role=slider], [role=combobox], button")) return;
      if (e.key === " ") playback.toggle();
      else if (e.key === "ArrowLeft") playback.seek(playback.time - (e.shiftKey ? 1 : 1 / fps));
      else if (e.key === "ArrowRight") playback.seek(playback.time + (e.shiftKey ? 1 : 1 / fps));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playback, fps]);

  if (!clip)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p>This clip no longer exists.</p>
        <Button asChild>
          <Link to="/project/$projectId/clips" params={{ projectId }}>
            Back to Clips
          </Link>
        </Button>
      </div>
    );
  const model = MODELS.find((m) => m.id === modelId) ?? MODELS[0];
  const mine = job?.clipId === clip.id;
  const s = clip.captionStyle;
  const generate = () => model && void generateCaptions(clip.id, model, clip.captionLanguage ?? "auto");
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-panel px-2">
        <Button size="sm" variant="secondary" className="h-7" asChild>
          <Link to="/project/$projectId/clips" params={{ projectId }}>
            <ArrowLeft /> Back to Clips
          </Link>
        </Button>
        <h1 className="min-w-0 truncate text-sm font-medium">{clip.title}</h1>
        <span className="timecode shrink-0 text-xs text-muted-foreground">
          {formatDuration(clip.composition.duration)} · {formatTime(clip.sourceStart, true)} – {formatTime(clip.sourceEnd, true)}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {mine && job ? (
            <div className="flex items-center gap-2" role="status">
              <span className="max-w-64 truncate text-xs">{job.label}</span>
              <ProgressBar value={job.value} label="Caption generation" className="w-28" />
              <IconButton label="Cancel caption generation" onClick={cancelCaptions}>
                <X />
              </IconButton>
            </div>
          ) : confirm ? (
            <div className="flex items-center gap-1.5 text-xs" role="alertdialog" aria-label="Replace edited captions">
              Replace your edited captions?
              <Button size="sm" variant="secondary" className="h-7" onClick={() => setConfirm(false)}>
                Keep
              </Button>
              <Button size="sm" className="h-7" onClick={() => (setConfirm(false), generate())}>
                Replace
              </Button>
            </div>
          ) : (
            <>
              <Select value={modelId} onValueChange={setModelId}>
                <SelectTrigger aria-label="Speech model" className="h-7 w-36 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODELS.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label} · {m.sizeMb} MB
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" variant="secondary" className="h-7" disabled={!!job} onClick={() => (clip.captionState === "edited" ? setConfirm(true) : generate())}>
                <Captions /> {clip.captionState === "none" ? "Generate Captions" : "Regenerate"}
              </Button>
            </>
          )}
          <Button size="sm" className="h-7" onClick={() => useEditor.getState().set({ exporting: clip.id })}>
            <Download /> Export
          </Button>
        </div>
      </div>
      {notice && (
        <p role="status" className={cn("flex items-center gap-2 border-b px-3 py-1.5 text-xs", notice.kind === "error" ? "bg-destructive/10" : "bg-muted")}>
          <span className="flex-1">{notice.text}</span>
          <IconButton label="Dismiss" className="size-5" onClick={() => useCaptionJobs.getState().clearNotice(clip.id)}>
            <X />
          </IconButton>
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <section aria-label="Clip preview" className="flex min-w-0 flex-1 flex-col bg-canvas">
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
            <CompositionView
              comp={clip.composition}
              assets={assets}
              playback={playback}
              filesVersion={filesVersion}
              moving={{
                // Only this clip's own copy changes; it is written to disk when the drag ends.
                onChange: (id, move) =>
                  useEditor.getState().mutate((p) => {
                    const l = p.clips.find((c) => c.id === clip.id)?.composition.layers.find((x) => x.id === id);
                    if (!l) return;
                    if (move) setMoveAt(l, playback.time, move);
                    else (delete l.move, delete l.keys);
                  }),
                onEnd: () => void useEditor.getState().flush(),
              }}
              captions={clip.captionMode === "burn" ? { segments: clip.captions, style: s } : undefined}>
              {guides && <div aria-hidden className="pointer-events-none absolute border border-dashed border-primary/50" style={{ left: `${s.margin * 100}%`, right: `${s.margin * 100}%`, top: `${s.margin * 60}%`, bottom: `${s.margin * 60}%` }} />}
            </CompositionView>
          </div>
          <div className="flex shrink-0 items-end gap-3 border-t bg-panel px-3 py-1.5">
            <Transport className="min-w-0 flex-1" playback={playback} duration={clip.composition.duration} fps={fps} />
            <label className="flex items-center gap-1.5 pb-1.5 text-xs text-muted-foreground">
              <Switch checked={guides} onCheckedChange={setGuides} /> Safe area
            </label>
          </div>
        </section>
        <aside className="flex w-[24rem] shrink-0 flex-col border-l bg-panel">
          <Tabs defaultValue="transcript" className="flex min-h-0 flex-1 flex-col gap-0">
            <TabsList className="m-2 grid grid-cols-3">
              <TabsTrigger value="transcript">Transcript</TabsTrigger>
              <TabsTrigger value="style">Style</TabsTrigger>
              <TabsTrigger value="trim">Range</TabsTrigger>
            </TabsList>
            <TabsContent value="transcript" className="mt-0 min-h-0 flex-1">
              <Transcript clip={clip} playback={playback} />
            </TabsContent>
            <TabsContent value="style" className="mt-0 min-h-0 flex-1">
              <StylePanel clip={clip} />
            </TabsContent>
            <TabsContent value="trim" className="mt-0 min-h-0 flex-1">
              <TrimPanel clip={clip} />
            </TabsContent>
          </Tabs>
        </aside>
      </div>
      <ClipTimeline clip={clip} playback={playback} />
    </div>
  );
}
