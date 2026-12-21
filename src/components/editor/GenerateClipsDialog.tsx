import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Scissors } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAssets, usePlayback } from "@/editor/hooks";
import { buildClip, buildComposition, sourceInfo, sourceList, isStackMode } from "@/editor/sources";
import { useEditor } from "@/editor/store";
import { batchSplit, formatDuration, formatTime, ms, validateRange } from "@/editor/time";
import { CompositionView } from "./CompositionView";
import { TimeField } from "./TimeField";
import { Transport } from "./Transport";

const LENGTHS = [30, 40, 50, 60, 90, 120];

function LengthPicker({ value, onChange, id }: { value: number | null; onChange: (v: number | null) => void; id: string }) {
  const preset = value !== null && LENGTHS.includes(value);
  const [custom, setCustom] = useState(!preset);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={custom ? "custom" : String(value)} onValueChange={(v) => (v === "custom" ? setCustom(true) : (setCustom(false), onChange(Number(v))))}>
        <SelectTrigger id={id} className="h-8 w-32">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {LENGTHS.map((l) => (
            <SelectItem key={l} value={String(l)}>
              {l} seconds
            </SelectItem>
          ))}
          <SelectItem value="custom">Custom…</SelectItem>
        </SelectContent>
      </Select>
      {custom && (
        <>
          <Input aria-label="Custom length in seconds" className="timecode h-8 w-24" inputMode="decimal" defaultValue={value ?? ""} onChange={(e) => onChange(/^\d+(\.\d+)?$/.test(e.target.value.trim()) && Number(e.target.value) > 0 ? ms(Number(e.target.value)) : null)} />
          <span className="text-xs text-muted-foreground">seconds</span>
        </>
      )}
    </div>
  );
}

export function GenerateClipsDialog() {
  const dialog = useEditor((s) => s.dialog);
  const project = useEditor((s) => s.project);
  const ranges = useEditor((s) => s.ranges);
  const filesVersion = useEditor((s) => s.filesVersion);
  const assets = useAssets();
  const navigate = useNavigate();
  const open = dialog?.kind === "generate";
  const [key, setKey] = useState("timeline");
  const [tool, setTool] = useState("exact");
  const [start, setStart] = useState<number | null>(0);
  const [end, setEnd] = useState<number | null>(null);
  const [fixedStart, setFixedStart] = useState<number | null>(0);
  const [length, setLength] = useState<number | null>(60);
  const [scope, setScope] = useState<"whole" | "range">("whole");
  const [keep, setKeep] = useState(true);
  const playback = usePlayback(`gen-${key}`);

  const sources = useMemo(() => (project ? sourceList(project, isStackMode(dialog?.source) ? dialog.source : undefined) : []), [project, dialog?.source]);
  const src = project ? sourceInfo(project, key) : null;

  // Starting values come from the marks and playhead of the chosen source. They are only a starting point.
  useEffect(() => {
    if (!open || !project || !dialog) return;
    const want = sourceInfo(project, dialog.source) ?? sources[0];
    if (want) setKey(want.key);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !src) return;
    const r = ranges[src.rangeKey];
    const head = useEditor.getState().getPlayhead?.() ?? 0;
    setStart(r?.start ?? 0);
    setEnd(r?.end ?? ms(src.duration));
    setFixedStart(ms(Math.min(r?.start ?? head, Math.max(0, src.duration - 0.1))));
    setScope(r ? "range" : "whole");
  }, [open, key]); // eslint-disable-line react-hooks/exhaustive-deps

  let pieces: { start: number; end: number }[] = [];
  let error: string | null = null;
  if (src) {
    if (tool === "exact") {
      const r = validateRange(start, end, src.duration);
      if (r.ok) pieces = [{ start: r.start, end: r.end }];
      else error = r.error;
    } else if (tool === "fixed") {
      if (length === null) error = "Enter a length greater than zero.";
      else {
        const r = validateRange(fixedStart, fixedStart === null ? null : ms(fixedStart + length), src.duration);
        if (r.ok) pieces = [{ start: r.start, end: r.end }];
        else error = r.error.startsWith("End is past") ? `A ${length} s clip starting at ${formatTime(fixedStart ?? 0, true)} would run past the end of the source (${formatTime(src.duration, true)}). Choose an earlier start or a shorter length.` : r.error;
      }
    } else {
      const r = scope === "whole" ? validateRange(0, ms(src.duration), src.duration) : validateRange(start, end, src.duration);
      if (length === null) error = "Enter a length greater than zero.";
      else if (!r.ok) error = r.error;
      else {
        pieces = batchSplit(r.start, r.end, length, keep);
        if (!pieces.length) error = "The range is shorter than one clip and the shorter remainder is switched off, so nothing would be created.";
      }
    }
  }
  const first = pieces[0];
  const previewComp = useMemo(() => (project && src && first && tool !== "batch" ? buildComposition(project, src, first.start, first.end) : null), [project, src?.key, first?.start, first?.end, tool]); // eslint-disable-line react-hooks/exhaustive-deps

  const generate = () => {
    if (!project || !src || !pieces.length) return;
    const origin = tool === "exact" ? "exact" : tool === "fixed" ? "fixed" : "batch";
    const clips = pieces.map((p) => buildClip(project, src, p.start, p.end, origin));
    useEditor.getState().mutate((p) => {
      p.clips.push(...clips);
      p.gallery.selectedClipId = clips[0]?.id ?? null;
    }, { now: true });
    useEditor.getState().openDialog(null);
    toast.success(`${clips.length} clip${clips.length === 1 ? "" : "s"} created.`);
    void navigate({ to: "/project/$projectId/clips", params: { projectId: project.id } });
  };

  const rangeFields = (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-1">
        <Label htmlFor="gen-start">Start</Label>
        <TimeField id="gen-start" value={start} onChange={setStart} allowInvalid />
      </div>
      <div className="space-y-1">
        <Label htmlFor="gen-end">End (not included)</Label>
        <TimeField id="gen-end" value={end} onChange={setEnd} allowInvalid />
      </div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && useEditor.getState().openDialog(null)}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Generate clips</DialogTitle>
          <DialogDescription>Clips are cut exactly where you ask. Nothing is rendered until you export, and the source file is never changed.</DialogDescription>
        </DialogHeader>
        {!sources.length ? (
          <p className="text-muted-foreground">Import a video or put something on the timeline first.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
            <div className="min-w-0 space-y-4">
              <div className="space-y-1">
                <Label htmlFor="gen-source">Cut from</Label>
                <Select value={key} onValueChange={setKey}>
                  <SelectTrigger id="gen-source" className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sources.map((s) => (
                      <SelectItem key={s.key} value={s.key}>
                        {s.kind === "asset" ? `Source file · ${s.label}` : s.label} ({formatTime(s.duration)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {src?.kind === "timeline" ? "Uses every visible layer and audible track in the range, frozen as they are now. Later timeline edits will not change these clips." : src?.kind === "gaming" ? "Uses the webcam-over-gameplay layout as it is now." : src?.kind === "podcast" ? "Uses the two-speaker layout as it is now." : "Uses the original file directly, ignoring the timeline."}
                </p>
              </div>
              <Tabs value={tool} onValueChange={setTool}>
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="exact">Exact range</TabsTrigger>
                  <TabsTrigger value="fixed">Fixed duration</TabsTrigger>
                  <TabsTrigger value="batch">Batch split</TabsTrigger>
                </TabsList>
                <TabsContent value="exact" className="space-y-3 pt-2">
                  <p className="text-xs text-muted-foreground">One clip from start to end, however long that is. It is never split.</p>
                  {rangeFields}
                </TabsContent>
                <TabsContent value="fixed" className="space-y-3 pt-2">
                  <p className="text-xs text-muted-foreground">One clip of a set length, starting where you choose.</p>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="gen-fstart">Start</Label>
                      <TimeField id="gen-fstart" value={fixedStart} onChange={setFixedStart} allowInvalid />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="gen-flen">Length</Label>
                      <LengthPicker id="gen-flen" value={length} onChange={setLength} />
                    </div>
                  </div>
                </TabsContent>
                <TabsContent value="batch" className="space-y-3 pt-2">
                  <p className="text-xs text-muted-foreground">Back-to-back clips of the same length across the whole source or a range.</p>
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="gen-scope">Split</Label>
                      <Select value={scope} onValueChange={(v) => setScope(v as "whole" | "range")}>
                        <SelectTrigger id="gen-scope" className="h-8 w-40">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="whole">The whole source</SelectItem>
                          <SelectItem value="range">A range</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="gen-blen">Clip length</Label>
                      <LengthPicker id="gen-blen" value={length} onChange={setLength} />
                    </div>
                  </div>
                  {scope === "range" && rangeFields}
                  <label className="flex items-center gap-2">
                    <Checkbox checked={keep} onCheckedChange={(c) => setKeep(c === true)} /> Keep the shorter last piece
                  </label>
                </TabsContent>
              </Tabs>
              {error ? (
                <p role="alert" className="flex items-start gap-2 rounded-sm border border-destructive/50 bg-destructive/10 p-2 text-xs">
                  <AlertCircle className="mt-px size-3.5 shrink-0 text-destructive" /> {error}
                </p>
              ) : (
                <div className="rounded-sm border bg-card p-2 text-xs" aria-live="polite">
                  <p className="font-medium">
                    {pieces.length === 1 && first ? `One clip, ${formatDuration(first.end - first.start)}: ${formatTime(first.start, true)} → ${formatTime(first.end, true)}` : `${pieces.length} clips: ${pieces.slice(0, 12).map((p) => `${+(p.end - p.start).toFixed(3)} s`).join(", ")}${pieces.length > 12 ? ", …" : ""}`}
                  </p>
                  {pieces.length > 1 && (
                    <p className="timecode mt-1 text-muted-foreground">
                      {formatTime(pieces[0]?.start ?? 0, true)} → {formatTime(pieces[pieces.length - 1]?.end ?? 0, true)}
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex h-56 items-center justify-center rounded-sm bg-canvas">{previewComp ? <CompositionView comp={previewComp} assets={assets} playback={playback} filesVersion={filesVersion} /> : <p className="p-3 text-center text-xs text-muted-foreground">{tool === "batch" ? "Each piece can be played in the clip gallery." : "Enter a valid range to preview it."}</p>}</div>
              {previewComp && <Transport playback={playback} duration={previewComp.duration} fps={src?.asset?.fps ?? 30} />}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => useEditor.getState().openDialog(null)}>
            Cancel
          </Button>
          <Button disabled={!pieces.length || !!error} onClick={generate}>
            <Scissors /> {pieces.length > 1 ? `Generate ${pieces.length} clips` : "Generate clip"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
