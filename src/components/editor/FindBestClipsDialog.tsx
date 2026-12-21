import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Info, Play, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { wordsToSegments } from "@/editor/captions";
import { compositionFromAsset } from "@/editor/composition";
import { findHighlights, validateSuggestion, type Suggestion } from "@/editor/highlights";
import { useAssets, usePlayback } from "@/editor/hooks";
import { loudness } from "@/editor/media";
import { buildClip, buildComposition, sourceInfo, sourceList, isStackMode } from "@/editor/sources";
import { useEditor } from "@/editor/store";
import { formatDuration, formatTime, ms, validateRange } from "@/editor/time";
import { LANGUAGES, MODELS, cachedTranscripts, saveTranscript, transcribeComposition } from "@/editor/transcribe";
import { cn } from "@/lib/utils";
import { CompositionView } from "./CompositionView";
import { ProgressBar } from "./ProgressBar";
import { useModelStatus } from "./SetupPanels";
import { TimeField } from "./TimeField";

type Row = Suggestion & { accepted: boolean };
type Phase = { label: string; value: number | null } | null;

export function FindBestClipsDialog() {
  const dialog = useEditor((s) => s.dialog);
  const project = useEditor((s) => s.project);
  const ranges = useEditor((s) => s.ranges);
  const filesVersion = useEditor((s) => s.filesVersion);
  const assets = useAssets();
  const navigate = useNavigate();
  const open = dialog?.kind === "find";
  const { status, refresh } = useModelStatus();
  const [key, setKey] = useState("");
  const [scope, setScope] = useState<"whole" | "range">("whole");
  const [start, setStart] = useState<number | null>(0);
  const [end, setEnd] = useState<number | null>(0);
  const [target, setTarget] = useState(45);
  const [min, setMin] = useState(20);
  const [max, setMax] = useState(75);
  const [count, setCount] = useState(6);
  const [speech, setSpeech] = useState(true);
  const [modelId, setModelId] = useState("base");
  const [language, setLanguage] = useState("auto");
  const [phase, setPhase] = useState<Phase>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const playback = usePlayback(`find-${previewId}`);

  const sources = useMemo(() => (project ? sourceList(project, isStackMode(dialog?.source) ? dialog.source : undefined).filter((s) => s.kind !== "timeline") : []), [project, dialog?.source]);
  const src = project && key ? sourceInfo(project, key) : null;
  const model = MODELS.find((m) => m.id === modelId) ?? MODELS[0];

  useEffect(() => {
    if (!open || !project || !dialog) return;
    const want = sources.find((s) => s.key === dialog.source) ?? sources[0];
    setKey(want?.key ?? "");
    setRows(null);
    setError(null);
    setNote(null);
    setPreviewId(null);
    void refresh();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!src) return;
    const r = ranges[src.rangeKey];
    setScope(r ? "range" : "whole");
    setStart(r?.start ?? 0);
    setEnd(r?.end ?? ms(src.duration));
  }, [src?.key, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const check = src ? (scope === "whole" ? validateRange(0, ms(src.duration), src.duration) : validateRange(start, end, src.duration)) : null;
  const limitsOk = min > 0 && min <= target && target <= max && count >= 1;

  const run = async () => {
    const asset = src?.asset;
    if (!project || !src || !asset || !check?.ok || !model) return;
    ctl.current = new AbortController();
    const signal = ctl.current.signal;
    setRows(null);
    setError(null);
    setNote(null);
    try {
      if (!asset.hasAudio) {
        setError("This file has no sound. Suggestions here come from loudness and speech, so none can be made for silent footage. Mark ranges by hand instead.");
        return;
      }
      setPhase({ label: "Measuring loudness across the range", value: 0 });
      const env = await loudness(asset, (p) => setPhase({ label: "Measuring loudness across the range", value: p }), signal);
      if (!env) throw new Error("The audio of this file could not be read.");
      let transcript: { id: number; start: number; end: number; text: string }[] | null = null;
      if (speech) {
        const lang = language;
        let words = (await cachedTranscripts(asset)).find((t) => t.model === model.id && t.language === lang && t.start <= check.start + 1e-3 && t.end >= check.end - 1e-3)?.words ?? null;
        if (!words) {
          setPhase({ label: "Preparing the speech model", value: null });
          const res = await transcribeComposition(
            compositionFromAsset(asset, check.start, check.end, project.aspect),
            assets,
            model,
            lang,
            (p) => setPhase(p.phase === "download" ? { label: `Downloading the ${model.label} speech model (about ${model.sizeMb} MB, once)`, value: p.total ? p.loaded / p.total : null } : { label: `Transcribing speech on this computer · ${formatTime(p.done)} of ${formatTime(p.total)}`, value: p.total ? p.done / p.total : null }),
            signal,
          );
          words = res.words.map((w) => ({ text: w.text, start: ms(w.start + check.start), end: ms(w.end + check.start) }));
          await saveTranscript(asset, { model: model.id, language: lang, start: check.start, end: check.end, words });
          void refresh();
        }
        const inRange = words.filter((w) => w.start >= check.start && w.end <= check.end);
        transcript = wordsToSegments(inRange, 90, 0.8).map((s, i) => ({ id: i, start: s.start, end: s.end, text: s.text }));
        if (!transcript.length) setNote("No speech was recognised in this range, so suggestions are based on loudness only.");
      }
      setPhase({ label: "Scoring every part of the range", value: null });
      const opts = { rangeStart: check.start, rangeEnd: check.end, target, min, max, count };
      const found = findHighlights({ step: env.step, start: 0, values: env.values }, transcript?.length ? transcript : null, opts).filter((s) => validateSuggestion(s, opts));
      setRows(found.map((f) => ({ ...f, accepted: true })));
      if (found.length < count && found.length > 0) setNote((n) => n ?? `Only ${found.length} part${found.length === 1 ? "" : "s"} stood out, so fewer than ${count} are shown.`);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setPhase(null);
    }
  };

  const accepted = rows?.filter((r) => r.accepted && src && validateRange(r.start, r.end, src.duration).ok) ?? [];
  const create = () => {
    if (!project || !src || !accepted.length) return;
    const clips = accepted.map((r) => buildClip(project, src, r.start, r.end, "suggestion", { title: r.title, reason: r.reason, excerpt: r.excerpt, suggestionKind: "heuristic" }));
    useEditor.getState().mutate((p) => {
      p.clips.push(...clips);
      p.gallery.selectedClipId = clips[0]?.id ?? null;
    }, { now: true });
    useEditor.getState().openDialog(null);
    toast.success(`${clips.length} clip${clips.length === 1 ? "" : "s"} created from suggestions.`);
    void navigate({ to: "/project/$projectId/clips", params: { projectId: project.id } });
  };
  const close = () => {
    ctl.current?.abort();
    useEditor.getState().openDialog(null);
  };
  const preview = rows?.find((r) => r.id === previewId);
  const previewComp = useMemo(() => (project && src && preview && validateRange(preview.start, preview.end, src.duration).ok ? buildComposition(project, src, preview.start, preview.end) : null), [project, src?.key, preview?.start, preview?.end]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (previewComp) {
      playback.setDuration(previewComp.duration);
      playback.play();
    }
  }, [previewComp, playback]);
  const num = (v: number, set: (n: number) => void, label: string, id: string) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className="timecode h-8" inputMode="numeric" value={v || ""} onChange={(e) => set(Math.max(0, Math.round(Number(e.target.value.replace(/\D/g, "")))))} />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Find best clips</DialogTitle>
          <DialogDescription>Scans the whole range on this computer and proposes parts to review. You decide what becomes a clip.</DialogDescription>
        </DialogHeader>
        {!sources.length ? (
          <p className="text-muted-foreground">Import a video or audio file first.</p>
        ) : rows === null ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="find-src">Source</Label>
                <Select value={key} onValueChange={setKey} disabled={!!phase}>
                  <SelectTrigger id="find-src" className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sources.map((s) => (
                      <SelectItem key={s.key} value={s.key}>
                        {s.label} ({formatTime(s.duration)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="find-scope">Look in</Label>
                <Select value={scope} onValueChange={(v) => setScope(v as "whole" | "range")} disabled={!!phase}>
                  <SelectTrigger id="find-scope" className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="whole">The whole source</SelectItem>
                    <SelectItem value="range">A range</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {scope === "range" && (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="find-start">Start</Label>
                    <TimeField id="find-start" value={start} onChange={setStart} allowInvalid />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="find-end">End</Label>
                    <TimeField id="find-end" value={end} onChange={setEnd} allowInvalid />
                  </div>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {num(target, setTarget, "Target length (s)", "find-target")}
              {num(min, setMin, "Shortest (s)", "find-min")}
              {num(max, setMax, "Longest (s)", "find-max")}
              {num(count, setCount, "How many", "find-count")}
            </div>
            <div className="space-y-2 rounded-sm border bg-card p-3">
              <label className="flex items-center gap-2 font-medium">
                <Checkbox checked={speech} onCheckedChange={(c) => setSpeech(c === true)} disabled={!!phase} /> Also use what is said
              </label>
              {speech ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="find-model">Speech model</Label>
                      <Select value={modelId} onValueChange={setModelId} disabled={!!phase}>
                        <SelectTrigger id="find-model" className="h-8">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MODELS.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.label} · {m.sizeMb} MB {status[m.id] ? "· downloaded" : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="find-lang">Language</Label>
                      <Select value={language} onValueChange={setLanguage} disabled={!!phase}>
                        <SelectTrigger id="find-lang" className="h-8">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {LANGUAGES.map(([c, l]) => (
                            <SelectItem key={c} value={c}>
                              {l}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                    <Info className="mt-px size-3.5 shrink-0" />
                    {model && !status[model.id] ? `The ${model.label} model (about ${model.sizeMb} MB) will be downloaded once from huggingface.co into this app's storage on this computer. ` : "The model is already on this computer. "}
                    Speech is transcribed locally and kept private for scoring; it does not become captions. Long recordings take a while.
                  </p>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Suggestions will come from loudness and pauses only. No download needed.</p>
              )}
            </div>
            {!limitsOk && <p className="text-xs text-destructive">Shortest must not exceed the target, and the target must not exceed longest.</p>}
            {check && !check.ok && <p className="text-xs text-destructive">{check.error}</p>}
            {phase && (
              <div className="space-y-1.5" role="status">
                <p className="text-xs">{phase.label}</p>
                <ProgressBar value={phase.value} label={phase.label} />
              </div>
            )}
            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-sm border border-destructive/50 bg-destructive/10 p-2 text-xs">
                <AlertCircle className="mt-px size-3.5 shrink-0 text-destructive" /> {error} Manual cutting still works.
              </p>
            )}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
            <div className="min-w-0 space-y-2">
              <p className="flex items-start gap-1.5 rounded-sm border border-warning/40 bg-warning/10 p-2 text-xs">
                <Info className="mt-px size-3.5 shrink-0 text-warning" />
                Rule-based suggestions from {rows.some((r) => r.excerpt) ? "loudness, pauses and the transcript" : "loudness and pauses"}. No language model was used, and nothing here predicts how a clip will perform.
              </p>
              {note && <p className="text-xs text-muted-foreground">{note}</p>}
              {rows.length === 0 && <p className="py-6 text-center text-muted-foreground">Nothing stood out in this range. Try a longer range, or mark clips by hand.</p>}
              <ul className="space-y-2">
                {rows.map((r) => {
                  const v = src ? validateRange(r.start, r.end, src.duration) : null;
                  const upd = (patch: Partial<Row>) => setRows((all) => all?.map((x) => (x.id === r.id ? { ...x, ...patch } : x)) ?? null);
                  return (
                    <li key={r.id} className={cn("rounded-sm border bg-card p-2", !r.accepted && "opacity-60", previewId === r.id && "border-primary")}>
                      <div className="flex items-center gap-2">
                        <Checkbox aria-label={`Accept ${r.title}`} checked={r.accepted} onCheckedChange={(c) => upd({ accepted: c === true })} />
                        <p className="min-w-0 flex-1 truncate font-medium">{r.title}</p>
                        <Button size="sm" variant="ghost" className="h-7" onClick={() => setPreviewId(r.id)}>
                          <Play /> Preview
                        </Button>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <TimeField label="Suggestion start" className="w-28" value={r.start} onChange={(t) => t !== null && upd({ start: t })} />
                        <span className="text-muted-foreground">→</span>
                        <TimeField label="Suggestion end" className="w-28" value={r.end} onChange={(t) => t !== null && upd({ end: t })} />
                        <span className="timecode text-xs text-muted-foreground">{v?.ok ? formatDuration(v.duration) : ""}</span>
                      </div>
                      {v && !v.ok && <p className="mt-1 text-xs text-destructive">{v.error}</p>}
                      <p className="mt-1.5 text-xs text-muted-foreground">{r.reason}</p>
                      {r.excerpt && <p className="mt-1 border-l-2 pl-2 text-xs italic">“{r.excerpt}”</p>}
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="flex h-64 items-center justify-center self-start rounded-sm bg-canvas">{previewComp ? <CompositionView comp={previewComp} assets={assets} playback={playback} filesVersion={filesVersion} /> : <p className="p-3 text-center text-xs text-muted-foreground">Press Preview on a suggestion to watch it.</p>}</div>
          </div>
        )}
        <DialogFooter>
          {phase ? (
            <Button variant="secondary" onClick={() => ctl.current?.abort()}>
              <X /> Cancel
            </Button>
          ) : rows === null ? (
            <>
              <Button variant="ghost" onClick={close}>
                Close
              </Button>
              <Button disabled={!src || !check?.ok || !limitsOk} onClick={() => void run()}>
                <Sparkles /> Find suggestions
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => (playback.pause(), setRows(null), setPreviewId(null))}>
                Back to settings
              </Button>
              <Button disabled={!accepted.length} onClick={create}>
                Create {accepted.length} clip{accepted.length === 1 ? "" : "s"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
